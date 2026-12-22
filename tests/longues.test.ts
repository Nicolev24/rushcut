import { describe, expect, it } from 'vitest';
import { AnalyseRush, FicheRush } from '../src/montage/analyse';
import { construireMontage, enchainerMusiques, type InfoRush } from '../src/montage/auto';
import { Brief } from '../src/montage/brief';
import { chevauche, derusher, dureePassages, passagesDepuisChoix, planAutomatique, texteDerushage } from '../src/montage/derushage';
import { decouperChapitres, decouperLots, enParallele, fenetres, fusionnerFiches, nettoyerExtraits, nombreImages } from '../src/montage/longues';
import { dureeMontage } from '../src/montage/plan';

const phrases = Array.from({ length: 60 }, (_, i) => {
	const d = i * 10 + 1;
	const mots = ['Alors', 'voilà', 'la', `phrase${i}.`].map((texte, k) => ({ debut: d + k, fin: d + k + 0.8, texte }));
	return { debut: d, fin: d + 3.8, texte: mots.map((m) => m.texte).join(' '), mots };
});
const extraits = nettoyerExtraits(
	[
		{ type: 'parole', debut: 2.4, fin: 13, sujet: 'arrivée', note: 8 },
		{ type: 'ambiance', debut: 12, fin: 20, sujet: 'la mer', note: 9 },
		{ type: 'parole', debut: 301, fin: 324.9, sujet: 'restaurant', note: 7 },
		{ type: 'ambiance', debut: 400, fin: 400.4, sujet: 'trop court', note: 9 }
	],
	AnalyseRush.parse({ rush_id: 'v', duree: 600, phrases }),
	600
);
const vlog: InfoRush = { id: 'v', nom: 'GX010001.MP4', duree: 600, date: null, orientation: 'paysage', son: true, type: 'parole' };
const a = AnalyseRush.parse({ rush_id: 'v', duree: 600, phrases, langue: 'fr', fiche: FicheRush.parse({ type: 'parole', source: 'claude', choisie: true, extraits }) });

describe('longues prises', () => {
	it('découpe la vidéo en tranches qui se suivent et couvrent tout', () => {
		const n = nombreImages(1200);
		expect(n).toBe(300);
		const f = fenetres(Array.from({ length: n }, (_, i) => i * 4), Math.ceil(n / 9), 1200);
		expect(f[0].debut).toBe(0);
		expect(f[f.length - 1].fin).toBe(1200);
		for (let i = 1; i < f.length; i++) expect(f[i].debut).toBe(f[i - 1].fin);
		expect(f.flatMap((x) => x.planches)).toEqual(Array.from({ length: Math.ceil(n / 9) }, (_, i) => i));
		expect(nombreImages(60)).toBe(48);
	});
	it('les extraits ne coupent aucun mot et ne se chevauchent pas', () => {
		expect(extraits).toHaveLength(3);
		expect(extraits[0].debut).toBeLessThanOrEqual(1); // la phrase commencée à 1 s est entière
		for (let i = 1; i < extraits.length; i++) expect(extraits[i].debut).toBeGreaterThanOrEqual(extraits[i - 1].fin);
		const mots = phrases.flatMap((p) => p.mots);
		for (const x of extraits.filter((e) => e.type === 'parole')) for (const t of [x.debut, x.fin]) expect(mots.some((m) => m.debut < t - 0.01 && t + 0.01 < m.fin)).toBe(false);
	});
	it('une longue vidéo donne plusieurs passages, montés sans répéter un instant', () => {
		const c = derusher([vlog], { v: a }, Brief.parse({}));
		expect(c).toHaveLength(3);
		const choisis = passagesDepuisChoix([...c.map((x) => ({ c: x.id })), { c: c[0].id }], c);
		expect(choisis).toHaveLength(3);
		for (const x of choisis) for (const y of choisis) if (x !== y) expect(chevauche(x, y)).toBe(false);
		expect(planAutomatique(c, 600, true)).toHaveLength(3);
		const m = construireMontage({ rushes: [vlog], analyses: { v: a }, brief: Brief.parse({ duree_cible: 60 }), musiques: [], titreProjet: 'Vlog', plan: { passages: choisis.map((p) => ({ rush_id: 'v', entree: p.entree, sortie: p.sortie })) } }).montage;
		expect(dureeMontage(m)).toBeGreaterThan(dureePassages(choisis) * 0.9);
	});
	it('une seule fiche pour toute la vidéo', () => {
		const p = (type: 'parole' | 'exclu') => ({ resume: 'x', fiche: FicheRush.parse({ type, qui_parle: type === 'parole' ? 'Nicolas' : 'personne' }) });
		expect(fusionnerFiches([p('exclu'), p('parole')], extraits)).toMatchObject({ type: 'parole', qui_parle: 'Nicolas', choisie: true });
		expect(fusionnerFiches([p('exclu')], [])).toMatchObject({ type: 'exclu', choisie: false });
	});
});

