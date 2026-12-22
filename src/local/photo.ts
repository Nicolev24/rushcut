// Préparation d'une PHOTO (image fixe) pour le montage. Une photo devient un « rush » dont les images
// sont toujours la même image. On fabrique une petite image (miniature, pour la liste et l'aperçu si
// l'originale n'est pas sur l'appareil) et on lit la taille ; l'originale reste sur l'ordinateur et
// sert à l'export en pleine qualité (comme les vidéos). Aucun son, aucune durée réelle.
import type { Metadonnees } from '../api';
import { datePhoto } from './exif';

/** Durée par défaut d'une photo à l'écran, et durée maximale réglable dans l'éditeur. */
export const DUREE_PHOTO = 4;
export const DUREE_PHOTO_MAX = 20;

export interface ResultatPhoto {
	miniature: Blob; // image réduite (liste + aperçu de secours)
	metadonnees: Metadonnees;
	largeur: number;
	hauteur: number;
}

function dessinoir(l: number, h: number): { canvas: OffscreenCanvas | HTMLCanvasElement; ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D } {
	if (typeof OffscreenCanvas !== 'undefined') {
		const c = new OffscreenCanvas(l, h);
		return { canvas: c, ctx: c.getContext('2d')! };
	}
	const c = document.createElement('canvas');
	c.width = l;
	c.height = h;
	return { canvas: c, ctx: c.getContext('2d')! };
}

async function versBlob(canvas: OffscreenCanvas | HTMLCanvasElement, qualite: number): Promise<Blob> {
	if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/jpeg', quality: qualite });
	return new Promise<Blob>((resolve, reject) => (canvas as HTMLCanvasElement).toBlob((b) => (b ? resolve(b) : reject(new Error('image illisible'))), 'image/jpeg', qualite));
}

/** Image réduite pour tenir dans `coteMax` (garde les proportions, côtés pairs). */
async function reduire(bitmap: ImageBitmap, coteMax: number, qualite: number): Promise<Blob> {
	const ratio = Math.min(1, coteMax / Math.max(bitmap.width, bitmap.height));
	const l = Math.max(2, Math.round((bitmap.width * ratio) / 2) * 2);
	const h = Math.max(2, Math.round((bitmap.height * ratio) / 2) * 2);
	const { canvas, ctx } = dessinoir(l, h);
	ctx.drawImage(bitmap, 0, 0, l, h);
	return versBlob(canvas, qualite);
}

/**
 * Lit une photo et en prépare la version pour le montage. Lève une erreur claire si le navigateur ne
 * sait pas lire ce format (surtout les .HEIC de l'iPhone sur Chrome/Edge).
 */
export async function preparerPhoto(fichier: File): Promise<ResultatPhoto> {
	let bitmap: ImageBitmap;
	try {
		// `imageOrientation: 'from-image'` applique la rotation EXIF : une photo d'iPhone prise en portrait
		// est stockée en paysage + un drapeau de rotation ; sans ça elle serait vue « paysage » et recadrée.
		bitmap = await createImageBitmap(fichier, { imageOrientation: 'from-image' });
	} catch {
		throw new Error('illisible');
	}
	try {
		const largeur = bitmap.width;
		const hauteur = bitmap.height;
		// Image moyenne (1600 px) : sert de miniature dans la liste et d'aperçu si l'originale n'est pas là.
		const miniature = await reduire(bitmap, 1600, 0.85);
		const prise = datePhoto(await fichier.slice(0, 256 * 1024).arrayBuffer());
		const metadonnees: Metadonnees = {
			duree: DUREE_PHOTO,
			largeur,
			hauteur,
			orientation: largeur > hauteur ? 'paysage' : largeur < hauteur ? 'portrait' : 'carre',
			fps: 0,
			fps_cible: 0,
			codec: null,
			hdr: null,
			dolby_vision: false,
			date_prise: prise ?? (fichier.lastModified ? new Date(fichier.lastModified).toISOString() : null),
			gps: null,
			appareil: null,
			son: false,
			photo: true
		};
		return { miniature, metadonnees, largeur, hauteur };
	} finally {
		bitmap.close?.();
	}
}
