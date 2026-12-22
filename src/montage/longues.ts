// Longues prises (vlog, GoPro, caméra qui tourne plusieurs minutes) et longs films.
// Une courte vidéo de travail = une prise, montée une seule fois. Une longue prise contient au
// contraire PLUSIEURS bons moments : Claude la regarde par tranches et note les passages à garder
// (« extraits ») ; le montage peut en utiliser autant qu'il veut, jamais deux fois le même instant.
// Un film long est monté par chapitres. Fonctions pures, testées dans tests/longues.test.ts.
import { affinerPassage } from './affiner';
import type { AnalyseRush, Extrait, FicheRush } from './analyse';

/** À partir de cette durée (secondes), une vidéo peut donner plusieurs passages. */
export const PRISE_LONGUE = 120;
export const estLongue = (duree: number) => duree > PRISE_LONGUE;

/** Nombre d'images à regarder : serré pour une courte vidéo, une toutes les 4 s pour une longue. */
export const nombreImages = (duree: number, court = 48, max = 360) => (estLongue(duree) ? Math.min(max, Math.max(54, Math.ceil(duree / 4))) : court);

export interface Fenetre {
	debut: number;
	fin: number;
	planches: number[]; // indices des planches de 9 images
}

/** Tranches d'une vidéo : des planches entières (6 au plus, soit 54 images par regard). */
export function fenetres(instants: number[], nbPlanches: number, duree: number, parFenetre = 6): Fenetre[] {
	const n = Math.max(1, Math.ceil(nbPlanches / parFenetre));
	const taille = Math.ceil(nbPlanches / n);
	const out: Fenetre[] = [];
	for (let k = 0; k * taille < nbPlanches; k++) {
		const planches = Array.from({ length: Math.min(taille, nbPlanches - k * taille) }, (_, i) => k * taille + i);
		const suivante = instants[(k + 1) * taille * 9];
		out.push({ debut: k === 0 ? 0 : (instants[k * taille * 9] ?? 0), fin: suivante ?? duree, planches });
	}
	return out;
}

const arrondi = (x: number) => Math.round(x * 100) / 100;

/** Extraits proposés par Claude → passages exacts : jamais dans un mot, dans l'ordre, sans chevauchement. */
export function nettoyerExtraits(bruts: Partial<Extrait>[], a: AnalyseRush | undefined, duree: number): Extrait[] {
	const liste = bruts
		.map((x) => ({ type: x.type === 'ambiance' ? ('ambiance' as const) : ('parole' as const), debut: Number(x.debut), fin: Number(x.fin), sujet: String(x.sujet ?? '').slice(0, 300), note: Math.max(1, Math.min(10, Number(x.note) || 5)) }))
		.filter((x) => Number.isFinite(x.debut) && Number.isFinite(x.fin) && x.fin > x.debut)
		.map((x) => {
			if (x.type === 'ambiance') return { ...x, debut: Math.max(0, x.debut), fin: Math.min(duree, x.fin, x.debut + 15) };
			const p = affinerPassage(x.debut, x.fin, a, duree);
			return p ? { ...x, debut: p.entree, fin: p.sortie } : { ...x, fin: x.debut };
		})
		.sort((x, y) => x.debut - y.debut);
	const out: Extrait[] = [];
	for (const x of liste) {
		const prec = out[out.length - 1];
		if (prec && x.debut < prec.fin) {
			// La parole passe avant l'image : c'est le plan d'ambiance qui est raccourci.
			if (prec.type === 'ambiance' && x.type === 'parole') prec.fin = arrondi(x.debut);
			else x.debut = prec.fin;
			if (prec.fin - prec.debut < 1) out.pop();
		}
		if (x.fin - x.debut >= 1) out.push({ ...x, debut: arrondi(x.debut), fin: arrondi(x.fin) });
	}
	return out;
}

