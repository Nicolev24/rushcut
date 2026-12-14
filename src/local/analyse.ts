// Fonctions pures pour la préparation sur l'appareil (testées dans tests/local.test.ts).

/** Vidéo utile ? (ignore les fichiers cachés de macOS et les petits fichiers GoPro .LRV/.THM). */
export function estVideo(nom: string, type = ''): boolean {
	if (nom.startsWith('._') || nom.startsWith('.')) return false;
	if (/\.(lrv|thm)$/i.test(nom)) return false;
	return type.startsWith('video/') || /\.(mov|mp4|m4v)$/i.test(nom);
}

/** Photo utile ? (jpeg, png, webp, et heic/heif de l'iPhone — lisibles seulement sur certains navigateurs). */
export function estImage(nom: string, type = ''): boolean {
	if (nom.startsWith('._') || nom.startsWith('.')) return false;
	return type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(nom);
}

/** « +50.6123+003.7845+045.000/ » → { lat, lon } */
export function lireGps(iso: string | null | undefined): { lat: number; lon: number } | null {
	const m = /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/.exec(iso ?? '');
	return m ? { lat: Number(m[1]), lon: Number(m[2]) } : null;
}

export function cadenceStandard(fps: number): number {
	if (!fps || !Number.isFinite(fps)) return 30;
	if (fps > 60) return 60;
	let meilleur = 30;
	for (const s of [24, 25, 30, 50, 60]) if (Math.abs(s - fps) < Math.abs(meilleur - fps)) meilleur = s;
	return meilleur;
}

/** Dimensions paires qui tiennent dans un côté maximal. */
export function ajuster(largeur: number, hauteur: number, coteMax: number): { l: number; h: number } {
	const ratio = Math.min(1, coteMax / Math.max(largeur, hauteur));
	const pair = (x: number) => Math.max(2, Math.round((x * ratio) / 2) * 2);
	return { l: pair(largeur), h: pair(hauteur) };
}

/** Au plus 100 vignettes, une toutes les N secondes. */
export function intervalleVignettes(duree: number): number {
	return Math.max(1, Math.ceil(duree / 100));
}

export function instantsVignettes(duree: number): number[] {
	const pas = intervalleVignettes(duree);
	const n = Math.max(1, Math.ceil(duree / pas));
	return Array.from({ length: n }, (_, i) => Math.min(i * pas + Math.min(0.1, duree / 2), Math.max(0, duree - 0.05)));
}

/** Premier texte trouvé parmi plusieurs clés de métadonnées brutes. */
export function texteBrut(raw: Record<string, unknown> | undefined, cles: string[]): string | null {
	if (!raw) return null;
	for (const cle of cles) {
		const v = raw[cle];
		if (typeof v === 'string' && v.trim()) return v.trim();
		if (Array.isArray(v) && typeof v[0] === 'string' && v[0].trim()) return v[0].trim();
	}
	return null;
}

/** Empreinte d'un fichier pour le retrouver à l'export (même nom, même taille). */
export function empreinte(nom: string, taille: number): string {
	return `${nom}|${taille}`;
}
