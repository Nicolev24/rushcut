// Fabrication d'un montage complet à partir des rushes, de leurs analyses et du brief.
// Fonctionne SANS IA (règles) ; si l'IA a proposé une sélection de passages (PlanIA), elle est
// utilisée à la place du choix automatique. Fonction pure, testée dans tests/auto.test.ts.
import type { AnalyseRush, Phrase, TypeRush } from './analyse';
import { HESITATIONS, parleEntre, qualiteA, zonesParole } from './analyse';
import { longueurPlan, type Brief } from './brief';
import { affinerPassage } from './affiner';
import { gardeFous } from './gardefous';
import { caleSurBeat, fusionner, placer } from './plan';
import { STYLE_BAS, STYLE_COURT, STYLE_LONG, decouperLignes } from './decoupage';
import { sansChevauchement } from './derushage';
import {
	Montage,
	POSITIONS_IMAGE,
	type ImageEcran,
	type Clip,
	type Effet,
	type LigneSousTitre,
	type Texte,
	type Transition
} from './schema';

export interface InfoRush {
	id: string;
	nom: string;
	duree: number;
	date: string | null;
	orientation: string;
	son: boolean;
	/** Classement du tri (parole, ambiance, ratee, exclu) ; absent = déduit de l'analyse. */
	type?: TypeRush;
	/** Photo (image fixe) : posée en plan plein écran, sans son ni analyse. */
	photo?: boolean;
}

/** Durée par défaut d'une photo à l'écran (secondes). */
export const DUREE_PHOTO_CLIP = 4;

export interface InfoMusique {
	id: string;
	nom: string;
	duree: number;
	bpm: number | null;
	energie: number | null; // 0 à 1
	ambiances: string[];
	beats: number[];
}

export interface InfoImage {
	id: string;
	nom: string;
	/** Type du fichier : seules les images fixes servent de logo (une capture vidéo de site n'en est pas un). */
	type_mime?: string | null;
}

export const estLogo = (i: InfoImage) => !i.type_mime || i.type_mime.startsWith('image/');

export interface PassageIA {
	rush_id: string;
	entree: number;
	sortie: number;
	transition?: Transition['type'];
	effet?: Effet['type'];
	texte?: string;
	style_texte?: Texte['style'];
	raison?: string;
	role?: string;
	/** Son d'origine : parole, ambiance basse sous la musique, ou coupé. */
	son?: 'normal' | 'ambiance' | 'muet';
	/** Plans de coupe posés par-dessus ce passage (la voix continue : effet L-cut). */
	broll?: { rush_id: string; entree: number; sortie: number; debut_relatif: number; style?: 'plein' | 'carte' }[];
	/** Accents : secondes (depuis le début du passage) où l'on resserre le cadre d'un coup (punch-in). */
	accents?: number[];
	/** Logos/images posés pendant ce passage (secondes depuis son début). */
	logos?: { image_id: string; debut_relatif: number; duree: number; position?: string }[];
}

export interface PlanIA {
	titre?: string;
	passages: PassageIA[];
	musique_id?: string;
	look?: Montage['look']['preset'];
	resume?: string;
	/** Mots-clés à mettre en couleur dans les sous-titres. */
	mots_cles?: string[];
}

export interface Entrees {
	rushes: InfoRush[];
	analyses: Record<string, AnalyseRush>;
	brief: Brief;
	musiques: InfoMusique[];
	images?: InfoImage[];
	titreProjet: string;
	plan?: PlanIA;
	graine?: number;
}

export interface Resultat {
	montage: Montage;
	resume: string;
	musique: InfoMusique | null;
	alternatives: InfoMusique[];
}

interface Candidat {
	rush: InfoRush;
	entree: number;
	sortie: number;
	score: number;
	parole: boolean;
	lieu?: string;
}

