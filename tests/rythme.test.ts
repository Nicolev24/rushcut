import { describe, expect, it } from 'vitest';
import { analyserEchantillons } from '../src/musique/rythme';

function clics(bpm: number, duree: number, f = 11025, volume = 0.8) {
	const ech = new Float32Array(Math.floor(duree * f));
	const periode = (60 / bpm) * f;
	for (let k = 0.3 * f; k < ech.length; k += periode) for (let j = 0; j < 400 && k + j < ech.length; j++) ech[Math.floor(k) + j] = volume * Math.sin(j / 3) * Math.exp(-j / 120);
	for (let i = 0; i < ech.length; i++) ech[i] += (Math.random() - 0.5) * 0.01;
	return ech;
}

describe('analyse du rythme', () => {
	it('trouve le tempo et les temps forts', () => {
		const r = analyserEchantillons(clics(120, 30), 11025);
		expect(r.bpm).toBeGreaterThan(117);
		expect(r.bpm).toBeLessThan(123);
		expect(r.beats.length).toBeGreaterThan(50);
		expect(Math.abs(r.beats[1] - r.beats[0] - 0.5)).toBeLessThan(0.03);
		expect(r.beats[0] % 0.5).toBeLessThan(0.36);
	});
	it('tempo lent', () => {
		const r = analyserEchantillons(clics(85, 40), 11025);
		expect(Math.abs((r.bpm ?? 0) - 85)).toBeLessThan(3);
	});
	it('énergie : morceau calme ou fort', () => {
		const calme = analyserEchantillons(clics(90, 20, 11025, 0.05), 11025);
		const fort = analyserEchantillons(clics(128, 20, 11025, 1), 11025);
		expect(calme.energie).toBeLessThan(fort.energie);
		expect(fort.ambiances).toContain('energique');
	});
});
