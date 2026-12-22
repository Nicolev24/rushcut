// Travail « montage » sur GitHub Actions (workflow montage.yml) :
//  1. analyse (une seule fois) des rushes pas encore analysés : transcription, plans, silences,
//     qualité, et — si l'abonnement Claude est branché — description des images clés ;
//  2. selon la demande : nouveau montage (IA ou règles), modification par le chat, ou traduction ;
//  3. envoi du résultat comme nouvelle version du montage.
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AnalyseRush, FicheRush, hesitationsDe, type Extrait, type Mesure, type Moment } from '../src/montage/analyse';
import { corrigerPhrase, lotsDePhrases } from '../src/montage/correction';
import { decouperChapitres, enParallele, estLongue, fenetres, fusionnerFiches, nettoyerExtraits, nombreImages, type Fenetre } from '../src/montage/longues';
import { LISTES, appliquerModifs, type Modif } from '../src/montage/modifs';
import { boucheParle, dureeVoix, typeFinal, typeParRegles, voixDe } from '../src/montage/tri';
import { construireMontage, rafraichirParole, type InfoImage, type InfoMusique, type InfoRush, type PlanIA } from '../src/montage/auto';
import { choisirPrises } from './prises';
import { habiller } from './habillage';
import { Brief } from '../src/montage/brief';
import { dureeMontage, placer } from '../src/montage/plan';
import { EFFETS, LOOKS, Montage, STYLES_TEXTE, TRANSITIONS, valider } from '../src/montage/schema';
import { analyserVideo, extraireAudio, instantsCles, planches } from './analyser';
import { MANUEL_MONTEUR, SKILL_DERUSHAGE, SYSTEME_COURT } from './regles';
import { demandePlan, obtenirPlan, type Partie } from './demande';
import { derusher, dureePassages, ajusterDuree, passagesDepuisChoix, planAutomatique, texteDerushage, trierRushes, type ChoixIA } from '../src/montage/derushage';
import { gardeFous } from '../src/montage/gardefous';
import { ClaudeIndisponible, Definitif, abonnementClaude, api, claudeJson, claudeJsonRepli, lancer, lireJson, marquerSignale, postJson, telecharger, verifierApi } from './commun';

const GEN = process.env.GENERATION_ID ?? '';
if (!/^[a-z0-9]+$/.test(GEN)) throw new Error('generation_id invalide');
verifierApi();
const DOSSIER = process.env.DOSSIER_TRAVAIL ?? '/tmp/rushcut-montage';
const VERSION_ANALYSE = 9; // 9 : transcription plus précise et relue, longues prises regardées par tranches
/** Demandes à Claude menées en même temps. */
const A_LA_FOIS = 3;

interface RushServeur {
	id: string;
	nom: string;
	source: string;
	metadonnees: {
		duree?: number;
		date_prise?: string | null;
		orientation?: string;
		son?: boolean;
		gps?: { lat: number; lon: number } | null;
		/** Import rapide : temps des images des planches, mesures et changements de plan faits sur l'appareil. */
		cles?: number[];
		mesures?: Mesure[];
		plans?: number[];
		/** Photo (image fixe) : jamais analysée comme une vidéo, posée en plan plein écran. */
		photo?: boolean;
	} | null;
	proxy: string | null;
	travail: string | null;
	analyse: string | null;
	/** Import rapide : son seul et planches d'images envoyés par l'appareil. */
	audio?: string | null;
	/** Choix de Nicolas dans le tri (parole, ambiance, ratee, exclu) ou null. */
	tri?: string | null;
	planches?: string[];
}

interface Infos {
	generation: { id: string; type: 'montage' | 'chat' | 'traduction' | 'analyse' };
	projet: { id: string; nom: string };
	demande: { brief?: unknown; demande?: string; montage_id?: string | null; langues?: string[] };
	rushes: RushServeur[];
	musiques: InfoMusique[];
	/** Logos et images de la bibliothèque (à poser à l'écran). */
	images: InfoImage[];
	montage: unknown;
	montage_id: string | null;
}

class MessageFr extends Error {}

/** Essai sur le vrai projet (workflow d'essai) : rien n'est montré dans l'app, seulement des chiffres dans le journal. */
const ESSAI = process.env.ESSAI_TRI === '1';
const etat = (corps: Record<string, unknown>) =>
	ESSAI ? Promise.resolve(console.log(`étape : ${String(corps.etape ?? corps.statut ?? "")}`)) : postJson(`/generations/${GEN}/etat`, corps).catch((e) => console.log("état non transmis :", (e as Error).message));

// ------------------------------------------------------------------ lieux (OpenStreetMap, gratuit)

