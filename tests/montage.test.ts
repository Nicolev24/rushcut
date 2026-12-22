import { describe, expect, it } from 'vitest';
import { AnalyseRush } from '../src/montage/analyse';
import { construireMontage, type InfoRush } from '../src/montage/auto';
import { Brief, MODELES, appliquerModele } from '../src/montage/brief';
import { caleSurBeat, couperA, dureeMontage, fusionner, placer, planA, volumeMusique } from '../src/montage/plan';
import { Montage, valider } from '../src/montage/schema';

const clip = (id: string, entree: number, sortie: number, extra = {}) => ({
	id, rush_id: 'r1', entree, sortie, vitesse: 1, volume: 1, effets: [], cadrage: { x: 0.5, y: 0.5, zoom: 1 }, ...extra
});

describe('schéma', () => {
	it('valide un montage vide et remplit les valeurs par défaut', () => {
		const m = Montage.parse({});
		expect(m.format).toBe('16:9');
		expect(m.fps).toBe(30);
		expect(m.sous_titres.style.modele).toBe('classique');
	});
	it('refuse un plan trop court et explique en français', () => {
		const r = valider({ clips: [clip('a', 1, 1.05)] });
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.erreurs[0]).toContain('Plan trop court');
	});
});

describe('placement', () => {
	const clips = Montage.parse({ clips: [clip('a', 0, 4), clip('b', 10, 14, { transition: { type: 'fondu', duree: 1 } }), clip('c', 20, 22, { vitesse: 2 })] }).clips;
	it('enchaîne les plans avec chevauchement des transitions', () => {
		const p = placer(clips);
		expect(p.map((x) => x.debut)).toEqual([0, 3, 7]);
		expect(p[2].duree).toBe(1);
		expect(dureeMontage({ clips, superpositions: [], textes: [] })).toBe(8);
	});
	it('trouve le plan à un instant', () => expect(planA(clips, 5)?.clip.id).toBe('b'));
	it('coupe un plan en deux', () => {
		const r = couperA(clips, 1.5, () => 'x')!;
		expect(r.map((c) => [c.id, c.entree, c.sortie])).toEqual([['a', 0, 1.5], ['x', 1.5, 4], ['b', 10, 14], ['c', 20, 22]]);
		expect(couperA(clips, 0.05, () => 'y')).toBeNull();
	});
	it('fusionne les intervalles', () => expect(fusionner([[5, 6], [0, 1], [1.2, 2]])).toEqual([[0, 2], [5, 6]]));
	it('cale sur un temps fort', () => {
		expect(caleSurBeat(2.1, [1, 2, 3])).toBe(2);
		expect(caleSurBeat(2.5, [1, 2, 3])).toBe(2.5);
	});
	it('baisse la musique pendant la parole', () => {
		const m = { debut: 0, duree: 10, volume: 1, fondu_entree: 0, fondu_sortie: 0, ducking: true, niveau_ducking: 0.2 };
		expect(volumeMusique(m, [[2, 4]], 1)).toBe(1);
		expect(volumeMusique(m, [[2, 4]], 3)).toBeCloseTo(0.2);
		expect(volumeMusique({ ...m, fondu_entree: 2 }, [], 1)).toBeCloseTo(0.5);
	});
});

