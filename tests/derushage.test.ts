import { describe, expect, it } from 'vitest';
import { AnalyseRush } from '../src/montage/analyse';
import { construireMontage, type InfoRush } from '../src/montage/auto';
import { Brief } from '../src/montage/brief';
import { ajusterDuree, derusher, dureePassages, passagesDepuisChoix, texteDerushage } from '../src/montage/derushage';
import { gardeFous } from '../src/montage/gardefous';
import { dureeMontage } from '../src/montage/plan';
import { Montage } from '../src/montage/schema';

const mot = (debut: number, fin: number, texte: string) => ({ debut, fin, texte });
const rushes: InfoRush[] = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, nom: `IMG_${i}.MOV`, duree: 12, date: `2026-11-29T10:0${i}:00Z`, orientation: 'paysage', son: true }));
const analyses = Object.fromEntries(
	rushes.map((r, i) => [
		r.id,
		AnalyseRush.parse({
			rush_id: r.id,
			duree: 12,
			phrases: i % 2 === 0 ? [{ debut: 1, fin: 5, texte: `Phrase ${i} complète.`, mots: [mot(1, 1.3, 'euh'), mot(1.6, 3, 'Phrase'), mot(3.1, 5, `${i}.`)] }] : [],
			moments: [{ t: 8, description: `plan ${i}`, score: 7, cadre: 'large' }],
			plans: [7]
		})
	])
);

describe('dérushage', () => {
	const cands = derusher(rushes, analyses, Brief.parse({ rythme: 'equilibre' }));
	it('découpe en passages propres et numérotés', () => {
		expect(cands[0].id).toBe('C1');
		const p = cands.find((c) => c.type === 'parole')!;
		expect(p.entree).toBeGreaterThan(1.3); // « euh » retiré
		expect(p.texte).toBe('Phrase 0 complète.');
		expect(cands.some((c) => c.type === 'image' && c.rush === 'R2')).toBe(true);
		expect(texteDerushage(cands, rushes, analyses)).toContain('### R1');
	});
	it('les choix de l’IA (même mal écrits) deviennent des temps exacts ; les phrases restent entières', () => {
		const p = cands.find((c) => c.type === 'parole')!;
		const img = cands.find((c) => c.type === 'image' && c.duree >= 2)!;
		const r = passagesDepuisChoix([{ c: p.id.toLowerCase(), entree: 2, sortie: 3 }, { c: img.id, entree: img.entree + 0.5 }, { c: 'C999' }, { c: p.id }], cands);
		expect(r).toHaveLength(2);
		expect(r[0].entree).toBe(p.entree);
		expect(r[0].sortie).toBe(p.sortie);
		expect(r[1].entree).toBeCloseTo(img.entree + 0.5);
	});
	it('complète un montage trop court jusqu’à la durée visée', () => {
		const un = passagesDepuisChoix([{ c: cands[0].id }], cands);
		const r = ajusterDuree(un, cands, 40, true);
		expect(dureePassages(r)).toBeGreaterThan(34);
		expect(dureePassages(r)).toBeLessThan(46);
		expect(r[0].candidat.id).toBe(cands[0].id); // l’accroche reste en premier
	});
	it('raccourcit un montage trop long', () => {
		const tous = passagesDepuisChoix(cands.map((c) => ({ c: c.id })), cands);
		const r = ajusterDuree(tous, cands, 20, true);
		expect(dureePassages(r)).toBeLessThanOrEqual(24);
	});
	it('montage final à la bonne durée (bug du 29 novembre : 6 s au lieu de 60 s)', () => {
		const un = passagesDepuisChoix([{ c: cands[0].id }], cands);
		const r = ajusterDuree(un, cands, 60, true);
		const m = construireMontage({ rushes, analyses, brief: Brief.parse({ duree_cible: 60 }), musiques: [], titreProjet: 'x', plan: { passages: r.map((p) => ({ rush_id: p.rush_id, entree: p.entree, sortie: p.sortie })) } });
		expect(dureeMontage(m.montage)).toBeGreaterThan(45);
	});
});

describe('garde-fous', () => {
	const base = Montage.parse({
		clips: [
			{ id: 'a', rush_id: 'r0', entree: 1.5, sortie: 5, volume: 0 },
			{ id: 'b', rush_id: 'r1', entree: 6, sortie: 9, volume: 0.2, effets: [{ type: 'glitch' }, { type: 'flash' }] },
			{ id: 'c', rush_id: 'r1', entree: 1, sortie: 3, effets: [{ type: 'zoom_avant' }] }
		],
		textes: [
			{ id: 't1', debut: 0.3, duree: 2, texte: 'Mon titre', position: 'centre' },
			{ id: 't2', debut: 0.2, duree: 3, texte: 'mon TITRE', position: 'bas' },
			{ id: 't3', debut: 1, duree: 2, texte: 'Lieu', position: 'bas' }
		],
		sous_titres: { actif: true, pistes: { fr: [{ id: 'l', debut: 0, fin: 3, texte: 'x' }] } }
	});
	const g = gardeFous(base, analyses);
	it('la parole n’est jamais coupée ; sans musique, le son reste', () => {
		expect(g.clips[0].volume).toBe(1);
		expect(g.clips[1].volume).toBe(1);
	});
	it('pas de texte en double, ni sur les sous-titres', () => {
		expect(g.textes.map((t) => t.id)).toEqual(['t1', 't3']);
		expect(g.textes.find((t) => t.id === 't3')!.position).toBe('haut');
	});
	it('effets avec retenue', () => {
		expect(g.clips[1].effets).toHaveLength(1);
		expect(g.clips[2].effets).toHaveLength(0);
	});
});