const cacheLieux = new Map<string, string>();
async function nomDuLieu(gps: { lat: number; lon: number }): Promise<string> {
	const cle = `${gps.lat.toFixed(2)},${gps.lon.toFixed(2)}`;
	if (cacheLieux.has(cle)) return cacheLieux.get(cle)!;
	let nom = '';
	try {
		const rep = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=fr&lat=${gps.lat}&lon=${gps.lon}`, {
			headers: { 'user-agent': 'RushCut/1.0 (montage video personnel)' }
		});
		if (rep.ok) {
			const d = (await rep.json()) as { address?: Record<string, string> };
			const a = d.address ?? {};
			const ville = a.city || a.town || a.village || a.municipality || a.county || '';
			const pays = a.country || '';
			nom = [ville, pays].filter(Boolean).join(', ');
		}
		await new Promise((r) => setTimeout(r, 1100)); // règle d'usage : 1 requête par seconde
	} catch {
		/* pas grave */
	}
	cacheLieux.set(cle, nom);
	return nom;
}

// ------------------------------------------------------------------ analyse

const SCHEMA_VISION = {
	type: 'object',
	properties: {
		resume: { type: 'string', description: 'Ce que montre ce rush, en une ou deux phrases, comme un monteur le noterait' },
		lieu_general: { type: 'string', description: 'Lieu reconnaissable (ex. « Temple Kinkaku-ji, Kyoto ») ou chaîne vide' },
		moments: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					t: { type: 'number' },
					description: { type: 'string' },
					lieu: { type: 'string' },
					action: { type: 'string' },
					cadre: { type: 'string', enum: ['large', 'moyen', 'serre', 'detail', 'selfie'] },
					mouvement: { type: 'string', enum: ['fixe', 'panoramique', 'marche', 'travelling', 'drone', 'tremble'] },
					mise_en_place: { type: 'boolean', description: 'Vrai si on voit une mise en place : personne pas encore prête, qui regarde hors champ, s’installe, attend le signal, rit d’une erreur' },
					qualite: { type: 'string', enum: ['ok', 'flou', 'tremble', 'sombre', 'surexpose'] },
					score: { type: 'integer', minimum: 1, maximum: 10 },
					sujet_x: { type: 'number', minimum: 0, maximum: 1 },
					sujet_y: { type: 'number', minimum: 0, maximum: 1 }
				},
				required: ['t', 'description', 'cadre', 'mouvement', 'mise_en_place', 'qualite', 'score', 'sujet_x', 'sujet_y']
			}
		}
	},
	required: ['resume', 'moments']
};

const SCHEMA_FICHE = {
	...SCHEMA_VISION,
	properties: {
		...SCHEMA_VISION.properties,
		fiche: {
			type: 'object',
			properties: {
				type: { type: 'string', enum: ['parole', 'ambiance', 'ratee', 'exclu'] },
				qui_parle: { type: 'string' },
				resume: { type: 'string' },
				raison: { type: 'string' },
				debut_utile: { type: 'number' },
				fin_utile: { type: 'number' },
				note: { type: 'integer', minimum: 1, maximum: 10 }
			},
			required: ['type', 'qui_parle', 'resume', 'raison', 'debut_utile', 'fin_utile', 'note']
		}
	},
	required: [...SCHEMA_VISION.required, 'fiche']
};

/** Longue prise : en plus de la fiche, tous les bons moments de la tranche regardée. */
const SCHEMA_TRANCHE = {
	...SCHEMA_FICHE,
	properties: {
		...SCHEMA_FICHE.properties,
		extraits: {
			type: 'array',
			items: {
				type: 'object',
				properties: { type: { type: 'string', enum: ['parole', 'ambiance'] }, debut: { type: 'number' }, fin: { type: 'number' }, sujet: { type: 'string' }, note: { type: 'integer', minimum: 1, maximum: 10 } },
				required: ['type', 'debut', 'fin', 'sujet', 'note']
			}
		}
	},
	required: [...SCHEMA_FICHE.required, 'extraits']
};

const SYSTEME_VISION = `Tu es l'assistant d'un monteur vidéo. Tu regardes des planches d'images rapprochées extraites d'un rush (9 images par planche, de gauche à droite puis de haut en bas ; le temps en secondes est écrit en haut à gauche de chaque image). Les images se suivent de près (une par seconde, jusqu'à une toutes les 4 secondes dans une longue vidéo) : regarde-les comme un petit film, pas une par une. Suis l'enchaînement pour juger ce qu'un monteur voit vraiment : le GESTE en cours (début/milieu/fin d'un mouvement), le REGARD (vers la caméra ? ailleurs ?), si la personne est PRÊTE ou non (elle s'installe, attend, rit d'une erreur, regarde hors champ), les instants FLOUS ou TREMBLÉS passagers, et le MEILLEUR moment du plan (le plus net, le plus expressif). Note pour chaque image : ce qu'on voit, où, l'action, la grosseur du plan, le mouvement de caméra, la qualité, la mise en place, et un score. Sois exigeant : 8-10 seulement pour un moment vraiment beau, émouvant, drôle ou essentiel ; 1-3 pour un moment raté, flou, ou de mise en place. Réponds uniquement en JSON, en français.`;

/** Images clés + mesures d'un rush : depuis les planches envoyées par l'appareil, ou depuis la vidéo. */
async function imagesEtMesures(r: RushServeur, dossier: string, duree: number) {
	const dossierImages = join(dossier, `${r.id}-images`);
	await mkdir(dossierImages, { recursive: true });
	if (r.planches?.length && r.metadonnees?.cles?.length) {
		const fichiers: string[] = [];
		for (const [i, url] of r.planches.entries()) {
			const f = join(dossierImages, `planche${i + 1}.jpg`);
			await telecharger(url, f);
			fichiers.push(f);
		}
		return { fichiers, instants: r.metadonnees.cles, dossierImages, mesures: { plans: r.metadonnees.plans ?? [], silences: [] as [number, number][], mesures: r.metadonnees.mesures ?? [] }, video: null as string | null };
	}
	const video = join(dossier, `${r.id}.mp4`);
	await telecharger(r.proxy ?? r.travail!, video);
	const mesures = await analyserVideo(video, dossier);
	const instants = instantsCles(duree, mesures.plans ?? [], nombreImages(duree));
	const fichiers = abonnementClaude() ? await planches(video, dossierImages, instants) : [];
	return { fichiers, instants, dossierImages, mesures, video };
}

interface Preparation {
	r: RushServeur;
	ancienne?: AnalyseRush;
	duree: number;
	im: Awaited<ReturnType<typeof imagesEtMesures>>;
	wav: string | null;
}

/** Étape 1 : images clés, mesures, son (pour la transcription et l'écoute). */
async function preparerRush(r: RushServeur, dossier: string, ancienne?: AnalyseRush): Promise<Preparation> {
	const duree = r.metadonnees?.duree ?? ancienne?.duree ?? 0;
	const im = await imagesEtMesures(r, dossier, duree);
	let wav: string | null = null;
	const aEcouter = !ancienne || ancienne.version < VERSION_ANALYSE || !ancienne.phrases.length || !ancienne.voix;
	if (aEcouter && r.metadonnees?.son !== false) {
		const wavF = join(dossier, `${r.id}.wav`);
		const source = im.video ?? (r.audio ? join(dossier, `${r.id}-son.m4a`) : null);
		if (source && !im.video && r.audio) await telecharger(r.audio, source);
		if (source && (await extraireAudio(source, wavF))) wav = wavF;
	}
	return { r, ancienne, duree, im, wav };
}

type Modele = 'haiku' | 'sonnet' | 'opus';
interface Regard {
	moments: Moment[];
	resume: string;
	fiche: FicheRush;
	extraits: Partial<Extrait>[];
}

const tranchesDe = (p: Preparation): Fenetre[] => (estLongue(p.duree) ? fenetres(p.im.instants, p.im.fichiers.length, p.duree) : [{ debut: 0, fin: p.duree, planches: p.im.fichiers.map((_, i) => i) }]);

/** Étape 3 : Claude regarde les images, lit la parole et rédige la fiche (une longue vidéo : tranche par tranche). */
async function regarder(p: Preparation, a: AnalyseRush, f: Fenetre, modeles: Modele[]): Promise<Regard | null> {
	const { r, im, duree } = p;
	if (!abonnementClaude() || !im.fichiers.length) return null;
	const lieu = r.metadonnees?.gps ? await nomDuLieu(r.metadonnees.gps) : '';
	const regles = typeParRegles(a, r.metadonnees?.son !== false);
	const bouche = boucheParle(a);
	const longue = estLongue(duree);
	const dedans = (x: number, y: number) => y > f.debut - 15 && x < f.fin + 15; // un peu avant et après : pas de phrase coupée
	const voix = voixDe(a).filter(([x, y]) => dedans(x, y));
	const phrases = a.phrases.filter((ph) => dedans(ph.debut, ph.fin));
	const instants = f.planches.flatMap((i) => im.instants.slice(i * 9, i * 9 + 9));
	const ecoute = [
		r.metadonnees?.son === false ? 'Cette vidéo n’a PAS de son.' : '',
		voix.length ? `Voix humaine entendue (détecteur de voix) : ${voix.map(([x, y]) => `${x.toFixed(1)}–${y.toFixed(1)} s`).join(', ')} (total ${voix.reduce((s, [x, y]) => s + y - x, 0).toFixed(1)} s).` : 'Aucune voix humaine entendue (seulement du bruit, des sons d’ambiance ou du silence).',
		a.visage === null ? '' : `Visage visible sur ${Math.round(a.visage * 100)} % des images.`,
		bouche === null ? '' : `Mouvement de la bouche de la personne filmée pendant la voix : ${Math.round(bouche * 100)} % (0 = immobile, 100 = parle clairement ; au-dessus de 35 % c’est elle qui parle).`,
		phrases.length ? `Parole transcrite :\n${phrases.map((ph) => `[${ph.debut.toFixed(1)}–${ph.fin.toFixed(1)}] ${ph.texte}`).join('\n')}` : 'Aucune parole transcrite.',
		`Avis des règles automatiques : ${regles.type} — ${regles.raison}`
	]
		.filter(Boolean)
		.join('\n');
	try {
		const d = await claudeJsonRepli<{ resume: string; lieu_general?: string; moments: Moment[]; fiche: Omit<FicheRush, 'source'>; extraits?: Partial<Extrait>[] }>({
			modeles,
			systeme: 'Tu es l’assistant d’un monteur vidéo. Tu réponds uniquement en JSON, en français.',
			prompt: `${SKILL_DERUSHAGE}\n\n${SYSTEME_VISION}\n\n## Rush « ${r.nom} », durée ${duree.toFixed(1)} s${lieu ? `, filmé près de ${lieu}` : ''}${longue ? `\nCette vidéo est longue : tu en regardes la partie de ${f.debut.toFixed(0)} à ${f.fin.toFixed(0)} s.` : ''}
Temps des images, dans l'ordre : ${instants.map((t) => t.toFixed(1)).join(', ')}.

## Ce que l'on entend
${ecoute}

## Ta tâche
1. Pour CHAQUE image : un moment (t, description courte et concrète, lieu si reconnaissable, action, cadre, mouvement, mise_en_place, qualité, score de 1 à 10, position du sujet).
2. La FICHE de ce rush, comme un monteur pendant le dérushage : type (parole / ambiance / ratee / exclu), qui_parle, resume (ce qu'il explique ou ce qu'on voit), raison (en mots simples pour Nicolas : pourquoi ce classement), debut_utile et fin_utile (en secondes : sans la mise en place ni la fin), note de 1 à 10.${
				longue
					? `
3. Les EXTRAITS : dans une longue prise (vlog, caméra qui tourne), on garde PLUSIEURS moments. Donne TOUS ceux qui valent la peine d'être montés entre ${f.debut.toFixed(0)} et ${f.fin.toFixed(0)} s, avec leurs temps en secondes dans la vidéo :
   - parole : une idée complète, du premier au dernier mot (en général 5 à 60 s ; deux idées = deux extraits) ; pas les répétitions, les « on recommence », les temps morts ni ce qui n'intéresse personne ;
   - ambiance : 3 à 12 s vraiment belles, drôles ou utiles à l'histoire (un lieu, un geste, un détail), sans parole ;
   sujet = ce qui s'y passe en quelques mots, note de 1 à 10 (8 et plus = moment fort). Aucun bon moment : liste vide. Dans la fiche, debut_utile et fin_utile = les bornes de cette partie.`
					: ''
			}`,
			schema: longue ? SCHEMA_TRANCHE : SCHEMA_FICHE,
			images: { dossier: im.dossierImages, fichiers: f.planches.map((i) => im.fichiers[i]) },
			delaiMs: 8 * 60 * 1000
		});
		const fiche = d.fiche ?? ({} as Partial<FicheRush>);
		return {
			moments: (d.moments ?? []).map((m) => ({ ...m, lieu: m.lieu || d.lieu_general || lieu || '', action: m.action ?? '' })),
			resume: d.resume ?? '',
			fiche: FicheRush.parse({ ...fiche, extraits: [], debut_utile: Math.max(0, Number(fiche.debut_utile) || 0), fin_utile: Number(fiche.fin_utile) > 0 ? Number(fiche.fin_utile) : -1, source: 'claude' }),
			extraits: d.extraits ?? []
		};
	} catch (e) {
		console.log('fiche indisponible pour un rush :', (e as Error).message.slice(0, 200));
		return null;
	}
}

/** Rassemble les regards d'une vidéo (une seule tranche pour une vidéo courte). */
function assembler(regards: (Regard | null)[], a: AnalyseRush): AnalyseRush | null {
	const l = regards.filter((r): r is Regard => r !== null);
	if (!l.length) return null;
	const moments = l.flatMap((r) => r.moments).sort((x, y) => x.t - y.t);
	const base = { ...a, moments: moments.length ? moments : a.moments, resume: l.map((r) => r.resume).filter(Boolean).join(' ').slice(0, 1500) || a.resume, vision: true };
	if (!estLongue(a.duree)) return { ...base, fiche: l[0].fiche };
	return { ...base, fiche: fusionnerFiches(l, nettoyerExtraits(l.flatMap((r) => r.extraits), a, a.duree)) };
}

/**
 * Relecture de la transcription par Claude : noms propres (d'après le brief), mots mal entendus,
 * accents, ponctuation. Il ne touche jamais aux temps, et une reformulation est refusée.
 */
async function relire(infos: Infos, analyses: AnalyseRush[]): Promise<void> {
	const brief = Brief.safeParse(infos.demande.brief ?? {});
	const contexte = [infos.projet.nom, brief.success ? brief.data.titre : '', brief.success ? brief.data.texte : ''].filter(Boolean).join('\n');
	const lignes = analyses.flatMap((a, r) => a.phrases.map((p, i) => ({ cle: `${r}.${i}`, a, i, texte: p.texte })));
	let nb = 0;
	await enParallele(lotsDePhrases(lignes), A_LA_FOIS, async (lot) => {
		try {
			const r = await claudeJsonRepli<{ corrections: { n: string; texte: string }[] }>({
				modeles: ['opus', 'sonnet'],
				systeme: 'Tu es correcteur de sous-titres. Tu réponds uniquement en JSON.',
				prompt: `Voici la transcription automatique de vidéos, phrase par phrase (numéro puis texte). Corrige UNIQUEMENT :
- les mots mal entendus, quand le contexte rend le bon mot évident (noms de lieux, de marques, de personnes, mots voisins à l'oreille) ;
- l'orthographe, les accords, les accents, les majuscules et la ponctuation.
Ne reformule jamais, ne résume pas, ne complète pas, garde le langage parlé (« j'sais pas », « du coup »), la langue d'origine et les répétitions. Dans le doute, ne change rien.
Renvoie seulement les phrases à changer, avec leur numéro et leur texte complet corrigé.

## De quoi parlent ces vidéos
${contexte || '(inconnu)'}

## Transcription
${lot.map((l) => `${l.cle} ${l.texte}`).join('\n')}`,
				schema: { type: 'object', properties: { corrections: { type: 'array', items: { type: 'object', properties: { n: { type: 'string' }, texte: { type: 'string' } }, required: ['n', 'texte'] } } }, required: ['corrections'] }
			});
			const parCle = new Map(lot.map((l) => [l.cle, l]));
			for (const c of r.corrections ?? []) {
				const l = parCle.get(String(c.n).trim());
				if (!l) continue;
				const corrigee = corrigerPhrase(l.a.phrases[l.i], String(c.texte ?? ''));
				if (corrigee !== l.a.phrases[l.i]) nb++;
				l.a.phrases[l.i] = corrigee;
			}
			for (const l of lot) l.a.relu = true;
		} catch (e) {
			console.log('relecture impossible pour un lot :', (e as Error).message.slice(0, 160));
		}
	});
	console.log(`relecture : ${nb} phrase(s) corrigée(s) sur ${lignes.length}`);
}

const enregistrer = (a: AnalyseRush) =>
	api(`/rushes/${a.rush_id}/analyse`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(a) }).catch((e) => console.log('analyse non enregistrée :', (e as Error).message));

async function analyserTout(infos: Infos): Promise<Record<string, AnalyseRush>> {
	const analyses: Record<string, AnalyseRush> = {};
	const aFaire: { r: RushServeur; ancienne?: AnalyseRush }[] = [];
	for (const r of infos.rushes) {
		// Les photos (images fixes) ne sont jamais analysées comme des vidéos.
		if (r.metadonnees?.photo === true) continue;
		let ancienne: AnalyseRush | undefined;
		if (r.analyse) {
			try {
				ancienne = AnalyseRush.parse(await lireJson(r.analyse));
				// À jour (ou rien de plus à gagner sans l'abonnement) : on garde. Une demande au chat ne
				// refait jamais l'analyse : la réponse doit arriver vite.
				if (infos.generation.type === 'chat' || (ancienne.version >= VERSION_ANALYSE && ancienne.voix && (ancienne.fiche?.source === 'claude' || !abonnementClaude()))) {
					analyses[r.id] = ancienne;
					continue;
				}
			} catch {
				ancienne = undefined;
			}
		}
		if (r.proxy || r.travail || r.planches?.length || r.audio) aFaire.push({ r, ancienne });
		else if (ancienne) analyses[r.id] = ancienne;
	}
	if (!aFaire.length) return analyses;
	await mkdir(DOSSIER, { recursive: true });

	// 1) Images, mesures et son de chaque rush
	const preps: Preparation[] = [];
	for (const [i, { r, ancienne }] of aFaire.entries()) {
		await etat({ statut: 'en_cours', etape: `préparation des vidéos (${i + 1}/${aFaire.length})`, progression: 0.03 + (0.2 * i) / aFaire.length });
		try {
			preps.push(await preparerRush(r, DOSSIER, ancienne));
		} catch (e) {
			console.log('préparation impossible pour un rush :', (e as Error).message.slice(0, 200));
			if (ancienne) analyses[r.id] = ancienne;
		}
	}

	// 2) Écoute : transcription (Whisper) + voix humaine (Silero) + bouche (MediaPipe), tout d'un coup
	const avecSon = preps.filter((p) => p.wav);
	const transcriptions: Record<string, { langue: string | null; phrases: AnalyseRush['phrases']; activite?: [number, number][] }> = {};
	const ecoutes: Record<string, { voix: [number, number][]; visage: number | null; bouche: [number, number, number][]; bouche_silence: number | null }> = {};
	if (avecSon.length) {
		await etat({ etape: `écoute de la parole (${avecSon.length} vidéo${avecSon.length > 1 ? 's' : ''})`, progression: 0.25 });
		const sortieT = join(DOSSIER, 'transcriptions.json');
		const sortieV = join(DOSSIER, 'voix.json');
		try {
			await lancer('python3', ['traitement/transcrire.py', sortieT, ...avecSon.map((p) => p.wav!)], { surLigne: (l) => l.startsWith('transcription') && console.log(l), delaiMs: 4 * 3600 * 1000 });
			Object.assign(transcriptions, JSON.parse(await readFile(sortieT, 'utf8')));
			console.log(`transcription : ${Object.values(transcriptions).map((x) => `${x.phrases.length} phrase(s)`).join(', ')}`);
		} catch (e) {
			console.log('transcription impossible :', (e as Error).message.slice(0, 300));
		}
		await etat({ etape: 'qui parle ? (voix et visages)', progression: 0.35 });
		try {
			await lancer('python3', ['traitement/voix.py', sortieV, ...avecSon.map((p) => (p.im.video ? `${p.wav}::${p.im.video}` : p.wav!))], { surLigne: (l) => l.startsWith('écoute') && console.log(l), delaiMs: 3 * 3600 * 1000 });
			Object.assign(ecoutes, JSON.parse(await readFile(sortieV, 'utf8')));
		} catch (e) {
			console.log('écoute impossible :', (e as Error).message.slice(0, 300));
		}
	}

	// 3) Une analyse par rush, relue, et enregistrée tout de suite : si le travail s'arrête, l'écoute
	//    (la partie la plus longue) n'est pas à refaire.
	const enCours = preps.map((p) => {
		const { r, ancienne } = p;
		const cle = p.wav ? p.wav.split('/').pop()! : '';
		const t = transcriptions[cle];
		const v = ecoutes[cle];
		const phrases = t ? t.phrases : (ancienne?.phrases ?? []);
		const aJour = ancienne?.version === VERSION_ANALYSE;
		return AnalyseRush.parse({
			rush_id: r.id,
			// Écoute impossible aujourd'hui : on garde le travail d'avant, à refaire la prochaine fois.
			version: p.wav && !t ? Math.min(VERSION_ANALYSE - 1, ancienne?.version ?? 1) : VERSION_ANALYSE,
			duree: p.duree,
			langue: t ? t.langue : (ancienne?.langue ?? null),
			phrases,
			relu: t ? false : (ancienne?.relu ?? false),
			activite: t?.activite ?? ancienne?.activite ?? [],
			...p.im.mesures,
			moments: ancienne?.moments ?? [],
			resume: ancienne?.resume ?? '',
			vision: Boolean(ancienne?.vision),
			voix: v ? v.voix : r.metadonnees?.son === false ? [] : (ancienne?.voix ?? null),
			visage: v?.visage ?? ancienne?.visage ?? null,
			bouche: v?.bouche ?? ancienne?.bouche ?? [],
			bouche_silence: v?.bouche_silence ?? ancienne?.bouche_silence ?? null,
			fiche: aJour ? (ancienne?.fiche ?? null) : null
		});
	});
	const aRelire = enCours.filter((a) => !a.relu && a.phrases.length);
	if (aRelire.length && abonnementClaude()) {
		await etat({ etape: 'l’IA relit les sous-titres', progression: 0.38 });
		await relire(infos, aRelire);
	}
	for (const a of enCours) {
		a.hesitations = hesitationsDe(a.phrases);
		await enregistrer(a);
	}

	// 4) Fiche de dérushage par Claude (il regarde les images ET lit ce que l'on entend)
	const lieux = preps.map((p) => p.r.metadonnees?.gps).filter((g) => g !== null && g !== undefined);
	for (const g of lieux) await nomDuLieu(g); // l'un après l'autre : règle d'usage d'OpenStreetMap
	const regards = preps.map((p, i) => ({ p, a: enCours[i], tranches: enCours[i].fiche?.source === 'claude' ? [] : tranchesDe(p) }));
	const travaux = regards.flatMap((x, i) => x.tranches.map((f) => ({ i, f })));
	// Opus regarde le mieux ; au-delà de 40 demandes, Sonnet prend les images pour ne pas vider l'abonnement
	// avant l'étape la plus importante (choisir et monter).
	const modeles: Modele[] = travaux.length <= 40 ? ['opus', 'sonnet', 'haiku'] : ['sonnet', 'opus', 'haiku'];
	const reponses: (Regard | null)[][] = regards.map(() => []);
	const restantes = regards.map((x) => x.tranches.length);
	let faites = 0;
	const terminer = async (i: number) => {
		const { p, a } = regards[i];
		let fini = a;
		if (a.fiche?.source !== 'claude') {
			const vu = assembler(reponses[i], a);
			const reg = typeParRegles(a, p.r.metadonnees?.son !== false);
			fini = vu ?? { ...a, fiche: FicheRush.parse({ type: reg.type, qui_parle: reg.qui_parle, raison: reg.raison, source: 'regles' }) };
		}
		if (!fini.moments.length && p.r.metadonnees?.gps) {
			const lieu = await nomDuLieu(p.r.metadonnees.gps);
			if (lieu) fini.moments = [{ t: p.duree / 2, description: '', lieu, action: '', qualite: 'ok', score: 5, sujet_x: 0.5, sujet_y: 0.5, cadre: '', mouvement: '', mise_en_place: false }];
		}
		await enregistrer(fini);
		analyses[p.r.id] = fini;
	};
	for (const [i, n] of restantes.entries()) if (!n) await terminer(i);
	await enParallele(travaux, A_LA_FOIS, async ({ i, f }) => {
		const { p, a } = regards[i];
		const k = regards[i].tranches.indexOf(f);
		reponses[i][k] = await regarder(p, a, f, modeles);
		await etat({ etape: `l’IA regarde les vidéos (${++faites}/${travaux.length})`, progression: 0.4 + (0.4 * faites) / travaux.length });
		if (--restantes[i] === 0) await terminer(i);
	});
	await rm(DOSSIER, { recursive: true, force: true });
	return analyses;
}

// ------------------------------------------------------------------ plan de montage par Claude

function decrireRushes(rushes: InfoRush[], analyses: Record<string, AnalyseRush>, maxCar = 90000): string {
	const parRush = Math.floor(maxCar / Math.max(1, rushes.length));
	return trierRushes(rushes)
		.map((r, i) => {
			const a = analyses[r.id];
			const lignes = [`### R${i + 1} (id ${r.id}) — « ${r.nom} » — ${r.duree.toFixed(1)} s${r.son ? '' : ' — sans son'}`];
			if (a?.resume) lignes.push(`Résumé : ${a.resume}`);
			if (a?.moments.length) lignes.push('Images : ' + a.moments.map((m) => `[${m.t.toFixed(1)}s] ${m.description}${m.cadre ? ` — plan ${m.cadre}` : ''} — ${m.qualite}, ${m.score}/10`).join(' | '));
			if (a?.phrases.length) lignes.push('Parole : ' + a.phrases.map((p) => `[${p.debut.toFixed(2)}–${p.fin.toFixed(2)}] ${p.texte}`).join(' '));
			return lignes.join('\n').slice(0, parRush);
		})
		.join('\n\n');
}

/** Un long film est monté chapitre par chapitre (une seule demande donnerait un montage bâclé sur la fin). */
async function planParClaude(infos: Infos, rushes: InfoRush[], analyses: Record<string, AnalyseRush>, brief: Brief): Promise<PlanIA | null> {
	if (!abonnementClaude()) return null;
	const candidats = derusher(rushes, analyses, brief);
	const chapitres = decouperChapitres(candidats, Math.min(brief.duree_cible, candidats.reduce((s, c) => s + (c.alerte ? 0 : c.duree), 0)));
	if (chapitres.length < 2) return planDe(infos, rushes, analyses, brief);
	console.log(`long film : ${chapitres.length} chapitres`);
	let faits = 0;
	const plans = await enParallele(chapitres, 2, async (c, i) => {
		const partie: Partie = { ...c, numero: i + 1, total: chapitres.length };
		const p = await planDe(infos, rushes, analyses, brief, partie);
		await etat({ etape: `l’IA monte les chapitres (${++faits}/${chapitres.length})`, progression: 0.75 + (0.15 * faits) / chapitres.length });
		if (p) return p;
		// Un chapitre sans réponse n'est pas perdu : il est monté par les règles.
		const secours = planAutomatique(c.candidats, c.cible, brief.garder_parole);
		return { passages: secours.map((x) => ({ rush_id: x.rush_id, entree: x.entree, sortie: x.sortie, son: x.candidat.ambiance ? 'muet' : x.choix.son })), auto: true } as PlanIA & { auto?: boolean };
	});
	const parIA = plans.filter((p) => !(p as { auto?: boolean }).auto);
	if (!parIA.length) return null;
	return {
		titre: parIA[0].titre,
		look: parIA[0].look,
		musique_id: parIA.map((p) => p.musique_id).find(Boolean),
		resume: `Film en ${chapitres.length} chapitres. ${parIA.map((p) => p.resume).filter(Boolean).slice(0, 3).join(' ')}`.trim(),
		mots_cles: [...new Set(parIA.flatMap((p) => p.mots_cles ?? []))].slice(0, 40),
		passages: plans.flatMap((p) => p.passages)
	};
}

async function planDe(infos: Infos, rushes: InfoRush[], analyses: Record<string, AnalyseRush>, brief: Brief, partie?: Partie): Promise<PlanIA | null> {
	const d = demandePlan(infos.projet.nom, infos.musiques, rushes, analyses, brief, infos.images, partie);
	if (!d) return null;
	const { candidats, cible, mini, maxi, prompt } = d;

	type Reponse = PlanIA & { reflexion?: string; duree_totale?: number; passages: never[]; choix?: never };
	let messages = prompt;
	for (let essai = 1; essai <= 3; essai++) {
		try {
			// Plusieurs tentatives (formats, modèles) : le filtre de sécurité de Claude bloque parfois une demande normale.
			const r = await obtenirPlan(messages);
			let choisis = passagesDepuisChoix(r.passages ?? [], candidats);
			const duree = dureePassages(choisis);
			console.log(`plan du monteur (essai ${essai}) : ${choisis.length} passages, ${Math.round(duree)} s pour ${Math.round(cible)} s visées`);
			if ((duree < mini || duree > maxi) && essai < 3) {
				messages = `${prompt}\n\n## Correction demandée\nTa proposition précédente faisait ${Math.round(duree)} s (${choisis.length} passages : ${choisis.map((c) => c.candidat.id).join(', ')}). Elle doit faire entre ${mini} et ${maxi} s. ${duree < mini ? 'Ajoute des passages pertinents' : 'Retire les passages les moins utiles'} et renvoie le montage complet corrigé.`;
				continue;
			}
			choisis = ajusterDuree(choisis, candidats, cible, brief.garder_parole);
			return {
				titre: r.titre,
				resume: r.resume,
				look: (LOOKS as readonly string[]).includes(r.look ?? '') ? (r.look as never) : undefined,
				musique_id: infos.musiques.some((m) => m.id === r.musique_id) ? r.musique_id : undefined,
				mots_cles: (r.mots_cles ?? []).map((m) => String(m).trim()).filter((m) => m && m.length <= 40).slice(0, 30),
				passages: choisis.map((p) => ({
					rush_id: p.rush_id,
					entree: p.entree,
					sortie: p.sortie,
					role: p.choix.role,
					// Le son suit le tri : parole gardée, ambiance coupée (musique).
					son: p.candidat.type === 'parole' ? 'normal' : p.candidat.ambiance ? 'muet' : p.choix.son,
					accents: p.candidat.type === 'parole' ? (p.choix.accents ?? []).map(Number).filter((x) => x > 0) : [],
					// Valeurs nettoyées : un mot inconnu ne doit jamais faire jeter tout le montage.
					transition: (TRANSITIONS as readonly string[]).includes(p.choix.transition ?? '') ? (p.choix.transition as never) : undefined,
					effet: (EFFETS as readonly string[]).includes(p.choix.effet ?? '') ? (p.choix.effet as never) : undefined,
					texte: p.choix.texte ? String(p.choix.texte).slice(0, 120) : undefined,
					style_texte: (STYLES_TEXTE as readonly string[]).includes(p.choix.style_texte ?? '') ? (p.choix.style_texte as never) : undefined,
					logos: (p.choix.logos ?? []).filter((l) => infos.images.some((im) => im.id === l.image_id)),
					broll: p.broll,
					raison: p.choix.raison
				}))
			};
		} catch (e) {
			console.log('plan IA indisponible :', (e as Error).message.slice(0, 300));
			return null;
		}
	}
	return null;
}

// ------------------------------------------------------------------ chat et traduction

function montageCompact(m: Montage) {
	return { ...m, sous_titres: { ...m.sous_titres, pistes: Object.fromEntries(Object.entries(m.sous_titres.pistes).map(([k, v]) => [k, `(${v.length} lignes, recalculées automatiquement)`])) }, parole: '(recalculé)', beats: '(recalculé)' };
}

async function modifierParChat(infos: Infos, analyses: Record<string, AnalyseRush>, rushes: InfoRush[]): Promise<{ montage: Montage; resume: string }> {
	const avant = Montage.parse(infos.montage ?? {});
	const demande = (infos.demande.demande ?? '').trim();
	if (!demande) throw new MessageFr('Écris ce que tu veux changer.');
	const systeme = `${SYSTEME_COURT} Nicolas te demande une modification de son montage. Le montage est un JSON (clips = piste principale dans l'ordre, entree/sortie en secondes dans le rush ; superpositions, textes, musiques, sons, images, encarts posés dessus avec « debut » en secondes dans le film ; look, sous_titres.style/actif/langue). Applique la demande, et seulement elle.`;
	const prompt = `## Ton manuel de travail\n${MANUEL_MONTEUR}\n\n## Demande\n${demande}\n\n## Montage actuel (durée ${dureeMontage(avant).toFixed(1)} s)\n${JSON.stringify(montageCompact(avant))}\n\n## Début de chaque plan dans le film (s)\n${placer(avant.clips).map((p) => `${p.clip.id}:${p.debut.toFixed(1)}`).join(' ')}\n\n## Ce qui est dit (sous-titres, temps dans le film)\n${(avant.sous_titres.pistes[avant.sous_titres.langue_origine] ?? []).map((l) => `[${l.debut.toFixed(1)}] ${l.texte}`).join(' ').slice(0, 60000)}\n\n## Musiques disponibles\n${infos.musiques.map((m) => `- ${m.id} : ${m.nom} (énergie ${m.energie ?? '?'}, ${m.ambiances.join(', ')})`).join('\n') || '(aucune)'}\n\n## Rushes\n${decrireRushes(rushes, analyses, 90000)}

## Format de ta réponse
Renvoie SEULEMENT ce qui change, sous forme de liste « modifications », et une explication courte en français de ce que tu as changé :
- {"action":"modifier","liste":"clips","ids":["c1"],"champs":{"sortie":4.2}} : change seulement ces champs (ids ["*"] = tous) ;
- {"action":"supprimer","liste":"textes","ids":["t1"]} ;
- {"action":"ajouter","liste":"clips","apres":"c3","champs":{"rush_id":"…","entree":2,"sortie":5}} : juste après « c3 » (apres vide = au début) ;
- {"action":"deplacer","liste":"clips","ids":["c5"],"apres":"c1"} ;
- {"action":"reglage","champs":{"format":"9:16"}} : titre, format, fps, look, sous_titres (style, actif, langue).
Listes : ${LISTES.join(', ')}. Pour raccourcir, retire ou raccourcis des plans sans couper une phrase.`;
	const schema = {
		type: 'object',
		properties: {
			explication: { type: 'string' },
			modifications: {
				type: 'array',
				items: { type: 'object', properties: { action: { type: 'string', enum: ['modifier', 'supprimer', 'ajouter', 'deplacer', 'reglage'] }, liste: { type: 'string' }, ids: { type: 'array', items: { type: 'string' } }, apres: { type: 'string' }, champs: { type: 'object' } }, required: ['action'] }
			}
		},
		required: ['explication', 'modifications']
	};
	let derniere = '';
	let compteur = 0;
	for (let essai = 1; essai <= 2; essai++) {
		const r = await claudeJsonRepli<{ explication: string; modifications: Modif[] }>({
			modeles: ['opus', 'sonnet'],
			systeme,
			prompt: essai === 1 ? prompt : `${prompt}\n\n## Ta réponse précédente était invalide\n${derniere}\nCorrige et renvoie toutes les modifications.`,
			schema
		});
		const { montage: brut, erreurs } = appliquerModifs(avant, r.modifications ?? [], () => `x${Date.now().toString(36)}${(++compteur).toString(36)}`);
		const v = valider(brut);
		if (v.ok && !erreurs.length) {
			const plansChanges = JSON.stringify(v.montage.clips) !== JSON.stringify(avant.clips);
			const fini = plansChanges ? rafraichirParole(v.montage, analyses, true) : { ...v.montage, parole: avant.parole };
			return { montage: Montage.parse(gardeFous(fini, analyses, new Set(rushes.filter((x) => x.son).map((x) => x.id)), new Set(rushes.filter((x) => x.type === 'ambiance').map((x) => x.id)))), resume: r.explication };
		}
		derniere = [...erreurs, ...(v.ok ? [] : v.erreurs)].slice(0, 10).join(' ; ');
	}
	throw new MessageFr('L’IA n’a pas réussi à appliquer cette modification. Reformule ta demande plus simplement.');
}

const NOMS_LANGUES: Record<string, string> = { fr: 'français', en: 'anglais', nl: 'néerlandais', es: 'espagnol', de: 'allemand', it: 'italien', pt: 'portugais', ja: 'japonais' };

async function traduire(infos: Infos): Promise<{ montage: Montage; resume: string }> {
	let montage = Montage.parse(infos.montage ?? {});
	const langues = (infos.demande.langues ?? []).filter((l) => /^[a-z]{2}$/.test(l)).slice(0, 6);
	if (!langues.length) throw new MessageFr('Choisis au moins une langue.');
	const origine = montage.sous_titres.langue_origine;
	const lignes = montage.sous_titres.pistes[origine] ?? [];
	const schema = { type: 'object', properties: { lignes: { type: 'array', items: { type: 'string' } }, textes: { type: 'array', items: { type: 'string' } } }, required: ['lignes', 'textes'] };
	for (const langue of langues) {
		if (langue === origine) continue;
		const nouvelles: string[] = [];
		const textesTraduits: string[] = [];
		for (let i = 0; i < Math.max(lignes.length, 1); i += 120) {
			const lot = lignes.slice(i, i + 120);
			if (lignes.length > 120) await etat({ etape: `traduction en ${NOMS_LANGUES[langue] ?? langue} (${Math.round((100 * i) / lignes.length)} %)`, progression: 0.6 });
			const textes = i === 0 ? montage.textes.map((t) => t.texte) : [];
			if (!lot.length && !textes.length) break;
			const r = await claudeJsonRepli<{ lignes: string[]; textes: string[] }>({
				modeles: ['opus', 'sonnet', 'haiku'],
				systeme: `Tu traduis des sous-titres et des textes de vidéo vers le ${NOMS_LANGUES[langue] ?? langue}. Style naturel et court, comme de vrais sous-titres. Une phrase est souvent répartie sur plusieurs lignes : lis « avant » et « apres » pour comprendre, et répartis la traduction sur les mêmes lignes. Garde exactement le même nombre d'éléments et le même ordre pour « lignes » et « textes » ; ne traduis ni « avant » ni « apres ». Noms de lieux : forme habituelle dans la langue cible.`,
				prompt: JSON.stringify({ sujet: montage.titre, avant: lignes.slice(Math.max(0, i - 8), i).map((l) => l.texte), lignes: lot.map((l) => l.texte), apres: lignes.slice(i + 120, i + 124).map((l) => l.texte), textes }),
				schema
			});
			if (r.lignes.length !== lot.length) throw new MessageFr('La traduction est incomplète. Réessaie.');
			nouvelles.push(...r.lignes);
			if (i === 0) textesTraduits.push(...r.textes);
		}
		const piste = lignes.map((l, k) => ({ ...l, id: `${l.id}-${langue}`, texte: nouvelles[k] ?? l.texte, mots: [] }));
		montage = Montage.parse({
			...montage,
			sous_titres: { ...montage.sous_titres, pistes: { ...montage.sous_titres.pistes, [langue]: piste } },
			textes: montage.textes.map((t, k) => ({ ...t, traductions: { ...t.traductions, ...(textesTraduits[k] ? { [langue]: textesTraduits[k] } : {}) } }))
		});
	}
	return { montage, resume: `Traduction ajoutée : ${langues.map((l) => NOMS_LANGUES[l] ?? l).join(', ')}.` };
}

// ------------------------------------------------------------------ programme principal

function versInfoRush(r: RushServeur, a?: AnalyseRush): InfoRush {
	const son = r.metadonnees?.son !== false;
	return {
		type: typeFinal(a, r.tri, son),
		id: r.id,
		nom: r.nom,
		duree: r.metadonnees?.duree ?? a?.duree ?? 0,
		date: r.metadonnees?.date_prise ?? null,
		orientation: r.metadonnees?.orientation ?? 'paysage',
		son: r.metadonnees?.son !== false,
		photo: r.metadonnees?.photo === true
	};
}

/** Journal de l'essai : uniquement des chiffres et des types (le journal est public). */
async function essai(infos: Infos, rushes: InfoRush[], analyses: Record<string, AnalyseRush>) {
	const tries = trierRushes(rushes);
	for (const [i, r] of tries.entries()) {
		const a = analyses[r.id];
		const b = boucheParle(a);
		console.log(`R${i + 1} ${r.duree.toFixed(1)} s : ${r.type?.toUpperCase()} (${a?.fiche?.source ?? '?'}) — voix ${dureeVoix(a).toFixed(1)} s, ${a?.phrases.reduce((n, p) => n + p.mots.length, 0) ?? 0} mots, visage ${a?.visage === null || a?.visage === undefined ? '?' : Math.round(a.visage * 100) + ' %'}, bouche ${b === null ? '?' : Math.round(b * 100) + ' %'}, règles : ${typeParRegles(a, r.son).type}, note ${a?.fiche?.note ?? '?'} — ${a?.fiche?.choisie === false ? 'ÉCARTÉE' : 'gardée'}${a?.fiche?.scene ? ` scène ${a.fiche.scene}` : ''} [${a?.fiche?.debut_utile?.toFixed(2)}–${a?.fiche?.fin_utile?.toFixed(2)}]`);
	}
	const brief = Brief.parse(infos.demande.brief ?? {});
	const plan = await planParClaude(infos, rushes, analyses, brief);
	if (!plan) return console.log('pas de plan IA');
	const r = construireMontage({ rushes, analyses, brief, musiques: infos.musiques, titreProjet: infos.projet.nom, plan });
	const m = r.montage;
	const num = new Map(tries.map((x, i) => [x.id, `R${i + 1}`]));
	console.log(`montage : ${dureeMontage(m).toFixed(1)} s pour ${brief.duree_cible} s visées, ${m.clips.length} plans, ${m.superpositions.length} plans de coupe (${m.superpositions.filter((x) => x.style === 'carte').length} en carte), ${m.musiques.length} musique, ${(m.sous_titres.pistes[m.sous_titres.langue] ?? []).filter((l) => l.cle).length} lignes avec mot-clé, ${plan.mots_cles?.length ?? 0} mots-clés`);
	console.log('plans : ' + m.clips.map((c) => `${num.get(c.rush_id)}[${c.entree.toFixed(1)}-${c.sortie.toFixed(1)} vol ${c.volume}${c.accents.length ? ` +${c.accents.length}zoom` : ''}]`).join(' '));
	console.log('coupes : ' + m.superpositions.map((x) => `${num.get(x.rush_id)}@${x.debut.toFixed(1)}s ${x.style}`).join(' '));
	const h = await habiller(m, brief, join(DOSSIER, 'habillage'), analyses);
	console.log(`habillage :${h.resume || ' rien à ajouter'} — ${h.montage.images.filter((i) => i.auto).map((i) => `${i.video ? 'site' : 'logo'}@${i.debut.toFixed(1)}s`).join(' ')} ${h.montage.encarts.map((e) => `étapes@${e.debut.toFixed(1)}s(${e.etapes.length}, ${e.captures.length} images)`).join(' ')} — valide : ${valider(h.montage).ok}`);
}

async function principal() {
	const infos = await api<Infos>(`/generations/${GEN}`);
	const type = infos.generation.type;
	await etat({ statut: 'en_cours', etape: 'préparation', progression: 0.02, message: '' });
	if ((type === 'chat' || type === 'traduction') && !abonnementClaude()) {
		throw new MessageFr('Cette fonction a besoin de ton abonnement Claude : ajoute le secret CLAUDE_CODE_OAUTH_TOKEN dans GitHub (voir Réglages de l’app).');
	}
	const analyses = type === 'traduction' ? {} : await analyserTout(infos);
	if (type === 'analyse' || type === 'montage') {
		// Étapes 1 et 2 : choix des prises (toutes les vidéos comparées) et découpe au mot près.
		await etat({ etape: 'l’IA compare les prises et choisit les bonnes', progression: 0.82 });
		// Les longues prises ont déjà leurs bons moments : elles ne sont comparées à aucune autre.
		const videos = infos.rushes.filter((r) => r.metadonnees?.photo !== true && !(estLongue(analyses[r.id]?.duree ?? 0) && analyses[r.id]?.fiche?.extraits.length));
		const infosR = videos.map((r) => versInfoRush(r, analyses[r.id]));
		const fiches = await choisirPrises(
			videos.map((r) => ({ id: r.id, video: r.proxy ?? r.travail, planche: r.planches?.[0] ?? null, tri: r.tri ?? null, portrait: r.metadonnees?.orientation === 'portrait' })),
			infosR,
			analyses,
			Brief.parse(infos.demande.brief ?? {}),
			join(DOSSIER, 'prises'),
			console.log,
			(fait, total) => total > 1 && void etat({ etape: `l’IA compare les prises (${fait + 1}/${total})`, progression: 0.82 })
		);
		if (fiches)
			for (const [id, f] of Object.entries(fiches)) {
				if (!analyses[id]) continue;
				analyses[id] = { ...analyses[id], fiche: f };
				await api(`/rushes/${id}/analyse`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(analyses[id]) }).catch((e) => console.log('choix non enregistré :', (e as Error).message));
			}
	}
	const rushes = infos.rushes.map((r) => versInfoRush(r, analyses[r.id]));
	// Choix des passages et dérushage : uniquement les vidéos (les photos sont posées à part).
	const rushesVideo = rushes.filter((r) => !r.photo);
	if (ESSAI) return essai(infos, rushes, analyses);

	if (type === 'analyse') {
		// Seulement regarder et trier les vidéos : Nicolas vérifie le tri avant de lancer le montage.
		const gardee = (r: InfoRush) => analyses[r.id]?.fiche?.choisie !== false && r.type !== 'ratee' && r.type !== 'exclu';
		const n = (t: string) => rushes.filter((r) => r.type === t && gardee(r)).length;
		await etat({ statut: 'fini', etape: 'fini', progression: 1, message: `Tri terminé : ${n('parole')} prise(s) parlée(s) gardée(s), ${n('ambiance')} plan(s) d’ambiance, ${rushes.filter((r) => !gardee(r)).length} vidéo(s) écartée(s) (ratées ou doublons).` });
		return;
	}

	if (type === 'traduction') {
		await etat({ etape: 'traduction', progression: 0.6 });
		const r = await traduire(infos);
		await postJson(`/generations/${GEN}/resultat`, { montage: r.montage, resume: r.resume, source: 'traduction' });
		return;
	}
	if (type === 'chat') {
		await etat({ etape: 'l’IA modifie le montage', progression: 0.7 });
		const r = await modifierParChat(infos, analyses, rushes);
		await postJson(`/generations/${GEN}/resultat`, { montage: r.montage, resume: r.resume, source: 'chat' });
		return;
	}

	const brief = Brief.parse(infos.demande.brief ?? {});
	await etat({ etape: abonnementClaude() ? 'l’IA choisit les meilleurs passages' : 'choix des meilleurs passages', progression: 0.75 });
	const planIA = await planParClaude(infos, rushesVideo, analyses, brief);
	let plan = planIA;
	if (!plan) {
		// Sans IA : dérushage + bonnes prises seulement, dans l'ordre, jusqu'à la durée visée.
		const cands = derusher(rushesVideo, analyses, brief);
		const total = cands.filter((c) => !c.alerte).reduce((t, c) => t + c.duree, 0);
		const choisis = planAutomatique(cands, Math.min(brief.duree_cible, total), brief.garder_parole);
		if (choisis.length) plan = { passages: choisis.map((p) => ({ rush_id: p.rush_id, entree: p.entree, sortie: p.sortie, son: p.candidat.ambiance ? 'muet' : p.choix.son })) };
	}
	await etat({ etape: 'construction du montage', progression: 0.92 });
	let r: ReturnType<typeof construireMontage> | null = null;
	let planUtilise = plan;
	const entrees = { rushes, analyses, brief, musiques: infos.musiques, images: infos.images, titreProjet: infos.projet.nom };
	// Le travail de l'IA n'est jamais jeté pour un détail : on réessaie sans les effets, transitions,
	// textes et logos ; puis avec les seules prises choisies (jamais les ratées ni les doublons).
	const essais: (PlanIA | null)[] = plan ? [plan, { ...plan, passages: plan.passages.map((p) => ({ ...p, effet: undefined, transition: undefined, texte: undefined, style_texte: undefined, logos: [] })) }] : [];
	for (const p of essais) {
		try {
			const x = construireMontage({ ...entrees, plan: p ?? undefined });
			const v = valider(x.montage);
			if (!v.ok) throw new Error(v.erreurs.slice(0, 3).join(' ; '));
			r = x;
			break;
		} catch (e) {
			console.log('plan IA à corriger :', (e as Error).message.slice(0, 300));
		}
	}
	if (!r) {
		planUtilise = null;
		const cands = derusher(rushesVideo, analyses, brief);
		const total = cands.filter((c) => !c.alerte).reduce((t, c) => t + c.duree, 0);
		const choisis = planAutomatique(cands, Math.min(brief.duree_cible, total), brief.garder_parole);
		r = construireMontage({ ...entrees, plan: choisis.length ? { passages: choisis.map((p) => ({ rush_id: p.rush_id, entree: p.entree, sortie: p.sortie, son: p.candidat.ambiance ? 'muet' : p.choix.son })) } : undefined });
	}
	// Étape 6 : habillage automatique (logos, site filmé, étapes dans une app), décidé par Claude.
	if (abonnementClaude() && planUtilise) {
		await etat({ etape: 'l’IA ajoute logos et animations si utile', progression: 0.95 });
		try {
			const h = await habiller(r.montage, brief, join(DOSSIER, 'habillage'), analyses);
			const vh = valider(h.montage);
			if (vh.ok) r = { ...r, montage: vh.montage, resume: r.resume + h.resume };
			else console.log('habillage refusé :', vh.erreurs.slice(0, 2).join(' ; '));
		} catch (e) {
			console.log('habillage impossible :', (e as Error).message.slice(0, 200));
		}
	}
	let resume = r.resume;
	if (!planIA || !planUtilise) resume += abonnementClaude() ? ' (L’IA n’a pas répondu : montage fait automatiquement, sans IA.)' : ' (Montage automatique sans IA : branche ton abonnement Claude pour un montage plus intelligent.)';
	const v = valider(r.montage);
	if (!v.ok) throw new Error(`montage invalide : ${v.erreurs.join(' ; ')}`);
	await postJson(`/generations/${GEN}/resultat`, {
		montage: v.montage,
		resume,
		source: planIA && planUtilise ? 'ia' : 'auto',
		alternatives: r.alternatives.map((m) => ({ id: m.id, nom: m.nom }))
	});
}

principal()
	.then(() => console.log('Terminé.'))
	.catch(async (e) => {
		console.log('Échec :', (e as Error).message.slice(0, 500));
		if (!(e instanceof Definitif)) {
			const message = e instanceof MessageFr ? e.message : e instanceof ClaudeIndisponible ? 'L’IA (abonnement Claude) n’a pas répondu. Réessaie dans un moment : ta limite d’utilisation est peut-être atteinte.' : 'Le travail a échoué. Réessaie dans un instant.';
			await etat({ statut: 'erreur', message });
		}
		await marquerSignale();
		process.exit(1);
	});
