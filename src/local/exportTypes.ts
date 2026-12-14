// Messages échangés entre la page et le Web Worker d'export (export en arrière-plan).
// Le worker fabrique la vidéo pendant que l'app reste fluide. Le son est mixé par la page (le worker
// n'a pas d'OfflineAudioContext) puis envoyé en PCM. La sortie va droit sur le disque (fichier choisi
// ou fichier temporaire du navigateur/OPFS) pour ne jamais garder un gros fichier d'1 h en mémoire.
import type { Montage } from '../montage/schema';
import type { Qualite } from '../montage/rendu/dimensions';

export interface BlobNomme {
	id: string;
	blob: Blob;
}

export interface PoliceWorker {
	famille: string;
	style: string;
	poids: string;
	plage: string;
	url: string;
}

/** Son déjà mixé par la page, en canaux séparés (planar f32). Chaque buffer est transféré. */
export interface AudioPCM {
	taux: number;
	canaux: ArrayBuffer[];
}

export type SortieWorker =
	| { mode: 'handle'; handle: FileSystemFileHandle } // fichier choisi par Nicolas (File System Access)
	| { mode: 'opfs'; nom: string } // fichier temporaire du navigateur (OPFS), téléchargé ensuite
	| { mode: 'memoire' }; // petit montage : rendu en mémoire puis téléchargé

export interface DemandeExport {
	type: 'go';
	montage: Montage;
	qualite: Qualite;
	fps: number;
	rushes: BlobNomme[];
	/** Ids des rushes qui sont des photos (image fixe) : à dessiner tels quels, pas de décodage vidéo. */
	photos: string[];
	images: { id: string; blob: Blob; video: boolean }[];
	bitmaps: BlobNomme[];
	audio: AudioPCM | null;
	polices: PoliceWorker[];
	sortie: SortieWorker;
}

export type ReponseExport =
	| { type: 'progres'; p: number; etape: string }
	| { type: 'fini'; buffer?: ArrayBuffer } // buffer seulement en mode « memoire »
	| { type: 'erreur'; message: string };
