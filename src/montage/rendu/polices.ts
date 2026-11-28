// Polices libres (licence OFL), hébergées par l'app elle-même (public/polices) :
// aucune dépendance à Google pendant l'aperçu ni pendant l'export.
import { staticFile } from 'remotion';
import type { POLICES } from '../schema';
import liste from './polices.json';

type Police = (typeof POLICES)[number];

let chargement: Promise<void> | null = null;

export function chargerPolices(): Promise<void> {
	if (chargement) return chargement;
	if (typeof document === 'undefined' || typeof FontFace === 'undefined') return (chargement = Promise.resolve());
	chargement = Promise.all(
		(liste as { famille: string; style: string; poids: string; fichier: string; plage: string }[]).map(async (p) => {
			try {
				const f = new FontFace(p.famille, `url(${staticFile(`polices/${p.fichier}`)}) format('woff2')`, {
					style: p.style,
					weight: p.poids,
					unicodeRange: p.plage,
					display: 'block'
				});
				document.fonts.add(f);
				await f.load();
			} catch {
				/* police indisponible : la police système prend le relais */
			}
		})
	).then(() => undefined);
	return chargement;
}

export function famille(p: Police): string {
	return `'${p}', -apple-system, 'Helvetica Neue', Arial, sans-serif`;
}
