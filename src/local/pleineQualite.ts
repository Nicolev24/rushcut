// Export rapide en pleine qualité : pendant que Nicolas regarde et retouche son montage, l'app envoie
// en arrière-plan les vidéos d'origine utilisées (telles quelles, sans les recompresser : rien à calculer
// sur l'iPad). À l'export, la machine GitHub part de ces originaux : plus de préparation sur l'appareil.
import { estPhotoRush, type Rush } from '../api';
import { jetonActuel } from '../auth';
import { originaux } from './file';

export interface EtatEnvoi {
	etat: 'attente' | 'envoi' | 'fini' | 'erreur';
	progres: number; // 0 à 1
	taille: number;
	message?: string;
}

const etats = new Map<string, EtatEnvoi>();
const abonnes = new Set<() => void>();
let instantane: Record<string, EtatEnvoi> = {};
const publier = () => {
	instantane = Object.fromEntries(etats);
	abonnes.forEach((f) => f());
};
export const abonnerPleineQualite = (f: () => void) => (abonnes.add(f), () => void abonnes.delete(f));
export const etatsPleineQualite = () => instantane;

const MORCEAU = 32 * 1024 * 1024;

function envoyer(url: string, methode: string, corps?: Blob | string, progres?: (o: number) => void): Promise<string> {
	return jetonActuel().then(
		(jeton) =>
			new Promise((resolve, reject) => {
				const xhr = new XMLHttpRequest();
				xhr.open(methode, url);
				if (jeton) xhr.setRequestHeader('authorization', `Bearer ${jeton}`);
				if (typeof corps === 'string') xhr.setRequestHeader('content-type', 'application/json');
				if (progres) xhr.upload.onprogress = (e) => progres(e.loaded);
				xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve(xhr.responseText) : reject(Object.assign(new Error(messageServeur(xhr.responseText) ?? `Erreur ${xhr.status}`), { statut: xhr.status })));
				xhr.onerror = () => reject(Object.assign(new Error('réseau'), { statut: 0 }));
				xhr.send(corps ?? null);
			})
	);
}

/** Message en français renvoyé par le serveur (stockage plein, par exemple). */
function messageServeur(texte: string): string | null {
	try {
		const e = (JSON.parse(texte) as { erreur?: unknown }).erreur;
		return typeof e === 'string' ? e : null;
	} catch {
		return null;
	}
}

async function avecEssais<T>(f: () => Promise<T>): Promise<T> {
	for (let essai = 1; ; essai++) {
		try {
			return await f();
		} catch (e) {
			const statut = (e as { statut?: number }).statut ?? 0;
			if ((statut >= 400 && statut < 500 && statut !== 408 && statut !== 429) || essai >= 8) throw e;
			await new Promise((r) => setTimeout(r, Math.min(20000, 1000 * 2 ** essai)));
		}
	}
}

async function envoyerUn(rush: Rush, fichier: File) {
	const nom = /\.mov$/i.test(fichier.name) ? 'original.mov' : 'original.mp4';
	const base = `/api/rushes/${rush.id}/fichiers/${nom}`;
	const maj = (progres: number, etat: EtatEnvoi['etat'] = 'envoi') => {
		etats.set(rush.id, { etat, progres, taille: fichier.size });
		publier();
	};
	maj(0);
	const { upload_id } = JSON.parse(await avecEssais(() => envoyer(`${base}/debut?taille=${fichier.size}`, 'POST')));
	const parts: { partNumber: number; etag: string }[] = [];
	const n = Math.max(1, Math.ceil(fichier.size / MORCEAU));
	for (let i = 0; i < n; i++) {
		const morceau = fichier.slice(i * MORCEAU, Math.min(fichier.size, (i + 1) * MORCEAU));
		const rep = await avecEssais(() => envoyer(`${base}/parts/${i + 1}?upload=${encodeURIComponent(upload_id)}`, 'PUT', morceau, (o) => maj((i * MORCEAU + o) / fichier.size)));
		parts.push({ partNumber: i + 1, etag: JSON.parse(rep).etag });
	}
	await avecEssais(() => envoyer(`${base}/fin`, 'POST', JSON.stringify({ upload_id, parts })));
	await avecEssais(() => envoyer(`/api/rushes/${rush.id}/original-pret`, 'POST', JSON.stringify({ nom })));
	maj(1, 'fini');
}

let file: Promise<void> = Promise.resolve();

/**
 * Envoie (une à une, en arrière-plan) les vidéos d'origine de ces rushes, si elles sont disponibles sur
 * l'appareil et pas déjà envoyées. Renvoie une promesse terminée quand tout est envoyé.
 */
export function envoyerPleineQualite(rushes: Rush[]): Promise<void> {
	// Les photos ne passent pas par là (pas de « vidéo d'origine » à envoyer pour l'export GitHub).
	const aFaire = rushes.filter((r) => !estPhotoRush(r) && r.source === 'local' && !r.original_envoye && originaux.has(r.id) && etats.get(r.id)?.etat !== 'fini' && etats.get(r.id)?.etat !== 'envoi');
	for (const r of aFaire) if (!etats.has(r.id) || etats.get(r.id)!.etat === 'erreur') etats.set(r.id, { etat: 'attente', progres: 0, taille: originaux.get(r.id)!.size });
	if (aFaire.length) publier();
	file = file.then(async () => {
		for (const r of aFaire) {
			if (etats.get(r.id)?.etat === 'fini') continue;
			try {
				await envoyerUn(r, originaux.get(r.id)!);
			} catch (e) {
				const statut = (e as { statut?: number }).statut;
				etats.set(r.id, { etat: 'erreur', progres: 0, taille: originaux.get(r.id)?.size ?? 0, message: statut === 413 ? (e as Error).message : undefined });
				publier();
			}
		}
	});
	return file;
}

/** Rushes du montage déjà envoyés en pleine qualité (sur le serveur ou pendant cette séance). */
export const pleineQualiteFaite = (r: Rush) => r.source !== 'local' || r.original_envoye || etats.get(r.id)?.etat === 'fini';

