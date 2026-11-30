import { describe, expect, it } from 'vitest';
import { AnalyseRush } from '../src/montage/analyse';
import { ajouterSuperposition, ajouterTexte, calerSurBeats, effetsSurBeats, deplacerClip, dupliquerClip, insererRush, recadrageAuto, remplacerRush, supprimerClip, dureeTotale } from '../src/editeur/actions';
import { Montage } from '../src/montage/schema';
import { versSrt } from '../src/montage/srt';
import { associer } from '../src/local/segments';

let n = 0;
const nid = () => `n${++n}`;
const base = () =>
	Montage.parse({
		clips: [
			{ id: 'a', rush_id: 'r1', entree: 0, sortie: 3 },
			{ id: 'b', rush_id: 'r1', entree: 5, sortie: 8, transition: { type: 'fondu', duree: 0.5 } },
			{ id: 'c', rush_id: 'r2', entree: 1, sortie: 2 }
		]
	});

describe('actions de l’éditeur', () => {
	it('supprime, duplique, déplace', () => {
		expect(supprimerClip(base(), 'b').clips.map((c) => c.id)).toEqual(['a', 'c']);
		const s = supprimerClip(base(), 'a');
		expect(s.clips[0].transition).toBeUndefined();
		expect(dupliquerClip(base(), 'a', nid).clips).toHaveLength(4);
		expect(deplacerClip(base(), 'b', -1).clips.map((c) => c.id)).toEqual(['b', 'a', 'c']);
		expect(deplacerClip(base(), 'b', -1).clips[0].transition).toBeUndefined();
		expect(deplacerClip(base(), 'a', -1).clips.map((c) => c.id)).toEqual(['a', 'b', 'c']);
	});
	it('insère et remplace', () => {
		const m = insererRush(base(), { id: 'r9', duree: 10 }, 1, nid);
		expect(m.clips.map((c) => c.rush_id)).toEqual(['r1', 'r9', 'r1', 'r2']);
		const r = remplacerRush(base(), 'a', { id: 'r5', duree: 2 });
		expect(r.clips[0].rush_id).toBe('r5');
		expect(r.clips[0].sortie).toBeLessThanOrEqual(2);
	});
	it('superposition et texte', () => {
		expect(ajouterSuperposition(base(), { id: 'r3', duree: 6 }, 2, nid).superpositions[0].debut).toBe(2);
		const { montage, id } = ajouterTexte(base(), 1.5, nid);
		expect(montage.textes.find((t) => t.id === id)?.debut).toBe(1.5);
	});
	it('cale les coupes sur le rythme', () => {
		const m = { ...base(), beats: [0, 0.5, 1, 1.5, 2, 2.5, 3.2, 4, 5] };
		const r = calerSurBeats(m);
		expect(r.clips[0].sortie).toBeCloseTo(3.2);
		expect(dureeTotale(r)).toBeGreaterThan(dureeTotale(m));
	});
	it('ajoute des effets sur les temps forts, pas pendant la parole', () => {
		const m = { ...base(), beats: [0, 2.5, 5.5, 6.5] };
		const r = effetsSurBeats(m);
		expect(r.clips[1].effets.map((e) => e.type)).toEqual(['punch_in']);
		expect(r.clips[0].effets).toEqual([]);
		const parle = effetsSurBeats({ ...m, parole: [[2, 3]] });
		expect(parle.clips[1].effets).toEqual([]);
	});
	it('recadre sur le sujet', () => {
		const a = { r1: AnalyseRush.parse({ rush_id: 'r1', duree: 10, moments: [{ t: 1, sujet_x: 0.2, sujet_y: 0.4 }] }) };
		const r = recadrageAuto(base(), a);
		expect(r.clips[0].cadrage.x).toBe(0.2);
		expect(r.clips[2].cadrage.x).toBe(0.5);
	});
});

describe('fichiers', () => {
	it('sous-titres .srt', () => {
		const srt = versSrt([
			{ id: '2', debut: 4.5, fin: 6, texte: 'Deuxième', mots: [], cle: false },
			{ id: '1', debut: 0.25, fin: 3.999, texte: 'Bonjour à tous', mots: [], cle: false }
		]);
		expect(srt).toBe('1\n00:00:00,250 --> 00:00:03,999\nBonjour à tous\n\n2\n00:00:04,500 --> 00:00:06,000\nDeuxième\n');
	});
	it('retrouve les vidéos d’origine', () => {
		const f = (name: string, size: number) => ({ name, size }) as File;
		const r = associer([f('GX01.MP4', 10), f('IMG_2.MOV', 20)], [{ rush_id: 'a', nom_fichier: 'IMG_2.MOV', taille: 20 }, { rush_id: 'b', nom_fichier: 'X.MOV', taille: 1 }]);
		expect(Object.keys(r)).toEqual(['a']);
	});
});
