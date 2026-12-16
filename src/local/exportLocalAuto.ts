// Export local « automatique » : fabrique la vidéo DANS UN WEB WORKER (en arrière-plan) pour que
// l'app reste fluide, et écrit la vidéo droit sur le disque (fichier choisi ou fichier temporaire
// OPFS) pour ne jamais garder un gros fichier d'1 h en mémoire. Le son est mixé ici (sur la page, car
// le worker n'a pas d'OfflineAudioContext) puis envoyé au worker en PCM.
//
// Filet de sécurité : si le worker n'est pas possible (vieux navigateur) ou échoue pour une raison
// quelconque (polices absentes, etc.), on retombe AUTOMATIQUEMENT sur l'export classique
// `exporterLocal` (sur le fil principal), qui est éprouvé. Donc, au pire, c'est comme avant.
import { BlobSource, Input } from 'mediabunny';
import { placer } from '../montage/plan';
import { policesPourWorker } from '../montage/rendu/polices';
import { construireSon } from './audioMix';
import { exporterLocal, type AccesFichiers, type OptionsExport } from './exportLocal';
import type { AudioPCM, BlobNomme, DemandeExport, ReponseExport, SortieWorker } from './exportTypes';
import type { Montage } from '../montage/schema';

export interface OptionsExportAuto extends OptionsExport {
	/** Fichier choisi par Nicolas (File System Access). Sinon : OPFS, sinon mémoire. */
	handle?: FileSystemFileHandle;
}

async function ouvrirVideo(blob: Blob): Promise<Input> {
	return new Input({ source: new BlobSource(blob), formats: (await import('mediabunny')).ALL_FORMATS });
}

function opfsDispo(): boolean {
	return typeof navigator !== 'undefined' && !!(navigator as unknown as { storage?: { getDirectory?: unknown } }).storage?.getDirectory;
}

/** Mixe le son du montage (sur la page) et le renvoie en canaux séparés (planar f32), prêts à transférer. */
async function mixerAudioPCM(montage: Montage, acces: AccesFichiers): Promise<AudioPCM | null> {
	if (typeof OfflineAudioContext === 'undefined') return null;
	const places = placer(montage.clips);
	const rushAvecSon = new Set<string>(places.map((p) => p.clip.rush_id));
	const inputs = new Map<string, Input>();
	const ouvrir = (id: string): Input | null => inputs.get(id) ?? null;
	const ajouter = async (url: string | null, id: string) => {
		if (!url || inputs.has(id)) return;
		try {
			inputs.set(id, await ouvrirVideo(await (await fetch(url)).blob()));
		} catch {
			/* audio indisponible */
		}
	};
	for (const id of rushAvecSon) {
		if (acces.estPhoto?.(id)) continue; // une photo n'a pas de son
		const f = acces.fichierRush(id);
		if (f && !inputs.has(id)) {
			try {
				inputs.set(id, await ouvrirVideo(f));
			} catch {
				/* rush illisible */
			}
		}
	}
	for (const m of montage.musiques) await ajouter(acces.urlAudio(m.musique_id), m.musique_id);
	for (const v of montage.sons) await ajouter(acces.urlAudio(v.son_id), v.son_id);
	const buffer = await construireSon(montage, ouvrir).catch(() => null);
	for (const input of inputs.values()) input.dispose?.();
	if (!buffer) return null;
	const nc = Math.max(1, buffer.numberOfChannels);
	const canaux: ArrayBuffer[] = [];
	for (let c = 0; c < nc; c++) {
		const src = buffer.getChannelData(c);
		const copie = new Float32Array(src.length);
		copie.set(src);
		canaux.push(copie.buffer);
	}
	return { taux: buffer.sampleRate, canaux };
}

/** Rassemble les blobs (rushes, images, logos) dont le worker a besoin — il n'a pas accès aux URLs. */
async function rassemblerBlobs(montage: Montage, acces: AccesFichiers) {
	const places = placer(montage.clips);
	const rushUtiles = new Set<string>([...places.map((p) => p.clip.rush_id), ...montage.superpositions.map((s) => s.rush_id)]);
	const rushes: BlobNomme[] = [];
	for (const id of rushUtiles) {
		const f = acces.fichierRush(id);
		if (f) rushes.push({ id, blob: f });
	}
	const images: { id: string; blob: Blob; video: boolean }[] = [];
	const vus = new Set<string>();
	for (const im of montage.images ?? []) {
		if (vus.has(im.image_id)) continue;
		vus.add(im.image_id);
		const url = acces.urlImage(im.image_id);
		if (!url) continue;
		try {
			const blob = await (await fetch(url)).blob();
			const video = (montage.images ?? []).some((x) => x.image_id === im.image_id && x.video);
			images.push({ id: im.image_id, blob, video });
		} catch {
			/* image indisponible */
		}
	}
	const bitmaps: BlobNomme[] = [];
	const vusB = new Set<string>();
	for (const e of montage.encarts ?? []) {
		for (const id of [...(e.captures ?? []), e.icone].filter(Boolean) as string[]) {
			if (vusB.has(id)) continue;
			vusB.add(id);
			const url = acces.urlImage(id);
			if (!url) continue;
			try {
				bitmaps.push({ id, blob: await (await fetch(url)).blob() });
			} catch {
				/* ignoré */
			}
		}
	}
	return { rushes, images, bitmaps };
}