let compteur = 0;
const nid = (prefixe: string) => `${prefixe}${(++compteur).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

function trierChrono(rushes: InfoRush[]): InfoRush[] {
	return [...rushes].sort((a, b) => {
		const da = a.date ? Date.parse(a.date) : NaN;
		const db = b.date ? Date.parse(b.date) : NaN;
		if (!Number.isNaN(da) && !Number.isNaN(db) && da !== db) return da - db;
		return a.nom.localeCompare(b.nom, 'fr', { numeric: true });
	});
}

/** Blocs de parole : phrases consécutives regroupées (sans couper une phrase), hésitations en bord retirées. */
function blocsParole(phrases: Phrase[], maxDuree: number): [number, number][] {
	const blocs: [number, number][] = [];
	let cur: [number, number] | null = null;
	for (const p of phrases) {
		const mots = p.mots.filter((m) => !HESITATIONS.test(m.texte.trim()));
		if (!mots.length && p.mots.length) continue;
		const debut = mots.length ? mots[0].debut : p.debut;
		const fin = mots.length ? mots[mots.length - 1].fin : p.fin;
		if (fin - debut < 0.4) continue;
		if (cur && debut - cur[1] < 0.8 && fin - cur[0] <= maxDuree) cur[1] = fin;
		else {
			if (cur) blocs.push(cur);
			cur = [debut, fin];
		}
	}
	if (cur) blocs.push(cur);
	return blocs.map(([a, b]) => [Math.max(0, a - 0.15), b + 0.25]);
}

function candidatsDe(rush: InfoRush, a: AnalyseRush | undefined, brief: Brief): Candidat[] {
	const L = longueurPlan(brief.rythme);
	const out: Candidat[] = [];
	const duree = Math.max(0, rush.duree);
	if (duree < 0.6) return out;
	const lieuA = (t: number) => {
		const m = a?.moments.filter((x) => Math.abs(x.t - t) < 6 && x.lieu).sort((x, y) => Math.abs(x.t - t) - Math.abs(y.t - t))[0];
		return m?.lieu || undefined;
	};

	// 1) Passages parlés (phrases entières)
	const parole = brief.garder_parole && a ? blocsParole(a.phrases, Math.max(8, L.max * 2)) : [];
	for (const [e, s] of parole) {
		const sortie = Math.min(duree, s);
		if (sortie - e < 0.8) continue;
		const q = (qualiteA(a, e) + qualiteA(a, (e + sortie) / 2)) / 2;
		out.push({ rush, entree: e, sortie, score: 0.55 + q * 0.6, parole: true, lieu: lieuA(e) });
	}

	// 2) Passages visuels : fenêtres hors parole, découpées sur les changements de plan
	const occupe = fusionner(parole, 0.5);
	const marge = Math.min(0.5, duree * 0.1);
	const bornes = [marge, ...(a?.plans ?? []).filter((t) => t > marge && t < duree - 0.3), duree - Math.min(0.3, duree * 0.05)];
	for (let i = 0; i < bornes.length - 1; i++) {
		let t = bornes[i];
		const fin = bornes[i + 1];
		while (fin - t >= L.min) {
			const longueur = Math.min(L.cible, fin - t);
			const e = t;
			const s = t + longueur;
			if (!occupe.some(([x, y]) => e < y && s > x)) {
				const q = (qualiteA(a, e + longueur * 0.25) + qualiteA(a, e + longueur * 0.75)) / 2;
				if (q >= 0.3) out.push({ rush, entree: e, sortie: s, score: q, parole: false, lieu: lieuA(e) });
			}
			t += Math.max(longueur, L.cible * (brief.rythme === 'dynamique' ? 1.5 : 1.2));
		}
	}
	// Rush très court : on le garde entier
	if (!out.length && duree >= L.min) out.push({ rush, entree: Math.min(marge, duree / 4), sortie: duree - Math.min(0.2, duree / 10), score: qualiteA(a, duree / 2), parole: false, lieu: lieuA(duree / 2) });
	return out;
}

/** Sélection sous le budget : au moins un passage par rush si possible, puis les meilleurs. */
function selectionner(cands: Candidat[], budget: number, rushes: InfoRush[]): Candidat[] {
	const choisis: Candidat[] = [];
	let total = 0;
	const prendre = (c: Candidat) => {
		choisis.push(c);
		total += c.sortie - c.entree;
	};
	const chevauche = (c: Candidat) => choisis.some((x) => x.rush.id === c.rush.id && c.entree < x.sortie && c.sortie > x.entree);
	// un passage (le meilleur) par rush, tant que le budget le permet
	const meilleursParRush = rushes
		.map((r) => cands.filter((c) => c.rush.id === r.id).sort((a, b) => b.score - a.score)[0])
		.filter(Boolean)
		.sort((a, b) => b.score - a.score);
	for (const c of meilleursParRush) if (total + (c.sortie - c.entree) <= budget * 1.05 && c.score >= 0.35) prendre(c);
	// puis les meilleurs restants
	for (const c of [...cands].sort((a, b) => b.score - a.score)) {
		if (total >= budget) break;
		if (choisis.includes(c) || chevauche(c) || c.score < 0.35) continue;
		const longueur = c.sortie - c.entree;
		if (total + longueur > budget * 1.08) {
			if (c.parole) continue;
			const reste = budget - total;
			if (reste >= 0.8) prendre({ ...c, sortie: c.entree + reste });
			continue;
		}
		prendre(c);
	}
	return choisis;
}

function choisirMusique(musiques: InfoMusique[], brief: Brief, avecAmbiance = false): { choix: InfoMusique | null; alternatives: InfoMusique[] } {
	if ((!brief.musique && !avecAmbiance) || !musiques.length) return { choix: null, alternatives: [] };
	const voulue = brief.musique_id ? musiques.find((m) => m.id === brief.musique_id) : undefined;
	const energieVoulue = { calme: 0.3, equilibre: 0.55, dynamique: 0.85 }[brief.rythme];
	const style = (brief.musique_style || '').toLowerCase();
	const note = (m: InfoMusique) => {
		let s = 0;
		if (m.energie !== null) s -= Math.abs(m.energie - energieVoulue) * 2;
		if (m.ambiances.includes(brief.ambiance)) s += 1;
		if (style && (m.nom.toLowerCase().includes(style) || m.ambiances.some((x) => style.includes(x)))) s += 1.5;
		if (m.duree >= brief.duree_cible * 0.6) s += 0.3;
		return s;
	};
	const classees = [...musiques].sort((a, b) => note(b) - note(a));
	const choix = voulue ?? classees[0];
	return { choix, alternatives: classees.filter((m) => m.id !== choix.id).slice(0, 3) };
}

/** Moments de parole du montage ; sur un très long film, les plus proches sont réunis (2000 au plus). */
function zonesDeParole(parole: [number, number][]): [number, number][] {
	let ecart = 0.4;
	let z = fusionner(parole, ecart);
	while (z.length > 2000) z = fusionner(parole, (ecart *= 1.6));
	return z;
}

const normaliserMot = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function lignesSousTitres(
	places: ReturnType<typeof placer>,
	analyses: Record<string, AnalyseRush>,
	modele: 'court' | 'long' | 'reels',
	motsCles: string[] = []
): LigneSousTitre[] {
	const cles = new Set(motsCles.flatMap((k) => normaliserMot(k).split(' ')).filter((m) => m.length >= 3));
	// Règles des sous-titreurs pro (voir src/montage/decoupage.ts) : mots jamais coupés, lignes
	// qui ne finissent pas sur un petit mot, vitesse de lecture respectée.
	const options = modele === 'reels' ? STYLE_BAS : modele === 'court' ? STYLE_COURT : STYLE_LONG;
	const lignes: LigneSousTitre[] = [];
	for (const p of places) {
		const a = analyses[p.clip.rush_id];
		if (!a) continue;
		// Toujours à l'intérieur du plan (un mot peut commencer un peu avant l'entrée du plan).
		const vers = (t: number) => Math.max(p.debut, Math.min(p.debut + p.duree, p.debut + (t - p.clip.entree) / p.clip.vitesse));
		const mots = a.phrases
			.flatMap((ph) => (ph.mots.length ? ph.mots : [{ debut: ph.debut, fin: ph.fin, texte: ph.texte }]))
			.filter((m) => m.debut >= p.clip.entree - 0.05 && m.fin <= p.clip.sortie + 0.05 && !HESITATIONS.test(m.texte.trim()))
			.map((m) => ({ debut: vers(m.debut), fin: vers(m.fin), texte: m.texte }));
		for (const l of decouperLignes(mots, options, p.debut + p.duree)) {
			lignes.push({
				id: nid('st'),
				debut: l.debut,
				fin: l.fin,
				texte: l.mots.map((m) => m.texte).join(' '),
				mots: l.mots.map((m) => ({ debut: m.debut, fin: m.fin, texte: m.texte })),
				cle: l.mots.some((m) => cles.has(normaliserMot(m.texte)))
			});
		}
	}
	return lignes;
}

/**
 * Zooms d'accent d'un passage parlé, calés sur le début d'un mot (jamais au milieu).
 * Demandés par l'IA (secondes depuis le début du passage) ou, sans demande, au début d'une
 * phrase sur deux dans une longue prise face caméra (toutes les 4,5 s au moins).
 */
export function accentsPour(a: AnalyseRush | undefined, entree: number, sortie: number, demandes?: number[], seulementDemandes = false): Clip['accents'] {
	if (!a || sortie - entree < 3) return [];
	const mots = a.phrases.flatMap((ph) => ph.mots).filter((m) => m.debut >= entree + 0.8 && m.debut <= sortie - 1.2);
	const phrases = a.phrases.filter((ph) => ph.debut >= entree + 0.8 && ph.debut <= sortie - 1.5);
	let temps: number[];
	if (demandes?.length) {
		temps = demandes
			.map((d) => entree + d)
			.map((t) => mots.reduce<number | null>((best, m) => (Math.abs(m.debut - t) <= 1.5 && (best === null || Math.abs(m.debut - t) < Math.abs(best - t)) ? m.debut : best), null))
			.filter((t): t is number => t !== null);
	} else if (seulementDemandes) return [];
	else {
		if (sortie - entree < 6) return [];
		temps = [];
		phrases.forEach((ph, k) => {
			if (k % 2 === 1 && (!temps.length || ph.debut - temps[temps.length - 1] >= 4.5)) temps.push(ph.debut);
		});
	}
	const uniques = [...new Set(temps.map((t) => Math.round(t * 100) / 100))].sort((x, y) => x - y);
	return uniques.map((t, i) => {
		const ph = a.phrases.find((x) => x.debut <= t + 0.05 && x.fin >= t);
		const fin = Math.min(ph ? ph.fin + 0.1 : t + 2.5, uniques[i + 1] ?? Infinity, sortie, t + 4);
		return { t: Math.round((t - entree) * 100) / 100, duree: Math.max(0.6, Math.round((fin - t) * 100) / 100), zoom: 1.12 };
	});
}

function formaterDuree(s: number): string {
	const m = Math.floor(s / 60);
	const r = Math.round(s % 60);
	return m ? `${m} min ${String(r).padStart(2, '0')}` : `${r} s`;
}

/**
 * Musique jusqu'à la fin du film : quand un morceau se termine, le suivant prend le relais en fondu
 * (même ambiance d'abord), et on recommence la liste si besoin. 20 morceaux au plus.
 */
export function enchainerMusiques(liste: InfoMusique[], total: number, volume: number): Montage['musiques'] {
	const out: Montage['musiques'] = [];
	const FONDU = 2.5;
	let t = 0;
	for (let i = 0; i < 20 && total - t > 0.5; i++) {
		const m = liste[i % liste.length];
		const longueur = m.duree || total;
		const dernier = t + longueur >= total;
		out.push({ id: nid('m'), musique_id: m.id, debut: Math.round(t * 100) / 100, entree: 0, duree: Math.min(longueur, total - t), volume, fondu_entree: i ? FONDU : 0.8, fondu_sortie: dernier ? Math.min(3, total / 4) : FONDU, ducking: true, niveau_ducking: 0.25 });
		if (dernier || longueur <= FONDU * 2) break;
		t += longueur - FONDU;
	}
	return out;
}

/**
 * Où poser une photo : après le dernier plan filmé avant elle, si le film suit l'ordre du temps.
 * Jamais en tête du film, ni entre deux plans de la même vidéo (la phrase serait coupée).
 */
export function placePhoto(photo: InfoRush, ordre: InfoRush[]): number {
	const quand = (r: InfoRush) => (r.date ? Date.parse(r.date) : NaN);
	const t = quand(photo);
	const dates = ordre.map(quand);
	if (Number.isNaN(t) || dates.some((d, i) => Number.isNaN(d) || (i > 0 && d < dates[i - 1]))) return ordre.length;
	let i = dates.filter((d) => d <= t).length;
	if (i === 0) i = 1;
	while (i < ordre.length && ordre[i].id === ordre[i - 1].id) i++;
	return Math.min(i, ordre.length);
}

export function construireMontage(e: Entrees): Resultat {
	const { brief } = e;
	// Les photos (images fixes) sont posées à part : elles ne passent ni par le tri ni par la sélection.
	const photos = trierChrono(e.rushes.filter((r) => r.photo));
	const rushes = trierChrono(e.rushes.filter((r) => !r.photo && r.duree > 0.3));
	const parId = new Map(rushes.map((r) => [r.id, r]));
	const L = longueurPlan(brief.rythme);

	// --- 1. Passages retenus
	let passages: (Candidat & { ia?: PassageIA })[] = [];
	if (e.plan?.passages?.length) {
		for (const p of e.plan.passages) {
			const r = parId.get(p.rush_id);
			if (!r) continue;
			// Garde-fous de monteur : jamais de coupe dans un mot ni de phrase coupée net.
			const af = affinerPassage(p.entree, p.sortie, e.analyses[r.id], r.duree);
			if (!af) continue;
			// Un rush classé « ambiance » n'a jamais de parole à garder (voix de fond = bruit).
			const parle = r.type === 'ambiance' ? false : parleEntre(e.analyses[r.id], af.entree, af.sortie);
			// Si on parle dans ce passage, le son reste TOUJOURS (même si l'IA a dit « ambiance » ou « muet »).
			passages.push({ rush: r, entree: af.entree, sortie: af.sortie, score: 1, parole: parle, ia: parle && p.son && p.son !== 'normal' ? { ...p, son: 'normal' } : p });
		}
	}
	// Deux phrases qui se suivent dans la même prise = un seul plan (pas de micro-coupe inutile).
	passages = passages.reduce<typeof passages>((acc, p) => {
		const prec = acc[acc.length - 1];
		const ecart = prec ? p.entree - prec.sortie : 99;
		if (prec && prec.rush.id === p.rush.id && ecart > -0.15 && ecart < 0.7 && (!p.ia?.transition || p.ia.transition === 'coupe') && !p.ia?.texte) {
			const decalage = prec.sortie - prec.entree + Math.max(0, ecart);
			prec.sortie = Math.max(prec.sortie, p.sortie);
			prec.parole = prec.parole || p.parole;
			if (prec.ia && p.ia?.broll?.length) prec.ia = { ...prec.ia, broll: [...(prec.ia.broll ?? []), ...p.ia.broll.map((b) => ({ ...b, debut_relatif: b.debut_relatif + decalage }))] };
			return acc;
		}
		acc.push({ ...p });
		return acc;
	}, []);
	// Jamais deux fois le même moment d'une vidéo.
	passages = sansChevauchement(passages.map((p) => ({ ...p, rush_id: p.rush.id }))).map(({ rush_id: _r, ...p }) => p);
	const parIA = passages.length > 0;
	let candidats: Candidat[] = [];
	if (!parIA) {
		candidats = rushes.flatMap((r) => candidatsDe(r, e.analyses[r.id], brief));
		passages = selectionner(candidats, brief.duree_cible, rushes);
		const rangRush = new Map(rushes.map((r, i) => [r.id, i]));
		passages.sort((a, b) => (rangRush.get(a.rush.id)! - rangRush.get(b.rush.id)!) || a.entree - b.entree);
		if (!brief.chronologique && passages.length > 2) {
			// accroche : le plus beau passage visuel court en premier
			const accroche = [...passages].filter((p) => !p.parole).sort((a, b) => b.score - a.score)[0];
			if (accroche) {
				passages = passages.filter((p) => p !== accroche);
				passages.unshift({ ...accroche, sortie: Math.min(accroche.sortie, accroche.entree + Math.max(1.5, L.cible)) });
			}
		}
	}

	// --- 2. Musique et temps forts
	const { choix: musiqueChoisie, alternatives } = e.plan?.musique_id
		? { choix: e.musiques.find((m) => m.id === e.plan!.musique_id) ?? null, alternatives: e.musiques.filter((m) => m.id !== e.plan!.musique_id).slice(0, 3) }
		: choisirMusique(e.musiques, brief, passages.some((p) => p.rush.type === 'ambiance') || (e.plan?.passages ?? []).some((p) => (p.broll ?? []).length > 0));
	const beatsMusique = musiqueChoisie?.beats ?? [];

	// --- 3. Plans (calés sur les temps forts en rythme dynamique)
	const clips: Clip[] = [];
	let t = 0;
	const syncBeats = brief.rythme === 'dynamique' && beatsMusique.length > 4;
	passages.forEach((p, i) => {
		let entree = p.entree;
		let sortie = p.sortie;
		if (syncBeats && !p.parole) {
			const finVisee = caleSurBeat(t + (sortie - entree), beatsMusique, 0.35);
			const nouvelleLongueur = finVisee - t;
			if (nouvelleLongueur >= 0.5 && entree + nouvelleLongueur <= p.rush.duree) sortie = entree + nouvelleLongueur;
		}
		let transition: Transition | undefined;
		const typeIA = p.ia?.transition;
		if (i > 0) {
			if (typeIA && typeIA !== 'coupe') transition = { type: typeIA, duree: typeIA === 'whip' || typeIA === 'flash' ? 0.3 : 0.6 };
			else if (!typeIA) {
				const changeRush = passages[i - 1].rush.id !== p.rush.id;
				if (brief.rythme === 'calme' && changeRush && i % 3 === 0) transition = { type: 'fondu', duree: 0.8 };
				else if (brief.rythme === 'dynamique' && changeRush && i % 5 === 0) transition = { type: i % 10 === 0 ? 'flash' : 'whip', duree: 0.3 };
				else if (brief.rythme === 'equilibre' && changeRush && i % 6 === 0) transition = { type: 'fondu', duree: 0.5 };
			}
		}
		const effets: Effet[] = [];
		if (p.ia?.effet) effets.push({ type: p.ia.effet, intensite: 0.5 });
		else if (!p.parole && brief.rythme === 'dynamique' && i % 4 === 2) effets.push({ type: 'punch_in', intensite: 0.4 });
		else if (!p.parole && brief.rythme === 'calme' && sortie - entree > 4 && i % 5 === 1) effets.push({ type: 'ken_burns', intensite: 0.3 });
		const a = e.analyses[p.rush.id];
		const sujet = a?.moments.filter((m) => m.t >= entree - 2 && m.t <= sortie + 2)[0];
		const accents = p.parole && !(p.ia?.broll ?? []).length ? accentsPour(a, entree, sortie, p.ia?.accents) : p.parole ? accentsPour(a, entree, sortie, p.ia?.accents, true) : [];
		clips.push({
			id: nid('c'),
			rush_id: p.rush.id,
			entree,
			sortie,
			vitesse: 1,
			volume: !p.rush.son
				? 0
				: p.parole
					? 1
					: p.rush.type === 'ambiance' || p.ia?.son === 'muet'
						? musiqueChoisie ? 0 : 0.3 // ambiance : son coupé sous la musique (bas s'il n'y a pas de musique)
						: p.ia?.son === 'ambiance' ? 0.3 : brief.musique && musiqueChoisie ? 0.35 : 0.8,
			transition,
			effets,
			cadrage: { x: sujet?.sujet_x ?? 0.5, y: sujet?.sujet_y ?? 0.5, zoom: 1 },
			// Vidéo verticale dans un montage horizontal (ou l'inverse) : entière, sur fond flou.
			fond: p.rush.orientation === 'portrait' && brief.format === '16:9' ? 'flou' : 'remplir',
			gel: false,
			accents,
			note: p.ia?.raison
		});
		t += sortie - entree - (transition ? Math.min(transition.duree, 0.4 * (sortie - entree)) : 0);
	});

	// Photos : un plan plein écran par photo, sans son, fixe, posé au moment où elle a été prise (ou à la
	// fin si on ne sait pas), que Nicolas peut ensuite déplacer, incruster ou retirer dans l'éditeur.
	for (const ph of photos) {
		const i = placePhoto(ph, clips.map((_, k) => passages[k].rush));
		passages.splice(i, 0, { rush: ph, entree: 0, sortie: DUREE_PHOTO_CLIP, score: 1, parole: false });
		clips.splice(i, 0, {
			id: nid('c'),
			rush_id: ph.id,
			entree: 0,
			sortie: DUREE_PHOTO_CLIP,
			vitesse: 1,
			volume: 0,
			transition: undefined,
			effets: [],
			cadrage: { x: 0.5, y: 0.5, zoom: 1 },
			// Photo verticale dans un montage horizontal (ou l'inverse) : entière, sur fond flou.
			fond: ph.orientation === 'portrait' && brief.format === '16:9' ? 'flou' : 'remplir',
			gel: false,
			accents: [],
			note: 'Photo'
		});
	}

	const places = placer(clips);

	// Plans de coupe proposés par l'IA, posés par-dessus les passages parlés (la voix continue).
	const superpositions: Montage['superpositions'] = [];
	places.forEach((pl, i) => {
		for (const b of passages[i]?.ia?.broll ?? []) {
			const r = parId.get(b.rush_id);
			if (!r) continue;
			const debutRel = Math.max(0.3, Math.min(b.debut_relatif, pl.duree - 1));
			const place = pl.duree - debutRel - 0.2;
			const entreeB = Math.max(0, Math.min(b.entree, r.duree - 0.5));
			const longueur = Math.min(b.sortie - entreeB, place, r.duree - entreeB, 4); // un plan de coupe : 4 s au plus
			if (longueur < 0.8) continue;
			superpositions.push({ id: nid('s'), rush_id: r.id, debut: pl.debut + debutRel, entree: entreeB, sortie: entreeB + longueur, vitesse: 1, volume: 0, cadrage: { x: 0.5, y: 0.5, zoom: 1 }, style: b.style === 'carte' ? 'carte' : 'plein' });
		}
	});
	const dureeTotale = places.length ? places[places.length - 1].debut + places[places.length - 1].duree : 0;

	// Logos et images (bibliothèque) : avec retenue, jamais deux en même temps, un toutes les 8 s au plus.
	const images: Montage['images'] = [];
	const imagesConnues = new Set((e.images ?? []).filter(estLogo).map((x) => x.id));
	places.forEach((pl, i) => {
		for (const l of passages[i]?.ia?.logos ?? []) {
			if (!imagesConnues.has(l.image_id)) continue;
			const debut = pl.debut + Math.max(0, Math.min(Number(l.debut_relatif) || 0, pl.duree - 1));
			const duree = Math.max(1.5, Math.min(Number(l.duree) || 3, 4, dureeTotale - debut));
			if (duree < 1 || images.some((x) => debut < x.debut + x.duree + 8 && debut + duree > x.debut - 8)) continue;
			const position = (POSITIONS_IMAGE as readonly string[]).includes(l.position ?? '') ? (l.position as ImageEcran['position']) : 'haut_droite';
			images.push({ id: nid('i'), image_id: l.image_id, debut, duree, position, taille: position === 'centre' ? 0.32 : 0.18, animation: 'pop', video: false, cadre: 'aucun', auto: false });
		}
	});

	// --- 4. Textes : titre, lieux
	const textes: Texte[] = [];
	const titre = (e.plan?.titre || brief.titre || e.titreProjet || '').trim();
	if (titre && dureeTotale > 3) {
		// Le titre ne se pose pas sur un visage : en haut quand on commence face caméra.
		textes.push({ id: nid('t'), debut: 0.3, duree: Math.min(3.2, dureeTotale * 0.3), texte: titre, style: 'titre', position: passages[0]?.parole ? 'haut' : 'centre', animation: brief.rythme === 'dynamique' ? 'pop' : 'fondu', couleur: '#ffffff', taille: 1, traductions: {} });
	}
	let dernierLieu = '';
	places.forEach((p, i) => {
		const pass = passages[i];
		if (pass?.ia?.texte) {
			textes.push({ id: nid('t'), debut: p.debut + 0.2, duree: Math.min(3, p.duree), texte: pass.ia.texte, style: pass.ia.style_texte ?? 'legende', position: 'bas', animation: 'glisse', couleur: '#ffffff', taille: 1, traductions: {} });
			return;
		}
		if (!brief.titres_lieux || !pass?.lieu) return;
		if (pass.lieu !== dernierLieu && p.debut > 2.5) {
			dernierLieu = pass.lieu;
			textes.push({ id: nid('t'), debut: p.debut + 0.3, duree: Math.min(2.8, Math.max(1.2, p.duree - 0.3)), texte: pass.lieu, style: 'lieu', position: 'bas', animation: 'glisse', couleur: '#ffffff', taille: 1, traductions: {} });
		} else if (!dernierLieu) dernierLieu = pass.lieu;
	});

	// --- 5. Parole, sous-titres, musique
	const parole: [number, number][] = [];
	for (const p of places) {
		const a = e.analyses[p.clip.rush_id];
		if (!a || p.clip.volume === 0) continue;
		for (const [pd, pf] of zonesParole(a)) {
			const debut = Math.max(pd, p.clip.entree);
			const fin = Math.min(pf, p.clip.sortie);
			if (fin - debut > 0.2) parole.push([p.debut + (debut - p.clip.entree) / p.clip.vitesse, p.debut + (fin - p.clip.entree) / p.clip.vitesse]);
		}
	}
	const langue = Object.values(e.analyses).find((a) => a.langue)?.langue ?? 'fr';
	// Style de Nicolas : une ligne courte (5 mots au plus), en bas, discrète, mots-clés en jaune.
	const modeleSt = 'reels' as const;
	const motsCles = e.plan?.mots_cles ?? [];
	const lignes = lignesSousTitres(places, e.analyses, 'reels', motsCles);

	const musiques = musiqueChoisie && dureeTotale > 1 ? enchainerMusiques([musiqueChoisie, ...alternatives], dureeTotale, parole.length ? 0.4 : 0.7) : [];

	// Garde-fous : jamais de texte trop long ni de ligne vide ou à l'envers (le montage serait refusé).
	for (const t of textes) t.texte = t.texte.slice(0, 300) || ' ';
	const lignesPropres = lignes
		.filter((l) => l.fin - l.debut > 0.05 && l.texte.trim())
		.map((l) => ({ ...l, texte: l.texte.slice(0, 300), mots: l.mots.filter((m) => m.fin >= m.debut).map((m) => ({ ...m, texte: m.texte.slice(0, 80) })) }));

	const montageBrut = Montage.parse({
		titre: (titre || 'Mon montage').slice(0, 120),
		format: brief.format,
		fps: brief.fps,
		clips: clips.slice(0, 800),
		superpositions: superpositions.slice(0, 200),
		textes: textes.slice(0, 200),
		sous_titres: {
			actif: brief.sous_titres && lignesPropres.length > 0,
			langue,
			langue_origine: langue,
			style: { modele: modeleSt, position: 'bas' },
			mots_cles: motsCles,
			pistes: lignesPropres.length ? { [langue]: lignesPropres } : {}
		},
		musiques,
		images,
		look: { preset: e.plan?.look ?? brief.look },
		parole: zonesDeParole(parole),
		beats: beatsMusique.filter((b) => b <= Math.min(dureeTotale, musiqueChoisie?.duree || dureeTotale)).slice(0, 5000)
	});
	// Garde-fous : parole toujours audible, textes jamais sur les sous-titres, effets avec retenue.
	const montage = Montage.parse(gardeFous(montageBrut, e.analyses, new Set(e.rushes.filter((r) => r.son).map((r) => r.id)), new Set(e.rushes.filter((r) => r.type === 'ambiance').map((r) => r.id))));

	// --- 6. Résumé en français
	const dureeRushes = rushes.reduce((s, r) => s + r.duree, 0);
	const retires = parIA ? 0 : candidats.filter((c) => c.score < 0.35).length;
	const morceaux = [`${formaterDuree(dureeTotale)} gardées sur ${formaterDuree(dureeRushes)} de rushes`, `${clips.length} plans`];
	if (photos.length) morceaux.push(`${photos.length} photo${photos.length > 1 ? 's' : ''}`);
	const idsVideo = new Set(rushes.map((r) => r.id));
	const rushesUtilises = new Set(clips.map((c) => c.rush_id).filter((id) => idsVideo.has(id))).size;
	if (rushesUtilises < rushes.length) morceaux.push(`${rushes.length - rushesUtilises} rush(es) non utilisé(s)`);
	if (retires) morceaux.push(`${retires} passage(s) flou(s), sombre(s) ou tremblé(s) écarté(s)`);
	morceaux.push(musiqueChoisie ? `musique : ${musiqueChoisie.nom}` : brief.musique ? 'pas de musique (ajoute des morceaux dans « Musiques »)' : 'sans musique');
	const resume = (e.plan?.resume ? `${e.plan.resume.trim()} — ` : '') + morceaux.join(', ') + '.';

	return { montage, resume, musique: musiqueChoisie, alternatives };
}

/**
 * Après une modification des plans (éditeur, chat) : recalcule les moments de parole et les
 * sous-titres de la langue d'origine à partir des transcriptions. Les traductions sont gardées
 * seulement si les plans n'ont pas changé.
 */
export function rafraichirParole(montage: Montage, analyses: Record<string, AnalyseRush>, plansChanges = true): Montage {
	const places = placer(montage.clips);
	const parole: [number, number][] = [];
	for (const p of places) {
		const a = analyses[p.clip.rush_id];
		if (!a || p.clip.volume === 0) continue;
		for (const [pd, pf] of zonesParole(a)) {
			const debut = Math.max(pd, p.clip.entree);
			const fin = Math.min(pf, p.clip.sortie);
			if (fin - debut > 0.2) parole.push([p.debut + (debut - p.clip.entree) / p.clip.vitesse, p.debut + (fin - p.clip.entree) / p.clip.vitesse]);
		}
	}
	const st = montage.sous_titres;
	// Le monteur a corrigé ses sous-titres à la main : on ne les régénère JAMAIS depuis la
	// transcription (sinon ses corrections seraient effacées à chaque coupe/rognage) ; on ne
	// rafraîchit que les moments de parole (pour le ducking de la musique).
	if (st.manuel) return Montage.parse({ ...montage, parole: zonesDeParole(parole) });
	const origine = st.langue_origine || 'fr';
	const lignes = lignesSousTitres(places, analyses, st.style.modele === 'reels' ? 'reels' : st.style.modele === 'karaoke' || st.style.modele === 'gros_centre' ? 'court' : 'long', st.mots_cles);
	const pistes = plansChanges ? { [origine]: lignes } : { ...st.pistes, [origine]: lignes };
	return Montage.parse({ ...montage, parole: zonesDeParole(parole), sous_titres: { ...st, pistes, langue: pistes[st.langue] ? st.langue : origine } });
}
