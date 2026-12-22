import { describe, expect, it } from 'vitest';
import { assezDePlace, lireNomCopie, nomCopie } from '../src/local/coffreRegles';

describe('coffre : vidéos gardées sur l’appareil', () => {
	it('retrouve la vidéo et sa taille d’après le nom de la copie', () => {
		const n = nomCopie('abc123', { name: 'IMG 0001.final.MOV', size: 42 });
		expect(n).toBe('abc123_42.mov');
		expect(lireNomCopie(n)).toEqual({ rushId: 'abc123', taille: 42 });
		expect(lireNomCopie(nomCopie('abc', { name: 'sans-extension', size: 7 }))).toEqual({ rushId: 'abc', taille: 7 });
	});
	it('ignore les autres fichiers', () => {
		expect(lireNomCopie('export-123.mp4')).toBeNull();
	});
	it('laisse toujours de la place sur l’appareil', () => {
		expect(assezDePlace(2e9, { quota: 10e9, usage: 7.5e9 })).toBe(false);
		expect(assezDePlace(1e9, { quota: 10e9, usage: 7.5e9 })).toBe(true);
		expect(assezDePlace(5e9, null)).toBe(true);
	});
});
