import { describe, expect, it } from 'vitest';
import { partsRestantes, tranche } from '../src/envois';

describe('reprise des envois', () => {
	it('ne renvoie que les morceaux manquants', () => {
		expect(partsRestantes(5, [1, 3])).toEqual([2, 4, 5]);
		expect(partsRestantes(3, [1, 2, 3])).toEqual([]);
	});
	it('découpe le fichier', () => {
		expect(tranche(1, 10, 25)).toEqual([0, 10]);
		expect(tranche(3, 10, 25)).toEqual([20, 25]);
	});
});
