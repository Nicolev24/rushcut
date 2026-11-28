// Calculs de placement dans le temps (purs, testés dans tests/plan.test.ts).
import type { Clip, Montage, Transition } from './schema';

export const dureeClip = (c: Pick<Clip, 'entree' | 'sortie' | 'vitesse'>) => Math.max(0, (c.sortie - c.entree) / (c.vitesse || 1));

/** Durée réelle d'une transition avant le plan i (jamais plus de 45 % du plus court des deux plans). */
export function dureeTransition(clips: Clip[], i: number): number {
	const t: Transition | undefined = clips[i]?.transition;
	if (i === 0 || !t || t.type === 'coupe') return 0;
	const max = 0.45 * Math.min(dureeClip(clips[i - 1]), dureeClip(clips[i]));
	return Math.max(0, Math.min(t.duree, max));
}

export interface Place {
	clip: Clip;
	index: number;
	debut: number; // dans le montage
	duree: number;
	transition: number; // chevauchement avec le plan précédent
}

export function placer(clips: Clip[]): Place[] {
	const sortie: Place[] = [];
	let t = 0;
	clips.forEach((clip, index) => {
		const tr = dureeTransition(clips, index);
		const debut = Math.max(0, t - tr);
		const duree = dureeClip(clip);
		sortie.push({ clip, index, debut, duree, transition: tr });
		t = debut + duree;
	});
	return sortie;
}

export function dureeMontage(m: Pick<Montage, 'clips' | 'superpositions' | 'textes'>): number {
	const places = placer(m.clips);
	const fin = places.length ? places[places.length - 1].debut + places[places.length - 1].duree : 0;
	return fin;
}

/** Plan affiché à l'instant t (le dernier qui a commencé). */
export function planA(clips: Clip[], t: number): Place | null {
	const places = placer(clips);
	let trouve: Place | null = null;
	for (const p of places) if (p.debut <= t + 1e-6 && t < p.debut + p.duree) trouve = p;
	return trouve;
}

/** Temps dans le rush d'origine pour un instant du montage. */
export function tempsSource(p: Place, t: number): number {
	return p.clip.entree + (t - p.debut) * (p.clip.vitesse || 1);
}

export const enImages = (s: number, fps: number) => Math.max(0, Math.round(s * fps));

/** Coupe un plan en deux à l'instant t du montage. Renvoie les nouveaux plans (ou null si trop près d'un bord). */
export function couperA(clips: Clip[], t: number, nouvelId: () => string): Clip[] | null {
	const p = planA(clips, t);
	if (!p) return null;
	const s = tempsSource(p, t);
	if (s - p.clip.entree < 0.2 || p.clip.sortie - s < 0.2) return null;
	const a: Clip = { ...p.clip, sortie: s };
	const b: Clip = { ...p.clip, id: nouvelId(), entree: s, transition: undefined, effets: [] };
	return [...clips.slice(0, p.index), a, b, ...clips.slice(p.index + 1)];
}

/** Intervalles fusionnés et triés. */
export function fusionner(intervalles: [number, number][], ecartMax = 0.3): [number, number][] {
	const tries = intervalles.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
	const out: [number, number][] = [];
	for (const [a, b] of tries) {
		const dernier = out[out.length - 1];
		if (dernier && a <= dernier[1] + ecartMax) dernier[1] = Math.max(dernier[1], b);
		else out.push([a, b]);
	}
	return out;
}

/** Volume de la musique à l'instant t (fondus + baisse pendant la parole). */
export function volumeMusique(
	m: { debut: number; duree: number; volume: number; fondu_entree: number; fondu_sortie: number; ducking: boolean; niveau_ducking: number },
	parole: [number, number][],
	t: number
): number {
	const local = t - m.debut;
	if (local < 0 || local > m.duree) return 0;
	let v = m.volume;
	if (m.fondu_entree > 0 && local < m.fondu_entree) v *= local / m.fondu_entree;
	if (m.fondu_sortie > 0 && m.duree - local < m.fondu_sortie) v *= Math.max(0, (m.duree - local) / m.fondu_sortie);
	if (m.ducking && parole.length) {
		// baisse progressive (0,25 s) autour de chaque moment de parole
		let facteur = 1;
		for (const [a, b] of parole) {
			if (t >= a - 0.25 && t <= b + 0.25) {
				const dedans = t >= a && t <= b ? 1 : t < a ? 1 - (a - t) / 0.25 : 1 - (t - b) / 0.25;
				facteur = Math.min(facteur, 1 - (1 - m.niveau_ducking) * Math.max(0, Math.min(1, dedans)));
			}
		}
		v *= facteur;
	}
	return Math.max(0, v);
}

/** Point de coupe le plus proche sur un temps fort de la musique (si à moins de `tolerance`). */
export function caleSurBeat(t: number, beats: number[], tolerance = 0.25): number {
	let meilleur = t;
	let ecart = tolerance;
	for (const b of beats) {
		const e = Math.abs(b - t);
		if (e < ecart) {
			ecart = e;
			meilleur = b;
		}
	}
	return meilleur;
}
