import { describe, expect, it } from 'vitest';
import { AnalyseRush } from '../src/montage/analyse';
import { construireMontage, type InfoRush } from '../src/montage/auto';
import { Brief } from '../src/montage/brief';
import { ajusterDuree, derusher, dureePassages, passagesDepuisChoix, planAutomatique, sansChevauchement, texteDerushage } from '../src/montage/derushage';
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
		const img = cands.find((c) => c.type === 'image' && c.duree >= 2 && !c.alerte)!;
		const r = passagesDepuisChoix([{ c: p.id.toLowerCase(), entree: 2, sortie: 3 }, { c: img.id, entree: img.entree + 0.5 }, { c: 'C999' }, { c: p.id }], cands);
		expect(r).toHaveLength(2);
		expect(r[0].entree).toBe(p.entree);
		expect(r[0].sortie).toBe(p.sortie);
		expect(r[1].entree).toBeCloseTo(img.entree + 0.5);
	});
	it('complète un montage trop court jusqu’à la durée visée', () => {
		const premier = cands.find((c) => !c.alerte)!;
		const un = passagesDepuisChoix([{ c: premier.id }], cands);
		const r = ajusterDuree(un, cands, 30, true);
		expect(dureePassages(r)).toBeGreaterThan(25);
		expect(dureePassages(r)).toBeLessThan(35);
		expect(r[0].candidat.id).toBe(premier.id); // l’accroche reste en premier
		expect(r.every((p) => !p.candidat.alerte)).toBe(true);
	});
	it('raccourcit un montage trop long', () => {
		const tous = passagesDepuisChoix(cands.map((c) => ({ c: c.id })), cands);
		const r = ajusterDuree(tous, cands, 20, true);
		expect(dureePassages(r)).toBeLessThanOrEqual(24);
	});
	it('montage final à la bonne durée (bug du 29 novembre : 6 s au lieu de 60 s)', () => {
		const un = passagesDepuisChoix([{ c: cands.find((c) => !c.alerte)!.id }], cands);
		const dispo = cands.filter((c) => !c.alerte).reduce((t, c) => t + c.duree, 0);
		const r = ajusterDuree(un, cands, Math.min(60, dispo), true);
		const m = construireMontage({ rushes, analyses, brief: Brief.parse({ duree_cible: 60 }), musiques: [], titreProjet: 'x', plan: { passages: r.map((p) => ({ rush_id: p.rush_id, entree: p.entree, sortie: p.sortie })) } });
		expect(dureeMontage(m.montage)).toBeGreaterThan(Math.min(60, dispo) * 0.8);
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

describe('dérushage de monteur : prises, hors texte, voix', () => {
	const ph = (debut: number, fin: number, texte: string) => ({ debut, fin, texte, mots: texte.split(' ').map((m, i, l) => mot(debut + ((fin - debut) * i) / l.length, debut + ((fin - debut) * (i + 0.9)) / l.length, m)) });
	// p2 : classé « parole » au tri (voix que la transcription n'a pas comprise)
	const rs: InfoRush[] = ['A', 'B', 'C'].map((x, i) => ({ id: `p${i}`, nom: `IMG_${i}.MOV`, duree: 12, date: `2026-11-29T10:0${i}:00Z`, orientation: 'paysage', son: true, type: i === 2 ? ('parole' as const) : undefined }));
	const an = {
		p0: AnalyseRush.parse({ rush_id: 'p0', duree: 12, phrases: [ph(3, 6, 'Nous présentons notre nouveau service de livraison'), ph(6.5, 7.5, 'attends on recommence')] }),
		p1: AnalyseRush.parse({ rush_id: 'p1', duree: 12, phrases: [ph(4, 9, 'Nous présentons notre nouveau service de livraison rapide.')], activite: [[3.9, 10.2]] }),
		p2: AnalyseRush.parse({ rush_id: 'p2', duree: 12, phrases: [], activite: [[2, 5]], plans: [] })
	};
	const c = derusher(rs, an, Brief.parse({}));
	it('repère le « on recommence » et la prise interrompue', () => {
		expect(c.find((x) => x.texte === 'attends on recommence')?.alerte).toBe('hors_texte');
		const ratee = c.find((x) => x.rush_id === 'p0' && x.texte?.startsWith('Nous'))!;
		expect(['prise_interrompue', 'autre_prise']).toContain(ratee.alerte);
	});
	it('une seule bonne prise : les autres sont écartées, même si l’IA les choisit', () => {
		const bonne = c.find((x) => x.rush_id === 'p1' && x.type === 'parole')!;
		expect(bonne.alerte).toBeUndefined();
		const ratee = c.find((x) => x.rush_id === 'p0' && x.texte?.startsWith('Nous'))!;
		const r = passagesDepuisChoix([{ c: ratee.id }, { c: bonne.id }], c);
		expect(r.map((x) => x.candidat.id)).toEqual([bonne.id]);
	});
	it('les plans avant la première phrase sont de la mise en place', () => {
		expect(c.filter((x) => x.rush_id === 'p1' && x.type === 'image' && x.sortie <= 4).every((x) => x.alerte === 'mise_en_place')).toBe(true);
	});
	it('la phrase est prolongée tant que le micro entend la voix', () => {
		const bonne = c.find((x) => x.rush_id === 'p1' && x.type === 'parole')!;
		expect(bonne.sortie).toBeGreaterThan(10);
	});
	it('voix non transcrite dans un rush classé « parole » : passage parlé, et aucun plan visuel ne la coupe', () => {
		const v = c.find((x) => x.rush_id === 'p2' && x.voixSansTexte)!;
		expect(v.type).toBe('parole');
		expect(c.filter((x) => x.rush_id === 'p2' && x.type === 'image').every((x) => x.sortie <= 2 || x.entree >= 5)).toBe(true);
	});
	it('sans IA : seulement les bonnes prises', () => {
		const p = planAutomatique(c, 60, true);
		expect(p.every((x) => !x.candidat.alerte)).toBe(true);
	});

	it('une prise parlée reste entière : phrases et voix forment un seul bloc, le temps mort n’est jamais monté', () => {
		const r: InfoRush[] = [{ id: 'p', nom: 'IMG_9.MOV', duree: 14, date: '2026-11-29T11:00:00Z', orientation: 'portrait', son: true }];
		const a = {
			p: AnalyseRush.parse({
				rush_id: 'p',
				duree: 14,
				phrases: [
					{ debut: 2, fin: 4, texte: 'Bonjour à tous les amis.', mots: [mot(2, 2.5, 'Bonjour'), mot(2.6, 4, 'amis.')] },
					{ debut: 4.8, fin: 7, texte: 'Aujourd’hui je vous montre mon atelier.', mots: [mot(4.8, 5.5, 'Aujourd’hui'), mot(5.6, 7, 'atelier.')] }
				],
				// voix entendue après la dernière phrase (pas transcrite) : elle continue le bloc
				activite: [[1.9, 4.1], [4.7, 9.5]]
			})
		};
		const c = derusher(r, a, Brief.parse({}));
		const parole = c.filter((x) => x.type === 'parole');
		expect(parole).toHaveLength(1);
		expect(parole[0].entree).toBeLessThanOrEqual(2);
		expect(parole[0].sortie).toBeGreaterThanOrEqual(9.5);
		expect(c.filter((x) => x.type === 'image').every((x) => x.alerte)).toBe(true);
	});
	it('jamais deux fois le même moment d’une vidéo', () => {
		const cands = derusher(rushes, analyses, Brief.parse({ rythme: 'equilibre' }));
		const p = cands.find((c) => c.type === 'parole' && !c.alerte)!;
		const faux = { ...p, id: 'C500', entree: p.entree + 0.5, sortie: p.sortie + 1 };
		const r = passagesDepuisChoix([{ c: p.id }, { c: 'C500' }], [...cands, faux]);
		expect(r).toHaveLength(1);
		const coupe = sansChevauchement([{ rush_id: 'x', entree: 1, sortie: 10 }, { rush_id: 'x', entree: 4, sortie: 12 }, { rush_id: 'x', entree: 2, sortie: 9 }]);
		expect(coupe).toEqual([{ rush_id: 'x', entree: 1, sortie: 10 }, { rush_id: 'x', entree: 10, sortie: 12 }]);
	});
});
