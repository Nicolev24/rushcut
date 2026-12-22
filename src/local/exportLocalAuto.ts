// Export sur l'appareil, « automatique » : fabrique la vidéo dans un Web Worker (l'app reste fluide) et
// l'écrit droit sur le disque. Si le worker n'est pas possible ou échoue, la même fabrication recommence
// dans la page (plus lent, mais avec exactement le même résultat).
import { policesPourWorker } from '../montage/rendu/polices';
import type { Montage } from '../montage/schema';
import { exporterDansLaPage, type AccesFichiers, type OptionsExport } from './exportLocal';
import type { DemandeExport, MatiereExport, ReponseExport, SortieWorker } from './exportTypes';

export interface OptionsExportAuto extends OptionsExport {
	/** Fichier choisi par Nicolas (File System Access). Sinon : fichier temporaire, sinon mémoire. */
	handle?: FileSystemFileHandle;
}

const opfsDispo = () => typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory;
const SILENCE_MAX = 180_000;

/** Rassemble les fichiers dont la fabrication a besoin (le worker n'a pas accès aux adresses de la page). */
async function rassembler(montage: Montage, acces: AccesFichiers, o: OptionsExport): Promise<MatiereExport> {
	const lire = async (url: string | null): Promise<Blob | null> => {
		if (!url) return null;
		try {
			const r = await fetch(url);
			return r.ok ? await r.blob() : null;
		} catch {
			return null;
		}
	};
	const uniques = (l: (string | undefined)[]) => [...new Set(l.filter(Boolean) as string[])];
	const ids = uniques([...montage.clips, ...montage.superpositions].map((c) => c.rush_id));
	const rushes = ids.flatMap((id) => {
		const blob = acces.fichierRush(id);
		return blob ? [{ id, blob }] : [];
	});
	const images: MatiereExport['images'] = [];
	for (const id of uniques([...montage.images.map((i) => i.image_id), ...montage.encarts.flatMap((e) => [...e.captures, e.icone])])) {
		const blob = await lire(acces.urlImage(id));
		if (blob) images.push({ id, blob, video: montage.images.some((x) => x.image_id === id && x.video) });
	}
	const sons: MatiereExport['sons'] = [];
	for (const id of uniques([...montage.musiques.map((m) => m.musique_id), ...montage.sons.map((v) => v.son_id)])) {
		const url = acces.urlAudio(id);
		const blob = await lire(url);
		if (blob) sons.push({ id, blob });
		// Une vidéo livrée sans sa musique ou sa voix off, sans le dire : jamais.
		else if (url) throw new Error('La musique ou une voix off n’a pas pu être chargée. Vérifie ta connexion et réessaie.');
	}
	return { montage, qualite: o.qualite, fps: o.fps, rushes, photos: ids.filter((id) => acces.estPhoto?.(id)), images, sons };
}

function exporterViaWorker(demande: Omit<DemandeExport, 'type'>, o: OptionsExportAuto): Promise<Blob | null> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL('./exportWorker.ts', import.meta.url), { type: 'module' });
		// Si le worker ne donne plus aucun signe de vie, on l'arrête au lieu de laisser « charger » sans fin.
		let minuteur: ReturnType<typeof setTimeout>;
		const fin = (f: () => void) => {
			clearTimeout(minuteur);
			worker.terminate();
			f();
		};
		const relancerGarde = () => {
			clearTimeout(minuteur);
			minuteur = setTimeout(() => fin(() => reject(new Error('le worker ne répond plus (export figé)'))), SILENCE_MAX);
		};
		o.signal?.addEventListener('abort', () => fin(() => reject(new Error('annulé'))), { once: true });
		worker.onerror = (ev) => fin(() => reject(new Error(ev.message || 'le worker a échoué')));
		worker.onmessage = async (ev: MessageEvent<ReponseExport>) => {
			relancerGarde();
			const m = ev.data;
			if (m.type === 'progres') o.onProgress?.(m.p, m.etape);
			else if (m.type === 'erreur') fin(() => reject(new Error(m.message)));
			else if (m.buffer) fin(() => resolve(new Blob([m.buffer!], { type: 'video/mp4' })));
			else if (demande.sortie.mode === 'opfs') {
				try {
					const dir = await navigator.storage.getDirectory();
					const file = await (await dir.getFileHandle(demande.sortie.nom)).getFile(); // sur le disque, pas en mémoire
					fin(() => resolve(file));
				} catch (e) {
					fin(() => reject(e instanceof Error ? e : new Error('lecture du fichier temporaire impossible')));
				}
			} else fin(() => resolve(null)); // déjà écrit dans le fichier choisi
		};
		relancerGarde();
		worker.postMessage({ type: 'go', ...demande });
	});
}

/** Efface les fichiers temporaires des exports précédents (un vlog en 4K pèse plusieurs Go). */
async function nettoyerTemporaires(): Promise<void> {
	try {
		const dir = await navigator.storage.getDirectory();
		const noms: string[] = [];
		for await (const nom of (dir as unknown as { keys: () => AsyncIterable<string> }).keys()) if (/^export-\d+\.mp4$/.test(nom)) noms.push(nom);
		for (const n of noms) await dir.removeEntry(n).catch(() => undefined);
	} catch {
		/* le navigateur fera le ménage */
	}
}

export async function exporterLocalAuto(montage: Montage, acces: AccesFichiers, o: OptionsExportAuto): Promise<Blob | null> {
	o.onProgress?.(0.01, 'préparation');
	const matiere = await rassembler(montage, acces, o);
	if (typeof Worker !== 'undefined') {
		try {
			let sortie: SortieWorker = { mode: 'memoire' };
			if (o.handle) sortie = { mode: 'handle', handle: o.handle };
			else if (opfsDispo()) {
				await nettoyerTemporaires();
				sortie = { mode: 'opfs', nom: `export-${Date.now()}.mp4` };
			}
			const r = await exporterViaWorker({ ...matiere, polices: policesPourWorker(), sortie }, o);
			console.info('[export] arrière-plan (worker)');
			return r;
		} catch (e) {
			if ((e as Error)?.message === 'annulé') return null;
			console.info('[export] repli dans la page :', (e as Error)?.message);
		}
	}
	const writable = await o.handle?.createWritable().catch(() => undefined);
	return exporterDansLaPage(matiere, { ...o, writable });
}
