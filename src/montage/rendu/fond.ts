// Choix du fond d'un plan (remplir / flou / noir) sans recadrage abusif.
// Module à part (sans dépendance Remotion) pour pouvoir être testé seul.

/**
 * « remplir » recadre pour couvrir l'image. Mais couvrir une source très différente du cadre (une vidéo
 * ou photo verticale dans un montage horizontal) reviendrait à zoomer et couper l'essentiel. Dans ce cas
 * on bascule tout seul sur « flou » (image entière, bandes floues sur les côtés), même pour un montage
 * déjà fabriqué où le plan était resté en « remplir ».
 *
 * Règle ferme (demande de Nicolas, 18 décembre 2026) : une source PORTRAIT (plus haute que large) dans un
 * cadre PAYSAGE (plus large que haut) n'est JAMAIS découpée sur les côtés — toujours image entière + flou,
 * pour la mettre en évidence. Pour les autres mélanges (source paysage dans cadre portrait, etc.) on garde
 * le seuil géométrique : on ne bascule en flou que si « remplir » couperait vraiment trop.
 */
export function fondSansRecadrageAbusif(
	fond: 'remplir' | 'flou' | 'noir',
	mediaL?: number,
	mediaH?: number,
	cadreL?: number,
	cadreH?: number
): 'remplir' | 'flou' | 'noir' {
	if (fond !== 'remplir' || !mediaL || !mediaH || !cadreL || !cadreH) return fond;
	const sourcePortrait = mediaH > mediaL;
	const cadrePaysage = cadreL > cadreH;
	if (sourcePortrait && cadrePaysage) return 'flou'; // portrait dans paysage → toujours entière + flou
	const aMedia = mediaL / mediaH;
	const aCadre = cadreL / cadreH;
	const visible = Math.min(aMedia / aCadre, aCadre / aMedia); // fraction de l'image gardée sur l'axe recadré
	return visible < 0.72 ? 'flou' : 'remplir'; // > ~28 % coupé → image entière + flou
}

/**
 * Rayon du flou de fond, en pixels, adapté à la taille du cadre. Nicolas veut un flou TRÈS fort : on ne
 * doit plus distinguer l'image sur les côtés, juste des couleurs. Un flou en pixels fixes (40 px) paraît
 * faible sur une image 4K ; on le met donc proportionnel à la taille du cadre, avec un plancher et un
 * plafond (le plafond évite un rendu trop lent image par image).
 */
export function rayonFlou(cadreL?: number, cadreH?: number): number {
	const base = Math.min(cadreL || 0, cadreH || 0) || 1080;
	return Math.round(Math.min(160, Math.max(60, base * 0.11)));
}

/** Filtre CSS/canvas complet du fond flou (flou fort + assombrissement) pour un cadre donné. */
export function filtreFondFlou(cadreL?: number, cadreH?: number): string {
	return `blur(${rayonFlou(cadreL, cadreH)}px) brightness(0.55) saturate(1.2)`;
}
