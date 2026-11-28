import { describe, expect, it } from 'vitest';
import { ajuster, cadenceStandard, estVideo, instantsVignettes, intervalleVignettes, lireGps, texteBrut } from '../src/local/analyse';

describe('préparation sur l’appareil', () => {
	it('reconnaît les vidéos de la carte SD', () => {
		expect(estVideo('GX010042.MP4')).toBe(true);
		expect(estVideo('C0001.MP4')).toBe(true);
		expect(estVideo('IMG_1234.MOV')).toBe(true);
		expect(estVideo('clip', 'video/quicktime')).toBe(true);
	});
	it('ignore les petits fichiers GoPro et les fichiers cachés', () => {
		expect(estVideo('GL010042.LRV')).toBe(false);
		expect(estVideo('GX010042.THM')).toBe(false);
		expect(estVideo('._GX010042.MP4')).toBe(false);
		expect(estVideo('photo.jpg', 'image/jpeg')).toBe(false);
	});
	it('petite copie en 960 px maximum', () => {
		expect(ajuster(3840, 2160, 960)).toEqual({ l: 960, h: 540 });
		expect(ajuster(2160, 3840, 960)).toEqual({ l: 540, h: 960 });
		expect(ajuster(640, 480, 960)).toEqual({ l: 640, h: 480 });
	});
	it('cadence', () => {
		expect(cadenceStandard(59.94)).toBe(60);
		expect(cadenceStandard(119.88)).toBe(60);
		expect(cadenceStandard(25)).toBe(25);
	});
	it('vignettes : au plus 100, dans la vidéo', () => {
		expect(instantsVignettes(8)).toHaveLength(8);
		const longue = instantsVignettes(3600);
		expect(longue.length).toBeLessThanOrEqual(100);
		expect(Math.max(...longue)).toBeLessThan(3600);
		expect(intervalleVignettes(3600)).toBe(36);
		expect(instantsVignettes(0.5)).toHaveLength(1);
	});
	it('GPS et métadonnées brutes', () => {
		expect(lireGps('+35.0116+135.7681+045.000/')).toEqual({ lat: 35.0116, lon: 135.7681 });
		expect(texteBrut({ '©mod': ['iPhone 15 Pro Max'] }, ['com.apple.quicktime.model', '©mod'])).toBe('iPhone 15 Pro Max');
		expect(texteBrut(undefined, ['x'])).toBeNull();
	});
});