describe('montage automatique', () => {
	const rushes: InfoRush[] = [
		{ id: 'r2', nom: 'GX010002.MP4', duree: 30, date: '2026-10-12T11:00:00Z', orientation: 'paysage', son: true },
		{ id: 'r1', nom: 'GX010001.MP4', duree: 40, date: '2026-10-12T09:00:00Z', orientation: 'paysage', son: true },
		{ id: 'r3', nom: 'IMG_1.MOV', duree: 12, date: '2026-10-13T09:00:00Z', orientation: 'portrait', son: true }
	];
	const analyses = {
		r1: AnalyseRush.parse({
			rush_id: 'r1', duree: 40, langue: 'fr',
			phrases: [{ debut: 5, fin: 9, texte: 'Bonjour, on est à Kyoto !', mots: [{ debut: 5, fin: 5.4, texte: 'euh' }, { debut: 5.6, fin: 6.2, texte: 'Bonjour,' }, { debut: 6.3, fin: 6.6, texte: 'on' }, { debut: 6.7, fin: 7, texte: 'est' }, { debut: 7.1, fin: 7.3, texte: 'à' }, { debut: 7.4, fin: 8.8, texte: 'Kyoto !' }] }],
			moments: [{ t: 20, description: 'temple', lieu: 'Kyoto, Japon', qualite: 'ok', score: 9 }, { t: 30, qualite: 'flou', score: 2 }],
			mesures: [{ t: 30, luminosite: 0.5, nettete: 0.1 }]
		})
	};
	const musiques = [
		{ id: 'm1', nom: 'Doux matin', duree: 200, bpm: 80, energie: 0.3, ambiances: ['douce'], beats: [] },
		{ id: 'm2', nom: 'Turbo', duree: 120, bpm: 128, energie: 0.9, ambiances: ['energique'], beats: Array.from({ length: 200 }, (_, i) => i * (60 / 128)) }
	];
	it('respecte la durée visée, l’ordre chronologique et garde la phrase sans « euh »', () => {
		const brief = Brief.parse({ duree_cible: 30, rythme: 'equilibre', sous_titres: true });
		const r = construireMontage({ rushes, analyses, brief, musiques, titreProjet: 'Japon' });
		const d = dureeMontage(r.montage);
		expect(d).toBeGreaterThan(15);
		expect(d).toBeLessThan(36);
		const ordre = r.montage.clips.map((c) => c.rush_id);
		expect(ordre.indexOf('r1')).toBeLessThan(ordre.lastIndexOf('r3'));
		const parle = r.montage.clips.find((c) => c.rush_id === 'r1' && c.entree < 6 && c.sortie > 8.5);
		expect(parle).toBeTruthy();
		expect(parle!.entree).toBeGreaterThan(5.3);
		expect(r.montage.sous_titres.pistes.fr.map((l) => l.texte).join(' ')).toBe('Bonjour, on est à Kyoto !'); // style réseaux : 2-3 mots par ligne
		expect(r.montage.sous_titres.style.modele).toBe('reels');
		expect(r.montage.parole.length).toBeGreaterThan(0);
		expect(r.musique?.id).toBe('m1');
		expect(r.alternatives.map((m) => m.id)).toEqual(['m2']);
		expect(r.resume).toContain('gardées sur');
		expect(r.montage.textes[0].texte).toBe('Japon');
		expect(valider(r.montage).ok).toBe(true);
	});
	it('écarte le passage flou', () => {
		const r = construireMontage({ rushes, analyses, brief: Brief.parse({ duree_cible: 60 }), musiques: [], titreProjet: 'x' });
		expect(r.montage.clips.some((c) => c.rush_id === 'r1' && c.entree <= 30 && c.sortie >= 30)).toBe(false);
	});
	it('reel dynamique : musique énergique, plans courts, calés sur le rythme', () => {
		const brief = appliquerModele(Brief.parse({}), MODELES.find((m) => m.id === 'reel')!);
		const r = construireMontage({ rushes, analyses: {}, brief, musiques, titreProjet: 'Japon' });
		expect(r.montage.format).toBe('9:16');
		expect(r.musique?.id).toBe('m2');
		const d = dureeMontage(r.montage);
		expect(d).toBeLessThan(52);
		expect(Math.max(...r.montage.clips.map((c) => c.sortie - c.entree))).toBeLessThanOrEqual(3.5);
	});
	it('suit la sélection de l’IA', () => {
		const r = construireMontage({
			rushes, analyses, brief: Brief.parse({}), musiques: [], titreProjet: 'x',
			plan: { titre: 'Kyoto', passages: [{ rush_id: 'r3', entree: 1, sortie: 4, transition: 'fondu' }, { rush_id: 'r1', entree: 18, sortie: 22, texte: 'Le temple', effet: 'zoom_avant' }, { rush_id: 'inconnu', entree: 0, sortie: 3 }] }
		});
		expect(r.montage.clips.map((c) => c.rush_id)).toEqual(['r3', 'r1']);
		expect(r.montage.clips[1].effets[0].type).toBe('zoom_avant');
		expect(r.montage.textes.map((t) => t.texte)).toEqual(['Kyoto', 'Le temple']);
	});
	it('passage IA qui commence au milieu d’un mot : sous-titres jamais avant 0 (bug du 29 novembre)', () => {
		const r = construireMontage({
			rushes, analyses, brief: Brief.parse({ sous_titres: true }), musiques: [], titreProjet: 'x',
			plan: { passages: [{ rush_id: 'r1', entree: 5.65, sortie: 9 }, { rush_id: 'r3', entree: 1, sortie: 3 }] }
		});
		expect(valider(r.montage).ok).toBe(true);
		const st = r.montage.sous_titres.pistes.fr;
		expect(st[0].debut).toBeGreaterThanOrEqual(0);
		expect(st[0].mots.every((m) => m.debut >= 0)).toBe(true);
	});
	it('plans de coupe par-dessus la parole (L-cut) et son d’ambiance', () => {
		const r = construireMontage({
			rushes, analyses, brief: Brief.parse({}), musiques: [], titreProjet: 'x',
			plan: { passages: [
				{ rush_id: 'r1', entree: 5.6, sortie: 9, son: 'normal', broll: [{ rush_id: 'r3', entree: 2, sortie: 4, debut_relatif: 1 }] },
				{ rush_id: 'r2', entree: 3, sortie: 7, son: 'ambiance' }
			] }
		});
		expect(r.montage.superpositions).toHaveLength(1);
		const s0 = r.montage.superpositions[0];
		expect(s0.rush_id).toBe('r3');
		expect(s0.volume).toBe(0);
		expect(s0.debut).toBeCloseTo(1);
		expect(s0.sortie - s0.entree).toBeLessThanOrEqual(2);
		// sans musique, le son réel reste à plein volume (garde-fou)
		expect(r.montage.clips[1].volume).toBe(1);
		expect(valider(r.montage).ok).toBe(true);
		const avecMusique = construireMontage({
			rushes, analyses, brief: Brief.parse({ musique: true }), musiques, titreProjet: 'x',
			plan: { musique_id: 'm1', passages: [{ rush_id: 'r1', entree: 5.6, sortie: 9, son: 'muet' }, { rush_id: 'r2', entree: 3, sortie: 7, son: 'ambiance' }] }
		});
		expect(avecMusique.montage.clips[0].volume).toBe(1); // on parle : jamais coupé
		expect(avecMusique.montage.clips[1].volume).toBeCloseTo(0.3);
	});
	it('sans rushes : montage vide valide', () => {
		const r = construireMontage({ rushes: [], analyses: {}, brief: Brief.parse({}), musiques: [], titreProjet: 'x' });
		expect(r.montage.clips).toEqual([]);
	});
	it('les photos sont posées en plans plein écran, sans son, fixes, à leur date', () => {
		const avecPhotos: InfoRush[] = [
			...rushes,
			{ id: 'p1', nom: 'IMG_9001.JPG', duree: 4, date: '2026-10-12T10:00:00Z', orientation: 'paysage', son: false, photo: true },
			{ id: 'p2', nom: 'IMG_9002.JPG', duree: 4, date: '2026-10-14T10:00:00Z', orientation: 'portrait', son: false, photo: true }
		];
		const r = construireMontage({ rushes: avecPhotos, analyses, brief: Brief.parse({ duree_cible: 30, format: '16:9' }), musiques: [], titreProjet: 'x' });
		const clipsPhoto = r.montage.clips.filter((c) => c.rush_id === 'p1' || c.rush_id === 'p2');
		expect(clipsPhoto).toHaveLength(2);
		// Plein écran, muet, fixe (aucun effet, pas de gel), 4 s.
		for (const c of clipsPhoto) {
			expect(c.volume).toBe(0);
			expect(c.effets).toEqual([]);
			expect(c.gel).toBe(false);
			expect(c.sortie - c.entree).toBeCloseTo(4);
		}
		// Photo verticale dans un montage 16:9 : entière sur fond flou ; photo paysage : remplit.
		expect(r.montage.clips.find((c) => c.rush_id === 'p1')!.fond).toBe('remplir');
		expect(r.montage.clips.find((c) => c.rush_id === 'p2')!.fond).toBe('flou');
		// Chaque photo arrive après les vidéos filmées avant elle, et avant celles filmées ensuite.
		const ordre = r.montage.clips.map((c) => c.rush_id);
		const dates = r.montage.clips.map((c) => Date.parse(avecPhotos.find((x) => x.id === c.rush_id)!.date!));
		expect(dates).toEqual([...dates].sort((a, b) => a - b));
		expect(ordre.indexOf('p1')).toBeLessThan(ordre.indexOf('p2'));
		expect(r.resume).toContain('2 photos');
		expect(valider(r.montage).ok).toBe(true);
	});
	it('une photo jamais analysée ni choisie comme une vidéo (même via un plan IA)', () => {
		const photos: InfoRush[] = [{ id: 'p1', nom: 'IMG.JPG', duree: 4, date: null, orientation: 'paysage', son: false, photo: true }];
		// Un plan IA qui citerait une photo par erreur ne doit pas la traiter comme une vidéo.
		const r = construireMontage({
			rushes: [...rushes, ...photos], analyses, brief: Brief.parse({}), musiques: [], titreProjet: 'x',
			plan: { passages: [{ rush_id: 'r1', entree: 5.6, sortie: 9 }, { rush_id: 'p1', entree: 0, sortie: 2 }] }
		});
		// La photo n'est pas un passage vidéo : un seul plan vient de r1, la photo est posée à part en plein écran.
		const plansPhoto = r.montage.clips.filter((c) => c.rush_id === 'p1');
		expect(plansPhoto).toHaveLength(1);
		expect(plansPhoto[0].sortie - plansPhoto[0].entree).toBeCloseTo(4);
		expect(valider(r.montage).ok).toBe(true);
	});
});
