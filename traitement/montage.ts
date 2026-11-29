// Travail « montage » sur GitHub Actions (workflow montage.yml) :
//  1. analyse (une seule fois) des rushes pas encore analysés : transcription, plans, silences,
//     qualité, et — si l'abonnement Claude est branché — description des images clés ;
//  2. selon la demande : nouveau montage (IA ou règles), modification par le chat, ou traduction ;
//  3. envoi du résultat comme nouvelle version du montage.
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AnalyseRush, hesitationsDe, type Moment } from '../src/montage/analyse';
import { construireMontage, rafraichirParole, type InfoMusique, type InfoRush, type PlanIA } from '../src/montage/auto';
import { Brief } from '../src/montage/brief';
import { dureeMontage } from '../src/montage/plan';
import { EFFETS, LOOKS, Montage, STYLES_TEXTE, TRANSITIONS, valider } from '../src/montage/schema';
import { analyserVideo, extraireAudio, instantsCles, planches } from './analyser';
import { ClaudeIndisponible, Definitif, abonnementClaude, api, claudeJson, lancer, lireJson, marquerSignale, postJson, telecharger, verifierApi } from './commun';

const GEN = process.env.GENERATION_ID ?? '';
if (!/^[a-z0-9]+$/.test(GEN)) throw new Error('generation_id invalide');
verifierApi();
const DOSSIER = process.env.DOSSIER_TRAVAIL ?? '/tmp/rushcut-montage';
const VERSION_ANALYSE = 1;

interface RushServeur {
	id: string;
	nom: string;
	source: string;
	metadonnees: { duree?: number; date_prise?: string | null; orientation?: string; son?: boolean; gps?: { lat: number; lon: number } | null } | null;
	proxy: string | null;
	travail: string | null;
	analyse: string | null;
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
		resume: { type: 'string', description: 'Ce que montre ce rush, en une ou deux phrases' },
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
					qualite: { type: 'string', enum: ['ok', 'flou', 'tremble', 'sombre', 'surexpose'] },
					score: { type: 'integer', minimum: 1, maximum: 10 },
					sujet_x: { type: 'number', minimum: 0, maximum: 1 },
					sujet_y: { type: 'number', minimum: 0, maximum: 1 }
				},
				required: ['t', 'description', 'qualite', 'score', 'sujet_x', 'sujet_y']
			}
		}
	},
	required: ['resume', 'moments']
};

async function analyserRush(r: RushServeur, dossier: string, wav: Map<string, string>): Promise<AnalyseRush> {
	const duree = r.metadonnees?.duree ?? 0;
	const video = join(dossier, `${r.id}.mp4`);
	await telecharger(r.proxy ?? r.travail!, video);
	const mesures = await analyserVideo(video, dossier);
	const audio = join(dossier, `${r.id}.wav`);
	if (r.metadonnees?.son !== false && (await extraireAudio(video, audio))) wav.set(r.id, audio);
	let moments: Moment[] = [];
	let resume = '';
	let vision = false;
	if (abonnementClaude()) {
		try {
			const instants = instantsCles(duree, 36);
			const fichiers = await planches(video, join(dossier, `${r.id}-images`), instants);
			const lieu = r.metadonnees?.gps ? await nomDuLieu(r.metadonnees.gps) : '';
			const d = await claudeJson<{ resume: string; lieu_general?: string; moments: Moment[] }>({
				modele: 'haiku',
				systeme:
					'Tu aides un monteur vidéo. Tu regardes des planches d’images extraites d’un rush (9 images par planche, de gauche à droite puis de haut en bas, le temps en secondes est écrit en haut à gauche de chaque image). Réponds uniquement en JSON, en français.',
				prompt: `Rush « ${r.nom} », durée ${duree.toFixed(1)} s.${lieu ? ` Position GPS : ${lieu}.` : ''}
Temps des images, dans l'ordre : ${instants.map((t) => t.toFixed(1)).join(', ')}.
Pour CHAQUE image, donne un moment : t (son temps), description courte, lieu si reconnaissable, action, qualité (ok, flou, tremble, sombre, surexpose), score « moment fort » de 1 à 10 (10 = plan magnifique ou très important pour l'histoire) et position du sujet principal (sujet_x, sujet_y entre 0 et 1, 0,5 = centre).`,
				schema: SCHEMA_VISION,
				images: { dossier: join(dossier, `${r.id}-images`), fichiers },
				delaiMs: 6 * 60 * 1000
			});
			moments = (d.moments ?? []).map((m) => ({ ...m, lieu: m.lieu || d.lieu_general || lieu || '', action: m.action ?? '' }));
			resume = d.resume ?? '';
			vision = true;
		} catch (e) {
			console.log('vision indisponible pour un rush :', (e as Error).message.slice(0, 200));
		}
	}
	if (!moments.length && r.metadonnees?.gps) {
		const lieu = await nomDuLieu(r.metadonnees.gps);
		if (lieu) moments = [{ t: duree / 2, description: '', lieu, action: '', qualite: 'ok', score: 5, sujet_x: 0.5, sujet_y: 0.5 }];
	}
	return AnalyseRush.parse({ rush_id: r.id, version: VERSION_ANALYSE, duree, langue: null, phrases: [], ...mesures, moments, resume, vision });
}

