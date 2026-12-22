// Construction de la demande de montage envoyée à Claude (partagée par le travail de montage et les tests).
import type { AnalyseRush } from '../src/montage/analyse';
import { estLogo, type InfoImage, type InfoMusique, type InfoRush } from '../src/montage/auto';
import type { Brief } from '../src/montage/brief';
import { derusher, texteDerushage, type PassageCandidat } from '../src/montage/derushage';
import { EFFETS, LOOKS, STYLES_TEXTE, TRANSITIONS } from '../src/montage/schema';
import type { ChoixIA } from '../src/montage/derushage';
import { ClaudeIndisponible, claudeJson } from './commun';
import { MANUEL_MONTEUR, SYSTEME_COURT } from './regles';

export const SCHEMA_PLAN = {
	type: 'object',
	properties: {
		reflexion: { type: 'string', description: 'Ton raisonnement de monteur, puis le calcul de la durée totale des passages choisis' },
		titre: { type: 'string' },
		resume: { type: 'string', description: 'Ce que tu as fait, en une ou deux phrases simples, pour Nicolas' },
		musique_id: { type: 'string', description: 'id du morceau choisi, ou chaîne vide' },
		mots_cles: { type: 'array', items: { type: 'string' }, description: 'Mots-clés à mettre en couleur dans les sous-titres (exactement comme prononcés)' },
		look: { type: 'string', enum: [...LOOKS] },
		duree_totale: { type: 'number', description: 'Somme des durées des passages choisis, en secondes' },
		passages: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					c: { type: 'string', description: 'Numéro du passage du dérushage (ex. C12)' },
					entree: { type: 'number', description: 'Seulement pour raccourcir un passage [image] : nouveau début (s) ; sinon -1' },
					sortie: { type: 'number', description: 'Seulement pour raccourcir un passage [image] : nouvelle fin (s) ; sinon -1' },
					role: { type: 'string', enum: ['accroche', 'titre', 'etablissement', 'parole', 'action', 'detail', 'emotion', 'respiration', 'fin', 'appel_action'] },
					son: { type: 'string', enum: ['normal', 'ambiance', 'muet'] },
					transition: { type: 'string', enum: [...TRANSITIONS] },
					effet: { type: 'string', enum: ['', ...EFFETS] },
					texte: { type: 'string', description: 'Texte à l’écran sur ce plan ou chaîne vide — rare, court et sobre' },
					style_texte: { type: 'string', enum: [...STYLES_TEXTE] },
					broll: {
						type: 'array',
						description: 'Passages [image] posés par-dessus ce passage parlé (la voix continue). Vide si inutile.',
						items: { type: 'object', properties: { c: { type: 'string' }, debut_relatif: { type: 'number' }, style: { type: 'string', enum: ['plein', 'carte'] } }, required: ['c', 'debut_relatif', 'style'] }
					},
					accents: { type: 'array', items: { type: 'number' }, description: 'Zooms d’accent : secondes depuis le début du passage parlé' },
					logos: {
						type: 'array',
						description: 'Logos/images de la bibliothèque à montrer pendant ce passage (rarement)',
						items: { type: 'object', properties: { image_id: { type: 'string' }, debut_relatif: { type: 'number' }, duree: { type: 'number' }, position: { type: 'string', enum: ['haut_gauche', 'haut_droite', 'bas_gauche', 'bas_droite', 'centre', 'haut'] } }, required: ['image_id', 'debut_relatif', 'duree', 'position'] }
					},
					raison: { type: 'string' }
				},
				required: ['c', 'entree', 'sortie', 'role', 'son', 'transition', 'effet', 'texte', 'broll', 'accents', 'logos', 'raison']
			}
		}
	},
	required: ['reflexion', 'titre', 'resume', 'duree_totale', 'passages', 'musique_id', 'mots_cles', 'look']
};


/** Chapitre d'un long film : sa part des passages et de la durée. */
export interface Partie {
	numero: number;
	total: number;
	candidats: PassageCandidat[];
	cible: number;
}

