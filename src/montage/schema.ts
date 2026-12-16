// LE fichier de montage : source unique de vérité. L'IA le crée, l'éditeur le modifie,
// l'aperçu et l'export le transforment en vidéo. Toutes les durées sont en secondes.
import { z } from 'zod';

export const FORMATS = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350] } as const;
export type Format = keyof typeof FORMATS;

export const TRANSITIONS = ['coupe', 'fondu', 'fondu_noir', 'glissement', 'zoom', 'whip', 'flash', 'flou'] as const;
export const EFFETS = ['zoom_avant', 'zoom_arriere', 'ken_burns', 'secousse', 'glitch', 'flash', 'punch_in'] as const;
export const LOOKS = ['aucun', 'naturel', 'cinematique', 'chaud', 'voyage', 'froid', 'noir_blanc', 'vintage'] as const;
export const STYLES_TEXTE = ['titre', 'lieu', 'date', 'legende', 'gros', 'chapitre'] as const;
export const ANIMATIONS_TEXTE = ['aucune', 'fondu', 'glisse', 'pop', 'machine', 'zoom'] as const;
export const POSITIONS = ['haut', 'centre', 'bas'] as const;
export const MODELES_SOUS_TITRES = ['classique', 'karaoke', 'gros_centre', 'encadre', 'reels'] as const;
export const POLICES = ['Inter', 'Montserrat', 'Bebas Neue', 'Playfair Display', 'Caveat', 'Oswald'] as const;

const id = z.string().min(1).max(40);
const secondes = z.number().min(0).max(36000);

export const Reglages = z.object({
	luminosite: z.number().min(-1).max(1).default(0),
	contraste: z.number().min(-1).max(1).default(0),
	saturation: z.number().min(-1).max(1).default(0),
	temperature: z.number().min(-1).max(1).default(0)
});
export type Reglages = z.infer<typeof Reglages>;

export const Look = z.object({ preset: z.enum(LOOKS).default('aucun'), reglages: Reglages.default(Reglages.parse({})) });
export type Look = z.infer<typeof Look>;

export const Transition = z.object({ type: z.enum(TRANSITIONS).default('coupe'), duree: z.number().min(0).max(3).default(0.5) });
export type Transition = z.infer<typeof Transition>;

export const Effet = z.object({ type: z.enum(EFFETS), intensite: z.number().min(0).max(1).default(0.5) });
export type Effet = z.infer<typeof Effet>;

export const Cadrage = z.object({
	x: z.number().min(0).max(1).default(0.5),
	y: z.number().min(0).max(1).default(0.5),
	zoom: z.number().min(1).max(4).default(1)
});
export type Cadrage = z.infer<typeof Cadrage>;

/** Un plan de la piste principale (les plans s'enchaînent dans l'ordre). */
export const Clip = z
	.object({
		id,
		rush_id: id,
		entree: secondes,
		sortie: secondes,
		vitesse: z.number().min(0.25).max(4).default(1),
		volume: z.number().min(0).max(2).default(1),
		transition: Transition.optional(), // transition AVANT ce plan
		effets: z.array(Effet).max(4).default([]),
		look: Look.optional(), // filtre propre au plan (sinon le look général)
		cadrage: Cadrage.default(Cadrage.parse({})),
		/** remplir = recadrer pour remplir l'image ; flou = vidéo entière sur fond flou ; noir = bandes noires. */
		fond: z.enum(['remplir', 'flou', 'noir']).default('remplir'),
		/** Arrêt sur image : l'image d'entrée reste figée pendant toute la durée du plan. */
		gel: z.boolean().default(false),
		/** Zooms d'accent (punch-in) : à t secondes après le début du plan, le cadre se resserre pendant « duree ». */
		accents: z.array(z.object({ t: z.number().min(0).max(36000), duree: z.number().min(0.3).max(10).default(2.5), zoom: z.number().min(1).max(1.6).default(1.12) })).max(30).default([]),
		note: z.string().max(300).optional()
	})
	.refine((c) => c.sortie - c.entree >= 0.2, { message: 'Plan trop court (0,2 s minimum)' });
export type Clip = z.infer<typeof Clip>;

/** Plan de superposition (B-roll) posé à un moment précis. */
export const Superposition = z
	.object({
		id,
		rush_id: id,
		debut: secondes,
		entree: secondes,
		sortie: secondes,
		vitesse: z.number().min(0.25).max(4).default(1),
		volume: z.number().min(0).max(2).default(0),
		cadrage: Cadrage.default(Cadrage.parse({})),
		/** plein : remplit l'écran ; carte : vignette arrondie en haut, la personne qui parle reste visible. */
		style: z.enum(['plein', 'carte']).default('plein')
	})
	.refine((c) => c.sortie - c.entree >= 0.2, { message: 'Plan trop court' });
export type Superposition = z.infer<typeof Superposition>;

export const Texte = z.object({
	id,
	debut: secondes,
	duree: z.number().min(0.3).max(600),
	texte: z.string().min(1).max(300),
	style: z.enum(STYLES_TEXTE).default('titre'),
	position: z.enum(POSITIONS).default('centre'),
	animation: z.enum(ANIMATIONS_TEXTE).default('fondu'),
	police: z.enum(POLICES).optional(),
	couleur: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#ffffff'),
	taille: z.number().min(0.3).max(3).default(1),
	traductions: z.record(z.string(), z.string().max(300)).default({})
});
export type Texte = z.infer<typeof Texte>;

export const Mot = z.object({ debut: secondes, fin: secondes, texte: z.string().max(80) });
export const LigneSousTitre = z.object({ id, debut: secondes, fin: secondes, texte: z.string().max(300), mots: z.array(Mot).default([]), /** contient un mot-clé (mis en couleur) */ cle: z.boolean().default(false) });
export type LigneSousTitre = z.infer<typeof LigneSousTitre>;

