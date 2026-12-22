import { describe, it, expect } from 'vitest';
import { fondSansRecadrageAbusif, rayonFlou, filtreFondFlou } from '../src/montage/rendu/fond';

describe('fondSansRecadrageAbusif — ne pas zoomer-couper une source verticale', () => {
	it('interview filmée en portrait (1080x1920) dans un montage 16:9 → flou (bandes sur les côtés)', () => {
		expect(fondSansRecadrageAbusif('remplir', 1080, 1920, 1920, 1080)).toBe('flou');
	});

	it('photo portrait iPhone (3024x4032) dans un montage 16:9 → flou', () => {
		expect(fondSansRecadrageAbusif('remplir', 3024, 4032, 1920, 1080)).toBe('flou');
	});

	it('vidéo paysage classique (1920x1080) dans un montage 16:9 → remplir (aucun changement)', () => {
		expect(fondSansRecadrageAbusif('remplir', 1920, 1080, 1920, 1080)).toBe('remplir');
	});

	it('léger écart (vidéo 2:1 dans 16:9) → reste remplir (recadrage minime accepté)', () => {
		expect(fondSansRecadrageAbusif('remplir', 2000, 1000, 1920, 1080)).toBe('remplir');
	});

	it('montage vertical 9:16 : une vidéo paysage dedans → flou', () => {
		expect(fondSansRecadrageAbusif('remplir', 1920, 1080, 1080, 1920)).toBe('flou');
	});

	it('source à peine portrait (4:5, 1080x1350) dans un montage 16:9 → flou (règle ferme portrait→paysage)', () => {
		expect(fondSansRecadrageAbusif('remplir', 1080, 1350, 1920, 1080)).toBe('flou');
	});

	it('source carrée (1:1) dans un montage 16:9 → flou (pas plus large que haute, pas de découpe)', () => {
		expect(fondSansRecadrageAbusif('remplir', 1080, 1080, 1920, 1080)).toBe('flou');
	});

	it('un fond déjà choisi (flou / noir) n’est jamais modifié', () => {
		expect(fondSansRecadrageAbusif('flou', 1080, 1920, 1920, 1080)).toBe('flou');
		expect(fondSansRecadrageAbusif('noir', 1080, 1920, 1920, 1080)).toBe('noir');
	});

	it('dimensions inconnues → on garde le fond demandé', () => {
		expect(fondSansRecadrageAbusif('remplir', undefined, undefined, 1920, 1080)).toBe('remplir');
		expect(fondSansRecadrageAbusif('remplir', 1080, 1920, undefined, undefined)).toBe('remplir');
	});
});

describe('rayonFlou — flou de fond fort et proportionnel à la taille du cadre', () => {
	it('1080p → flou nettement plus fort que les 40 px d’avant', () => {
		expect(rayonFlou(1920, 1080)).toBe(119); // 1080 * 0.11, arrondi
	});

	it('4K (3840x2160) → même flou, en proportion, que l’aperçu en 1080p', () => {
		expect(rayonFlou(3840, 2160)).toBe(238);
	});

	it('petite taille → plancher à 60 px', () => {
		expect(rayonFlou(640, 360)).toBe(60);
	});

	it('taille inconnue → base 1080p', () => {
		expect(rayonFlou()).toBe(119);
	});

	it('le filtre complet contient le flou fort + assombrissement', () => {
		expect(filtreFondFlou(1920, 1080)).toContain('blur(119px)');
		expect(filtreFondFlou(1920, 1080)).toContain('brightness(0.55)');
	});
});