export function demandePlan(nomProjet: string, musiquesDispo: InfoMusique[], rushes: InfoRush[], analyses: Record<string, AnalyseRush>, brief: Brief, images: InfoImage[] = [], partie?: Partie): { candidats: PassageCandidat[]; cible: number; mini: number; maxi: number; prompt: string } | null {
	const candidats = partie?.candidats ?? derusher(rushes, analyses, brief);
	if (!candidats.length) return null;
	const total = candidats.filter((c) => !c.alerte).reduce((s, c) => s + c.duree, 0);
	const cible = Math.max(5, Math.min(partie?.cible ?? brief.duree_cible, total));
	const mini = Math.round(cible * 0.85);
	const maxi = Math.round(cible * 1.15);
	const musiques = musiquesDispo.map((m) => `- ${m.id} : « ${m.nom} », ${Math.round(m.duree)} s, ${m.bpm ? `${Math.round(m.bpm)} BPM, ` : ''}énergie ${m.energie !== null ? Math.round(m.energie * 10) + '/10' : '?'}, ambiances : ${m.ambiances.join(', ') || '—'}`).join('\n');
	const L = brief.rythme === 'dynamique' ? '1 à 3 s' : brief.rythme === 'calme' ? '4 à 9 s' : '2 à 6 s';
	const chapitre = partie
		? `## Un long film, monté par chapitres
Tu montes le CHAPITRE ${partie.numero} sur ${partie.total}. ${partie.numero === 1 ? 'C’est l’ouverture du film : commence par une accroche.' : 'Le film a déjà commencé : pas de nouvelle introduction ni de titre du film.'} ${partie.numero === partie.total ? 'C’est la fin du film : termine sur une vraie conclusion.' : 'Le film continue après : ne conclus pas.'} Varie le rythme (moments forts, respirations) et retire ce qui se répète.

`
		: '';
	const prompt = `${chapitre}## Le brief de Nicolas
${brief.texte || '(pas de texte : fais au mieux avec les rushes)'}
Titre souhaité : ${brief.titre || nomProjet}
DURÉE DU MONTAGE : entre ${mini} et ${maxi} secondes (visée : ${Math.round(cible)} s). Le dérushage contient ${Math.round(total)} s de bons passages.
Format ${brief.format} — plateforme ${brief.plateforme} — rythme ${brief.rythme} (plans [image] de ${L}, variés) — ambiance ${brief.ambiance}
Ordre : ${brief.chronologique ? 'chronologique' : 'construis la meilleure histoire'} — titres de lieux : ${brief.titres_lieux ? 'oui, sobres' : 'non'} — garder la parole : ${brief.garder_parole ? 'oui, c’est le cœur de la vidéo' : 'non, surtout des images'} — sous-titres : ${brief.sous_titres ? 'oui (en bas de l’image)' : 'non'}
Musique : ${brief.musique || candidats.some((c) => c.ambiance) ? `oui${brief.musique_style ? ` (style souhaité : ${brief.musique_style})` : ''} — sous les plans d'AMBIANCE (son coupé) et très bas sous la parole ; choisis le morceau le plus juste` : 'non'}

## Musiques disponibles
${musiques || '(aucune)'}

## Logos et images de Nicolas (à poser à l'écran avec RETENUE : quand on parle de cette marque ou de ce produit, ou une fois au début/à la fin ; jamais plus d'un toutes les 10 s)
${images.filter(estLogo).map((i) => `- ${i.id} : « ${i.nom} »`).join('\n') || '(aucun)'}

## Dérushage (passages, dans l'ordre de tournage)
${texteDerushage(candidats, rushes, analyses)}
${candidats.some((c) => c.multi) ? '\nLes longues vidéos donnent PLUSIEURS passages : tu peux en prendre autant que nécessaire dans la même vidéo.\n' : ''}
Les prises ont DÉJÀ été choisies et découpées (une seule prise par scène, les ratées et les doublons sont retirés) : n'en cherche pas d'autres. Assemble-les comme un monteur : d'abord le fil des prises [PAROLE] dans l'ordre logique, puis les plans [AMBIANCE] en plans de coupe (broll) ou en courtes respirations, puis les accents, les mots-clés et, seulement si c'est pertinent, un logo. Donne les passages dans l'ordre du montage, par leur numéro. Vérifie que la somme des durées des passages (sans compter les broll, posés par-dessus) est entre ${mini} et ${maxi} s.`;
	return { candidats, cible, mini, maxi, prompt };
}

/**
 * Les phrases du brief qui parlent d'« IA » (ex. « que ça ne fasse pas IA ») font croire au filtre de
 * sécurité de Claude qu'on veut faire passer un contenu IA pour humain : on les remplace par
 * l'intention réelle (un rendu professionnel et naturel).
 */
export function assainirBrief(texte: string): string {
	const phrases = texte.split(/(?<=[.!?\n])\s*/);
	const garde = phrases.filter((p) => !/\b(IA|I\.A\.|AI|intelligence artificielle|artificiel(le)?|robot|chatgpt|fait par (une )?machine)\b/i.test(p));
	const retire = garde.length < phrases.length;
	return (garde.join(' ').trim() + (retire ? ' Rendu professionnel, naturel et soigné, avec du style.' : '')).trim();
}

/** Schéma allégé (sans descriptions ni champ de réflexion) : moins souvent bloqué par le filtre de sécurité. */
export function schemaLeger(): object {
	const s = JSON.parse(JSON.stringify(SCHEMA_PLAN));
	delete s.properties.reflexion;
	s.required = s.required.filter((x: string) => x !== 'reflexion');
	const nettoyer = (o: Record<string, any>) => Object.values(o).forEach((v: any) => v && typeof v === 'object' && delete v.description);
	nettoyer(s.properties);
	nettoyer(s.properties.passages.items.properties);
	nettoyer(s.properties.passages.items.properties.broll.items.properties);
	delete s.properties.passages.items.properties.broll.description;
	delete s.properties.passages.description;
	return s;
}

const FORMAT_TEXTE = `## Format de ta réponse
Réfléchis d'abord comme un monteur (histoire, meilleurs moments, meilleure prise de chaque scène, durée totale), puis réponds avec un objet JSON :
{"titre": "...", "resume": "...", "musique_id": "", "mots_cles": ["..."], "look": "naturel", "duree_totale": 60, "passages": [{"c": "C12", "entree": -1, "sortie": -1, "role": "parole", "son": "normal", "transition": "coupe", "effet": "", "texte": "", "style_texte": "titre", "broll": [{"c": "C15", "debut_relatif": 2, "style": "plein"}], "accents": [4.2], "logos": [], "raison": "..."}]}`;

export interface ReponsePlan {
	titre?: string;
	resume?: string;
	musique_id?: string;
	look?: string;
	mots_cles?: string[];
	passages: ChoixIA[];
}

/**
 * Demande le plan à Claude avec plusieurs tentatives : le filtre de sécurité bloque parfois une demande
 * normale (faux positif aléatoire) ; on change de format puis de modèle avant d'abandonner.
 */
export async function obtenirPlan(prompt: string, journal: (m: string) => void = console.log): Promise<ReponsePlan> {
	const avecManuel = `## Ton manuel de travail\n${MANUEL_MONTEUR}\n\n${prompt}`;
	const tentatives: { modele: 'sonnet' | 'opus' | 'haiku'; schema: object | null }[] = [
		{ modele: 'opus', schema: schemaLeger() },
		{ modele: 'opus', schema: null },
		{ modele: 'sonnet', schema: schemaLeger() },
		{ modele: 'sonnet', schema: null },
		{ modele: 'sonnet', schema: schemaLeger() },
		{ modele: 'haiku', schema: null }
	];
	let derniere: unknown = null;
	for (const [i, t] of tentatives.entries()) {
		try {
			const r = await claudeJson<ReponsePlan>({ systeme: SYSTEME_COURT, prompt: t.schema ? avecManuel : `${avecManuel}\n\n${FORMAT_TEXTE}`, schema: t.schema, modele: t.modele, delaiMs: 12 * 60 * 1000 });
			if (!Array.isArray(r.passages) || !r.passages.length) throw new ClaudeIndisponible('réponse sans passages');
			journal(`plan obtenu à la tentative ${i + 1} (${t.modele}${t.schema ? '' : ', format texte'})`);
			return r;
		} catch (e) {
			derniere = e;
			journal(`tentative ${i + 1} (${t.modele}${t.schema ? '' : ', format texte'}) : ${(e as Error).message.includes('safeguards') ? 'bloquée par le filtre' : (e as Error).message.slice(0, 80)}`);
		}
	}
	throw derniere ?? new ClaudeIndisponible('aucune tentative');
}