describe('longs films', () => {
	it('des lots coupés aux grandes pauses de tournage', () => {
		const l = Array.from({ length: 60 }, (_, i) => ({ date: new Date(Date.UTC(2026, 6, 1, 8 + (i >= 20 ? 5 : 0), i)).toISOString() }));
		const lots = decouperLots(l, 24);
		expect(lots[0]).toHaveLength(20);
		expect(lots.flat()).toEqual(l);
		expect(lots.every((x) => x.length <= 24)).toBe(true);
	});
	it('des chapitres équilibrés qui n’oublient rien', () => {
		const c = Array.from({ length: 400 }, (_, i) => ({ rush_id: `r${Math.floor(i / 10)}`, duree: 10 }));
		const ch = decouperChapitres(c, 3000);
		expect(ch.length).toBeGreaterThan(5);
		expect(ch.flatMap((x) => x.candidats)).toEqual(c);
		expect(ch.reduce((s, x) => s + x.cible, 0)).toBeCloseTo(3000);
		expect(decouperChapitres(c.slice(0, 20), 120)).toHaveLength(1);
	});
	it('le dérushage d’un gros vlog tient dans la limite sans perdre la fin', () => {
		const rushes = Array.from({ length: 300 }, (_, i) => ({ ...vlog, id: `r${i}`, nom: `GX${String(i).padStart(4, '0')}.MP4` }));
		const an = Object.fromEntries(rushes.map((r) => [r.id, { ...a, rush_id: r.id }]));
		const t = texteDerushage(derusher(rushes, an, Brief.parse({})), rushes, an, 60000);
		expect(t.length).toBeLessThanOrEqual(60000);
		expect(t.match(/### R(29\d|300) /)).not.toBeNull();
	});
	it('la musique continue jusqu’à la fin du film', () => {
		const m = (id: string, duree: number) => ({ id, nom: id, duree, bpm: null, energie: null, ambiances: [], beats: [] });
		const l = enchainerMusiques([m('a', 180), m('b', 150)], 1500, 0.4);
		expect(l[0].debut).toBe(0);
		for (let i = 1; i < l.length; i++) expect(l[i].debut).toBeLessThan(l[i - 1].debut + l[i - 1].duree);
		expect(l[l.length - 1].debut + l[l.length - 1].duree).toBeCloseTo(1500);
		expect(enchainerMusiques([m('a', 180)], 60, 0.4)).toHaveLength(1);
	});
	it('travaille à plusieurs en gardant l’ordre', async () => {
		let enCours = 0;
		let max = 0;
		const r = await enParallele([30, 5, 20, 1], 2, async (x) => {
			max = Math.max(max, ++enCours);
			await new Promise((f) => setTimeout(f, x));
			enCours--;
			return x * 2;
		});
		expect(r).toEqual([60, 10, 40, 2]);
		expect(max).toBe(2);
	});
});
