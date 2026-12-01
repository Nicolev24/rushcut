import { describe, expect, it } from 'vitest';
import { placerHabillage, type ElementHabillage } from '../src/montage/habillage';
import { Montage, valider } from '../src/montage/schema';

const base: Omit<ElementHabillage, 'type' | 'debut'> = { duree: 3, marque: 'Proximus', site: 'proximus.be', page: '', cible: ['rendez-vous'], app: 'MyProximus', titre: 'Prendre rendez-vous', etapes: ['Ouvre MyProximus', 'Touche Rendez-vous'] };
const m = Montage.parse({ format: '9:16', clips: [{ id: 'c', rush_id: 'r', entree: 0, sortie: 40 }] });

describe('habillage automatique', () => {
	it('pose logo, site filmé et étapes d’app, sans les superposer', () => {
		const r = placerHabillage(m, [
			{ ...base, type: 'logo', debut: 2, image_id: 'logo1' },
			{ ...base, type: 'site', debut: 3, image_id: 'site1', duree: 6 }, // trop près du logo : décalé ou retiré
			{ ...base, type: 'app', debut: 20, captures: ['a1', 'a2'], icone: 'ic' }
		]);
		expect(valider(r).ok).toBe(true);
		expect(r.images.find((i) => i.image_id === 'logo1')?.cadre).toBe('pastille');
		expect(r.encarts).toHaveLength(1);
		const zones = [...r.images.map((i) => [i.debut, i.debut + i.duree]), ...r.encarts.map((e) => [e.debut, e.debut + e.duree])].sort((a, b) => a[0] - b[0]);
		for (let i = 1; i < zones.length; i++) expect(zones[i][0]).toBeGreaterThanOrEqual(zones[i - 1][1]);
	});
	it('un élément non fabriqué (site qui résiste) n’est pas posé ; régénérer remplace les anciens', () => {
		const r1 = placerHabillage(m, [{ ...base, type: 'site', debut: 10 }]);
		expect(r1.images).toHaveLength(0);
		const r2 = placerHabillage(placerHabillage(m, [{ ...base, type: 'logo', debut: 5, image_id: 'l' }]), [{ ...base, type: 'logo', debut: 12, image_id: 'l' }]);
		expect(r2.images).toHaveLength(1);
		expect(r2.images[0].debut).toBeCloseTo(12);
	});
});
