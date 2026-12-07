import { describe, expect, it } from 'vitest';
import { courbeGainMusique } from '../src/local/audioMix';

const m = { id: 'm1', musique_id: 'mu', debut: 0, entree: 0, duree: 10, volume: 0.6, fondu_entree: 1, fondu_sortie: 2, ducking: true, niveau_ducking: 0.2 };

describe('son de l’export : courbe de la musique', () => {
	it('monte en fondu au début, baisse pendant la parole, redescend à la fin', () => {
		const c = courbeGainMusique(m, [[4, 6]], 10, 100);
		expect(c[0]).toBeLessThan(0.1); // fondu d'entrée : quasi 0 au début
		const plein = c[Math.round(2 / 0.1)]; // à 2 s, hors parole, hors fondu
		expect(plein).toBeCloseTo(0.6, 1);
		const pendantParole = c[Math.round(5 / 0.1)]; // à 5 s, en pleine parole
		expect(pendantParole).toBeLessThan(plein);
		expect(pendantParole).toBeCloseTo(0.6 * 0.2, 1); // baissé au niveau ducking
		expect(c[c.length - 1]).toBeLessThan(0.2); // fondu de sortie
	});
});