async function analyserTout(infos: Infos): Promise<Record<string, AnalyseRush>> {
	const analyses: Record<string, AnalyseRush> = {};
	const aFaire: RushServeur[] = [];
	for (const r of infos.rushes) {
		if (r.analyse) {
			try {
				const a = AnalyseRush.parse(await lireJson(r.analyse));
				// Analyse faite sans les images : on la refait si l'abonnement Claude est maintenant branché.
				if (a.version >= VERSION_ANALYSE && (a.vision || !abonnementClaude())) {
					analyses[r.id] = a;
					continue;
				}
			} catch {
				/* à refaire */
			}
		}
		if (r.proxy || r.travail) aFaire.push(r);
	}
	if (!aFaire.length) return analyses;
	await mkdir(DOSSIER, { recursive: true });
	const wav = new Map<string, string>();
	const nouvelles: Record<string, AnalyseRush> = {};
	for (const [i, r] of aFaire.entries()) {
		await etat({ statut: 'en_cours', etape: `analyse des images (${i + 1}/${aFaire.length})`, progression: 0.05 + (0.45 * i) / aFaire.length });
		try {
			nouvelles[r.id] = await analyserRush(r, DOSSIER, wav);
		} catch (e) {
			console.log('analyse impossible pour un rush :', (e as Error).message.slice(0, 200));
		}
	}
	// Transcription de tous les sons d'un coup (le modèle n'est chargé qu'une fois).
	if (wav.size) {
		await etat({ etape: `transcription de la parole (${wav.size} rush${wav.size > 1 ? 'es' : ''})`, progression: 0.55 });
		const sortie = join(DOSSIER, 'transcriptions.json');
		try {
			await lancer('python3', ['traitement/transcrire.py', sortie, ...wav.values()], { surLigne: (l) => l.startsWith('transcription') && console.log(l), delaiMs: 4 * 3600 * 1000 });
			const t = JSON.parse(await readFile(sortie, 'utf8')) as Record<string, { langue: string | null; phrases: AnalyseRush['phrases'] }>;
			for (const [id, chemin] of wav) {
				const res = t[chemin.split('/').pop()!];
				if (res && nouvelles[id]) {
					nouvelles[id].langue = res.langue;
					nouvelles[id].phrases = res.phrases;
					nouvelles[id].hesitations = hesitationsDe(res.phrases);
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
		titre: { type: 'string' },
		resume: { type: 'string', description: 'Ce que tu as fait, en une phrase, pour Nicolas' },
		musique_id: { type: 'string', description: 'id du morceau choisi, ou chaîne vide' },
		look: { type: 'string', enum: [...LOOKS] },
		passages: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					rush_id: { type: 'string' },
					entree: { type: 'number' },
					sortie: { type: 'number' },
					transition: { type: 'string', enum: [...TRANSITIONS] },
					effet: { type: 'string', enum: ['', ...EFFETS] },
					texte: { type: 'string', description: 'Texte à l’écran sur ce plan (lieu, titre de chapitre…) ou chaîne vide' },
					style_texte: { type: 'string', enum: [...STYLES_TEXTE] },
					raison: { type: 'string' }
				},
				required: ['rush_id', 'entree', 'sortie', 'transition', 'effet', 'texte', 'raison']
			}
		}
	},
	required: ['titre', 'resume', 'passages', 'musique_id', 'look']
};

