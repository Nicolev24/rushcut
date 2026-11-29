// Travail « montage » sur GitHub Actions (workflow montage.yml) :
//  1. analyse (une seule fois) des rushes pas encore analysés : transcription, plans, silences,
//     qualité, et — si l'abonnement Claude est branché — description des images clés ;
//  2. selon la demande : nouveau montage (IA ou règles), modification par le chat, ou traduction ;
//  3. envoi du résultat comme nouvelle version du montage.
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AnalyseRush, hesitationsDe, type Mesure, type Moment } from '../src/montage/analyse';
import { construireMontage, rafraichirParole, type InfoMusique, type InfoRush, type PlanIA } from '../src/montage/auto';
import { Brief } from '../src/montage/brief';
import { dureeMontage } from '../src/montage/plan';
import { EFFETS, LOOKS, Montage, STYLES_TEXTE, TRANSITIONS, valider } from '../src/montage/schema';
import { analyserVideo, extraireAudio, instantsCles, planches } from './analyser';
import { MANUEL_MONTEUR, SYSTEME_COURT } from './regles';
import { derusher, dureePassages, ajusterDuree, passagesDepuisChoix, planAutomatique, texteDerushage, trierRushes, type ChoixIA } from '../src/montage/derushage';
import { gardeFous } from '../src/montage/gardefous';
import { ClaudeIndisponible, Definitif, abonnementClaude, api, claudeJson, claudeJsonRepli, lancer, lireJson, marquerSignale, postJson, telecharger, verifierApi } from './commun';

const GEN = process.env.GENERATION_ID ?? '';
if (!/^[a-z0-9]+$/.test(GEN)) throw new Error('generation_id invalide');
verifierApi();
const DOSSIER = process.env.DOSSIER_TRAVAIL ?? '/tmp/rushcut-montage';
const VERSION_ANALYSE = 5; // 2 : grosseur de plan et mouvement ; 3 : transcription refaite ; 4 : activité vocale ; 5 : images relues (Sonnet, mise en place)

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
	} | null;
	proxy: string | null;
	travail: string | null;
	analyse: string | null;
	/** Import rapide : son seul et planches d'images envoyés par l'appareil. */
	audio?: string | null;
	planches?: string[];
}

interface Infos {
	generation: { id: string; type: 'montage' | 'chat' | 'traduction' };
	projet: { id: string; nom: string };
	demande: { brief?: unknown; demande?: string; montage_id?: string | null; langues?: string[] };
	rushes: RushServeur[];
	musiques: InfoMusique[];
	montage: unknown;
	montage_id: string | null;
}

class MessageFr extends Error {}

const etat = (corps: Record<string, unknown>) => postJson(`/generations/${GEN}/etat`, corps).catch((e) => console.log('état non transmis :', (e as Error).message));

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

const SYSTEME_VISION = `Tu es l'assistant d'un monteur vidéo. Tu regardes des planches d'images extraites d'un rush (9 images par planche, de gauche à droite puis de haut en bas ; le temps en secondes est écrit en haut à gauche de chaque image quand il est présent, sinon utilise la liste des temps donnée). Pour chaque image, note ce qu'un monteur veut savoir : ce qu'on voit, où, ce qui se passe, la grosseur du plan, le mouvement de caméra, la qualité technique, et si c'est un moment fort. Sois exigeant sur le score : 8-10 seulement pour un plan vraiment beau, émouvant, drôle ou essentiel à l'histoire ; 1-3 pour un plan raté ou sans intérêt (mise en place, sol, caméra qui cherche). Réponds uniquement en JSON, en français.`;

