// Éléments partagés par toutes les routes du serveur.
import { MESSAGE_STOCKAGE, placeRestante } from '../src/local/stockage';
import { maintenant } from './outils';

export interface Env {
	DB: D1Database;
	FICHIERS: R2Bucket;
	ASSETS: Fetcher;
	SUPABASE_URL: string;
	SUPABASE_CLE_PUBLIQUE: string;
	PROPRIETAIRE_ID: string;
	DEPOT_GITHUB: string;
	DEPOT_GITHUB_PROPRIETAIRE_ID: string;
	GITHUB_JETON?: string;
	/** Uniquement en essai local (.dev.vars) : saute les vérifications de connexion. */
	MODE_DEV?: string;
}

export class ErreurHttp extends Error {
	constructor(
		public statut: number,
		message: string
	) {
		super(message);
	}
}

export const json = (donnees: unknown, statut = 200) =>
	new Response(JSON.stringify(donnees), {
		status: statut,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});


/** Refuse un gros envoi qui ferait dépasser le stockage gratuit (au-delà, Cloudflare le facturerait). */
export async function exigerPlace(env: Env, nouveau: number): Promise<void> {
	let occupe = 0;
	let curseur: string | undefined;
	do {
		const l = await env.FICHIERS.list({ cursor: curseur, limit: 1000 });
		for (const o of l.objects) occupe += o.size;
		curseur = l.truncated ? l.cursor : undefined;
	} while (curseur);
	if (!placeRestante(occupe, nouveau)) throw new ErreurHttp(413, MESSAGE_STOCKAGE);
}

let secretMedia: string | null = null;
export async function secretDesLiens(env: Env): Promise<string> {
	if (secretMedia) return secretMedia;
	const ligne = await env.DB.prepare("select valeur from config where cle = 'secret_media'").first<{ valeur: string }>();
	if (ligne) return (secretMedia = ligne.valeur);
	const nouveau = Array.from(crypto.getRandomValues(new Uint8Array(32)), (o) => o.toString(16).padStart(2, '0')).join('');
	await env.DB.prepare("insert or ignore into config (cle, valeur) values ('secret_media', ?)").bind(nouveau).run();
	const relu = await env.DB.prepare("select valeur from config where cle = 'secret_media'").first<{ valeur: string }>();
	return (secretMedia = relu!.valeur);
}


/** Lance un workflow GitHub Actions du dépôt (le jeton ne sort jamais du serveur). */
export async function lancerWorkflow(env: Env, fichier: string, inputs: Record<string, string>): Promise<{ ok: boolean; message?: string }> {
	if (!env.GITHUB_JETON) {
		if (env.MODE_DEV === '1') return { ok: true };
		return { ok: false, message: "Le traitement automatique n'est pas encore branché (clé GitHub manquante)." };
	}
	const rep = await fetch(`https://api.github.com/repos/${env.DEPOT_GITHUB}/actions/workflows/${fichier}/dispatches`, {
		method: 'POST',
		headers: {
			authorization: `Bearer ${env.GITHUB_JETON}`,
			accept: 'application/vnd.github+json',
			'x-github-api-version': '2022-11-28',
			'user-agent': 'rushcut'
		},
		body: JSON.stringify({ ref: 'main', inputs })
	});
	if (rep.ok) return { ok: true };
	console.log('lancement GitHub refusé', fichier, rep.status, await rep.text());
	return {
		ok: false,
		message:
			rep.status === 401 || rep.status === 403
				? 'La clé GitHub est refusée ou a expiré. Il faut la renouveler.'
				: 'Impossible de lancer le travail sur GitHub. Réessaie dans quelques minutes.'
	};
}

export async function maj(env: Env, table: string, id: string, champs: Record<string, unknown>): Promise<void> {
	const cles = Object.keys(champs).filter((c) => /^[a-z_]+$/.test(c));
	if (!cles.length) return;
	await env.DB.prepare(`update ${table} set ${cles.map((c) => `${c} = ?`).join(', ')}, maj_le = ? where id = ?`)
		.bind(...cles.map((c) => champs[c] ?? null), maintenant(), id)
		.run();
}