function decrireRushes(rushes: InfoRush[], analyses: Record<string, AnalyseRush>, maxCar = 70000): string {
	const parRush = Math.floor(maxCar / Math.max(1, rushes.length));
	return rushes
		.map((r) => {
			const a = analyses[r.id];
			const lignes = [`### Rush ${r.id} — « ${r.nom} » — ${r.duree.toFixed(1)} s — ${r.orientation}${r.date ? ` — filmé le ${r.date}` : ''}${r.son ? '' : ' — sans son'}`];
			if (a?.resume) lignes.push(`Résumé : ${a.resume}`);
			if (a?.moments.length) lignes.push('Images : ' + a.moments.map((m) => `[${m.t.toFixed(1)}s] ${m.description}${m.lieu ? ` (${m.lieu})` : ''} — ${m.qualite}, ${m.score}/10`).join(' | '));
			if (a?.phrases.length) lignes.push('Parole : ' + a.phrases.map((p) => `[${p.debut.toFixed(1)}–${p.fin.toFixed(1)}] ${p.texte}`).join(' '));
			if (a?.plans.length) lignes.push(`Changements de plan à : ${a.plans.map((t) => t.toFixed(1)).join(', ')} s`);
			const mauvais = a?.mesures.filter((m) => m.nettete < 0.2 || m.luminosite < 0.12 || m.luminosite > 0.93).map((m) => m.t.toFixed(0));
			if (mauvais?.length) lignes.push(`Secondes floues/sombres/surexposées : ${mauvais.join(', ')}`);
			return lignes.join('\n').slice(0, parRush);
		})
		.join('\n\n');
}

async function planParClaude(infos: Infos, rushes: InfoRush[], analyses: Record<string, AnalyseRush>, brief: Brief): Promise<PlanIA | null> {
	if (!abonnementClaude()) return null;
	const musiques = infos.musiques.map((m) => `- ${m.id} : « ${m.nom} », ${Math.round(m.duree)} s, ${m.bpm ? `${Math.round(m.bpm)} BPM, ` : ''}énergie ${m.energie !== null ? Math.round(m.energie * 10) + '/10' : '?'}, ambiances : ${m.ambiances.join(', ') || '—'}`).join('\n');
	const systeme = `Tu es un monteur vidéo professionnel (vlogs de voyage, vidéos pour réseaux sociaux). Tu reçois la description détaillée des rushes (ce que montrent les images, la parole transcrite avec ses temps, la qualité) et le brief. Tu choisis les meilleurs passages et leur ordre, en secondes précises dans chaque rush. Règles :
- Durée totale des passages ≈ durée visée (±15 %).
- Ne coupe jamais au milieu d'une phrase : un passage parlé commence au début d'une phrase et finit à la fin d'une phrase. Retire les « euh », hésitations, faux départs et prises ratées (si une phrase est répétée, garde la meilleure, souvent la dernière).
- Évite les secondes floues, sombres, tremblées ou surexposées.
- Accroche forte dans les 3 premières secondes, puis développement, puis une fin (plan large, coucher de soleil, phrase de conclusion…).
- Ordre chronologique par défaut pour un vlog, sauf si le brief dit autrement.
- Transitions et effets avec parcimonie : « coupe » la plupart du temps.
- Textes à l'écran : titres de lieux quand on change d'endroit (si demandé), courts.
- Plans de 1 à 3 s pour un rythme dynamique, 3 à 6 s équilibré, 4 à 9 s calme (sauf passages parlés).
Réponds uniquement en JSON, en français.`;
	const prompt = `## Brief
${brief.texte || '(pas de texte)'}
Titre souhaité : ${brief.titre || infos.projet.nom}
Durée visée : ${brief.duree_cible} s — format ${brief.format} — rythme ${brief.rythme} — ambiance ${brief.ambiance} — plateforme ${brief.plateforme}
Chronologique : ${brief.chronologique ? 'oui' : 'non, construis la meilleure histoire'} — titres de lieux : ${brief.titres_lieux ? 'oui' : 'non'} — garder la parole : ${brief.garder_parole ? 'oui' : 'non, surtout des images'}
Musique : ${brief.musique ? `oui${brief.musique_style ? ` (style : ${brief.musique_style})` : ''}` : 'non'}

## Musiques disponibles
${musiques || '(aucune)'}

## Rushes
${decrireRushes(rushes, analyses)}`;
	try {
		const plan = await claudeJson<PlanIA & { passages: (PlanIA['passages'][number] & { effet?: string })[] }>({ systeme, prompt, schema: SCHEMA_PLAN, modele: 'sonnet', delaiMs: 10 * 60 * 1000 });
		plan.passages = plan.passages.map((p) => ({ ...p, effet: (p.effet || undefined) as never, texte: p.texte || undefined }));
		if (!infos.musiques.some((m) => m.id === plan.musique_id)) plan.musique_id = undefined;
		return plan.passages.length ? plan : null;
	} catch (e) {
		console.log('plan IA indisponible :', (e as Error).message.slice(0, 300));
		return null;
	}
}