async function decrireImages(r: RushServeur, dossierImages: string, fichiers: string[], instants: number[], duree: number): Promise<{ moments: Moment[]; resume: string } | null> {
	if (!abonnementClaude() || !fichiers.length) return null;
	try {
		const lieu = r.metadonnees?.gps ? await nomDuLieu(r.metadonnees.gps) : '';
		// Sonnet comprend mieux les images ; Haiku en secours. Consignes dans la demande (message système court).
		const d = await claudeJsonRepli<{ resume: string; lieu_general?: string; moments: Moment[] }>({
			modeles: ['sonnet', 'haiku'],
			systeme: 'Tu es l’assistant d’un monteur vidéo. Tu réponds uniquement en JSON, en français.',
			prompt: `${SYSTEME_VISION}\n\nRush « ${r.nom} », durée ${duree.toFixed(1)} s.${lieu ? ` Position GPS : ${lieu}.` : ''}
Temps des images, dans l'ordre : ${instants.map((t) => t.toFixed(1)).join(', ')}.
Pour CHAQUE image, donne un moment : t (son temps), description courte et concrète, lieu si reconnaissable, action, cadre (large, moyen, serre, detail, selfie = quelqu'un parle face caméra), mouvement (fixe, panoramique, marche, travelling, drone, tremble), mise_en_place (vrai si la personne n'est pas encore prête : elle s'installe, regarde hors champ, attend le signal, rit d'une erreur), qualité (ok, flou, tremble, sombre, surexpose), score « moment fort » de 1 à 10 et position du sujet principal (sujet_x, sujet_y entre 0 et 1, 0,5 = centre).`,
			schema: SCHEMA_VISION,
			images: { dossier: dossierImages, fichiers },
			delaiMs: 6 * 60 * 1000
		});
		return { moments: (d.moments ?? []).map((m) => ({ ...m, lieu: m.lieu || d.lieu_general || lieu || '', action: m.action ?? '' })), resume: d.resume ?? '' };
	} catch (e) {
		console.log('vision indisponible pour un rush :', (e as Error).message.slice(0, 200));
		return null;
	}
}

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
	const instants = instantsCles(duree, 36);
	const fichiers = abonnementClaude() ? await planches(video, dossierImages, instants) : [];
	return { fichiers, instants, dossierImages, mesures, video };
}

async function analyserRush(r: RushServeur, dossier: string, wav: Map<string, string>, ancienne?: AnalyseRush): Promise<AnalyseRush> {
	const duree = r.metadonnees?.duree ?? ancienne?.duree ?? 0;
	const im = await imagesEtMesures(r, dossier, duree);
	// Son : on garde la transcription déjà faite, sinon on prépare le son pour Whisper.
	if ((!ancienne?.phrases.length || ancienne.version < 4) && r.metadonnees?.son !== false) {
		const wavF = join(dossier, `${r.id}.wav`);
		const source = im.video ?? (r.audio ? join(dossier, `${r.id}-son.m4a`) : null);
		if (source && !im.video && r.audio) await telecharger(r.audio, source);
		if (source && (await extraireAudio(source, wavF))) wav.set(r.id, wavF);
	}
	// Description des images déjà faite (version 2+) : on la garde (économise l'abonnement).
	const vision = ancienne?.vision && ancienne.version >= 5 ? null : await decrireImages(r, im.dossierImages, im.fichiers, im.instants, duree);
	let moments = vision?.moments ?? ancienne?.moments ?? [];
	if (!moments.length && r.metadonnees?.gps) {
		const lieu = await nomDuLieu(r.metadonnees.gps);
		if (lieu) moments = [{ t: duree / 2, description: '', lieu, action: '', qualite: 'ok', score: 5, sujet_x: 0.5, sujet_y: 0.5, cadre: '', mouvement: '', mise_en_place: false }];
	}
	return AnalyseRush.parse({
		rush_id: r.id,
		version: VERSION_ANALYSE,
		duree,
		langue: ancienne?.langue ?? null,
		phrases: ancienne?.phrases ?? [],
		hesitations: ancienne?.hesitations ?? [],
		activite: ancienne?.activite ?? [],
		...im.mesures,
		moments,
		resume: vision?.resume ?? ancienne?.resume ?? '',
		vision: Boolean(vision) || Boolean(ancienne?.vision)
	});
}

