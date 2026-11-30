import { describe, expect, it } from 'vitest';
import { AnalyseRush, parleEntre } from '../src/montage/analyse';
import { gardeFous } from '../src/montage/gardefous';
import { Montage } from '../src/montage/schema';

describe('garde-fous du son', () => {
	it('la voix entendue au micro (même non transcrite) garde son son', () => {
		const a = { r: AnalyseRush.parse({ rush_id: 'r', duree: 10, activite: [[1, 8]] }) };
		expect(parleEntre(a.r, 2, 5)).toBe(true);
		expect(parleEntre(a.r, 8.5, 10)).toBe(false);
		const m = Montage.parse({ clips: [{ id: 'c1', rush_id: 'r', entree: 2, sortie: 6, volume: 0 }], musiques: [{ id: 'm', musique_id: 'x', debut: 0, duree: 4 }] });
		expect(gardeFous(m, a).clips[0].volume).toBe(1);
	});
});
