// Mémoire du DOSSIER de vidéos choisi (ordinateur : Chrome / Edge). But : ne plus jamais re-choisir
// les vidéos d'origine à l'export. On garde la « poignée » du dossier (FileSystemDirectoryHandle)
// dans IndexedDB ; à l'export on relit les vidéos dedans et on les relie au montage, tout seul.
//
// Safari / iPad ne sait pas faire ça : dans ce cas on retombe sur le choix manuel (rien ne casse).
import { estImage, estVideo } from './analyse';
import { associerOriginaux, originaux } from './file';

type Perm = 'granted' | 'denied' | 'prompt';
interface DirHandle extends FileSystemDirectoryHandle {
	queryPermission?: (o: { mode: 'read' }) => Promise<Perm>;
	requestPermission?: (o: { mode: 'read' }) => Promise<Perm>;
	values(): AsyncIterable<FileSystemHandle>;
}

const BASE = 'rushcut-poignees';
const TABLE = 'dossiers';

function ouvrirDB(): Promise<IDBDatabase | null> {
	return new Promise((resolve) => {
		if (typeof indexedDB === 'undefined') return resolve(null);
		const req = indexedDB.open(BASE, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(TABLE);
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => resolve(null);
	});
}

function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T | null> {
	return ouvrirDB().then(
		(db) =>
			new Promise<T | null>((resolve) => {
				if (!db) return resolve(null);
				try {
					const r = f(db.transaction(TABLE, mode).objectStore(TABLE));
					r.onsuccess = () => resolve(r.result as T);
					r.onerror = () => resolve(null);
				} catch {
					resolve(null);
				}
			})
	);
}

/** Retient le dossier choisi pour ce projet (après un showDirectoryPicker). */
export async function retenirDossier(projetId: string, handle: FileSystemDirectoryHandle): Promise<void> {
	await tx('readwrite', (s) => s.put(handle, projetId));
}

export function oublierDossier(projetId: string): Promise<null> {
	return tx('readwrite', (s) => s.delete(projetId));
}

async function lireDossier(projetId: string): Promise<DirHandle | null> {
	return (await tx<DirHandle>('readonly', (s) => s.get(projetId))) ?? null;
}

/** Y a-t-il un dossier retenu pour ce projet (sans encore demander la permission) ? */
export async function dossierRetenu(projetId: string): Promise<boolean> {
	return (await lireDossier(projetId)) !== null;
}

function estMediaNom(nom: string): boolean {
	return estVideo(nom) || estImage(nom);
}

async function listerVideos(dir: DirHandle, profondeur: number, out: File[]): Promise<void> {
	for await (const h of dir.values()) {
		if (h.kind === 'file' && estMediaNom(h.name)) {
			try {
				out.push(await (h as FileSystemFileHandle).getFile());
			} catch {
				/* fichier illisible : ignoré */
			}
		} else if (h.kind === 'directory' && profondeur < 4 && !h.name.startsWith('.')) {
			await listerVideos(h as DirHandle, profondeur + 1, out);
		}
	}
}

/**
 * Essaie de retrouver tout seul les vidéos d'origine du projet dans le dossier retenu, et de les
 * relier au montage. `demander` : si vrai, on peut afficher la demande « Autoriser » du navigateur
 * (à n'appeler que depuis un clic, sinon le navigateur refuse). Renvoie le nombre de vidéos reliées.
 */
export async function retrouverOriginaux(
	projetId: string,
	rushes: { id: string; nom_fichier: string; taille: number; source?: string }[],
	demander = false
): Promise<number> {
	const manquants = rushes.filter((r) => r.source === 'local' && !originaux.has(r.id));
	if (!manquants.length) return 0;
	const dir = await lireDossier(projetId);
	if (!dir) return 0;
	try {
		let perm: Perm = (await dir.queryPermission?.({ mode: 'read' })) ?? 'granted';
		if (perm !== 'granted' && demander) perm = (await dir.requestPermission?.({ mode: 'read' })) ?? 'denied';
		if (perm !== 'granted') return 0;
		const fichiers: File[] = [];
		await listerVideos(dir, 0, fichiers);
		return associerOriginaux(projetId, fichiers, manquants);
	} catch {
		return 0;
	}
}