async function analyserTout(infos: Infos): Promise<Record<string, AnalyseRush>> {
	const analyses: Record<string, AnalyseRush> = {};
	const aFaire: { r: RushServeur; ancienne?: AnalyseRush }[] = [];
	for (const r of infos.rushes) {
		let ancienne: AnalyseRush | undefined;
		if (r.analyse) {
			try {
				ancienne = AnalyseRush.parse(await lireJson(r.analyse));
				// À jour, ou rien de plus à gagner sans l'abonnement : on garde.
				if ((ancienne.version >= VERSION_ANALYSE && (ancienne.vision || !abonnementClaude())) || (!abonnementClaude() && ancienne.phrases.length)) {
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
	const wav = new Map<string, string>();
	const nouvelles: Record<string, AnalyseRush> = {};
	for (const [i, { r, ancienne }] of aFaire.entries()) {
		await etat({ statut: 'en_cours', etape: `analyse des images (${i + 1}/${aFaire.length})`, progression: 0.05 + (0.45 * i) / aFaire.length });
		try {
			nouvelles[r.id] = await analyserRush(r, DOSSIER, wav, ancienne);
		} catch (e) {
			console.log('analyse impossible pour un rush :', (e as Error).message.slice(0, 200));
			if (ancienne) analyses[r.id] = ancienne;
		}
	}
	// Transcription de tous les sons d'un coup (le modèle n'est chargé qu'une fois).
	if (wav.size) {
		await etat({ etape: `transcription de la parole (${wav.size} rush${wav.size > 1 ? 'es' : ''})`, progression: 0.55 });
		const sortie = join(DOSSIER, 'transcriptions.json');
		try {
			await lancer('python3', ['traitement/transcrire.py', sortie, ...wav.values()], { surLigne: (l) => l.startsWith('transcription') && console.log(l), delaiMs: 4 * 3600 * 1000 });
			const t = JSON.parse(await readFile(sortie, 'utf8')) as Record<string, { langue: string | null; phrases: AnalyseRush['phrases']; activite?: [number, number][] }>;
			console.log(`transcription : ${Object.values(t).map((x) => `${x.phrases.length} phrase(s)`).join(', ')}`);
			for (const [id, chemin] of wav) {
				const res = t[chemin.split('/').pop()!];
				if (res && nouvelles[id]) {
					nouvelles[id].langue = res.langue;
					nouvelles[id].phrases = res.phrases;
					nouvelles[id].hesitations = hesitationsDe(res.phrases);
					nouvelles[id].activite = res.activite ?? [];
				}
			}
		} catch (e) {
			console.log('transcription impossible :', (e as Error).message.slice(0, 300));
		}
	}
	for (const [id, a] of Object.entries(nouvelles)) {
		await api(`/rushes/${id}/analyse`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(a) }).catch((e) =>
			console.log('analyse non enregistrée :', (e as Error).message)
		);
		analyses[id] = a;
	}
	await rm(DOSSIER, { recursive: true, force: true });
	return analyses;
}

// ------------------------------------------------------------------ plan de montage par Claude

const SCHEMA_PLAN = {
	type: 'object',
	properties: {
		reflexion: { type: 'string', description: 'Ton raisonnement de monteur, puis le calcul de la durée totale des passages choisis' },
		titre: { type: 'string' },
		resume: { type: 'string', description: 'Ce que tu as fait, en une ou deux phrases simples, pour Nicolas' },
		musique_id: { type: 'string', description: 'id du morceau choisi, ou chaîne vide' },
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
						items: { type: 'object', properties: { c: { type: 'string' }, debut_relatif: { type: 'number' } }, required: ['c', 'debut_relatif'] }
					},
					raison: { type: 'string' }
				},
				required: ['c', 'entree', 'sortie', 'role', 'son', 'transition', 'effet', 'texte', 'broll', 'raison']
			}
		}
	},
	required: ['reflexion', 'titre', 'resume', 'duree_totale', 'passages', 'musique_id', 'look']
};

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

