// Actions d'édition sur le montage (fonctions pures, testées dans tests/actions.test.ts).
import type { AnalyseRush } from '../montage/analyse';
import { caleSurBeat, dureeClip, placer, planA, tempsSource } from '../montage/plan';
import type { Clip, Montage, Texte } from '../montage/schema';

type Id = () => string;

export function supprimerClip(m: Montage, id: string): Montage {
	const i = m.clips.findIndex((c) => c.id === id);
	if (i < 0) return m;
	const clips = m.clips.filter((c) => c.id !== id);
	if (i === 0 && clips[0]) clips[0] = { ...clips[0], transition: undefined };
	return { ...m, clips };
}

export function dupliquerClip(m: Montage, id: string, nid: Id): Montage {
	const i = m.clips.findIndex((c) => c.id === id);
	if (i < 0) return m;
	const copie: Clip = { ...structuredClone(m.clips[i]), id: nid(), transition: undefined };
	return { ...m, clips: [...m.clips.slice(0, i + 1), copie, ...m.clips.slice(i + 1)] };
}

export function deplacerClip(m: Montage, id: string, sens: -1 | 1): Montage {
	const i = m.clips.findIndex((c) => c.id === id);
	const j = i + sens;
	if (i < 0 || j < 0 || j >= m.clips.length) return m;
	const clips = [...m.clips];
	[clips[i], clips[j]] = [clips[j], clips[i]];
	if (clips[0].transition) clips[0] = { ...clips[0], transition: undefined };
	return { ...m, clips };
}

/** Ajoute un passage d'un rush après le plan sous la tête de lecture (ou à la fin). */
export function insererRush(m: Montage, rush: { id: string; duree: number }, t: number | null, nid: Id, longueur = 4): Montage {
	const marge = Math.min(0.5, rush.duree * 0.1);
	const entree = marge;
	const sortie = Math.min(rush.duree - Math.min(0.2, rush.duree * 0.05), entree + longueur);
	if (sortie - entree < 0.25) return m;
	const clip: Clip = { id: nid(), rush_id: rush.id, entree, sortie, vitesse: 1, volume: 1, effets: [], cadrage: { x: 0.5, y: 0.5, zoom: 1 }, fond: 'remplir', gel: false, accents: [] };
	const p = t === null ? null : planA(m.clips, t);
	const i = p ? p.index + 1 : m.clips.length;
	return { ...m, clips: [...m.clips.slice(0, i), clip, ...m.clips.slice(i)] };
}

/** Remplace la source d'un plan par un autre rush, en gardant la même durée si possible. */
export function remplacerRush(m: Montage, id: string, rush: { id: string; duree: number }): Montage {
	return {
		...m,
		clips: m.clips.map((c) => {
			if (c.id !== id) return c;
			const longueur = Math.min(c.sortie - c.entree, rush.duree - 0.2);
			const entree = Math.max(0, Math.min(0.5, rush.duree - longueur - 0.1));
			return { ...c, rush_id: rush.id, entree, sortie: entree + Math.max(0.25, longueur), cadrage: { x: 0.5, y: 0.5, zoom: 1 } };
		})
	};
}

export function ajouterSuperposition(m: Montage, rush: { id: string; duree: number }, t: number, nid: Id, longueur = 3): Montage {
	const entree = Math.min(0.5, rush.duree * 0.1);
	const sortie = Math.min(rush.duree - 0.1, entree + longueur);
	if (sortie - entree < 0.25) return m;
	return { ...m, superpositions: [...m.superpositions, { id: nid(), rush_id: rush.id, debut: Math.max(0, t), entree, sortie, vitesse: 1, volume: 0, cadrage: { x: 0.5, y: 0.5, zoom: 1 }, style: 'plein' }] };
}

/** Une photo plein écran devient une carte posée sur la vidéo qui suit (ou qui précède si c'est la fin). */
export function incrusterPhoto(m: Montage, clipId: string, nid: Id): { montage: Montage; id: string } | null {
	const i = m.clips.findIndex((c) => c.id === clipId);
	if (i < 0 || m.clips.length < 2 || m.superpositions.length >= 200) return null;
	const c = m.clips[i];
	const apres = supprimerClip(m, clipId);
	const total = dureeTotale(apres);
	const duree = Math.min(c.sortie - c.entree, Math.max(0.5, total - 0.2));
	const debut = Math.max(0, Math.min((placer(m.clips)[i]?.debut ?? 0) + 0.5, total - duree - 0.1));
	const id = nid();
	return { montage: { ...apres, superpositions: [...apres.superpositions, { id, rush_id: c.rush_id, debut, entree: 0, sortie: duree, vitesse: 1, volume: 0, cadrage: c.cadrage, style: 'carte' }] }, id };
}

