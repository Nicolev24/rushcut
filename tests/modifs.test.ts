import { describe, expect, it } from 'vitest';
import { appliquerModifs } from '../src/montage/modifs';
import { Montage } from '../src/montage/schema';

const m = Montage.parse({
	clips: ['a', 'b', 'c'].map((id) => ({ id, rush_id: 'r', entree: 0, sortie: 3 })),
	sous_titres: { actif: true, pistes: { fr: [{ id: 'l', debut: 0, fin: 1, texte: 'corrigé à la main' }] } }
});
let n = 0;
const id = () => `n${++n}`;
const clips = (x: { montage: Record<string, unknown> }) => Montage.parse(x.montage).clips.map((c) => c.id);

describe('modifications du chat', () => {
	it('ne change que ce qui est demandé', () => {
		const r = appliquerModifs(m, [{ action: 'modifier', liste: 'clips', ids: ['b'], champs: { sortie: 2, cadrage: { zoom: 1.4 } } }], id);
		const f = Montage.parse(r.montage);
		expect(f.clips[1]).toMatchObject({ id: 'b', sortie: 2, cadrage: { x: 0.5, y: 0.5, zoom: 1.4 } });
		expect(f.clips[0]).toEqual(m.clips[0]);
		expect(r.erreurs).toEqual([]);
	});
	it('supprime, déplace, ajoute', () => {
		expect(clips(appliquerModifs(m, [{ action: 'supprimer', liste: 'clips', ids: ['a'] }], id))).toEqual(['b', 'c']);
		expect(clips(appliquerModifs(m, [{ action: 'deplacer', liste: 'clips', ids: ['c'], apres: '' }], id))).toEqual(['c', 'a', 'b']);
		expect(clips(appliquerModifs(m, [{ action: 'deplacer', liste: 'clips', ids: ['a', 'b'], apres: 'c' }], id))).toEqual(['c', 'a', 'b']);
		expect(clips(appliquerModifs(m, [{ action: 'ajouter', liste: 'clips', apres: 'a', champs: { id: 'a', rush_id: 'r', entree: 4, sortie: 6 } }], id))).toEqual(['a', 'n1', 'b', 'c']);
	});
	it('les sous-titres corrigés à la main ne peuvent pas être effacés', () => {
		const r = appliquerModifs(m, [{ action: 'reglage', champs: { format: '9:16', sous_titres: { style: { taille: 1.4 }, pistes: {} }, clips: [] } }], id);
		const f = Montage.parse(r.montage);
		expect(f.format).toBe('9:16');
		expect(f.sous_titres.style.taille).toBe(1.4);
		expect(f.sous_titres.pistes.fr[0].texte).toBe('corrigé à la main');
		expect(f.clips).toHaveLength(3);
		expect(r.erreurs[0]).toMatch(/clips/);
	});
	it('signale un élément inconnu', () => {
		expect(appliquerModifs(m, [{ action: 'supprimer', liste: 'clips', ids: ['zzz'] }, { action: 'modifier', liste: 'truc', ids: ['a'] }], id).erreurs).toHaveLength(2);
		expect(appliquerModifs(m, [{ action: 'modifier', liste: 'clips', ids: ['*'], champs: { volume: 0 } }], id).erreurs).toEqual([]);
	});
});
