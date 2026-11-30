import { describe, expect, it } from 'vitest';
import { AnalyseRush } from '../src/montage/analyse';
import { accentsPour, construireMontage, type InfoRush } from '../src/montage/auto';
import { Brief } from '../src/montage/brief';
import { derusher } from '../src/montage/derushage';
import { typeFinal, typeParRegles, zoneUtile } from '../src/montage/tri';

const mot = (debut: number, fin: number, texte: string) => ({ debut, fin, texte });
const phrase = (debut: number, fin: number, texte: string) => ({ debut, fin, texte, mots: texte.split(' ').map((m, i, l) => mot(debut + ((fin - debut) * i) / l.length, debut + ((fin - debut) * (i + 0.9)) / l.length, m)) });

// Une prise où Nicolas explique face caméra, et un plan d'atelier très bruyant (la scie « couvre » tout).
const parle = AnalyseRush.parse({
	rush_id: 'p',
	duree: 12,
	phrases: [phrase(1, 4, 'Voici notre nouvelle machine de découpe.'), phrase(4.5, 8, 'Elle coupe deux fois plus vite que l’ancienne.'), phrase(8.4, 11, 'Et elle est très simple à régler.')],
	voix: [[0.9, 11.1]],
	visage: 0.95,
	bouche: [[0.9, 11.1, 0.8]],
	bouche_silence: 0.1
});
const atelier = AnalyseRush.parse({ rush_id: 'a', duree: 10, phrases: [phrase(3, 3.6, 'ok')], activite: [[0, 10]], voix: [[3, 3.6]], visage: 0, bouche: [] });

describe('tri des vidéos', () => {
	it('fait la différence entre « je parle » et un plan d’ambiance bruyant', () => {
		expect(typeParRegles(parle).type).toBe('parole');
		expect(typeParRegles(atelier).type).toBe('ambiance');
		// avant : le volume fort du plan d'atelier passait pour de la parole
	});
	it('le choix de Nicolas passe avant tout, puis la fiche de Claude', () => {
		expect(typeFinal(parle, 'ratee')).toBe('ratee');
		const avecFiche = AnalyseRush.parse({ ...atelier, fiche: { type: 'exclu', source: 'claude' } });
		expect(typeFinal(avecFiche, null)).toBe('exclu');
		// Claude ne peut pas classer « parole » un rush sans voix humaine
		const sansVoix = AnalyseRush.parse({ ...atelier, voix: [], fiche: { type: 'parole', source: 'claude' } });
		expect(typeFinal(sansVoix, null)).toBe('ambiance');
	});
	it('partie utile de la fiche, bornée à la vidéo', () => {
		const a = AnalyseRush.parse({ ...parle, fiche: { type: 'parole', debut_utile: 0.8, fin_utile: 40, source: 'claude' } });
		expect(zoneUtile(a, 12)).toEqual([0.8, 12]);
	});
	it('un rush d’ambiance ne donne que des images, jamais de parole', () => {
		const rushes: InfoRush[] = [
			{ id: 'p', nom: 'A.MOV', duree: 12, date: '2026-11-30T10:00:00Z', orientation: 'portrait', son: true },
			{ id: 'a', nom: 'B.MOV', duree: 10, date: '2026-11-30T10:01:00Z', orientation: 'portrait', son: true }
		];
		const c = derusher(rushes, { p: parle, a: atelier }, Brief.parse({}));
		expect(c.filter((x) => x.rush_id === 'a').every((x) => x.type === 'image' && x.ambiance)).toBe(true);
		const p = c.filter((x) => x.rush_id === 'p' && x.type === 'parole');
		expect(p).toHaveLength(1); // la prise entière
	});
	it('montage : la voix reste, l’ambiance passe sous la musique, zooms d’accent sur la parole', () => {
		const rushes: InfoRush[] = [
			{ id: 'p', nom: 'A.MOV', duree: 12, date: null, orientation: 'portrait', son: true, type: 'parole' },
			{ id: 'a', nom: 'B.MOV', duree: 10, date: null, orientation: 'portrait', son: true, type: 'ambiance' }
		];
		const r = construireMontage({
			rushes,
			analyses: { p: parle, a: atelier },
			brief: Brief.parse({ format: '9:16', musique: false }),
			musiques: [{ id: 'm1', nom: 'Douce', duree: 120, bpm: 90, energie: 0.4, ambiances: [], beats: [] }],
			titreProjet: 'Atelier',
			plan: { passages: [{ rush_id: 'p', entree: 0.85, sortie: 11.1, son: 'normal' }, { rush_id: 'a', entree: 1, sortie: 4, son: 'normal' }], mots_cles: ['machine'] }
		});
		const [cp, ca] = r.montage.clips;
		expect(cp.volume).toBe(1);
		expect(ca.volume).toBe(0); // ambiance : son coupé…
		expect(r.montage.musiques).toHaveLength(1); // …et musique, même si le brief n'en demandait pas
		expect(cp.accents.length).toBeGreaterThan(0);
		expect(r.montage.sous_titres.pistes.fr?.some((l) => l.cle)).toBe(true);
	});
	it('les zooms d’accent tombent au début d’un mot', () => {
		const ac = accentsPour(parle, 0.85, 11.1, [3.8]);
		expect(ac).toHaveLength(1);
		const debutMot = parle.phrases.flatMap((p) => p.mots).map((m) => Math.round((m.debut - 0.85) * 100) / 100);
		expect(debutMot).toContain(ac[0].t);
	});
});