/**
 * Export en arrière-plan via le worker. Renvoie le Blob à télécharger (ou null si déjà écrit dans le
 * fichier choisi). Lève une erreur si le worker n'aboutit pas — l'appelant doit alors retomber sur
 * l'export classique.
 */
function exporterViaWorker(demande: Omit<DemandeExport, 'type'>, transferts: Transferable[], o: OptionsExportAuto, nettoyerOPFS?: () => void): Promise<Blob | null> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL('./exportWorker.ts', import.meta.url), { type: 'module' });
		// Garde-fou anti-blocage : si le worker n'envoie plus AUCUN signe de vie pendant 3 min (onglet
		// en manque de mémoire, décodage figé…), on l'arrête et on bascule sur l'export classique
		// éprouvé, plutôt que de laisser « charger » sans fin. Remis à zéro à chaque message.
		let minuteur: ReturnType<typeof setTimeout>;
		const relancerGarde = () => {
			clearTimeout(minuteur);
			minuteur = setTimeout(() => fin(() => reject(new Error('le worker ne répond plus (export figé)'))), 180000);
		};
		const fin = (f: () => void) => {
			clearTimeout(minuteur);
			worker.terminate();
			f();
		};
		o.signal?.addEventListener('abort', () => fin(() => reject(new Error('annulé'))), { once: true });
		worker.onerror = (ev) => fin(() => reject(new Error(ev.message || 'le worker a échoué')));
		worker.onmessage = async (ev: MessageEvent<ReponseExport>) => {
			relancerGarde();
			const m = ev.data;
			if (m.type === 'progres') {
				o.onProgress?.(m.p, m.etape === 'fini' ? 'fini' : 'fabrication de la vidéo');
			} else if (m.type === 'erreur') {
				fin(() => reject(new Error(m.message)));
			} else if (m.type === 'fini') {
				if (m.buffer) {
					fin(() => resolve(new Blob([m.buffer!], { type: 'video/mp4' })));
				} else if (demande.sortie.mode === 'opfs') {
					try {
						const dir = await (navigator as unknown as { storage: { getDirectory: () => Promise<FileSystemDirectoryHandle> } }).storage.getDirectory();
						const fh = await dir.getFileHandle((demande.sortie as { nom: string }).nom);
						const file = await fh.getFile(); // adossé au disque : pas de copie en RAM
						nettoyerOPFS?.();
						fin(() => resolve(file));
					} catch (e) {
						fin(() => reject(e instanceof Error ? e : new Error('lecture du fichier temporaire impossible')));
					}
				} else {
					fin(() => resolve(null)); // écrit dans le fichier choisi
				}
			}
		};
		relancerGarde();
		worker.postMessage({ type: 'go', ...demande }, transferts);
	});
}

export async function exporterLocalAuto(montage: Montage, acces: AccesFichiers, o: OptionsExportAuto): Promise<Blob | null> {
	// Vieux navigateur sans worker : export classique direct.
	if (typeof Worker === 'undefined') {
		const writable = o.handle ? await o.handle.createWritable() : undefined;
		return exporterLocal(montage, acces, { ...o, writable });
	}
	try {
		o.onProgress?.(0.02, 'préparation du son');
		const audio = await mixerAudioPCM(montage, acces);
		const { rushes, images, bitmaps } = await rassemblerBlobs(montage, acces);

		let sortie: SortieWorker;
		let nomOPFS: string | undefined;
		let nettoyerOPFS: (() => void) | undefined;
		if (o.handle) {
			sortie = { mode: 'handle', handle: o.handle };
		} else if (opfsDispo()) {
			nomOPFS = `export-${Date.now()}.mp4`;
			sortie = { mode: 'opfs', nom: nomOPFS };
			nettoyerOPFS = () => {
				setTimeout(async () => {
					try {
						const dir = await (navigator as unknown as { storage: { getDirectory: () => Promise<FileSystemDirectoryHandle> } }).storage.getDirectory();
						await (dir as unknown as { removeEntry: (n: string) => Promise<void> }).removeEntry(nomOPFS!);
					} catch {
						/* le fichier temporaire sera nettoyé par le navigateur */
					}
				}, 180000);
			};
		} else {
			sortie = { mode: 'memoire' };
		}

		const photos = rushes.filter((r) => acces.estPhoto?.(r.id)).map((r) => r.id);
		const transferts: Transferable[] = audio ? [...audio.canaux] : [];
		const r = await exporterViaWorker({ montage, qualite: o.qualite, fps: o.fps, rushes, photos, images, bitmaps, audio, polices: policesPourWorker(), sortie }, transferts, o, nettoyerOPFS);
		console.info('[export] arrière-plan (worker)');
		return r;
	} catch (e) {
		if ((e as Error)?.message === 'annulé') return null;
		console.info('[export] repli sur l’export classique :', (e as Error)?.message);
		// Filet de sécurité : l'export classique, éprouvé, sur le fil principal.
		let writable: WritableStream | undefined;
		if (o.handle) {
			try {
				writable = await o.handle.createWritable();
			} catch {
				writable = undefined; // on téléchargera à la place
			}
		}
		return exporterLocal(montage, acces, { ...o, writable });
	}
}