// ------------------------------------------------------------------ chat et traduction

function montageCompact(m: Montage) {
	return { ...m, sous_titres: { ...m.sous_titres, pistes: Object.fromEntries(Object.entries(m.sous_titres.pistes).map(([k, v]) => [k, `(${v.length} lignes, recalculées automatiquement)`])) }, parole: '(recalculé)', beats: '(recalculé)' };
}

async function modifierParChat(infos: Infos, analyses: Record<string, AnalyseRush>, rushes: InfoRush[]): Promise<{ montage: Montage; resume: string }> {
	const avant = Montage.parse(infos.montage ?? {});
	const demande = (infos.demande.demande ?? '').trim();
	if (!demande) throw new MessageFr('Écris ce que tu veux changer.');
	const systeme = `Tu es le monteur vidéo de Nicolas. Il te demande une modification de son montage. Le montage est un JSON (clips = piste principale dans l'ordre, entree/sortie en secondes dans le rush ; textes, musiques, look, sous_titres.style/actif/langue). Applique la demande, et seulement elle, puis renvoie le montage COMPLET modifié et une explication courte en français de ce que tu as changé. Garde les id existants. Pour raccourcir, retire ou raccourcis des plans sans couper une phrase. Pour une nouvelle version au format différent, change « format ». Ne touche pas à « parole », « beats » ni aux lignes de sous-titres (elles sont recalculées).`;
	const prompt = `## Demande\n${demande}\n\n## Montage actuel (durée ${dureeMontage(avant).toFixed(1)} s)\n${JSON.stringify(montageCompact(avant))}\n\n## Musiques disponibles\n${infos.musiques.map((m) => `- ${m.id} : ${m.nom} (énergie ${m.energie ?? '?'}, ${m.ambiances.join(', ')})`).join('\n') || '(aucune)'}\n\n## Rushes\n${decrireRushes(rushes, analyses, 40000)}`;
	const schema = { type: 'object', properties: { explication: { type: 'string' }, montage: { type: 'object' } }, required: ['explication', 'montage'] };
	let derniere = '';
	for (let essai = 1; essai <= 2; essai++) {
		const r = await claudeJson<{ explication: string; montage: Record<string, unknown> }>({
			systeme,
			prompt: essai === 1 ? prompt : `${prompt}\n\n## Ta réponse précédente était invalide\n${derniere}\nCorrige et renvoie un montage valide.`,
			schema,
			modele: 'sonnet'
		});
		const brut = { ...r.montage, sous_titres: { ...avant.sous_titres, ...(r.montage.sous_titres as object), pistes: avant.sous_titres.pistes }, parole: [], beats: avant.beats };
		const v = valider(brut);
		if (v.ok) {
			const plansChanges = JSON.stringify(v.montage.clips) !== JSON.stringify(avant.clips);
			return { montage: plansChanges ? rafraichirParole(v.montage, analyses, true) : { ...v.montage, parole: avant.parole }, resume: r.explication };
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
	const plan = await planParClaude(infos, rushes, analyses, brief);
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
	if (!planUtilise) resume += abonnementClaude() ? ' (L’IA n’a pas répondu : montage fait automatiquement, sans IA.)' : ' (Montage automatique sans IA : branche ton abonnement Claude pour un montage plus intelligent.)';
	const v = valider(r.montage);
	if (!v.ok) throw new Error(`montage invalide : ${v.erreurs.join(' ; ')}`);
	await postJson(`/generations/${GEN}/resultat`, {
		montage: v.montage,
		resume,
		source: planUtilise ? 'ia' : 'auto',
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
