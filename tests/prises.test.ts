import { describe, expect, it } from 'vitest';
import { AnalyseRush } from '../src/montage/analyse';
import { construireMontage, type InfoRush } from '../src/montage/auto';
import { Brief } from '../src/montage/brief';
import { derusher } from '../src/montage/derushage';
import { appliquerChoix, decoupeAmbiance, decoupeParole, motsNumerotes, signauxPrise } from '../src/montage/prises';

const mots = (debut: number, texte: string, pas = 0.4) => texte.split(' ').map((t, i) => ({ debut: debut + i * pas, fin: debut + i * pas + pas * 0.85, texte: t }));
const ph = (debut: number, texte: string) => {
	const m = mots(debut, texte);
	return { debut, fin: m[m.length - 1].fin, texte, mots: m };
};

// Prise 1 : « 1, 2, 3 » puis la phrase, mais la vidéo s'arrête avant la fin.
const p1 = AnalyseRush.parse({ rush_id: 'a', duree: 6, phrases: [ph(0.5, 'un deux trois'), ph(2, 'Bienvenue chez Proximus aujourd’hui je')], voix: [[0.5, 6]] });
// Prise 2 : la même phrase, complète, suivie de « c'est bon ? ».
const p2 = AnalyseRush.parse({ rush_id: 'b', duree: 9, phrases: [ph(1, 'Bienvenue chez Proximus aujourd’hui je vous présente notre offre.'), ph(7, 'c’est bon ?')], voix: [[0.95, 5.5], [7, 7.8]] });
const amb = AnalyseRush.parse({ rush_id: 'c', duree: 12, voix: [] });
const rushes = [
	{ id: 'a', nom: 'R1', duree: 6, tri: null },
	{ id: 'b', nom: 'R2', duree: 9, tri: null },
	{ id: 'c', nom: 'R3', duree: 12, tri: null }
];
const reponse = {
	scenes: [{ id: 'S1', sujet: 'accueil', prises: ['R1', 'R2'], meilleure: 'R2', pourquoi: 'R1 coupée' }],
	rushes: [
		{ r: 'R1', type: 'parole', scene: 'S1', choisie: true, complete: false, probleme: 's’arrête avant la fin', mot_debut: 3, mot_fin: 7 },
		{ r: 'R2', type: 'parole', scene: 'S1', choisie: true, complete: true, probleme: '', mot_debut: 0, mot_fin: 8 },
		{ r: 'R3', type: 'ambiance', scene: '', choisie: true, debut: 2, fin: 11 }
	]
};

describe('choix des prises et découpe', () => {
	it('signale une prise arrêtée pendant qu’on parle', () => {
		expect(signauxPrise(p1, 6).join(' ')).toMatch(/arrêtée/);
		expect(signauxPrise(p2, 9).join(' ')).not.toMatch(/arrêtée/);
	});
	it('une seule prise par scène : la meilleure (même si Claude en a coché deux)', () => {
		const f = appliquerChoix(rushes, { a: p1, b: p2, c: amb }, reponse);
		expect(f.b.choisie).toBe(true);
		expect(f.a.choisie).toBe(false);
	});
	it('découpe au mot près : sans « 1, 2, 3 », sans « c’est bon ? », sans couper la voix', () => {
		const m = motsNumerotes(p2);
		const [d, f] = decoupeParole(p2, 9, 0, 8)!;
		expect(d).toBeLessThanOrEqual(m[0].debut);
		expect(f).toBeGreaterThanOrEqual(m[8].fin);
		expect(f).toBeLessThan(7); // « c'est bon ? » (à 7 s) n'est pas gardé
		const [d1] = decoupeParole(p1, 6, 3, 7)!;
		expect(d1).toBeGreaterThan(1.5); // le « 1, 2, 3 » est retiré
	});
	it('un plan d’ambiance garde entre 2 et 6 s', () => {
		const [d, f] = decoupeAmbiance(12, 2, 11);
		expect(f - d).toBeLessThanOrEqual(6);
		expect(decoupeAmbiance(12, 5, 5.5)[1] - 5).toBeGreaterThanOrEqual(2);
	});
	it('le choix de Nicolas passe avant celui de Claude', () => {
		const f = appliquerChoix([{ ...rushes[0], tri: 'parole' }, rushes[1], rushes[2]], { a: p1, b: p2, c: amb }, reponse);
		expect(f.a.choisie).toBe(true);
		expect(f.b.choisie).toBe(false);
	});
	it('le montage ne contient que les prises gardées, découpées, et le logo quand on en parle', () => {
		const fiches = appliquerChoix(rushes, { a: p1, b: p2, c: amb }, reponse);
		const analyses = { a: { ...p1, fiche: fiches.a }, b: { ...p2, fiche: fiches.b }, c: { ...amb, fiche: fiches.c } };
		const infos: InfoRush[] = ['a', 'b', 'c'].map((id, i) => ({ id, nom: `R${i + 1}.MOV`, duree: [6, 9, 12][i], date: `2026-11-30T10:0${i}:00Z`, orientation: 'paysage', son: true, type: fiches[id].type }));
		const c = derusher(infos, analyses, Brief.parse({}));
		expect(c.some((x) => x.rush_id === 'a')).toBe(false);
		const parole = c.filter((x) => x.rush_id === 'b');
		expect(parole).toHaveLength(1);
		const r = construireMontage({
			rushes: infos,
			analyses,
			brief: Brief.parse({ sous_titres: true }),
			musiques: [],
			images: [{ id: 'logo1', nom: 'Proximus+' }],
			titreProjet: 'Test',
			plan: { passages: [{ rush_id: 'b', entree: parole[0].entree, sortie: parole[0].sortie, son: 'normal', logos: [{ image_id: 'logo1', debut_relatif: 0.8, duree: 3, position: 'haut_droite' }, { image_id: 'inconnu', debut_relatif: 2, duree: 3 }] }] }
		});
		expect(r.montage.images).toHaveLength(1);
		expect(r.montage.sous_titres.style.position).toBe('bas');
		expect(r.montage.clips[0].volume).toBe(1);
	});
});

describe('plans d’ambiance', () => {
	it('une ambiance ne montre jamais quelqu’un qui parle sans le son', async () => {
		const { eviterVoix } = await import('../src/montage/prises');
		const a = AnalyseRush.parse({ rush_id: 'x', duree: 12, voix: [[1, 6]] });
		const [d, f] = eviterVoix(a, 12, [2, 5]);
		expect(d).toBeGreaterThanOrEqual(6);
		expect(f - d).toBeGreaterThanOrEqual(2);
	});
});

describe('une vidéo, une fois', () => {
	it('deux morceaux du même plan d’ambiance ne sont jamais montés tous les deux', async () => {
		const { passagesDepuisChoix } = await import('../src/montage/derushage');
		const base = { rush: 'R1', type: 'image' as const, score: 0.8 };
		const cands = [
			{ ...base, id: 'C1', rush_id: 'x', entree: 1, sortie: 4, duree: 3 },
			{ ...base, id: 'C2', rush_id: 'x', entree: 5, sortie: 8, duree: 3 },
			{ ...base, id: 'C3', rush_id: 'y', rush: 'R2', entree: 0, sortie: 3, duree: 3 }
		];
		const r = passagesDepuisChoix([{ c: 'C1' }, { c: 'C3' }, { c: 'C2' }], cands);
		expect(r.map((p) => p.candidat.id)).toEqual(['C1', 'C3']);
	});
});
