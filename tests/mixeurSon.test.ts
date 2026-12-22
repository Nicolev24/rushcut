import { describe, expect, it } from 'vitest';
import { MesureVolume, MixeurSon, TAUX, gainVers14, niveler, sourcesSon, type MorceauSon, type OuvrirFlux } from '../src/local/mixeurSon';
import { Montage } from '../src/montage/schema';

const sinus = (f: number, amp = 0.5) => (t: number) => amp * Math.sin(2 * Math.PI * f * t);
/** Un faux fichier : morceaux de 1024 échantillons, qui commencent n'importe où. */
const fichier = (son: (t: number) => number, taux: number, lus: { n: number } = { n: 0 }): OuvrirFlux => async (s) => {
	async function* lire(): AsyncGenerator<MorceauSon> {
		let i = Math.floor((Math.max(0, s.entree - 0.1) * taux) / 1024) * 1024;
		while (i / taux < s.entree + s.duree * s.vitesse + 0.1) {
			lus.n++;
			yield { timestamp: i / taux, taux, canaux: [Float32Array.from({ length: 1024 }, (_, k) => son((i + k) / taux))] };
			i += 1024;
		}
	}
	return lire();
};
const mixer = async (m: Montage, ouvrir: OuvrirFlux, duree: number, tranche: number) => {
	const mix = new MixeurSon(sourcesSon(m), ouvrir);
	const out = new Float32Array(Math.round(duree * TAUX));
	for (let p = 0; p < out.length; p += tranche) out.set((await mix.tranche(p, Math.min(tranche, out.length - p)))[0], p);
	return out;
};
const montage = (x: object) => Montage.parse({ clips: [{ id: 'a', rush_id: 'r', entree: 1, sortie: 3 }], ...x });

describe('son de l’export, par tranches', () => {
	for (const taux of [48000, 44100])
		it(`le son reste exact et continu d’une tranche à l’autre (fichier à ${taux} Hz)`, async () => {
			const out = await mixer(montage({}), fichier(sinus(440), taux), 2, 7001);
			let pire = 0;
			for (let i = 1000; i < out.length - 1000; i++) pire = Math.max(pire, Math.abs(out[i] - sinus(440)(1 + i / TAUX)));
			expect(pire).toBeLessThan(0.002);
		});
	it('ne lit le fichier qu’une fois, dans l’ordre', async () => {
		const lus = { n: 0 };
		await mixer(montage({}), fichier(sinus(440), 48000, lus), 2, 4800);
		expect(lus.n).toBeLessThan((2.3 * 48000) / 1024 + 3);
	});
	it('un plan muet ou une image figée ne fait aucun bruit', () => {
		expect(sourcesSon(montage({ clips: [{ id: 'a', rush_id: 'r', entree: 0, sortie: 2, volume: 0 }, { id: 'b', rush_id: 'r', entree: 0, sortie: 2, gel: true }] }))).toHaveLength(0);
	});
	it('le son d’une superposition est entendu', () => {
		expect(sourcesSon(montage({ superpositions: [{ id: 's', rush_id: 'x', debut: 0, entree: 0, sortie: 1, volume: 1 }] })).map((s) => s.id)).toEqual(['r', 'x']);
	});
	it('coupe au milieu d’une même prise : aucun creux dans le son', async () => {
		const out = await mixer(montage({ clips: [{ id: 'a', rush_id: 'r', entree: 0, sortie: 1 }, { id: 'b', rush_id: 'r', entree: 1, sortie: 2 }] }), fichier(() => 0.5, 48000), 2, 9600);
		expect(Math.min(...out.slice(47000, 49000))).toBeGreaterThan(0.49);
	});
	it('la musique qui commence plus tard baisse au bon moment, aussi sous la voix off', async () => {
		const m = montage({
			clips: [{ id: 'a', rush_id: 'r', entree: 0, sortie: 10, volume: 0 }],
			parole: [[5, 6]],
			sons: [{ id: 'v', son_id: 'vo', debut: 8, duree: 1, volume: 0.001 }],
			musiques: [{ id: 'm', musique_id: 'mu', debut: 3, duree: 7, volume: 0.6, fondu_entree: 0, fondu_sortie: 0, niveau_ducking: 0.2 }]
		});
		const out = await mixer(m, fichier(() => 1, 48000), 10, 48000);
		expect(out[2 * TAUX]).toBe(0);
		expect(out[4 * TAUX]).toBeCloseTo(0.6, 2);
		expect(out[5.5 * TAUX]).toBeCloseTo(0.12, 2);
		expect(out[8.5 * TAUX]).toBeCloseTo(0.121, 2);
	});
});

describe('volume final', () => {
	it('mesure juste : un son de 1 kHz à -20 dB sur deux côtés = -20 LUFS', () => {
		const m = new MesureVolume();
		const x = Float32Array.from({ length: 5 * TAUX }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 1000 * i) / TAUX));
		m.ajouter([x, x]);
		expect(m.resultat()!).toBeCloseTo(-20, 0);
		expect(gainVers14(m.resultat())).toBeCloseTo(2, 0);
	});
	it('silence : rien n’est amplifié ; les pics ne saturent jamais', () => {
		const m = new MesureVolume();
		m.ajouter([new Float32Array(TAUX), new Float32Array(TAUX)]);
		expect(gainVers14(m.resultat())).toBe(1);
		const c = Float32Array.from([0.1, 1, -1.5]);
		niveler([c, c.slice()], 2);
		expect(c[0]).toBeCloseTo(0.2);
		expect(Math.max(...c.map(Math.abs))).toBeLessThanOrEqual(0.891);
	});
});
