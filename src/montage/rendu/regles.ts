// Petites règles de rendu communes à l'aperçu (Composition.tsx, Remotion) et à l'export sur l'appareil
// (renduCanvas.ts). Module pur, sans React ni Remotion : il tourne aussi dans le Web Worker d'export.
import type { Clip, Texte } from '../schema';

/** Zoom d'accent (punch-in) : cadre resserré d'un coup, avec 2 images d'adoucissement. */
export function zoomAccent(accents: Clip['accents'], t: number): number {
	for (const a of accents) {
		if (t < a.t || t > a.t + a.duree) continue;
		const entree = Math.min(1, (t - a.t) / 0.06);
		return 1 + (a.zoom - 1) * entree;
	}
	return 1;
}

/** Mot-clé à mettre en couleur : un mot long et parlant, environ une ligne sur trois. */
const VIDES = /^(parce|comme|alors|quand|toujours|vraiment|beaucoup|maintenant|aujourd|quelque|because|really|actually)/i;
export function ligneEnValeur(texte: string, index: number): boolean {
	if (index % 3 !== 1) return false;
	return texte.split(/\s+/).some((m) => m.replace(/[^\p{L}]/gu, '').length >= 7 && !VIDES.test(m));
}

/** Taille des textes (pour une image de 1080 px de large) et police par défaut de chaque style. */
export const TAILLES_TEXTE: Record<Texte['style'], number> = { titre: 92, lieu: 44, date: 34, legende: 42, gros: 130, chapitre: 64 };
export const policeTexte = (t: Pick<Texte, 'police' | 'style'>) => t.police ?? (t.style === 'titre' || t.style === 'gros' ? 'Montserrat' : t.style === 'chapitre' ? 'Playfair Display' : 'Inter');

/** Ressort amorti de 0 vers 1 (même formule que `spring` de Remotion). */
export function ressort(t: number, amortissement: number, raideur: number): number {
	if (t <= 0) return 0;
	const w0 = Math.sqrt(raideur);
	const z = amortissement / (2 * w0);
	if (z >= 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
	const wd = w0 * Math.sqrt(1 - z * z);
	return 1 - Math.exp(-z * w0 * t) * (((z * w0) / wd) * Math.sin(wd * t) + Math.cos(wd * t));
}

/** Progression bornée de 0 à 1 entre a et b. */
export const rampe = (x: number, a: number, b: number) => (b <= a ? (x >= b ? 1 : 0) : Math.max(0, Math.min(1, (x - a) / (b - a))));

/** Coupe un texte en lignes qui tiennent dans `max` (les retours à la ligne écrits sont gardés). */
export function couperEnLignes(texte: string, max: number, mesurer: (t: string) => number): string[] {
	const out: string[] = [];
	for (const bloc of texte.split('\n')) {
		let ligne = '';
		for (const mot of bloc.split(' ')) {
			const essai = ligne ? `${ligne} ${mot}` : mot;
			if (ligne && mesurer(essai) > max) {
				out.push(ligne);
				ligne = mot;
			} else ligne = essai;
		}
		out.push(ligne);
	}
	return out;
}
