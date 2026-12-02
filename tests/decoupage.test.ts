import { describe, expect, it } from 'vitest';
import { STYLE_BAS, decouperLignes, recollerMots } from '../src/montage/decoupage';

const m = (debut: number, texte: string, d = 0.3) => ({ debut, fin: debut + d, texte });

describe('sous-titres : découpage comme un sous-titreur', () => {
	it('un mot n’est jamais coupé en deux (rendez-vous, aujourd’hui, l’app, est-ce)', () => {
		const r = recollerMots([m(0, 'Prenez'), m(0.3, 'rendez'), m(0.6, '-vous'), m(0.9, 'aujourd'), m(1.2, '’hui'), m(1.5, 'dans'), m(1.8, 'l’'), m(2.1, 'app'), m(2.4, 'est'), m(2.7, '-ce'), m(3, 'clair'), m(3.3, '?')]);
		expect(r.map((x) => x.texte)).toEqual(['Prenez', 'rendez-vous', 'aujourd’hui', 'dans', 'l’app', 'est-ce', 'clair?']);
	});
	it('une ligne ne finit pas sur un petit mot (« de », « la », « pour »…)', () => {
		const mots = 'Vous pouvez prendre un rendez-vous dans la boutique la plus proche de chez vous'.split(' ').map((t, i) => m(i * 0.35, t, 0.3));
		const l = decouperLignes(mots, STYLE_BAS);
		for (const x of l.slice(0, -1)) expect(['de', 'la', 'un', 'dans', 'pour', 'le', 'les', 'des']).not.toContain(x.mots[x.mots.length - 1].texte.toLowerCase());
		for (const x of l) expect(x.mots.map((y) => y.texte).join(' ').length).toBeLessThanOrEqual(STYLE_BAS.maxCar);
	});
	it('coupe à la fin d’une phrase et sur une pause de la voix', () => {
		const l = decouperLignes([m(0, 'Bonjour.'), m(0.4, 'Aujourd’hui'), m(0.8, 'je'), m(2, 'vous'), m(2.3, 'montre')], STYLE_BAS);
		expect(l.map((x) => x.mots.map((y) => y.texte).join(' '))).toEqual(['Bonjour.', 'Aujourd’hui je', 'vous montre']);
	});
	it('chaque ligne reste assez longtemps pour être lue, sans chevaucher la suivante', () => {
		const l = decouperLignes([m(0, 'Incroyable', 0.2), m(3, 'Suite', 0.2)], STYLE_BAS);
		expect(l[0].fin - l[0].debut).toBeGreaterThanOrEqual(0.8);
		expect(l[0].fin).toBeLessThanOrEqual(l[1].debut);
	});
});
