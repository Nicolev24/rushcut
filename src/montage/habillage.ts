// Pose dans le montage les éléments d'habillage décidés par Claude et fabriqués par la machine :
// logos (pastille dans un coin), capture animée d'un site (vignette), étapes dans une app (encart).
// Avec retenue : jamais deux éléments en même temps, ni sur un plan de coupe en vignette, un toutes
// les 8 s au plus. Fonction pure, testée dans tests/habillage.test.ts.
import { dureeMontage, placer } from './plan';
import type { Encart, ImageEcran, Montage } from './schema';

export interface ElementHabillage {
	type: 'logo' | 'site' | 'app';
	debut: number;
	duree: number;
	marque: string;
	site: string;
	page: string;
	cible: string[];
	app: string;
	titre: string;
	etapes: string[];
	raison?: string;
	/** Rempli à la fabrication */
	image_id?: string;
	captures?: string[];
	icone?: string;
	note?: string;
}

const ECART = 8;
let n = 0;
const nid = (p: string) => `${p}${(++n).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

/** Où est le sujet (visage) à l'instant t du montage ? (x, y entre 0 et 1) */
export function sujetA(m: Montage, analyses: Record<string, { moments: { t: number; sujet_x: number; sujet_y: number }[] }>, t: number): { x: number; y: number } | null {
	const p = placer(m.clips).find((x) => t >= x.debut && t < x.debut + x.duree);
	if (!p) return null;
	const source = p.clip.entree + (t - p.debut) * p.clip.vitesse;
	const moments = analyses[p.clip.rush_id]?.moments ?? [];
	let best: { t: number; sujet_x: number; sujet_y: number } | null = null;
	for (const mo of moments) if (!best || Math.abs(mo.t - source) < Math.abs(best.t - source)) best = mo;
	return best && Math.abs(best.t - source) < 4 ? { x: best.sujet_x, y: best.sujet_y } : null;
}

export function placerHabillage(m: Montage, elements: ElementHabillage[], sujet: (t: number) => { x: number; y: number } | null = () => null): Montage {
	const total = dureeMontage(m);
	// On repart des éléments posés à la main (les anciens éléments automatiques sont remplacés).
	const images: ImageEcran[] = m.images.filter((i) => !i.auto);
	const encarts: Encart[] = m.encarts.filter((e) => !e.auto);
	const occupe: [number, number][] = [
		...m.superpositions.filter((s) => s.style === 'carte').map((s) => [s.debut, s.debut + (s.sortie - s.entree) / s.vitesse] as [number, number]),
		...images.map((i) => [i.debut, i.debut + i.duree] as [number, number]),
		...encarts.map((e) => [e.debut, e.debut + e.duree] as [number, number])
	];
	const libre = (d: number, f: number) => !occupe.some(([x, y]) => d < y + ECART / 2 && f > x - ECART / 2);
	for (const e of [...elements].sort((a, b) => a.debut - b.debut)) {
		const voulue = e.type === 'logo' ? Math.min(3.5, Math.max(2, e.duree)) : e.type === 'site' ? Math.min(7, Math.max(4, e.duree)) : Math.min(10, Math.max(5, e.duree, (e.etapes?.length ?? 1) * 2.2));
		let debut = Math.max(0.3, Math.min(e.debut, total - voulue - 0.3));
		if (total - debut < 1.5) continue;
		// Si la place est prise, on décale un peu (3 s au plus), sinon on renonce.
		let ok = libre(debut, debut + voulue);
		for (let k = 1; !ok && k <= 6; k++) {
			debut = Math.min(total - voulue - 0.3, e.debut + k * 0.5);
			ok = debut >= 0.3 && libre(debut, debut + voulue);
		}
		if (!ok) continue;
		const duree = Math.min(voulue, total - debut - 0.2);
		// Règle : un logo ne se pose jamais sur un visage → le coin du haut opposé au sujet.
		const s = sujet(debut + duree / 2);
		const coin = s && s.x > 0.55 ? 'haut_gauche' : 'haut_droite';
		if (e.type === 'logo' && e.image_id) images.push({ id: nid('i'), image_id: e.image_id, debut, duree, position: coin, taille: 0.15, animation: 'pop', video: false, cadre: 'pastille', auto: true, note: e.marque });
		else if (e.type === 'site' && e.image_id) images.push({ id: nid('i'), image_id: e.image_id, debut, duree, position: 'haut', taille: 0.5, animation: 'pop', video: true, cadre: 'carte', auto: true, note: e.note });
		else if (e.type === 'app' && e.etapes?.length) encarts.push({ id: nid('e'), debut, duree, titre: (e.titre || e.app).slice(0, 60), etapes: e.etapes.slice(0, 5).map((x) => x.slice(0, 60)), captures: (e.captures ?? []).slice(0, 5), icone: e.icone, auto: true });
		else continue;
		occupe.push([debut, debut + duree]);
	}
	return { ...m, images, encarts };
}
