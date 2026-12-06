// Export local « malin » (méthode 2) : on découpe le montage final en segments, en distinguant
//   • COPIE  : un bout d'un plan SANS rien par-dessus (ni sous-titre, ni texte, ni image, ni effet,
//              ni filtre, ni zoom, ni transition, ni recadrage, ni ralenti) → on recopie l'image
//              d'origine sans la refabriquer (ultra-rapide, qualité intacte) ;
//   • RENDU  : un bout avec quelque chose par-dessus → on refabrique l'image (canvas + ré-encodage).
// Le SON, lui, est toujours remixé à part (voix + musique + voix off). Fonctions pures, testées dans
// tests/planExport.test.ts.
import { placer, tempsSource } from './plan';
import type { Montage } from './schema';

export interface SegmentExport {
	type: 'copie' | 'rendu';
	debut: number; // sur la timeline finale (s)
	fin: number;
	rush_id: string; // plan source
	/** Temps dans le rush d'origine au début et à la fin du segment (pour la copie sans ré-encodage). */
	source_debut: number;
	source_fin: number;
	vitesse: number;
}

const EPS = 0.001;

/** Un plan est-il « copiable » visuellement sur toute sa durée (rien qui oblige à le refabriquer) ? */
function planSimple(clip: Montage['clips'][number], transition: number): boolean {
	return (
		transition < EPS &&
		clip.effets.length === 0 &&
		(clip.accents?.length ?? 0) === 0 &&
		(!clip.look || clip.look.preset === 'aucun') &&
		clip.fond === 'remplir' &&
		(clip.cadrage?.zoom ?? 1) <= 1 + EPS &&
		Math.abs((clip.vitesse || 1) - 1) < EPS &&
		!clip.gel
	);
}

/**
 * Découpe le montage en segments copie/rendu. Les frontières sont posées à chaque changement de plan
 * et à chaque apparition/disparition d'un élément par-dessus (texte, sous-titre, image, encart,
 * superposition). Un segment est « copie » seulement si son plan est simple ET rien ne le recouvre.
 */
export function planExport(m: Montage): SegmentExport[] {
	const places = placer(m.clips);
	if (!places.length) return [];
	const fin = places[places.length - 1].debut + places[places.length - 1].duree;

	// Moments (sur la timeline) où quelque chose est posé par-dessus l'image.
	const lignesSt = m.sous_titres?.actif ? (m.sous_titres.pistes[m.sous_titres.langue] ?? m.sous_titres.pistes[m.sous_titres.langue_origine] ?? []) : [];
	const couvertures: [number, number][] = [
		...m.textes.map((t) => [t.debut, t.debut + t.duree] as [number, number]),
		...lignesSt.map((l) => [l.debut, l.fin] as [number, number]),
		...m.superpositions.map((s) => [s.debut, s.debut + (s.sortie - s.entree) / (s.vitesse || 1)] as [number, number]),
		...(m.images ?? []).map((i) => [i.debut, i.debut + i.duree] as [number, number]),
		...(m.encarts ?? []).map((e) => [e.debut, e.debut + e.duree] as [number, number])
	];

	// Toutes les frontières : bords de plans + bords de couvertures.
	const bornes = new Set<number>([0, fin]);
	for (const p of places) {
		bornes.add(p.debut);
		bornes.add(p.debut + p.duree);
	}
	for (const [a, b] of couvertures) {
		if (a > 0 && a < fin) bornes.add(a);
		if (b > 0 && b < fin) bornes.add(b);
	}
	const points = [...bornes].filter((t) => t >= -EPS && t <= fin + EPS).sort((a, b) => a - b);

	const couvert = (d: number, f: number) => couvertures.some(([a, b]) => a < f - EPS && b > d + EPS);

	const segments: SegmentExport[] = [];
	for (let i = 0; i < points.length - 1; i++) {
		const d = points[i];
		const f = points[i + 1];
		if (f - d < EPS) continue;
		const milieu = (d + f) / 2;
		const place = places.find((p) => p.debut <= milieu + EPS && milieu < p.debut + p.duree);
		if (!place) continue; // trou éventuel (ne devrait pas arriver)
		const simple = planSimple(place.clip, place.transition);
		const type: SegmentExport['type'] = simple && !couvert(d, f) ? 'copie' : 'rendu';
		const seg: SegmentExport = {
			type,
			debut: Math.round(d * 1000) / 1000,
			fin: Math.round(f * 1000) / 1000,
			rush_id: place.clip.rush_id,
			source_debut: Math.round(tempsSource(place, d) * 1000) / 1000,
			source_fin: Math.round(tempsSource(place, f) * 1000) / 1000,
			vitesse: place.clip.vitesse || 1
		};
		// Fusion avec le segment précédent s'il est du même type, même plan et continu (évite de
		// multiplier les petits bouts : un vlog d'1 h avec peu d'habillage donne de longs segments copie).
		const prec = segments[segments.length - 1];
		if (prec && prec.type === seg.type && prec.rush_id === seg.rush_id && Math.abs(prec.fin - seg.debut) < EPS && Math.abs(prec.source_fin - seg.source_debut) < EPS) {
			prec.fin = seg.fin;
			prec.source_fin = seg.source_fin;
		} else segments.push(seg);
	}
	return segments;
}

/** Part du montage qui sera recopiée sans ré-encodage (0 à 1) — pour estimer le gain de temps. */
export function partCopiee(segments: SegmentExport[]): number {
	const total = segments.reduce((s, x) => s + (x.fin - x.debut), 0);
	if (total <= 0) return 0;
	const copie = segments.filter((x) => x.type === 'copie').reduce((s, x) => s + (x.fin - x.debut), 0);
	return Math.round((copie / total) * 100) / 100;
}