async function planParClaude(infos: Infos, rushes: InfoRush[], analyses: Record<string, AnalyseRush>, brief: Brief): Promise<PlanIA | null> {
	if (!abonnementClaude()) return null;
	const candidats = derusher(rushes, analyses, brief);
	if (!candidats.length) return null;
	const total = candidats.reduce((s, c) => s + c.duree, 0);
	const cible = Math.min(brief.duree_cible, total);
	const mini = Math.round(cible * 0.85);
	const maxi = Math.round(cible * 1.15);
	const musiques = infos.musiques.map((m) => `- ${m.id} : « ${m.nom} », ${Math.round(m.duree)} s, ${m.bpm ? `${Math.round(m.bpm)} BPM, ` : ''}énergie ${m.energie !== null ? Math.round(m.energie * 10) + '/10' : '?'}, ambiances : ${m.ambiances.join(', ') || '—'}`).join('\n');
	const L = brief.rythme === 'dynamique' ? '1 à 3 s' : brief.rythme === 'calme' ? '4 à 9 s' : '2 à 6 s';
	const prompt = `## Le brief de Nicolas
${brief.texte || '(pas de texte : fais au mieux avec les rushes)'}
Titre souhaité : ${brief.titre || infos.projet.nom}
DURÉE DU MONTAGE : entre ${mini} et ${maxi} secondes (visée : ${Math.round(cible)} s). Le dérushage contient ${Math.round(total)} s utilisables.
Format ${brief.format} — plateforme ${brief.plateforme} — rythme ${brief.rythme} (plans [image] de ${L}, variés) — ambiance ${brief.ambiance}
Ordre : ${brief.chronologique ? 'chronologique' : 'construis la meilleure histoire'} — titres de lieux : ${brief.titres_lieux ? 'oui, sobres' : 'non'} — garder la parole : ${brief.garder_parole ? 'oui, c’est le cœur de la vidéo' : 'non, surtout des images'} — sous-titres : ${brief.sous_titres ? 'oui (en bas de l’image)' : 'non'}
Musique : ${brief.musique ? `oui${brief.musique_style ? ` (style souhaité : ${brief.musique_style})` : ''} — choisis le morceau le plus juste` : 'non : le son réel reste partout'}

## Musiques disponibles
${musiques || '(aucune)'}

## Dérushage (passages utilisables, dans l'ordre de tournage)
${texteDerushage(candidats, rushes, analyses)}

Monte cette vidéo comme un excellent monteur professionnel, en suivant ton manuel. Donne les passages dans l'ordre du montage, par leur numéro. Vérifie que la somme des durées est entre ${mini} et ${maxi} s.`;

	type Reponse = PlanIA & { reflexion?: string; duree_totale?: number; passages: never[]; choix?: never };
	let messages = prompt;
	for (let essai = 1; essai <= 3; essai++) {
		try {
			// Message système court + manuel dans la demande : un long message système déclenchait le filtre de sécurité de Claude.
			const r = await claudeJsonRepli<Omit<Reponse, 'passages'> & { passages: ChoixIA[] }>({ systeme: SYSTEME_COURT, prompt: `## Ton manuel de travail\n${MANUEL_MONTEUR}\n\n${messages}`, schema: SCHEMA_PLAN, modeles: ['sonnet', 'opus', 'haiku'], delaiMs: 12 * 60 * 1000 });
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
				look: r.look,
				musique_id: infos.musiques.some((m) => m.id === r.musique_id) ? r.musique_id : undefined,
				passages: choisis.map((p) => ({
					rush_id: p.rush_id,
					entree: p.entree,
					sortie: p.sortie,
					role: p.choix.role,
					son: p.candidat.type === 'parole' ? 'normal' : p.choix.son,
					transition: (p.choix.transition as never) || undefined,
					effet: (p.choix.effet as never) || undefined,
					texte: p.choix.texte || undefined,
					style_texte: (p.choix.style_texte as never) || undefined,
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
	const systeme = `${SYSTEME_COURT} Nicolas te demande une modification de son montage. Le montage est un JSON (clips = piste principale dans l'ordre, entree/sortie en secondes dans le rush ; textes, musiques, look, sous_titres.style/actif/langue). Applique la demande, et seulement elle, puis renvoie le montage COMPLET modifié et une explication courte en français de ce que tu as changé. Garde les id existants. Pour raccourcir, retire ou raccourcis des plans sans couper une phrase. Pour une nouvelle version au format différent, change « format ». Ne touche pas à « parole », « beats » ni aux lignes de sous-titres (elles sont recalculées).`;
	const prompt = `## Ton manuel de travail\n${MANUEL_MONTEUR}\n\n## Demande\n${demande}\n\n## Montage actuel (durée ${dureeMontage(avant).toFixed(1)} s)\n${JSON.stringify(montageCompact(avant))}\n\n## Musiques disponibles\n${infos.musiques.map((m) => `- ${m.id} : ${m.nom} (énergie ${m.energie ?? '?'}, ${m.ambiances.join(', ')})`).join('\n') || '(aucune)'}\n\n## Rushes\n${decrireRushes(rushes, analyses, 40000)}`;
	const schema = { type: 'object', properties: { explication: { type: 'string' }, montage: { type: 'object' } }, required: ['explication', 'montage'] };
	let derniere = '';
	for (let essai = 1; essai <= 2; essai++) {
		const r = await claudeJsonRepli<{ explication: string; montage: Record<string, unknown> }>({
			modeles: ['sonnet', 'opus'],
			systeme,
			prompt: essai === 1 ? prompt : `${prompt}\n\n## Ta réponse précédente était invalide\n${derniere}\nCorrige et renvoie un montage valide.`,
			schema,
			modele: 'sonnet'
		});
		const brut = { ...r.montage, sous_titres: { ...avant.sous_titres, ...(r.montage.sous_titres as object), pistes: avant.sous_titres.pistes }, parole: [], beats: avant.beats };
		const v = valider(brut);
		if (v.ok) {
			const plansChanges = JSON.stringify(v.montage.clips) !== JSON.stringify(avant.clips);
			const fini = plansChanges ? rafraichirParole(v.montage, analyses, true) : { ...v.montage, parole: avant.parole };
			return { montage: Montage.parse(gardeFous(fini, analyses, new Set(rushes.filter((x) => x.son).map((x) => x.id)))), resume: r.explication };
		}
		derniere = v.erreurs.join(' ; ');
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
		for (let i = 0; i < Math.max(lignes.length, 1); i += 150) {
			const lot = lignes.slice(i, i + 150);
			const textes = i === 0 ? montage.textes.map((t) => t.texte) : [];
			if (!lot.length && !textes.length) break;
			const r = await claudeJson<{ lignes: string[]; textes: string[] }>({
				modele: 'haiku',
				systeme: `Tu traduis des sous-titres et des textes de vidéo vers le ${NOMS_LANGUES[langue] ?? langue}. Style naturel et court, comme de vrais sous-titres. Garde exactement le même nombre d'éléments et le même ordre. Noms de lieux : forme habituelle dans la langue cible.`,
				prompt: JSON.stringify({ lignes: lot.map((l) => l.texte), textes }),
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
	return {
		id: r.id,
		nom: r.nom,
		duree: r.metadonnees?.duree ?? a?.duree ?? 0,
		date: r.metadonnees?.date_prise ?? null,
		orientation: r.metadonnees?.orientation ?? 'paysage',
		son: r.metadonnees?.son !== false
	};
}

async function principal() {
	const infos = await api<Infos>(`/generations/${GEN}`);
	const type = infos.generation.type;
	await etat({ statut: 'en_cours', etape: 'préparation', progression: 0.02, message: '' });
	if ((type === 'chat' || type === 'traduction') && !abonnementClaude()) {
		throw new MessageFr('Cette fonction a besoin de ton abonnement Claude : ajoute le secret CLAUDE_CODE_OAUTH_TOKEN dans GitHub (voir Réglages de l’app).');
	}
	const analyses = type === 'traduction' ? {} : await analyserTout(infos);
	const rushes = infos.rushes.map((r) => versInfoRush(r, analyses[r.id]));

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
	const planIA = await planParClaude(infos, rushes, analyses, brief);
	let plan = planIA;
	if (!plan) {
		// Sans IA : dérushage + bonnes prises seulement, dans l'ordre, jusqu'à la durée visée.
		const cands = derusher(rushes, analyses, brief);
		const total = cands.filter((c) => !c.alerte).reduce((t, c) => t + c.duree, 0);
		const choisis = planAutomatique(cands, Math.min(brief.duree_cible, total), brief.garder_parole);
		if (choisis.length) plan = { passages: choisis.map((p) => ({ rush_id: p.rush_id, entree: p.entree, sortie: p.sortie, son: p.choix.son })) };
	}
	await etat({ etape: 'construction du montage', progression: 0.92 });
	let r: ReturnType<typeof construireMontage>;
	let planUtilise = plan;
	try {
		r = construireMontage({ rushes, analyses, brief, musiques: infos.musiques, titreProjet: infos.projet.nom, plan: plan ?? undefined });
		if (!valider(r.montage).ok) throw new Error('montage IA invalide');
	} catch (e) {
		// Le choix de l'IA ne passe pas : on ne perd pas le travail, on monte avec les règles.
		console.log('plan IA inutilisable :', (e as Error).message.slice(0, 300));
		planUtilise = null;
		r = construireMontage({ rushes, analyses, brief, musiques: infos.musiques, titreProjet: infos.projet.nom });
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
