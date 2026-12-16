import { describe, expect, it } from 'vitest';
import { AnalyseRush } from '../src/montage/analyse';
import { construireMontage, rafraichirParole, type InfoRush } from '../src/montage/auto';
import { Brief } from '../src/montage/brief';

const rushes: InfoRush[] = [
	{ id: 'r1', nom: 'A.MP4', duree: 20, date: '2026-10-12T09:00:00Z', orientation: 'paysage', son: true }
];
const analyses = {
	r1: AnalyseRush.parse({
		rush_id: 'r1', duree: 20, langue: 'fr',
		phrases: [{ debut: 1, fin: 4, texte: 'Bonjour tout le monde', mots: [
			{ debut: 1, fin: 1.6, texte: 'Bonjour' }, { debut: 1.7, fin: 2.1, texte: 'tout' },
			{ debut: 2.2, fin: 2.5, texte: 'le' }, { debut: 2.6, fin: 3.2, texte: 'monde' }
		] }],
		moments: [{ t: 2, qualite: 'ok', score: 8 }]
	})
};

function montageAvecSousTitres() {
	const { montage } = construireMontage({ rushes, analyses, brief: Brief.parse({ sous_titres: true, duree_cible: 10 }), musiques: [], titreProjet: 'x' });
	expect(montage.sous_titres.pistes[montage.sous_titres.langue].length).toBeGreaterThan(0);
	return montage;
}

describe('sous-titres édités à la main', () => {
	it('une correction « prise en main » survit à une coupe / un rognage (plus de revert)', () => {
		const montage = montageAvecSousTitres();
		const langue = montage.sous_titres.langue;
		const lignes = montage.sous_titres.pistes[langue];
		// Comme le fait l'éditeur quand Nicolas corrige une ligne : texte corrigé + manuel = true.
		const corrige = { ...montage, sous_titres: { ...montage.sous_titres, manuel: true, pistes: { ...montage.sous_titres.pistes, [langue]: lignes.map((l, i) => (i === 0 ? { ...l, texte: 'CORRIGÉ', mots: [] } : l)) } } };
		// Une action « plans » (rogner, couper, supprimer un plan, touche s) régénère la parole.
		const apres = rafraichirParole(corrige, analyses, true);
		expect(apres.sous_titres.pistes[apres.sous_titres.langue][0].texte).toBe('CORRIGÉ');
		expect(apres.sous_titres.manuel).toBe(true);
	});

	it('sans prise en main, les sous-titres se régénèrent depuis la parole (comportement inchangé)', () => {
		const montage = montageAvecSousTitres();
		const langue = montage.sous_titres.langue;
		const lignes = montage.sous_titres.pistes[langue];
		const touche = { ...montage, sous_titres: { ...montage.sous_titres, pistes: { ...montage.sous_titres.pistes, [langue]: lignes.map((l, i) => (i === 0 ? { ...l, texte: 'XXX', mots: [] } : l)) } } };
		const apres = rafraichirParole(touche, analyses, true);
		// Non pris en main : la régénération reprend le texte de la transcription.
		expect(apres.sous_titres.pistes[apres.sous_titres.langue][0].texte).not.toBe('XXX');
	});

	it('« Refaire depuis la parole » lève la prise en main et régénère', () => {
		const montage = montageAvecSousTitres();
		const langue = montage.sous_titres.langue;
		const lignes = montage.sous_titres.pistes[langue];
		const corrige = { ...montage, sous_titres: { ...montage.sous_titres, manuel: true, pistes: { ...montage.sous_titres.pistes, [langue]: lignes.map((l, i) => (i === 0 ? { ...l, texte: 'CORRIGÉ', mots: [] } : l)) } } };
		// Le bouton remet manuel = false avant de régénérer.
		const refait = rafraichirParole({ ...corrige, sous_titres: { ...corrige.sous_titres, manuel: false } }, analyses, true);
		expect(refait.sous_titres.manuel).toBe(false);
		expect(refait.sous_titres.pistes[refait.sous_titres.langue][0].texte).not.toBe('CORRIGÉ');
	});
});
