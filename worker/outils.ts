// Petites fonctions pures du serveur (testées dans tests/outils.test.ts).

export const TAILLE_PART = 32 * 1024 * 1024; // 32 Mo par morceau d'envoi
export const TAILLE_MAX_RUSH = 60 * 1024 * 1024 * 1024; // 60 Go

export function nouvelId(): string {
	const octets = crypto.getRandomValues(new Uint8Array(9));
	return Array.from(octets, (o) => (o % 36).toString(36)).join('');
}

export function maintenant(): string {
	return new Date().toISOString();
}

/** Extension autorisée pour la clé de l'original (sinon .mov). */
export function extension(nomFichier: string): string {
	const m = /\.([a-z0-9]{2,5})$/i.exec(nomFichier);
	return m ? m[1].toLowerCase() : 'mov';
}

export function dossierRush(projetId: string, rushId: string): string {
	return `projets/${projetId}/rushes/${rushId}/`;
}

/** Nombre de morceaux et taille attendue de chacun. */
export function nombreParts(taille: number, taillePart = TAILLE_PART): number {
	return Math.max(1, Math.ceil(taille / taillePart));
}

export function tailleAttendue(numero: number, taille: number, taillePart = TAILLE_PART): number {
	const n = nombreParts(taille, taillePart);
	if (numero < 1 || numero > n) return -1;
	if (numero < n) return taillePart;
	return taille - taillePart * (n - 1);
}

/** En-tête Content-Range pour une réponse partielle de R2. */
export function contentRange(
	range: { offset?: number; length?: number; suffix?: number },
	taille: number
): { debut: number; fin: number } {
	let debut: number;
	let longueur: number;
	if (range.suffix !== undefined) {
		longueur = Math.min(range.suffix, taille);
		debut = taille - longueur;
	} else {
		debut = range.offset ?? 0;
		longueur = range.length ?? taille - debut;
	}
	const fin = Math.min(debut + longueur, taille) - 1;
	return { debut, fin };
}

// --- Liens signés pour lire les fichiers (une balise <video> ne peut pas envoyer de jeton) ---

function base64url(octets: ArrayBuffer): string {
	let s = '';
	for (const o of new Uint8Array(octets)) s += String.fromCharCode(o);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function cleHmac(secret: string): Promise<CryptoKey> {
	return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
		'sign'
	]);
}

export async function signer(secret: string, cle: string, expiration: number): Promise<string> {
	const sig = await crypto.subtle.sign('HMAC', await cleHmac(secret), new TextEncoder().encode(`${cle}:${expiration}`));
	return base64url(sig);
}

export async function lienSigne(secret: string, cle: string, dureeSecondes: number, origine = ''): Promise<string> {
	const e = Math.floor(Date.now() / 1000) + dureeSecondes;
	const s = await signer(secret, cle, e);
	return `${origine}/media/${cle.split('/').map(encodeURIComponent).join('/')}?e=${e}&s=${s}`;
}

export async function verifierSignature(secret: string, cle: string, e: string | null, s: string | null): Promise<boolean> {
	if (!e || !s || !/^\d+$/.test(e)) return false;
	if (Number(e) < Math.floor(Date.now() / 1000)) return false;
	const attendu = await signer(secret, cle, Number(e));
	if (attendu.length !== s.length) return false;
	let diff = 0;
	for (let i = 0; i < attendu.length; i++) diff |= attendu.charCodeAt(i) ^ s.charCodeAt(i);
	return diff === 0;
}

// --- Jeton GitHub Actions (OIDC) : seul le workflow de traitement du dépôt peut parler au serveur ---

export interface RevendicationsGithub {
	repository?: string;
	repository_owner_id?: string;
	event_name?: string;
	ref?: string;
	workflow_ref?: string;
}

/** Workflows du dépôt qui ont le droit de parler au serveur. */
export const WORKFLOWS_AUTORISES = ['traitement.yml', 'montage.yml', 'export.yml', 'diagnostic.yml', 'bisect-ia.yml', 'musiques.yml'];

export function revendicationsValides(
	r: RevendicationsGithub,
	depot: string,
	proprietaireId: string
): boolean {
	return (
		r.repository === depot &&
		String(r.repository_owner_id) === proprietaireId &&
		r.event_name === 'workflow_dispatch' &&
		r.ref === 'refs/heads/main' &&
		typeof r.workflow_ref === 'string' &&
		WORKFLOWS_AUTORISES.some((w) => r.workflow_ref === `${depot}/.github/workflows/${w}@refs/heads/main`)
	);
}

/** La clé d'un fichier écrit par le traitement doit rester dans le dossier du rush. */
export function cleAutorisee(cle: string, dossier: string): boolean {
	if (!cle.startsWith(dossier)) return false;
	const reste = cle.slice(dossier.length);
	return /^[a-z0-9_-]+\.(mp4|jpg|json|wav|m4a)$/i.test(reste);
}
