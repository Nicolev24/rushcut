import { describe, expect, it } from 'vitest';
import {
	TAILLE_PART,
	cleAutorisee,
	contentRange,
	extension,
	lienSigne,
	nombreParts,
	revendicationsValides,
	tailleAttendue,
	verifierSignature
} from '../worker/outils';

describe('découpage en morceaux', () => {
	it('compte les morceaux', () => {
		expect(nombreParts(1)).toBe(1);
		expect(nombreParts(TAILLE_PART)).toBe(1);
		expect(nombreParts(TAILLE_PART + 1)).toBe(2);
		expect(nombreParts(10 * 1024 ** 3)).toBe(320);
	});
	it('donne la taille attendue de chaque morceau', () => {
		const t = 75_000_000;
		expect(tailleAttendue(1, t)).toBe(TAILLE_PART);
		expect(tailleAttendue(3, t)).toBe(t - 2 * TAILLE_PART);
		expect(tailleAttendue(0, t)).toBe(-1);
		expect(tailleAttendue(4, t)).toBe(-1);
	});
});

describe('Content-Range', () => {
	it('début et longueur', () => expect(contentRange({ offset: 100, length: 100 }, 1000)).toEqual({ debut: 100, fin: 199 }));
	it('jusqu’à la fin', () => expect(contentRange({ offset: 900 }, 1000)).toEqual({ debut: 900, fin: 999 }));
	it('suffixe', () => expect(contentRange({ suffix: 50 }, 1000)).toEqual({ debut: 950, fin: 999 }));
	it('ne dépasse pas la taille', () => expect(contentRange({ offset: 990, length: 100 }, 1000)).toEqual({ debut: 990, fin: 999 }));
});

describe('liens signés', () => {
	it('accepte un lien valide et refuse un lien modifié', async () => {
		const lien = await lienSigne('secret', 'projets/a/rushes/b/proxy.mp4', 60);
		const u = new URL(lien, 'http://x');
		const e = u.searchParams.get('e');
		const s = u.searchParams.get('s');
		expect(await verifierSignature('secret', 'projets/a/rushes/b/proxy.mp4', e, s)).toBe(true);
		expect(await verifierSignature('secret', 'projets/a/rushes/c/proxy.mp4', e, s)).toBe(false);
		expect(await verifierSignature('autre', 'projets/a/rushes/b/proxy.mp4', e, s)).toBe(false);
		expect(await verifierSignature('secret', 'projets/a/rushes/b/proxy.mp4', String(Number(e) + 1), s)).toBe(false);
	});
	it('refuse un lien expiré', async () => {
		const lien = await lienSigne('secret', 'k', -10);
		const u = new URL(lien, 'http://x');
		expect(await verifierSignature('secret', 'k', u.searchParams.get('e'), u.searchParams.get('s'))).toBe(false);
	});
});

describe('jeton GitHub', () => {
	const bon = {
		repository: 'Nicolev24/rushcut',
		repository_owner_id: '42593208',
		event_name: 'workflow_dispatch',
		ref: 'refs/heads/main',
		workflow_ref: 'Nicolev24/rushcut/.github/workflows/traitement.yml@refs/heads/main'
	};
	const ok = (r: object) => revendicationsValides({ ...bon, ...r }, 'Nicolev24/rushcut', '42593208');
	it('accepte le workflow de traitement', () => expect(ok({})).toBe(true));
	it('refuse un autre dépôt', () => expect(ok({ repository: 'pirate/rushcut' })).toBe(false));
	it('refuse un autre propriétaire', () => expect(ok({ repository_owner_id: '1' })).toBe(false));
	it('refuse une autre branche', () => expect(ok({ ref: 'refs/heads/test' })).toBe(false));
	it('refuse une pull request', () => expect(ok({ event_name: 'pull_request' })).toBe(false));
	it('refuse un autre workflow', () =>
		expect(ok({ workflow_ref: 'Nicolev24/rushcut/.github/workflows/autre.yml@refs/heads/main' })).toBe(false));
});

describe('clés de fichiers', () => {
	const d = 'projets/p1/rushes/r1/';
	it('accepte les fichiers du rush', () => {
		expect(cleAutorisee(`${d}proxy.mp4`, d)).toBe(true);
		expect(cleAutorisee(`${d}miniature.jpg`, d)).toBe(true);
	});
	it('refuse de sortir du dossier', () => {
		expect(cleAutorisee(`projets/p1/rushes/r2/proxy.mp4`, d)).toBe(false);
		expect(cleAutorisee(`${d}../r2/proxy.mp4`, d)).toBe(false);
		expect(cleAutorisee(`${d}sous/proxy.mp4`, d)).toBe(false);
		expect(cleAutorisee(`${d}original.mov`, d)).toBe(false);
	});
	it('extension', () => {
		expect(extension('IMG_0001.MOV')).toBe('mov');
		expect(extension('sans')).toBe('mov');
	});
});
