import { describe, expect, it } from 'vitest';
import { incrusterPhoto, photoPleinEcran } from '../src/editeur/actions';
import { datePhoto } from '../src/local/exif';
import { instantsVises } from '../src/local/rapide';
import { placePhoto, type InfoRush } from '../src/montage/auto';
import { valider } from '../src/montage/schema';
import { Montage } from '../src/montage/schema';

const rush = (id: string, date: string | null): InfoRush => ({ id, nom: id, duree: 10, date, orientation: 'paysage', son: true });
const h = (n: number) => `2026-07-01T${String(n).padStart(2, '0')}:00:00Z`;

describe('photo : place dans le film', () => {
	const ordre = [rush('a', h(8)), rush('b', h(10)), rush('b', h(10)), rush('c', h(12))];
	it('se pose au moment où elle a été prise, sans couper une vidéo', () => {
		expect(placePhoto(rush('p', h(9)), ordre)).toBe(1);
		expect(placePhoto(rush('p', h(11)), ordre)).toBe(3);
		expect(placePhoto(rush('p', h(23)), ordre)).toBe(4);
	});
	it('jamais en tête, et à la fin si la date ou l’ordre ne disent rien', () => {
		expect(placePhoto(rush('p', h(1)), ordre)).toBe(1);
		expect(placePhoto(rush('p', null), ordre)).toBe(4);
		expect(placePhoto(rush('p', h(9)), [ordre[3], ordre[0]])).toBe(2);
		expect(placePhoto(rush('p', h(9)), [])).toBe(0);
	});
});

describe('photo : plein écran ↔ incrustation', () => {
	const m = Montage.parse({ clips: [{ id: 'c1', rush_id: 'a', entree: 0, sortie: 6 }, { id: 'c2', rush_id: 'p', entree: 0, sortie: 4, volume: 0 }, { id: 'c3', rush_id: 'b', entree: 0, sortie: 8 }] });
	it('devient une carte sur la vidéo qui suit, et revient au même endroit', () => {
		const r = incrusterPhoto(m, 'c2', () => 's1')!;
		expect(r.montage.clips.map((c) => c.id)).toEqual(['c1', 'c3']);
		expect(r.montage.superpositions[0]).toMatchObject({ id: 's1', rush_id: 'p', debut: 6.5, style: 'carte', volume: 0 });
		expect(valider(r.montage).ok).toBe(true);
		const retour = photoPleinEcran(r.montage, 's1', () => 'c9')!;
		expect(retour.montage.superpositions).toEqual([]);
		expect(retour.montage.clips.map((c) => c.id)).toEqual(['c1', 'c9', 'c3']);
		expect(valider(retour.montage).ok).toBe(true);
	});
	it('photo en dernier : reste dans la durée du film', () => {
		const fin = Montage.parse({ clips: [m.clips[0], m.clips[1]] });
		const s = incrusterPhoto(fin, 'c2', () => 's1')!.montage.superpositions[0];
		expect(s.debut + s.sortie - s.entree).toBeLessThanOrEqual(6);
	});
	it('refuse s’il n’y a que la photo', () => {
		expect(incrusterPhoto(Montage.parse({ clips: [m.clips[1]] }), 'c2', () => 's1')).toBeNull();
	});
});

describe('date de prise d’une photo', () => {
	it('lit la date EXIF, avec son fuseau', () => {
		const o = new Uint8Array(200);
		const v = new DataView(o.buffer);
		const texte = (p: number, t: string) => [...t].forEach((c, i) => v.setUint8(p + i, c.charCodeAt(0)));
		v.setUint16(0, 0xffd8);
		v.setUint16(2, 0xffe1);
		v.setUint16(4, 150);
		texte(6, 'Exif');
		const T = 12;
		texte(T, 'MM');
		v.setUint32(T + 4, 8);
		v.setUint16(T + 8, 1);
		const balise = (p: number, id: number, type: number, n: number, val: number) => { v.setUint16(p, id); v.setUint16(p + 2, type); v.setUint32(p + 4, n); v.setUint32(p + 8, val); };
		balise(T + 10, 0x8769, 4, 1, 26);
		v.setUint16(T + 26, 2);
		balise(T + 28, 0x9003, 2, 20, 60);
		balise(T + 40, 0x9011, 2, 7, 84);
		texte(T + 60, '2026:07:01 14:30:05');
		texte(T + 84, '+02:00');
		expect(datePhoto(o.buffer)).toBe('2026-07-01T12:30:05.000Z');
	});
	it('rien d’utile : null, jamais d’erreur', () => {
		expect(datePhoto(new ArrayBuffer(0))).toBeNull();
		expect(datePhoto(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 9, 0x45, 0x78, 0x69, 0x66, 0, 0]).buffer)).toBeNull();
	});
});

describe('images prises à l’import', () => {
	it('courte vidéo : 36 au plus ; longue : une toutes les 4 s, 360 au plus', () => {
		expect(instantsVises(60).length).toBeLessThanOrEqual(36);
		expect(instantsVises(600).length).toBeGreaterThanOrEqual(145);
		expect(instantsVises(7200).length).toBeLessThanOrEqual(360);
	});
});
