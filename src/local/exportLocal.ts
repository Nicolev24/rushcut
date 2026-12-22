// Export de la vidéo sur l'appareil : ce que le navigateur sait faire, et la fabrication de secours
// dans la page (quand le Web Worker n'est pas disponible). La fabrication est dans exportCoeur.ts.
import { ALL_FORMATS, BlobSource, BufferTarget, Input, StreamTarget } from 'mediabunny';
import type { Qualite } from '../montage/rendu/dimensions';
import { chargerPolices } from '../montage/rendu/polices';
import { fabriquerVideo } from './exportCoeur';
import type { MatiereExport } from './exportTypes';

export interface AccesFichiers {
	/** Fichier d'origine d'un rush (sur l'appareil) ou null. */
	fichierRush: (rushId: string) => File | Blob | null;
	/** Adresse (locale/blob) d'une musique ou voix off. */
	urlAudio: (id: string) => string | null;
	/** Adresse (locale/blob) d'un logo / image / capture (image fixe ou petite vidéo). */
	urlImage: (id: string) => string | null;
	/** Ce rush est-il une photo (image fixe) plutôt qu'une vidéo ? */
	estPhoto?: (rushId: string) => boolean;
}

export interface OptionsExport {
	qualite: Qualite;
	fps: number;
	onProgress?: (p: number, etape: string) => void;
	/** Fichier de sortie sur le disque. Sinon, rendu en mémoire. */
	writable?: WritableStream;
	signal?: AbortSignal;
}

export function navigateurGereExport(): boolean {
	return typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
}

/**
 * Est-ce qu'au moins un des rushes utilisés est en HDR (iPhone 4K HDR : HLG ou PQ) ? Dessiner du HDR
 * sur un canvas ordinaire délave/brûle les couleurs. Dans ce cas on repasse par le serveur, qui
 * convertit proprement le HDR en SDR. Vérif rapide (en-têtes).
 */
export async function utiliseHDR(acces: AccesFichiers, rushIds: string[]): Promise<boolean> {
	for (const id of rushIds) {
		const f = acces.fichierRush(id);
		if (!f) continue;
		try {
			const input = new Input({ source: new BlobSource(f), formats: ALL_FORMATS });
			const piste = await input.getPrimaryVideoTrack();
			const hdr = piste ? await piste.hasHighDynamicRange().catch(() => false) : false;
			input.dispose();
			if (hdr) return true;
		} catch {
			/* illisible : on laissera le reste décider */
		}
	}
	return false;
}

/** Fabrication dans la page (secours). Renvoie la vidéo, ou null si elle est déjà écrite sur le disque. */
export async function exporterDansLaPage(d: MatiereExport, o: OptionsExport): Promise<Blob | null> {
	await chargerPolices();
	const target = o.writable ? new StreamTarget(o.writable as never) : new BufferTarget();
	const fait = await fabriquerVideo(d, { target, surDisque: !!o.writable, progres: (p, e) => o.onProgress?.(p, e), annule: () => !!o.signal?.aborted });
	if (!fait || !(target instanceof BufferTarget)) return null;
	if (!target.buffer) throw new Error('La vidéo n’a pas pu être fabriquée.');
	return new Blob([target.buffer], { type: 'video/mp4' });
}
