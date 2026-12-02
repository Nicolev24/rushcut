import { describe, expect, it } from 'vitest';
import { ajuster, analyserSonde, argumentsFfmpeg, cadenceStandard, intervalleVignettes, lireGps } from '../traitement/sonde.mjs';

// Rapport ffprobe typique d'un iPhone 15 Pro Max (4K 60 i/s, Dolby Vision/HLG, filmé en portrait).
const iphone = {
	streams: [
		{
			index: 0,
			codec_type: 'video',
			codec_name: 'hevc',
			width: 3840,
			height: 2160,
			avg_frame_rate: '35940/601',
			r_frame_rate: '60/1',
			color_range: 'tv',
			color_space: 'bt2020nc',
			color_transfer: 'arib-std-b67',
			color_primaries: 'bt2020',
			side_data_list: [{ side_data_type: 'DOVI configuration record', dv_profile: 8 }, { side_data_type: 'Display Matrix', rotation: -90 }]
		},
		{ index: 1, codec_type: 'audio', codec_name: 'apac', channels: 4 },
		{ index: 2, codec_type: 'audio', codec_name: 'aac', channels: 2 },
		{ index: 3, codec_type: 'data', codec_name: 'none' }
	],
	format: {
		duration: '125.4',
		tags: {
			'com.apple.quicktime.creationdate': '2026-10-12T09:15:03+0900',
			'com.apple.quicktime.location.ISO6709': '+35.0116+135.7681+045.000/',
			'com.apple.quicktime.model': 'iPhone 15 Pro Max'
		}
	}
};

describe('analyse ffprobe', () => {
	const info = analyserSonde(iphone);
	it('remet la vidéo dans le bon sens', () => {
		expect(info.largeur).toBe(2160);
		expect(info.hauteur).toBe(3840);
		expect(info.orientation).toBe('portrait');
	});
	it('détecte le HDR et le Dolby Vision', () => {
		expect(info.hdr).toBe('HLG');
		expect(info.dolby_vision).toBe(true);
	});
	it('choisit la piste son stéréo lisible (pas l’audio spatial APAC)', () => expect(info.index_audio).toBe(2));
	it('cadence', () => {
		expect(info.fps).toBeCloseTo(59.8, 1);
		expect(info.fps_cible).toBe(60);
	});
	it('date, lieu, appareil', () => {
		expect(info.date_prise).toBe('2026-10-12T09:15:03+0900');
		expect(info.gps).toEqual({ lat: 35.0116, lon: 135.7681 });
		expect(info.appareil).toBe('iPhone 15 Pro Max');
	});
	it('refuse un fichier sans vidéo', () => expect(() => analyserSonde({ streams: [{ codec_type: 'audio' }] })).toThrow());
});

describe('outils', () => {
	it('cadences standard', () => {
		expect(cadenceStandard(29.97)).toBe(30);
		expect(cadenceStandard(23.976)).toBe(24);
		expect(cadenceStandard(120)).toBe(60);
		expect(cadenceStandard(0)).toBe(30);
	});
	it('GPS', () => {
		expect(lireGps('-33.8688+151.2093/')).toEqual({ lat: -33.8688, lon: 151.2093 });
		expect(lireGps(undefined)).toBeNull();
	});
	it('dimensions paires', () => {
		expect(ajuster(3840, 2160, 1920)).toEqual({ l: 1920, h: 1080 });
		expect(ajuster(2160, 3840, 1280)).toEqual({ l: 720, h: 1280 });
		expect(ajuster(1280, 720, 1920)).toEqual({ l: 1280, h: 720 });
	});
	it('au plus 100 vignettes', () => {
		expect(intervalleVignettes(30)).toBe(1);
		expect(intervalleVignettes(3600)).toBe(36);
	});
});

describe('commande FFmpeg', () => {
	const chemins = { source: 's.mov', travail: 't.mp4', proxy: 'p.mp4', vignettes: 'v.jpg' };
	it('convertit le HDR en SDR', () => {
		const args = argumentsFfmpeg(analyserSonde(iphone), chemins);
		const filtre = args[args.indexOf('-filter_complex') + 1];
		expect(filtre).toContain('tin=arib-std-b67');
		expect(filtre).toContain('tonemap=tonemap=hable');
		expect(filtre).toContain('w=1080:h=1920');
		expect(args).toContain('0:2');
		expect(args).not.toContain('0:1');
	});
	it('pas de conversion de couleurs pour une vidéo SDR', () => {
		const sdr = structuredClone(iphone);
		sdr.streams[0].color_transfer = 'bt709';
		const args = argumentsFfmpeg(analyserSonde(sdr), chemins);
		expect(args[args.indexOf('-filter_complex') + 1]).not.toContain('tonemap');
	});
	it('vidéo sans son', () => {
		const muet = structuredClone(iphone);
		muet.streams = [muet.streams[0]];
		const args = argumentsFfmpeg(analyserSonde(muet), chemins);
		expect(args.filter((a: string) => a === '-map').length).toBe(3);
	});
});

describe('export rapide en pleine qualité', async () => {
	const { argumentsPassage } = await import('../traitement/sonde.mjs');
	it('garde seulement la partie utilisée, à la taille de l’export, couleurs HDR converties', () => {
		const info = { largeur: 3840, hauteur: 2160, hdr: 'HLG', couleurs: { primaires: 'bt2020', transfert: 'arib-std-b67', matrice: 'bt2020nc', plage: 'tv' }, index_video: 0, index_audio: 1 };
		const a = argumentsPassage(info, { source: 'o.mov', sortie: 'p.mp4', debut: 3, duree: 6, cote: 3840, fps: 30 });
		expect(a.slice(a.indexOf('-ss'), a.indexOf('-ss') + 4)).toEqual(['-ss', '3', '-t', '6']);
		expect(a.join(' ')).toMatch(/w=3840:h=2160.*tonemap/);
		const b = argumentsPassage({ ...info, hdr: null }, { source: 'o.mov', sortie: 'p.mp4', debut: 0, duree: 5, cote: 1920, fps: 30 });
		expect(b.join(' ')).toMatch(/scale=1920:1080/);
	});
});
