import { dureeMontage } from '../plan';
import { FORMATS, type Montage } from '../schema';

export type Qualite = '720p' | '1080p' | '4k';

/** Taille de l'image selon le format et la qualité (petit côté = 720, 1080 ou 2160). */
export function dimensions(format: Montage['format'], qualite: Qualite = '1080p'): { width: number; height: number } {
	const [l, h] = FORMATS[format];
	const facteur = qualite === '720p' ? 720 / 1080 : qualite === '4k' ? 2 : 1;
	const pair = (x: number) => Math.round((x * facteur) / 2) * 2;
	return { width: pair(l), height: pair(h) };
}

export function dureeImages(m: Montage): number {
	const fin = Math.max(
		dureeMontage(m),
		...m.textes.map((t) => t.debut + t.duree),
		...m.superpositions.map((s) => s.debut + (s.sortie - s.entree) / s.vitesse),
		0.5
	);
	return Math.max(1, Math.round(fin * m.fps));
}