/** L'inverse : la photo incrustée redevient un plan plein écran, à l'endroit où elle apparaissait. */
export function photoPleinEcran(m: Montage, id: string, nid: Id): { montage: Montage; id: string } | null {
	const s = m.superpositions.find((x) => x.id === id);
	if (!s) return null;
	const nouveau = nid();
	const places = placer(m.clips);
	const i = places.findIndex((p) => p.debut >= s.debut - 0.6);
	const clip: Clip = { id: nouveau, rush_id: s.rush_id, entree: 0, sortie: s.sortie - s.entree, vitesse: 1, volume: 0, effets: [], cadrage: s.cadrage, fond: 'remplir', gel: false, accents: [] };
	const k = i < 0 ? m.clips.length : Math.max(1, i);
	return { montage: { ...m, superpositions: m.superpositions.filter((x) => x.id !== id), clips: [...m.clips.slice(0, k), clip, ...m.clips.slice(k)] }, id: nouveau };
}

export function ajouterTexte(m: Montage, t: number, nid: Id, modele: Partial<Texte> = {}): { montage: Montage; id: string } {
	const id = nid();
	const texte: Texte = {
		id,
		debut: Math.max(0, t),
		duree: 3,
		texte: 'Ton texte',
		style: 'titre',
		position: 'centre',
		animation: 'fondu',
		couleur: '#ffffff',
		taille: 1,
		traductions: {},
		...modele
	};
	return { montage: { ...m, textes: [...m.textes, texte] }, id };
}

/** Cale la fin de chaque plan sur le temps fort de la musique le plus proche (sans couper la parole). */
export function calerSurBeats(m: Montage, tolerance = 0.3): Montage {
	if (m.beats.length < 2) return m;
	const clips = [...m.clips];
	for (let i = 0; i < clips.length - 1; i++) {
		const p = placer(clips)[i];
		const fin = p.debut + p.duree;
		const cible = caleSurBeat(fin, m.beats, tolerance);
		const delta = (cible - fin) * clips[i].vitesse;
		const parle = m.parole.some(([a, b]) => fin > a + 0.05 && fin < b - 0.05);
		if (!parle && Math.abs(delta) > 0.01 && clips[i].sortie + delta - clips[i].entree >= 0.4) clips[i] = { ...clips[i], sortie: clips[i].sortie + delta };
	}
	return { ...m, clips };
}

/** Arrêt sur image à la tête de lecture : le plan est coupé et une image figée est insérée. */
export function arretSurImage(m: Montage, t: number, nid: Id, duree = 2): Montage {
	const p = planA(m.clips, t);
	if (!p) return m;
	const s = tempsSource(p, t);
	const gel: Clip = { ...p.clip, id: nid(), entree: s, sortie: s + duree, vitesse: 1, gel: true, transition: undefined, effets: [] };
	const avant: Clip = { ...p.clip, sortie: Math.max(p.clip.entree + 0.2, s) };
	const apres: Clip = { ...p.clip, id: nid(), entree: s, transition: undefined };
	const parties = [s - p.clip.entree >= 0.2 ? avant : null, gel, p.clip.sortie - s >= 0.2 ? apres : null].filter(Boolean) as Clip[];
	return { ...m, clips: [...m.clips.slice(0, p.index), ...parties, ...m.clips.slice(p.index + 1)] };
}

/** Effets calés sur la musique : un punch-in sur les plans qui commencent sur un temps fort (1 sur 3). */
export function effetsSurBeats(m: Montage, tolerance = 0.08): Montage {
	if (m.beats.length < 2) return m;
	let n = 0;
	const places = placer(m.clips);
	return {
		...m,
		clips: m.clips.map((c, i) => {
			const debut = places[i].debut;
			const surBeat = m.beats.some((b) => Math.abs(b - debut) <= tolerance);
			const parle = m.parole.some(([a, b]) => debut >= a && debut <= b);
			if (!surBeat || parle || i === 0 || c.effets.some((e) => e.type === 'punch_in')) return c;
			n++;
			return n % 3 === 1 ? { ...c, effets: [...c.effets, { type: 'punch_in' as const, intensite: 0.4 }].slice(-4) } : c;
		})
	};
}

/** Recadrage intelligent : chaque plan vise le sujet repéré par l'analyse (sinon le centre). */
export function recadrageAuto(m: Montage, analyses: Record<string, AnalyseRush>): Montage {
	return {
		...m,
		clips: m.clips.map((c) => {
			const a = analyses[c.rush_id];
			const proches = a?.moments.filter((x) => x.t >= c.entree - 2 && x.t <= c.sortie + 2) ?? [];
			if (!proches.length) return { ...c, cadrage: { ...c.cadrage, x: 0.5, y: 0.5 } };
			const x = proches.reduce((s, p) => s + p.sujet_x, 0) / proches.length;
			const y = proches.reduce((s, p) => s + p.sujet_y, 0) / proches.length;
			return { ...c, cadrage: { ...c.cadrage, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 } };
		})
	};
}

export function changerFormat(m: Montage, format: Montage['format'], analyses: Record<string, AnalyseRush>): Montage {
	const suivant = { ...m, format };
	return recadrageAuto(suivant, analyses);
}

/** Plan sous la tête de lecture et temps dans son rush. */
export function sousTete(m: Montage, t: number): { clip: Clip; index: number; source: number } | null {
	const p = planA(m.clips, t);
	return p ? { clip: p.clip, index: p.index, source: tempsSource(p, t) } : null;
}

export const dureeTotale = (m: Montage) => {
	const p = placer(m.clips);
	return p.length ? p[p.length - 1].debut + p[p.length - 1].duree : 0;
};

export { dureeClip };
