import { describe, expect, it } from 'vitest';
import { corrigerPhrase, correctionAcceptable, lotsDePhrases } from '../src/montage/correction';

const phrase = (texte: string) => {
	const l = texte.split(' ');
	return { debut: 10, fin: 10 + l.length, texte, mots: l.map((t, i) => ({ debut: 10 + i, fin: 10 + i + 0.9, texte: t })) };
};
const enOrdre = (p: ReturnType<typeof phrase>) => p.mots.every((m, i) => m.fin >= m.debut && (i === 0 || m.debut >= p.mots[i - 1].debut));

describe('relecture des sous-titres', () => {
	it('corrige un nom mal entendu sans bouger les temps', () => {
		const p = corrigerPhrase(phrase('on est dans le quartier de la femme à'), 'On est dans le quartier d’Alfama.');
		expect(p.texte).toBe('On est dans le quartier d’Alfama.');
		expect(p.mots[4]).toEqual({ debut: 14, fin: 14.9, texte: 'quartier' });
		expect(p.mots.at(-1)).toMatchObject({ debut: 15, texte: 'd’Alfama.' });
		expect(p.mots.at(-1)!.fin).toBeCloseTo(18.9);
		expect(enOrdre(p)).toBe(true);
	});
	it('un mot ajouté ou retiré garde des temps cohérents', () => {
		const p = corrigerPhrase(phrase('je sais pas si tu vois la lumière'), 'Je ne sais pas si tu vois la lumière !');
		expect(p.mots.map((m) => m.texte).join(' ')).toBe(p.texte);
		expect(p.mots).toHaveLength(9);
		expect(enOrdre(p)).toBe(true);
		expect(corrigerPhrase(phrase('le le train arrive à dix heures'), 'Le train arrive à dix heures.').mots).toHaveLength(6);
	});
	it('refuse une reformulation, une phrase vidée ou inventée', () => {
		const p = phrase('on arrive enfin à la gare');
		expect(corrigerPhrase(p, 'Nous voici finalement parvenus à destination.')).toBe(p);
		expect(corrigerPhrase(p, '')).toBe(p);
		expect(correctionAcceptable('oui', 'oui, et je vous souhaite la bienvenue')).toBe(false);
		expect(correctionAcceptable('proximousse', 'Proximus')).toBe(true);
	});
	it('fait des lots de taille raisonnable', () => {
		const l = Array.from({ length: 100 }, () => ({ texte: 'x'.repeat(100) }));
		const lots = lotsDePhrases(l, 2000);
		expect(lots.flat()).toHaveLength(100);
		expect(lots.length).toBeGreaterThan(5);
		expect(lotsDePhrases([])).toEqual([]);
	});
});
