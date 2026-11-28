// File d'attente des vidéos préparées SUR L'APPAREIL (une à la fois).
// Pour chaque vidéo : fiche sur le serveur → petite copie + images faites ici → envoi de ces
// petits fichiers seulement. L'original reste sur la carte SD / dans Photos / sur le PC.
import { appel, api, type Rush } from '../api';
import { jetonActuel } from '../auth';
import { garderEcranAllume } from '../ecran';
import { ajouterFichiers as envoyerEnEntier } from '../envois';

export type EtatPrep = 'attente' | 'lecture' | 'conversion' | 'images' | 'envoi' | 'fini' | 'erreur' | 'illisible';

export interface Preparation {
	idLocal: string;
	projetId: string;
	fichier: File;
	nom: string;
	taille: number;
	etat: EtatPrep;
	progression: number;
	message?: string;
	rushId?: string;
}

let liste: Preparation[] = [];
const abonnes = new Set<() => void>();
const surFin = new Set<(projetId: string) => void>();
let enCours = false;

/** Fichiers d'origine gardés en mémoire pendant la séance (serviront à l'export). */
export const originaux = new Map<string, File>();

function publier() {
	liste = [...liste];
	abonnes.forEach((f) => f());
}
function maj(p: Preparation, champs: Partial<Preparation>) {
	Object.assign(p, champs);
	publier();
}

export function abonnerPreparations(f: () => void) {
	abonnes.add(f);
	return () => void abonnes.delete(f);
}
export function listePreparations() {
	return liste;
}
export function quandPreparationFinie(f: (projetId: string) => void) {
	surFin.add(f);
	return () => void surFin.delete(f);
}
export function preparationsActives() {
	return liste.some((p) => !['fini', 'erreur', 'illisible'].includes(p.etat));
}

if (typeof window !== 'undefined') {
	window.addEventListener('beforeunload', (ev) => {
		if (preparationsActives()) ev.preventDefault();
	});
}

export function preparerFichiers(projetId: string, fichiers: File[]) {
	for (const f of fichiers) {
		const deja = liste.find((p) => p.projetId === projetId && p.nom === f.name && p.taille === f.size);
		if (deja && deja.etat !== 'erreur') continue;
		if (deja) liste = liste.filter((p) => p !== deja);
		liste.push({ idLocal: crypto.randomUUID(), projetId, fichier: f, nom: f.name, taille: f.size, etat: 'attente', progression: 0 });
	}
	publier();
	void traiter();
}

export function reessayerPreparation(idLocal: string) {
	const p = liste.find((x) => x.idLocal === idLocal);
	if (p && p.etat === 'erreur') {
		maj(p, { etat: 'attente', progression: 0, message: undefined });
		void traiter();
	}
}

export function retirerPreparation(idLocal: string) {
	liste = liste.filter((p) => !(p.idLocal === idLocal && ['erreur', 'illisible', 'fini', 'attente'].includes(p.etat)));
	publier();
}

export function masquerTerminees() {
	liste = liste.filter((p) => p.etat !== 'fini');
	publier();
}

/** Vidéo illisible ici : on envoie le fichier complet, il sera préparé sur GitHub. */
export async function envoyerComplet(idLocal: string) {
	const p = liste.find((x) => x.idLocal === idLocal);
	if (!p) return;
	if (p.rushId) await api.supprimerRush(p.rushId).catch(() => undefined);
	liste = liste.filter((x) => x !== p);
	publier();
	envoyerEnEntier(p.projetId, [p.fichier]);
}

// ------------------------------------------------------------------ envois des petits fichiers

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function envoyer(url: string, methode: string, corps: Blob, progres?: (o: number) => void): Promise<string> {
	return jetonActuel().then(
		(jeton) =>
			new Promise((resolve, reject) => {
				const xhr = new XMLHttpRequest();
				xhr.open(methode, url);
				if (jeton) xhr.setRequestHeader('authorization', `Bearer ${jeton}`);
				if (progres) xhr.upload.onprogress = (e) => progres(e.loaded);
				xhr.onload = () =>
					xhr.status >= 200 && xhr.status < 300
						? resolve(xhr.responseText)
						: reject(Object.assign(new Error(`Erreur ${xhr.status}`), { statut: xhr.status }));
				xhr.onerror = () => reject(Object.assign(new Error('réseau'), { statut: 0 }));
				xhr.send(corps);
			})
	);
}

async function avecEssais<T>(f: () => Promise<T>): Promise<T> {
	for (let essai = 1; ; essai++) {
		try {
			return await f();
		} catch (e) {
			const statut = (e as { statut?: number }).statut ?? 0;
			if ((statut >= 400 && statut < 500 && statut !== 408 && statut !== 429) || essai >= 8) throw e;
			if (!navigator.onLine) await new Promise((r) => window.addEventListener('online', () => r(null), { once: true }));
			await pause(Math.min(20000, 1000 * 2 ** essai));
		}
	}
}

