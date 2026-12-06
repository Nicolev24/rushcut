import { describe, expect, it } from 'vitest';
import { instantsCles, lireMesures, lireScenes, lireSilences } from '../traitement/analyser';
import { hesitationsDe, qualiteA, AnalyseRush } from '../src/montage/analyse';
import { renduLook } from '../src/montage/rendu/looks';
import { dimensions } from '../src/montage/rendu/dimensions';

describe('lecture des sorties FFmpeg', () => {
	it('changements de plan', () => {
		expect(lireScenes('[Parsed_showinfo_2 @ 0x1] n:   0 pts:  41 pts_time:1.36667 duration\n... pts_time:12.5 ')).toEqual([1.37, 12.5]);
	});
	it('silences', () => {
		const t = '[silencedetect @ 0x] silence_start: 1.5\n[silencedetect @ 0x] silence_end: 3.25 | silence_duration: 1.75\nsilence_start: 10\n';
		expect(lireSilences(t)).toEqual([[1.5, 3.25]]);
	});
	it('mesures moyennées par seconde', () => {
		const t = 'frame:0    pts:0       pts_time:0\nlavfi.blur=4.6\nlavfi.signalstats.YAVG=127.5\nlavfi.signalstats.YDIF=0\nframe:1    pts:1       pts_time:0.5\nlavfi.blur=4.6\nlavfi.signalstats.YAVG=127.5\nlavfi.signalstats.YDIF=3\nframe:2 pts:2 pts_time:1\nlavfi.blur=16\nlavfi.signalstats.YAVG=20\n';
		const m = lireMesures(t);
		expect(m).toHaveLength(2);
		expect(m[0].luminosite).toBeCloseTo(0.5, 2);
		expect(m[0].nettete).toBe(1);
		expect(m[1].nettete).toBe(0);
		expect(m[1].luminosite).toBeLessThan(0.1);
	});
	it("images clés : denses, dans l'ordre, conscientes des plans", () => {
		// Dense : une vidéo de 10 s donne plusieurs images (≈ 1 / 1,2 s), toutes dans la durée.
		const dix = instantsCles(10);
		expect(dix.length).toBeGreaterThanOrEqual(7);
		expect(Math.max(...dix)).toBeLessThan(10);
		expect([...dix].sort((a, b) => a - b)).toEqual(dix); // dans l'ordre
		// Conscient des plans : une coupe à 5 s → au moins une image avant et une après.
		const avecPlan = instantsCles(10, [5]);
		expect(avecPlan.some((t) => t < 5)).toBe(true);
		expect(avecPlan.some((t) => t > 5)).toBe(true);
		const l = instantsCles(3600, [], 60);
		expect(l.length).toBeLessThanOrEqual(60);
		expect(Math.max(...l)).toBeLessThan(3600);
	});
});

describe('analyse', () => {
	it('repère les hésitations', () => {
		expect(hesitationsDe([{ debut: 0, fin: 2, texte: 'euh bon', mots: [{ debut: 0, fin: 0.3, texte: 'Euh,' }, { debut: 0.4, fin: 0.8, texte: 'bon' }] }])).toEqual([[0, 0.3]]);
	});
	it('qualité : un passage flou ou sombre est pénalisé', () => {
		const a = AnalyseRush.parse({ rush_id: 'r', duree: 10, mesures: [{ t: 1, luminosite: 0.5, nettete: 0.9 }, { t: 5, luminosite: 0.05, nettete: 0.9 }, { t: 8, luminosite: 0.5, nettete: 0.1 }] });
		expect(qualiteA(a, 1)).toBeGreaterThan(qualiteA(a, 5));
		expect(qualiteA(a, 1)).toBeGreaterThan(qualiteA(a, 8));
	});
});

describe('rendu', () => {
	it('looks', () => {
		expect(renduLook({ preset: 'noir_blanc', reglages: { luminosite: 0, contraste: 0, saturation: 0, temperature: 0 } }).filtre).toContain('grayscale(1)');
		expect(renduLook({ preset: 'aucun', reglages: { luminosite: 0, contraste: 0, saturation: 0, temperature: 0.5 } }).calque?.couleur).toBe('#ff9a3c');
		expect(renduLook(undefined).calque).toBeNull();
	});
	it('dimensions selon format et qualité', () => {
		expect(dimensions('9:16', '1080p')).toEqual({ width: 1080, height: 1920 });
		expect(dimensions('16:9', '4k')).toEqual({ width: 3840, height: 2160 });
		expect(dimensions('4:5', '720p')).toEqual({ width: 720, height: 900 });
	});
});
