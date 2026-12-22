// Messages échangés entre la page et le Web Worker d'export (export en arrière-plan).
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

export type SortieWorker =
	| { mode: 'handle'; handle: FileSystemFileHandle } // fichier choisi par Nicolas (File System Access)
	| { mode: 'opfs'; nom: string } // fichier temporaire du navigateur (OPFS), téléchargé ensuite
	| { mode: 'memoire' }; // petit montage : rendu en mémoire puis téléchargé

/** Tout ce qu'il faut pour fabriquer la vidéo (des fichiers, jamais d'adresses). */
export interface MatiereExport {
	montage: Montage;
	qualite: Qualite;
	fps: number;
	rushes: BlobNomme[];
	/** Ids des rushes qui sont des photos (image fixe). */
	photos: string[];
	/** Logos, captures (image ou petite vidéo). */
	images: { id: string; blob: Blob; video: boolean }[];
	/** Musiques et voix off. */
	sons: BlobNomme[];
}

export interface DemandeExport extends MatiereExport {
	type: 'go';
	polices: PoliceWorker[];
	sortie: SortieWorker;
}

export type ReponseExport =
	| { type: 'progres'; p: number; etape: string }
	| { type: 'fini'; buffer?: ArrayBuffer } // buffer seulement en mode « memoire »
	| { type: 'erreur'; message: string };

/** Débit de l'image (bits par seconde) selon la qualité choisie. */
export const DEBIT = { '720p': 8e6, '1080p': 16e6, '4k': 45e6 } as const;
