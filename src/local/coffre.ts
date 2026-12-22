// Le « coffre » : l'app garde sur l'appareil une copie des vidéos et photos importées, dans son propre
// espace de stockage (OPFS). Au rechargement, elle les retrouve seule : plus rien à rechoisir.
// Rien n'est envoyé en ligne. Si l'appareil n'a pas la place ou ne sait pas faire, on garde l'ancien
// fonctionnement (choisir à nouveau la vidéo).
import { garderEcranAllume } from '../ecran';
import { assezDePlace, DOSSIER_COFFRE, lireNomCopie, nomCopie } from './coffreRegles';

export type EtatCoffre = 'copie' | 'garde' | 'plein' | 'impossible';
interface Demande {
	projetId: string;
	rushId: string;
	fichier: File;
	fini?: (copie: File) => void;
}

const etats = new Map<string, EtatCoffre>();
let version = 0;
const abonnes = new Set<() => void>();
const file: Demande[] = [];
let enCours: Demande | null = null;
let progres = 0;
let tourne = false;

function publier() {
	version++;
	abonnes.forEach((f) => f());
}
export function abonnerCoffre(f: () => void) {
	abonnes.add(f);
	return () => void abonnes.delete(f);
}
export const versionCoffre = () => version;
export const etatCoffre = (rushId: string) => etats.get(rushId) ?? null;
export const copieEnCours = () => (enCours ? { nom: enCours.fichier.name, progres, restants: file.length } : null);

type Dossier = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> };

async function racine(creer = false): Promise<Dossier | null> {
	try {
		return (await (await navigator.storage.getDirectory()).getDirectoryHandle(DOSSIER_COFFRE, { create: creer })) as Dossier;
	} catch {
		return null; // rien de gardé, navigation privée ou vieux navigateur
	}
}

async function dossierProjet(projetId: string): Promise<Dossier | null> {
	try {
		return ((await (await racine())?.getDirectoryHandle(projetId)) as Dossier) ?? null;
	} catch {
		return null;
	}
}

/** Copies complètes de ce projet : rush → fichier (lu sur le disque à la demande, pas en mémoire). */
export async function lireCoffre(projetId: string): Promise<Map<string, File>> {
	const r = new Map<string, File>();
	const d = await dossierProjet(projetId);
	if (!d) return r;
	try {
		for await (const [nom, h] of d.entries()) {
			const n = lireNomCopie(nom);
			if (!n || h.kind !== 'file') continue;
			const f = await (h as FileSystemFileHandle).getFile();
			if (f.size !== n.taille || !f.size) continue; // copie coupée en route
			r.set(n.rushId, f);
			etats.set(n.rushId, 'garde');
		}
	} catch {
		/* illisible : on fera comme si rien n'était gardé */
	}
	return r;
}

/** Demande de garder ce fichier. Les copies se font une par une, en arrière-plan. */
export function garder(d: Demande): void {
	const e = etats.get(d.rushId);
	if (e === 'garde' || e === 'copie') return;
	if (typeof Worker === 'undefined' || !navigator.storage?.getDirectory) {
		etats.set(d.rushId, 'impossible');
		return;
	}
	etats.set(d.rushId, 'copie');
	file.push(d);
	publier();
	void tourner();
}

function copier(d: Demande): Promise<void> {
	return new Promise((resolve, reject) => {
		const w = new Worker(new URL('./coffreWorker.ts', import.meta.url), { type: 'module' });
		const fin = (e?: string) => {
			w.terminate();
			if (e) reject(new DOMException(e, e));
			else resolve();
		};
		w.onerror = () => fin('Error');
		w.onmessage = (ev: MessageEvent<{ p?: number; fini?: boolean; erreur?: string }>) => {
			if (ev.data.erreur) fin(ev.data.erreur);
			else if (ev.data.fini) fin();
			else if (ev.data.p !== undefined && (ev.data.p - progres > 0.02 || ev.data.p === 1)) {
				progres = ev.data.p;
				publier();
			}
		};
		w.postMessage({ projetId: d.projetId, nom: nomCopie(d.rushId, d.fichier), fichier: d.fichier });
	});
}

async function tourner() {
	if (tourne) return;
	tourne = true;
	const liberer = garderEcranAllume();
	try {
		// Demande au navigateur de ne pas effacer ces fichiers quand l'appareil manque de place.
		await navigator.storage.persist?.().catch(() => false);
		while (file.length) {
			const d = file.shift()!;
			enCours = d;
			progres = 0;
			publier();
			try {
				const place = await navigator.storage.estimate?.().catch(() => null);
				if (!assezDePlace(d.fichier.size, place ?? null)) etats.set(d.rushId, 'plein');
				else {
					await copier(d);
					const f = (await lireCoffre(d.projetId)).get(d.rushId);
					etats.set(d.rushId, f ? 'garde' : 'impossible');
					if (f) d.fini?.(f);
				}
			} catch (e) {
				etats.set(d.rushId, (e as Error).name === 'QuotaExceededError' ? 'plein' : 'impossible');
			}
		}
	} finally {
		enCours = null;
		tourne = false;
		liberer();
		publier();
	}
}

const occupe = (projetId: string) => [enCours, ...file].some((d) => d?.projetId === projetId);

/**
 * Efface les copies dont la vidéo n'est plus dans le projet. `avant` = heure à laquelle la liste a été
 * demandée au serveur : une copie plus récente n'est jamais touchée.
 */
export async function menageProjet(projetId: string, gardes: string[], avant: number): Promise<void> {
	const d = await dossierProjet(projetId);
	if (!d || occupe(projetId)) return;
	try {
		const aEffacer: string[] = [];
		for await (const [nom, h] of d.entries()) {
			const n = lireNomCopie(nom);
			if (!n || gardes.includes(n.rushId) || h.kind !== 'file') continue;
			if ((await (h as FileSystemFileHandle).getFile()).lastModified < avant) aEffacer.push(nom);
		}
		for (const nom of aEffacer) {
			await d.removeEntry(nom);
			etats.delete(lireNomCopie(nom)!.rushId);
		}
	} catch {
		/* on réessaiera à la prochaine ouverture */
	}
}

/** Efface les copies des projets supprimés (ici ou sur un autre appareil). */
export async function menageProjets(projets: string[], avant: number): Promise<void> {
	const r = await racine();
	if (!r) return;
	try {
		const absents: string[] = [];
		for await (const [nom, h] of r.entries()) if (h.kind === 'directory' && !projets.includes(nom)) absents.push(nom);
		for (const p of absents) {
			await menageProjet(p, [], avant);
			await r.removeEntry(p).catch(() => undefined); // refusé s'il reste une copie récente
		}
	} catch {
		/* on réessaiera à la prochaine ouverture */
	}
}

/** Place prise par les vidéos gardées sur cet appareil. */
export async function poidsCoffre(): Promise<number> {
	let t = 0;
	const r = await racine();
	if (!r) return 0;
	for await (const [nom, h] of r.entries()) if (h.kind === 'directory') for (const f of (await lireCoffre(nom)).values()) t += f.size;
	return t;
}
