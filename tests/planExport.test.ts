import { describe, expect, it } from 'vitest';
import { planExport, partCopiee } from '../src/montage/planExport';
import { Montage } from '../src/montage/schema';

const clip = (id: string, rush: string, entree: number, sortie: number, extra: Record<string, unknown> = {}) => ({ id, rush_id: rush, entree, sortie, ...extra });

describe('plan d’export malin (copie vs refabrication)', () => {
	it('un plan simple sans rien par-dessus est recopié', () => {
		const m = Montage.parse({ clips: [clip('c1', 'r1', 0, 5)] });
		const seg = planExport(m);
		expect(seg).toHaveLength(1);
		expect(seg[0]).toMatchObject({ type: 'copie', rush_id: 'r1', source_debut: 0, source_fin: 5 });
		expect(partCopiee(seg)).toBe(1);
	});
	it('un sous-titre au milieu force la refabrication seulement là où il est', () => {
		const m = Montage.parse({
			clips: [clip('c1', 'r1', 0, 10)],
			sous_titres: { actif: true, langue: 'fr', langue_origine: 'fr', pistes: { fr: [{ id: 's1', debut: 3, fin: 6, texte: 'bonjour', mots: [] }] } }
		});
		const seg = planExport(m);
		expect(seg.map((s) => s.type)).toEqual(['copie', 'rendu', 'copie']);
		expect(seg[1]).toMatchObject({ debut: 3, fin: 6, type: 'rendu' });
		expect(partCopiee(seg)).toBeCloseTo(0.7); // 7 s sur 10 recopiées
	});
	it('un plan avec effet, zoom, filtre ou ralenti est entièrement refabriqué', () => {
		const m = Montage.parse({
			clips: [
				clip('c1', 'r1', 0, 3, { effets: [{ type: 'punch_in', intensite: 0.4 }] }),
				clip('c2', 'r2', 0, 3, { cadrage: { x: 0.5, y: 0.5, zoom: 1.2 } }),
				clip('c3', 'r3', 0, 3, { look: { preset: 'cinematique' } }),
				clip('c4', 'r4', 0, 3, { vitesse: 2 }),
				clip('c5', 'r5', 0, 3, { fond: 'flou' })
			]
		});
		expect(planExport(m).every((s) => s.type === 'rendu')).toBe(true);
	});
	it('une image/logo et une superposition forcent la refabrication sur leur durée', () => {
		const m = Montage.parse({
			clips: [clip('c1', 'r1', 0, 12)],
			images: [{ id: 'i1', image_id: 'logo', debut: 2, duree: 2, video: false, cadre: 'pastille' }],
			superpositions: [{ id: 'sp', rush_id: 'r2', debut: 8, entree: 0, sortie: 2 }]
		});
		const seg = planExport(m);
		expect(seg.filter((s) => s.type === 'rendu').map((s) => [s.debut, s.fin])).toEqual([[2, 4], [8, 10]]);
	});
	it('la transition d’entrée d’un plan oblige à le refabriquer au début', () => {
		const m = Montage.parse({ clips: [clip('c1', 'r1', 0, 4), clip('c2', 'r2', 0, 4, { transition: { type: 'fondu', duree: 0.6 } })] });
		const seg = planExport(m);
		const r2 = seg.filter((s) => s.rush_id === 'r2');
		expect(r2[0].type).toBe('rendu'); // le fondu au début de r2
	});
});
