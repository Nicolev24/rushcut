// Choix du fond d'un plan (remplir / flou / noir) sans recadrage abusif.
// Module à part (sans dépendance Remotion) pour pouvoir être testé seul.

/**
 * « remplir » recadre pour couvrir l'image. Mais couvrir une source très différente du cadre (une vidéo
 * ou photo verticale dans un montage horizontal) reviendrait à zoomer et couper l'essentiel. Dans ce cas
 * on bascule tout seul sur « flou » (image entière, bandes floues sur les côtés), même pour un montage
 * déjà fabriqué où le plan était resté en « remplir ».
 */
export function fondSansRecadrageAbusif(
	fond: 'remplir' | 'flou' | 'noir',
	mediaL?: number,
	mediaH?: number,
	cadreL?: number,
	cadreH?: number
): 'remplir' | 'flou' | 'noir' {
	if (fond !== 'remplir' || !mediaL || !mediaH || !cadreL || !cadreH) return fond;
	const aMedia = mediaL / mediaH;
	const aCadre = cadreL / cadreH;
	const visible = Math.min(aMedia / aCadre, aCadre / aMedia); // fraction de l'image gardée sur l'axe recadré
	return visible < 0.72 ? 'flou' : 'remplir'; // > ~28 % coupé (ex. portrait dans 16:9) → image entière + flou
}
