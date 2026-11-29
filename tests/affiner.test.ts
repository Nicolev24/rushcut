import { describe, expect, it } from 'vitest';
import { affinerPassage } from '../src/montage/affiner';
import { AnalyseRush } from '../src/montage/analyse';

const mot = (debut: number, fin: number, texte: string) => ({ debut, fin, texte });
const a = AnalyseRush.parse({
	rush_id: 'r',
	duree: 30,
	phrases: [
		{ debut: 2, fin: 6, texte: 'euh Bonjour, on est à Kyoto aujourd’hui.', mots: [mot(2, 2.3, 'euh'), mot(2.6, 3, 'Bonjour,'), mot(3.1, 3.3, 'on'), mot(3.35, 3.5, 'est'), mot(3.55, 3.6, 'à'), mot(3.65, 4.2, 'Kyoto'), mot(4.6, 5.9, 'aujourd’hui.')] },
		{ debut: 10, fin: 18, texte: 'Une très longue phrase…', mots: [mot(10, 11, 'Une'), mot(11.1, 12, 'très'), mot(12.5, 14, 'longue'), mot(14.1, 18, 'phrase')] }
	]
});

describe('garde-fous de coupe', () => {
	it('ne coupe jamais au milieu d’un mot', () => {
		const r = affinerPassage(2.8, 4.0, a, 30)!;
		expect(r.entree).toBeLessThanOrEqual(2.6);
		expect(r.sortie).toBeGreaterThanOrEqual(4.2);
	});
	it('prolonge jusqu’à la pause ou la fin de phrase', () => {
		const r = affinerPassage(2.6, 4.3, a, 30)!;
		expect(r.sortie).toBeGreaterThanOrEqual(5.9);
	});
	it('retire le « euh » du début', () => {
		const r = affinerPassage(1.9, 6.2, a, 30)!;
		expect(r.entree).toBeGreaterThan(2.3);
		expect(r.entree).toBeLessThanOrEqual(2.6);
	});
	it('une coupe dans une phrase trop longue se cale sur une pause', () => {
		const r = affinerPassage(9.5, 11.5, a, 30)!;
		expect(r.sortie).toBeCloseTo(12.14, 1);
	});
	it('passage sans parole inchangé ; trop court refusé', () => {
		expect(affinerPassage(20, 24, a, 30)).toEqual({ entree: 20, sortie: 24 });
		expect(affinerPassage(20, 20.1, a, 30)).toBeNull();
		expect(affinerPassage(28, 40, a, 30)).toEqual({ entree: 28, sortie: 30 });
	});
});