const MORCEAU = 32 * 1024 * 1024;

async function envoyerFichier(rushId: string, nom: string, blob: Blob, progres?: (part: number) => void) {
	const base = `/api/rushes/${rushId}/fichiers/${nom}`;
	if (blob.size <= 90 * 1024 * 1024) {
		await avecEssais(() => envoyer(base, 'PUT', blob, (o) => progres?.(o / blob.size)));
		return;
	}
	const { upload_id } = await appel<{ upload_id: string }>(`/rushes/${rushId}/fichiers/${nom}/debut`, { method: 'POST' });
	const parts: { partNumber: number; etag: string }[] = [];
	const n = Math.ceil(blob.size / MORCEAU);
	for (let i = 0; i < n; i++) {
		const morceau = blob.slice(i * MORCEAU, Math.min(blob.size, (i + 1) * MORCEAU));
		const rep = await avecEssais(() =>
			envoyer(`${base}/parts/${i + 1}?upload=${encodeURIComponent(upload_id)}`, 'PUT', morceau, (o) =>
				progres?.((i * MORCEAU + o) / blob.size)
			)
		);
		parts.push({ partNumber: i + 1, etag: JSON.parse(rep).etag });
	}
	await appel(`/rushes/${rushId}/fichiers/${nom}/fin`, { method: 'POST', body: JSON.stringify({ upload_id, parts }) });
}

// ------------------------------------------------------------------ traitement

async function preparerUne(p: Preparation) {
	maj(p, { etat: 'lecture', progression: 0, message: undefined });
	const { rush } = await appel<{ rush: Rush }>(`/projets/${p.projetId}/rushes`, {
		method: 'POST',
		body: JSON.stringify({
			mode: 'local',
			nom_fichier: p.nom,
			taille: p.taille,
			type_mime: p.fichier.type,
			derniere_modif: p.fichier.lastModified
		})
	});
	maj(p, { rushId: rush.id });
	originaux.set(rush.id, p.fichier);
	if (rush.statut === 'pret') {
		maj(p, { etat: 'fini', progression: 1, message: 'Déjà préparée' });
		return;
	}
	// Le moteur vidéo n'est chargé qu'au premier besoin (l'app s'ouvre plus vite).
	const { preparerSurAppareil } = await import('./preparer');
	const r = await preparerSurAppareil(p.fichier, (etape, x) => {
		if (etape === 'conversion') maj(p, { etat: 'conversion', progression: x });
		else if (etape === 'images') maj(p, { etat: 'images', progression: x });
	});
	maj(p, { etat: 'envoi', progression: 0 });
	const total = r.proxy.size + r.miniature.size + r.vignettes.size;
	await envoyerFichier(rush.id, 'miniature.jpg', r.miniature);
	await envoyerFichier(rush.id, 'vignettes.jpg', r.vignettes);
	await envoyerFichier(rush.id, 'proxy.mp4', r.proxy, (x) =>
		maj(p, { progression: (r.miniature.size + r.vignettes.size + x * r.proxy.size) / total })
	);
	await appel(`/rushes/${rush.id}/pret-local`, { method: 'POST', body: JSON.stringify({ metadonnees: r.metadonnees }) });
	maj(p, { etat: 'fini', progression: 1 });
}

async function traiter() {
	if (enCours) return;
	enCours = true;
	const liberer = garderEcranAllume();
	try {
		for (;;) {
			const p = liste.find((x) => x.etat === 'attente');
			if (!p) break;
			try {
				await preparerUne(p);
			} catch (e) {
				if (e instanceof Error && e.name === 'VideoIllisible') {
					if (p.rushId) {
						originaux.delete(p.rushId);
						await api.supprimerRush(p.rushId).catch(() => undefined);
						p.rushId = undefined;
					}
					maj(p, {
						etat: 'illisible',
						message: 'Cet appareil ne sait pas lire cette vidéo. Tu peux l’envoyer en entier : elle sera préparée sur le serveur (plus long).'
					});
				} else {
					console.error(e);
					const msg = e instanceof Error && /[a-zàéè]{3,} .*[.!]$/i.test(e.message) && !/^Erreur \d+$/.test(e.message) ? e.message : '';
					maj(p, { etat: 'erreur', message: msg || 'La préparation a échoué. Touche « Réessayer ».' });
				}
			}
			surFin.forEach((f) => f(p.projetId));
		}
	} finally {
		enCours = false;
		liberer();
	}
}
