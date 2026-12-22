import { describe, expect, it } from 'vitest';
import { ENVOI_AUTO_MAX, EXPORT_SERVEUR_MAX, STOCKAGE_MAX, placeRestante, total } from '../src/local/stockage';

describe('stockage gratuit', () => {
	it('reste toujours sous les 10 Go gratuits', () => {
		expect(STOCKAGE_MAX).toBeLessThan(10e9);
		expect(EXPORT_SERVEUR_MAX).toBeLessThan(STOCKAGE_MAX);
		expect(ENVOI_AUTO_MAX).toBeLessThan(EXPORT_SERVEUR_MAX);
		expect(placeRestante(8e9, 0.9e9)).toBe(true);
		expect(placeRestante(8e9, 1.1e9)).toBe(false);
	});
	it('total : ignore une taille absente', () => expect(total([1, NaN, 2])).toBe(3));
});