/** Une seule fiche pour une longue vidéo, à partir de ce que Claude a vu dans chaque tranche. */
export function fusionnerFiches(parts: { resume: string; fiche: FicheRush }[], extraits: Extrait[]): FicheRush {
	const parole = extraits.some((x) => x.type === 'parole');
	const premiere = parts[0].fiche;
	const notes = extraits.map((x) => x.note);
	return {
		...premiere,
		type: extraits.length ? (parole ? 'parole' : 'ambiance') : parts.every((p) => p.fiche.type === 'exclu') ? 'exclu' : 'ratee',
		qui_parle: parts.map((p) => p.fiche.qui_parle).find((q) => q && !/^personne/i.test(q)) ?? premiere.qui_parle,
		resume: parts.map((p) => p.fiche.resume || p.resume).filter(Boolean).join(' ').slice(0, 1500),
		raison: extraits.length ? `Longue vidéo : ${extraits.length} bon${extraits.length > 1 ? 's' : ''} moment${extraits.length > 1 ? 's' : ''} repéré${extraits.length > 1 ? 's' : ''}.` : premiere.raison || 'Aucun moment à garder dans cette longue vidéo.',
		debut_utile: 0,
		fin_utile: -1,
		note: notes.length ? Math.round(notes.reduce((x, y) => x + y, 0) / notes.length) : 2,
		choisie: extraits.length > 0,
		extraits
	};
}

/**
 * Lots de vidéos comparées ensemble pour choisir les prises : on coupe là où la caméra s'est arrêtée
 * le plus longtemps, pour ne pas séparer deux prises de la même scène.
 */
export function decouperLots<T extends { date: string | null }>(liste: T[], max = 24): T[][] {
	const lots: T[][] = [];
	let reste = liste;
	while (reste.length > max) {
		let coupe = max;
		let pire = -1;
		for (let i = Math.ceil(max * 0.6); i <= max; i++) {
			const ecart = Date.parse(reste[i].date ?? '') - Date.parse(reste[i - 1].date ?? '');
			if (ecart > pire) [pire, coupe] = [ecart, i];
		}
		lots.push(reste.slice(0, coupe));
		reste = reste.slice(coupe);
	}
	if (reste.length) lots.push(reste);
	return lots;
}

/** Chapitres d'un long film : chacun reçoit sa part des passages et de la durée voulue. */
export function decouperChapitres<T extends { rush_id: string; duree: number; alerte?: string }>(cands: T[], cible: number): { candidats: T[]; cible: number }[] {
	const nb = cible <= 600 && cands.length <= 160 ? 1 : Math.max(Math.ceil(cible / 420), Math.ceil(cands.length / 160));
	const utile = (l: T[]) => l.reduce((s, c) => s + (c.alerte ? 0 : c.duree), 0);
	const total = utile(cands);
	if (nb < 2 || !total) return [{ candidats: cands, cible }];
	const part = total / nb;
	const parties: T[][] = [[]];
	let cumul = 0;
	cands.forEach((c, i) => {
		const seuil = part * parties.length;
		const changeDeVideo = i > 0 && cands[i - 1].rush_id !== c.rush_id;
		if (parties.length < nb && parties[parties.length - 1].length && (changeDeVideo ? cumul >= seuil : cumul >= seuil + part * 0.4)) parties.push([]);
		parties[parties.length - 1].push(c);
		cumul += c.alerte ? 0 : c.duree;
	});
	return parties.filter((p) => utile(p) > 0).map((p) => ({ candidats: p, cible: (cible * utile(p)) / total }));
}

/** Fait `travail` sur chaque élément, `n` à la fois, en gardant l'ordre. */
export async function enParallele<T, R>(liste: T[], n: number, travail: (x: T, i: number) => Promise<R>): Promise<R[]> {
	const out = new Array<R>(liste.length);
	let suivant = 0;
	await Promise.all(
		Array.from({ length: Math.min(n, liste.length) }, async () => {
			while (suivant < liste.length) {
				const i = suivant++;
				out[i] = await travail(liste[i], i);
			}
		})
	);
	return out;
}
