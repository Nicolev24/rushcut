// Limites du stockage en ligne gratuit (10 Go chez Cloudflare R2, payant au-delà) : règles partagées
// par l'app et le serveur, testées dans tests/stockage.test.ts.
const GO = 1e9;

/** Jamais plus que ça en tout dans le stockage : on garde une marge sous les 10 Go gratuits. */
export const STOCKAGE_MAX = 9 * GO;
/** Envoi automatique des originaux pendant la retouche : seulement pour les petites vidéos. */
export const ENVOI_AUTO_MAX = 2 * GO;
/** Au-delà, un film se fabrique sur l'appareil : le serveur ne pourrait pas le recevoir. */
export const EXPORT_SERVEUR_MAX = 6 * GO;

export const placeRestante = (occupe: number, nouveau: number) => occupe + nouveau <= STOCKAGE_MAX;
export const total = (tailles: number[]) => tailles.reduce((s, t) => s + (t || 0), 0);

export const MESSAGE_STOCKAGE = 'Le stockage gratuit en ligne est presque plein. Supprime d’anciens projets ou d’anciens exports dans RushCut, ou exporte depuis un ordinateur : rien n’y est envoyé.';
