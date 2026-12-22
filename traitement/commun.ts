// Outils communs aux travaux lancés sur GitHub Actions (montage, export).
// Le journal des workflows est PUBLIC : on n'y écrit que des étapes et des pourcentages.
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const DEV = process.env.MODE_DEV === '1';
export const API = (process.env.API ?? '').replace(/\/$/, '');

/** L'app peut être ouverte sur son adresse workers.dev OU sur l'adresse personnalisée (nicolasleveugle.be) :
 *  les travaux (montage, export…) sont rappelés par l'app sur l'adresse utilisée, on accepte les deux. */
export function adresseApiValide(api: string, dev: boolean, autorisee = ''): boolean {
	if (dev) return /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(api);
	return /^https:\/\/rushcut\.[a-z0-9-]+\.workers\.dev$/.test(api) || /^https:\/\/[a-z0-9-]+\.nicolasleveugle\.be$/.test(api) || (autorisee !== '' && api === autorisee);
}

export function verifierApi() {
	if (!adresseApiValide(API, DEV, process.env.API_AUTORISEE ?? '')) throw new Error('adresse du serveur refusée');
}

let jeton: string | null = null;
let jetonExpire = 0;
async function jetonGithub(): Promise<string> {
	if (DEV) return 'dev';
	if (jeton && Date.now() < jetonExpire) return jeton;
	const rep = await fetch(`${process.env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=rushcut`, {
		headers: { authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` }
	});
	if (!rep.ok) throw new Error(`jeton OIDC refusé (${rep.status})`);
	jeton = ((await rep.json()) as { value: string }).value;
	jetonExpire = Date.now() + 4 * 60 * 1000;
	return jeton!;
}

export class Definitif extends Error {}

export async function api<T = unknown>(chemin: string, options: RequestInit & { brut?: boolean } = {}, essais = 4): Promise<T> {
	for (let i = 1; ; i++) {
		try {
			const rep = await fetch(`${API}/api/traitement${chemin}`, {
				...options,
				headers: { ...(options.headers ?? {}), authorization: `Bearer ${await jetonGithub()}` }
			});
			if (rep.status === 404) throw new Definitif('introuvable (supprimé ?)');
			if (!rep.ok) throw new Error(`serveur ${rep.status}: ${(await rep.text()).slice(0, 300)}`);
			return (await rep.json()) as T;
		} catch (e) {
			if (e instanceof Definitif || i >= essais) throw e;
			await new Promise((r) => setTimeout(r, 2000 * i));
		}
	}
}

export const postJson = <T = unknown>(chemin: string, corps: unknown) =>
	api<T>(chemin, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });

export async function telecharger(url: string, chemin: string, essais = 4): Promise<void> {
	const complete = url.startsWith('http') ? url : `${API}${url}`;
	for (let i = 1; ; i++) {
		try {
			const rep = await fetch(complete);
			if (!rep.ok || !rep.body) throw new Error(`téléchargement ${rep.status}`);
			await pipeline(Readable.fromWeb(rep.body as never), createWriteStream(chemin));
			return;
		} catch (e) {
			if (i >= essais) throw e;
			await new Promise((r) => setTimeout(r, 3000 * i));
		}
	}
}

export async function lireJson<T>(url: string): Promise<T> {
	const complete = url.startsWith('http') ? url : `${API}${url}`;
	const rep = await fetch(complete);
	if (!rep.ok) throw new Error(`lecture ${rep.status}`);
	return (await rep.json()) as T;
}

/** Lance une commande ; renvoie sa sortie (stdout) ; erreurs résumées. */
export function lancer(cmd: string, args: string[], options: { entree?: string; env?: NodeJS.ProcessEnv; surLigne?: (l: string) => void; stderrVersSortie?: boolean; delaiMs?: number; garderSortieSiEchec?: boolean } = {}): Promise<string> {
	return new Promise((resolve, reject) => {
		const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: options.env ?? process.env });
		let sortie = '';
		let erreurs = '';
		let reste = '';
		const minuteur = options.delaiMs ? setTimeout(() => p.kill('SIGKILL'), options.delaiMs) : null;
		const traiter = (d: Buffer, versSortie: boolean) => {
			const t = d.toString();
			if (versSortie) sortie += t;
			if (options.surLigne) {
				reste += t;
				const lignes = reste.split(/\r?\n/);
				reste = lignes.pop() ?? '';
				lignes.forEach(options.surLigne);
			}
		};
		p.stdout.on('data', (d: Buffer) => traiter(d, true));
		p.stderr.on('data', (d: Buffer) => {
			erreurs = (erreurs + d.toString()).slice(-20000);
			if (options.stderrVersSortie) traiter(d, true);
		});
		p.on('error', reject);
		p.on('close', (code) => {
			if (minuteur) clearTimeout(minuteur);
			if (code === 0) resolve(sortie);
			else reject(Object.assign(new Error(`${cmd} a échoué (${code}) : ${erreurs.slice(-800)}`), options.garderSortieSiEchec ? { sortie } : {}));
		});
		if (options.entree !== undefined) p.stdin.end(options.entree);
		else p.stdin.end();
	});
}

const MORCEAU = 48 * 1024 * 1024;

/** Envoi d'un gros fichier en morceaux vers une route /debut, /parts/n, /fin. */
export async function envoyerEnMorceaux(base: string, chemin: string): Promise<number> {
	const taille = (await stat(chemin)).size;
	const { upload_id } = await api<{ upload_id: string }>(`${base}/debut`, { method: 'POST' });
	const f = await open(chemin, 'r');
	const parts: { partNumber: number; etag: string }[] = [];
	try {
		const n = Math.max(1, Math.ceil(taille / MORCEAU));
		for (let i = 0; i < n; i++) {
			const longueur = Math.min(MORCEAU, taille - i * MORCEAU);
			const tampon = Buffer.alloc(longueur);
			await f.read(tampon, 0, longueur, i * MORCEAU);
			const { etag } = await api<{ etag: string }>(`${base}/parts/${i + 1}?upload=${encodeURIComponent(upload_id)}`, { method: 'PUT', body: tampon });
			parts.push({ partNumber: i + 1, etag });
		}
	} finally {
		await f.close();
	}
	await postJson(`${base}/fin`, { upload_id, parts, taille });
	return taille;
}

// ------------------------------------------------------------------ Claude (abonnement)

export const abonnementClaude = () => Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN);

/** Environnement SANS clé d'API : Claude Code utilise alors l'abonnement (0 € d'API). */
function envAbonnement(): NodeJS.ProcessEnv {
	// Un long film demande une longue réponse (des centaines de passages).
	const env: NodeJS.ProcessEnv = { CLAUDE_CODE_MAX_OUTPUT_TOKENS: '64000', ...process.env };
	delete env.ANTHROPIC_API_KEY;
	delete env.ANTHROPIC_AUTH_TOKEN;
	delete env.ANTHROPIC_BASE_URL;
	return env;
}

const vusServis = new Set<string>();

export class ClaudeIndisponible extends Error {}

/** Réponse JSON conforme au schéma, via Claude Code (abonnement). Images : chemins de fichiers à lire. */
/** Comme claudeJson, mais si un modèle refuse (faux positif de sécurité) ou échoue, essaie les suivants. */
export async function claudeJsonRepli<T>(o: Parameters<typeof claudeJson>[0] & { modeles: ('haiku' | 'sonnet' | 'opus')[] }): Promise<T> {
	let derniere: unknown = null;
	for (const modele of o.modeles) {
		try {
			return await claudeJson<T>({ ...o, modele });
		} catch (e) {
			derniere = e;
			console.log(`modèle ${modele} indisponible, essai suivant : ${(e as Error).message.slice(0, 160)}`);
		}
	}
	throw derniere ?? new ClaudeIndisponible('aucun modèle');
}

export async function claudeJson<T>(o: { systeme: string; prompt: string; schema: object | null; modele?: 'haiku' | 'sonnet' | 'opus'; images?: { dossier: string; fichiers: string[] }; delaiMs?: number }): Promise<T> {
	if (!abonnementClaude()) throw new ClaudeIndisponible('abonnement Claude non branché');
	// Sans schéma (o.schema = null) : le format est décrit dans la demande et la réponse est lue comme du texte JSON.
	const args = ['-p', '--output-format', 'json', ...(o.schema ? ['--json-schema', JSON.stringify(o.schema)] : []), '--system-prompt', o.systeme, '--model', o.modele ?? 'sonnet', '--no-session-persistence'];
	let prompt = o.prompt;
	if (o.images?.fichiers.length) {
		args.push('--tools', 'Read', '--add-dir', o.images.dossier, '--permission-mode', 'dontAsk', '--allowedTools', 'Read');
		prompt += `\n\nImages à lire avec l'outil Read (dans cet ordre) :\n${o.images.fichiers.map((f, i) => `${i + 1}. ${f}`).join('\n')}`;
	} else args.push('--tools', '');
	let sortie: string;
	try {
		sortie = await lancer('claude', args, { entree: prompt, env: envAbonnement(), delaiMs: o.delaiMs ?? 8 * 60 * 1000, garderSortieSiEchec: true });
	} catch (e) {
		// Claude Code écrit souvent la raison de l'échec dans sa réponse JSON (sortie standard).
		const brut = (e as Error & { sortie?: string }).sortie ?? '';
		let raison = (e as Error).message;
		try {
			const d = JSON.parse(brut) as { result?: string; subtype?: string };
			raison = `${d.subtype ?? ''} ${String(d.result ?? '')}`.trim() || raison;
		} catch {
			if (brut) raison = brut.slice(0, 300);
		}
		throw new ClaudeIndisponible(raison.slice(0, 300));
	}
	let d: { is_error?: boolean; result?: string; structured_output?: unknown; modelUsage?: Record<string, unknown> };
	try {
		d = JSON.parse(sortie);
	} catch {
		throw new ClaudeIndisponible('réponse illisible');
	}
	const servi = Object.keys(d.modelUsage ?? {}).filter((m) => !m.includes('haiku') || o.modele === 'haiku').join(', ');
	if (servi && !vusServis.has(servi)) {
		vusServis.add(servi);
		console.log(`modèle utilisé : ${servi}`);
	}
	if (d.is_error) throw new ClaudeIndisponible(String(d.result ?? '').slice(0, 300));
	if (d.structured_output && typeof d.structured_output === 'object') return d.structured_output as T;
	const texte = String(d.result ?? '');
	try {
		return JSON.parse(texte) as T;
	} catch {
		// réponse en texte : on extrait le bloc JSON (éventuellement entre ```json … ```)
		const bloc = /```(?:json)?\s*([\s\S]*?)```/.exec(texte)?.[1] ?? texte.slice(texte.indexOf('{'), texte.lastIndexOf('}') + 1);
		try {
			return JSON.parse(bloc) as T;
		} catch {
			throw new ClaudeIndisponible('JSON illisible');
		}
	}
}

/** Note pour le workflow que l'erreur a déjà été expliquée à l'app (pas de 2e message générique). */
export async function marquerSignale(): Promise<void> {
	if (!process.env.GITHUB_OUTPUT) return;
	const { appendFile } = await import('node:fs/promises');
	await appendFile(process.env.GITHUB_OUTPUT, 'signale=1\n').catch(() => undefined);
}
