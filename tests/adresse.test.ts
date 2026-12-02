import { describe, expect, it } from 'vitest';
import { adresseApiValide } from '../traitement/commun';

describe('adresses acceptées par les travaux (montage, export)', () => {
	it('accepte workers.dev et l’adresse personnalisée, refuse une imitation', () => {
		expect(adresseApiValide('https://rushcut.nicoleveugle.workers.dev', false)).toBe(true);
		expect(adresseApiValide('https://montage.nicolasleveugle.be', false)).toBe(true);
		expect(adresseApiValide('https://rushcut.nicolasleveugle.be', false)).toBe(true);
		expect(adresseApiValide('https://montage.pirate.be', false)).toBe(false);
		expect(adresseApiValide('https://nicolasleveugle.be.pirate.com', false)).toBe(false);
		expect(adresseApiValide('http://nicolasleveugle.be', false)).toBe(false); // http non chiffré refusé
		expect(adresseApiValide('http://localhost:5173', true)).toBe(true);
	});
});
