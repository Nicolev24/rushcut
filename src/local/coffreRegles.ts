// Règles du « coffre » (vidéos gardées par l'app sur l'appareil), sans navigateur : testées à part.
export const DOSSIER_COFFRE = 'originaux';
/** On laisse toujours cette place libre (pour l'export et pour l'appareil). */
export const RESERVE = 1e9;

/** Le nom dit à quelle vidéo appartient la copie et sa taille : une copie coupée en route se voit. */
export function nomCopie(rushId: string, fichier: { name: string; size: number }): string {
	const ext = /\.([a-z0-9]{2,5})$/i.exec(fichier.name)?.[1]?.toLowerCase() ?? 'bin';
	return `${rushId}_${fichier.size}.${ext}`;
}

export function lireNomCopie(nom: string): { rushId: string; taille: number } | null {
	const m = /^([a-z0-9]+)_(\d+)\.[a-z0-9]+$/.exec(nom);
	return m ? { rushId: m[1], taille: Number(m[2]) } : null;
}

export function assezDePlace(taille: number, e: { quota?: number; usage?: number } | null): boolean {
	if (!e?.quota) return true; // le navigateur ne le dit pas : on essaie
	return e.quota - (e.usage ?? 0) - taille >= RESERVE;
}