export const StyleSousTitres = z.object({
	modele: z.enum(MODELES_SOUS_TITRES).default('classique'),
	police: z.enum(POLICES).default('Inter'),
	couleur: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#ffffff'),
	surlignage: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#ffd400'),
	contour: z.boolean().default(true),
	taille: z.number().min(0.5).max(2.5).default(1),
	position: z.enum(POSITIONS).default('bas')
});
export type StyleSousTitres = z.infer<typeof StyleSousTitres>;

export const SousTitres = z.object({
	actif: z.boolean().default(false),
	langue: z.string().max(5).default('fr'), // langue affichée
	langue_origine: z.string().max(5).default('fr'),
	style: StyleSousTitres.default(StyleSousTitres.parse({})),
	/** Mots-clés choisis par le monteur, mis en couleur dans les sous-titres. */
	mots_cles: z.array(z.string().max(40)).max(40).default([]),
	/** Le monteur a corrigé les sous-titres à la main : ne plus les régénérer depuis la transcription. */
	manuel: z.boolean().default(false),
	pistes: z.record(z.string().max(5), z.array(LigneSousTitre)).default({})
});
export type SousTitres = z.infer<typeof SousTitres>;

export const Musique = z.object({
	id,
	musique_id: id,
	debut: secondes, // dans le montage
	entree: secondes.default(0), // dans le morceau
	duree: z.number().min(0.5).max(36000),
	volume: z.number().min(0).max(1.5).default(0.6),
	fondu_entree: z.number().min(0).max(10).default(1),
	fondu_sortie: z.number().min(0).max(10).default(2),
	ducking: z.boolean().default(true),
	niveau_ducking: z.number().min(0).max(1).default(0.25)
});
export type Musique = z.infer<typeof Musique>;

/** Voix off (enregistrée dans l'app) ou autre son posé à un moment précis. */
export const Son = z.object({
	id,
	son_id: id,
	debut: secondes,
	entree: secondes.default(0),
	duree: z.number().min(0.2).max(36000),
	volume: z.number().min(0).max(2).default(1),
	nom: z.string().max(80).default('Voix off')
});
export type Son = z.infer<typeof Son>;

export const POSITIONS_IMAGE = ['haut_gauche', 'haut_droite', 'bas_gauche', 'bas_droite', 'centre', 'haut'] as const;

/** Logo ou image de la bibliothèque posé à l'écran (avec retenue). */
export const ImageEcran = z.object({
	id,
	image_id: id,
	debut: secondes,
	duree: z.number().min(0.5).max(60).default(3),
	position: z.enum(POSITIONS_IMAGE).default('haut_droite'),
	/** Largeur en part de la largeur de l'image (0,08 à 0,6). */
	taille: z.number().min(0.05).max(0.7).default(0.18),
	animation: z.enum(['pop', 'fondu', 'glisse']).default('pop'),
	/** Vidéo (ex. capture animée d'un site) plutôt qu'une image fixe. */
	video: z.boolean().default(false),
	/** aucun : posé tel quel ; pastille : logo sur fond blanc arrondi (lisible partout) ; carte : vignette arrondie (capture de site). */
	cadre: z.enum(['aucun', 'pastille', 'carte']).default('aucun'),
	/** Origine : ajouté automatiquement par le monteur (habillage) ou à la main. */
	auto: z.boolean().default(false),
	note: z.string().max(200).optional()
});
export type ImageEcran = z.infer<typeof ImageEcran>;

/** Encart animé « étapes » (ex. comment prendre rendez-vous dans une app), avec captures dans un téléphone. */
export const Encart = z.object({
	id,
	debut: secondes,
	duree: z.number().min(1.5).max(30).default(6),
	titre: z.string().max(60).default(''),
	etapes: z.array(z.string().max(60)).max(5).default([]),
	/** Captures (images de la bibliothèque) montrées dans le téléphone, une par étape. */
	captures: z.array(id).max(5).default([]),
	icone: id.optional(),
	auto: z.boolean().default(false)
});
export type Encart = z.infer<typeof Encart>;

export const Montage = z.object({
	version: z.literal(1).default(1),
	titre: z.string().max(120).default('Mon montage'),
	format: z.enum(Object.keys(FORMATS) as [Format, ...Format[]]).default('16:9'),
	fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(60)]).default(30),
	clips: z.array(Clip).max(800).default([]),
	superpositions: z.array(Superposition).max(200).default([]),
	textes: z.array(Texte).max(200).default([]),
	sous_titres: SousTitres.default(SousTitres.parse({})),
	musiques: z.array(Musique).max(20).default([]),
	sons: z.array(Son).max(100).default([]),
	images: z.array(ImageEcran).max(60).default([]),
	encarts: z.array(Encart).max(20).default([]),
	look: Look.default(Look.parse({})),
	/** Moments de parole dans le montage (pour baisser la musique) — recalculés automatiquement. */
	parole: z.array(z.tuple([secondes, secondes])).max(2000).default([]),
	/** Temps forts de la musique (beats) dans le montage, pour les effets calés sur le rythme. */
	beats: z.array(secondes).max(5000).default([])
});
export type Montage = z.infer<typeof Montage>;

/** Valide un montage ; renvoie la liste des problèmes en français si invalide. */
export function valider(donnees: unknown): { ok: true; montage: Montage } | { ok: false; erreurs: string[] } {
	const r = Montage.safeParse(donnees);
	if (r.success) return { ok: true, montage: r.data };
	return { ok: false, erreurs: r.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || 'montage'} : ${i.message}`) };
}

export function montageVide(titre = 'Mon montage', format: Format = '16:9'): Montage {
	return Montage.parse({ titre, format });
}
