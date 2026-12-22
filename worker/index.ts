// RushCut — serveur (Cloudflare Worker). Toute l'API passe ici ; les pages de l'app sont
// des fichiers statiques servis directement par Cloudflare.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
	TAILLE_MAX_RUSH,
	TAILLE_PART,
	cleAutorisee,
	contentRange,
	dossierRush,
	extension,
	lienSigne,
	maintenant,
	nombreParts,
	nouvelId,
	revendicationsValides,
	tailleAttendue,
	verifierSignature,
	type RevendicationsGithub
} from './outils';
import { ErreurHttp, json, lancerWorkflow, secretDesLiens, type Env, exigerPlace } from './commun';
import { routesAppPhase2, routesTraitementPhase2 } from './phase2';

interface Rush {
	id: string;
	projet_id: string;
	nom_fichier: string;
	taille: number;
	type_mime: string | null;
	derniere_modif: number | null;
	statut: string;
	etape: string | null;
	progression: number;
	message_erreur: string | null;
	upload_id: string | null;
	taille_part: number | null;
	cle_original: string | null;
	cle_travail: string | null;
	cle_proxy: string | null;
	cle_miniature: string | null;
	cle_vignettes: string | null;
	metadonnees: string | null;
	source: string;
	fiche?: string | null;
	tri?: string | null;
	cree_le: string;
	maj_le: string;
}

/** Fichiers qu'un appareil peut envoyer pour un rush « local ». */
const FICHIERS_LOCAUX: Record<string, string> = {
	'proxy.mp4': 'video/mp4',
	'miniature.jpg': 'image/jpeg',
	'vignettes.jpg': 'image/jpeg',
	'audio.m4a': 'audio/mp4',
	// Vidéo d'origine en pleine qualité (envoyée en arrière-plan pour un export rapide)
	'original.mov': 'video/quicktime',
	'original.mp4': 'video/mp4',
	...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`planche${i + 1}.jpg`, 'image/jpeg']))
};
const MAX_ENVOI_DIRECT = 95 * 1024 * 1024;

// ---------------------------------------------------------------- connexion

const cacheJetons = new Map<string, number>();

async function exigerProprietaire(req: Request, env: Env): Promise<void> {
	const jeton = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
	if (env.MODE_DEV === '1' && jeton === 'dev') return;
	if (!jeton) throw new ErreurHttp(401, 'Connecte-toi pour continuer.');
	const expire = cacheJetons.get(jeton);
	if (expire && expire > Date.now()) return;
	const rep = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
		headers: { apikey: env.SUPABASE_CLE_PUBLIQUE, authorization: `Bearer ${jeton}` }
	});
	if (!rep.ok) throw new ErreurHttp(401, 'Ta connexion a expiré. Reconnecte-toi.');
	const utilisateur = (await rep.json()) as { id?: string };
	if (utilisateur.id !== env.PROPRIETAIRE_ID) throw new ErreurHttp(403, "Ce compte n'a pas accès à RushCut.");
	if (cacheJetons.size > 50) cacheJetons.clear();
	cacheJetons.set(jeton, Date.now() + 5 * 60 * 1000);
}

const jwksGithub = createRemoteJWKSet(new URL('https://token.actions.githubusercontent.com/.well-known/jwks'));

async function exigerTraitementGithub(req: Request, env: Env): Promise<void> {
	const jeton = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
	if (env.MODE_DEV === '1' && jeton === 'dev') return;
	try {
		const { payload } = await jwtVerify(jeton, jwksGithub, {
			issuer: 'https://token.actions.githubusercontent.com',
			audience: 'rushcut'
		});
		if (revendicationsValides(payload as RevendicationsGithub, env.DEPOT_GITHUB, env.DEPOT_GITHUB_PROPRIETAIRE_ID)) return;
	} catch {
		/* jeton invalide */
	}
	throw new ErreurHttp(401, 'Jeton de traitement refusé.');
}

// ---------------------------------------------------------------- GitHub Actions

async function lancerTraitement(env: Env, rush: Rush, origine: string): Promise<void> {
	const r = await lancerWorkflow(env, 'traitement.yml', { rush_id: rush.id, api: origine });
	if (!r.ok) await majRush(env, rush.id, { statut: 'erreur', message_erreur: r.message ?? 'Lancement impossible.' });
}

// ---------------------------------------------------------------- base de données

async function majRush(env: Env, id: string, champs: Partial<Rush>): Promise<void> {
	const cles = Object.keys(champs);
	if (!cles.length) return;
	const sets = cles.map((c) => `${c} = ?`).join(', ');
	await env.DB.prepare(`update rushes set ${sets}, maj_le = ? where id = ?`)
		.bind(...cles.map((c) => (champs as Record<string, unknown>)[c] ?? null), maintenant(), id)
		.run();
}

async function lireRush(env: Env, id: string): Promise<Rush> {
	const r = await env.DB.prepare('select * from rushes where id = ?').bind(id).first<Rush>();
	if (!r) throw new ErreurHttp(404, "Ce rush n'existe plus.");
	return r;
}

async function exigerProjet(env: Env, id: string) {
	const p = await env.DB.prepare('select * from projets where id = ?').bind(id).first<{
		id: string;
		nom: string;
		cree_le: string;
		maj_le: string;
	}>();
	if (!p) throw new ErreurHttp(404, "Ce projet n'existe plus.");
	return p;
}

async function rushPublic(env: Env, r: Rush) {
	const secret = await secretDesLiens(env);
	const duree = 12 * 3600;
	const nbParts = nombreParts(r.taille, r.taille_part ?? TAILLE_PART);
	let partsFaites: number[] = [];
	if (r.statut === 'envoi') {
		const { results } = await env.DB.prepare('select numero from parts where rush_id = ? order by numero')
			.bind(r.id)
			.all<{ numero: number }>();
		partsFaites = results.map((p) => p.numero);
	}
	return {
		id: r.id,
		projet_id: r.projet_id,
		nom_fichier: r.nom_fichier,
		taille: r.taille,
		derniere_modif: r.derniere_modif,
		statut: r.statut,
		source: r.source,
		etape: r.etape,
		progression: r.progression,
		message_erreur: r.message_erreur,
		taille_part: r.taille_part ?? TAILLE_PART,
		nb_parts: nbParts,
		parts_faites: partsFaites,
		metadonnees: r.metadonnees ? JSON.parse(r.metadonnees) : null,
		analyse_le: (r as Rush & { analyse_le?: string | null }).analyse_le ?? null,
		original_envoye: r.source === 'local' && Boolean(r.cle_original),
		fiche: r.fiche ? JSON.parse(r.fiche) : null,
		tri: r.tri ?? null,
		miniature: r.cle_miniature ? await lienSigne(secret, r.cle_miniature, duree) : null,
		proxy: r.cle_proxy ? await lienSigne(secret, r.cle_proxy, duree) : null,
		vignettes: r.cle_vignettes ? await lienSigne(secret, r.cle_vignettes, duree) : null,
		analyse: (r as Rush & { cle_analyse?: string | null }).cle_analyse ? await lienSigne(secret, (r as Rush & { cle_analyse: string }).cle_analyse, duree) : null,
		cree_le: r.cree_le,
		maj_le: r.maj_le
	};
}

async function supprimerDossier(env: Env, prefixe: string): Promise<void> {
	let curseur: string | undefined;
	do {
		const liste = await env.FICHIERS.list({ prefix: prefixe, cursor: curseur, limit: 1000 });
		if (liste.objects.length) await env.FICHIERS.delete(liste.objects.map((o) => o.key));
		curseur = liste.truncated ? liste.cursor : undefined;
	} while (curseur);
}

async function abandonnerEnvoi(env: Env, r: Rush): Promise<void> {
	if (r.statut === 'envoi' && r.upload_id && r.cle_original) {
		try {
			await env.FICHIERS.resumeMultipartUpload(r.cle_original, r.upload_id).abort();
		} catch {
			/* déjà terminé ou expiré */
		}
	}
}

// ---------------------------------------------------------------- routes de l'app

async function routesApp(req: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
	await exigerProprietaire(req, env);
	const m = req.method;
	const chemin = url.pathname.replace(/^\/api/, '');
	let p: RegExpExecArray | null;

	// Projets
	if (chemin === '/projets' && m === 'GET') {
		const { results } = await env.DB.prepare(
			`select p.*, count(r.id) as nb_rushes, coalesce(sum(r.taille), 0) as taille_totale,
			        (select cle_miniature from rushes r2 where r2.projet_id = p.id and r2.cle_miniature is not null order by r2.cree_le limit 1) as cle_couverture
			   from projets p left join rushes r on r.projet_id = p.id
			  group by p.id order by p.maj_le desc`
		).all<Record<string, unknown>>();
		const secret = await secretDesLiens(env);
		const projets = await Promise.all(
			results.map(async ({ cle_couverture, ...pr }) => ({
				...pr,
				couverture: cle_couverture ? await lienSigne(secret, String(cle_couverture), 12 * 3600) : null
			}))
		);
		return json({ projets });
	}
	if (chemin === '/projets' && m === 'POST') {
		const { nom } = (await req.json()) as { nom?: string };
		const propre = (nom ?? '').trim().slice(0, 120);
		if (!propre) throw new ErreurHttp(400, 'Donne un nom au projet.');
		const id = nouvelId();
		const t = maintenant();
		await env.DB.prepare('insert into projets (id, nom, cree_le, maj_le) values (?, ?, ?, ?)').bind(id, propre, t, t).run();
		return json({ projet: { id, nom: propre, cree_le: t, maj_le: t } }, 201);
	}
	if ((p = /^\/projets\/([a-z0-9]+)$/.exec(chemin))) {
		const projet = await exigerProjet(env, p[1]);
		if (m === 'GET') {
			const { results } = await env.DB.prepare('select * from rushes where projet_id = ? order by cree_le')
				.bind(projet.id)
				.all<Rush>();
			return json({ projet, rushes: await Promise.all(results.map((r) => rushPublic(env, r))) });
		}
		if (m === 'PATCH') {
			const { nom } = (await req.json()) as { nom?: string };
			const propre = (nom ?? '').trim().slice(0, 120);
			if (!propre) throw new ErreurHttp(400, 'Donne un nom au projet.');
			await env.DB.prepare('update projets set nom = ?, maj_le = ? where id = ?').bind(propre, maintenant(), projet.id).run();
			return json({ ok: true });
		}
		if (m === 'DELETE') {
			const { results } = await env.DB.prepare('select * from rushes where projet_id = ?').bind(projet.id).all<Rush>();
			for (const r of results) await abandonnerEnvoi(env, r);
			await supprimerDossier(env, `projets/${projet.id}/`);
			const { results: exps } = await env.DB.prepare('select id from exports where projet_id = ?').bind(projet.id).all<{ id: string }>();
			for (const e of exps) await supprimerDossier(env, `exports/${e.id}/`);
			await supprimerDossier(env, `voix/${projet.id}/`);
			await env.DB.batch([
				env.DB.prepare('delete from parts where rush_id in (select id from rushes where projet_id = ?)').bind(projet.id),
				env.DB.prepare('delete from rushes where projet_id = ?').bind(projet.id),
				env.DB.prepare('delete from montages where projet_id = ?').bind(projet.id),
				env.DB.prepare('delete from generations where projet_id = ?').bind(projet.id),
				env.DB.prepare('delete from exports where projet_id = ?').bind(projet.id),
				env.DB.prepare('delete from sons where projet_id = ?').bind(projet.id),
				env.DB.prepare('delete from projets where id = ?').bind(projet.id)
			]);
			return json({ ok: true });
		}
	}

	// Démarrer (ou reprendre) l'envoi d'un rush
	if ((p = /^\/projets\/([a-z0-9]+)\/rushes$/.exec(chemin)) && m === 'POST') {
		const projet = await exigerProjet(env, p[1]);
		const corps = (await req.json()) as {
			nom_fichier?: string;
			taille?: number;
			type_mime?: string;
			derniere_modif?: number;
			mode?: 'local' | 'cloud';
		};
		const nom = (corps.nom_fichier ?? '').slice(0, 200);
		const taille = Number(corps.taille);
		if (!nom || !Number.isFinite(taille) || taille <= 0) throw new ErreurHttp(400, 'Fichier illisible.');
		if (taille > TAILLE_MAX_RUSH) throw new ErreurHttp(400, 'Ce fichier est trop gros (plus de 60 Go).');
		const typeMime = corps.type_mime ?? '';
		const estVideo = /^video\//.test(typeMime) || /\.(mov|mp4|m4v|hevc|mkv)$/i.test(nom);
		const estImage = /^image\//.test(typeMime) || /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(nom);
		if (!estVideo && !estImage) throw new ErreurHttp(400, `« ${nom} » n'est ni une vidéo ni une photo.`);

		if (corps.mode === 'local') {
			// La vidéo reste sur l'appareil. Même fichier déjà ajouté ? On le reprend.
			const deja = await env.DB.prepare(
				"select * from rushes where projet_id = ? and nom_fichier = ? and taille = ? and source = 'local' order by cree_le desc limit 1"
			)
				.bind(projet.id, nom, taille)
				.first<Rush>();
			if (deja) return json({ rush: await rushPublic(env, deja), repris: true });
			const id = nouvelId();
			const t = maintenant();
			await env.DB.prepare(
				`insert into rushes (id, projet_id, nom_fichier, taille, type_mime, derniere_modif, statut, etape, source, cree_le, maj_le)
				 values (?, ?, ?, ?, ?, ?, 'preparation_locale', 'locale', 'local', ?, ?)`
			)
				.bind(id, projet.id, nom, taille, corps.type_mime ?? null, corps.derniere_modif ?? null, t, t)
				.run();
			await env.DB.prepare('update projets set maj_le = ? where id = ?').bind(t, projet.id).run();
			return json({ rush: await rushPublic(env, await lireRush(env, id)), repris: false }, 201);
		}

		// Même fichier déjà commencé ? On reprend là où on s'était arrêté.
		const existant = await env.DB.prepare(
			"select * from rushes where projet_id = ? and nom_fichier = ? and taille = ? and statut = 'envoi' order by cree_le desc limit 1"
		)
			.bind(projet.id, nom, taille)
			.first<Rush>();
		if (existant) return json({ rush: await rushPublic(env, existant), repris: true });

		await exigerPlace(env, taille);
		const id = nouvelId();
		const cle = `${dossierRush(projet.id, id)}original.${extension(nom)}`;
		const envoi = await env.FICHIERS.createMultipartUpload(cle, {
			httpMetadata: { contentType: corps.type_mime || 'video/quicktime' }
		});
		const t = maintenant();
		await env.DB.prepare(
			`insert into rushes (id, projet_id, nom_fichier, taille, type_mime, derniere_modif, statut, upload_id, taille_part, cle_original, cree_le, maj_le)
			 values (?, ?, ?, ?, ?, ?, 'envoi', ?, ?, ?, ?, ?)`
		)
			.bind(id, projet.id, nom, taille, corps.type_mime ?? null, corps.derniere_modif ?? null, envoi.uploadId, TAILLE_PART, cle, t, t)
			.run();
		await env.DB.prepare('update projets set maj_le = ? where id = ?').bind(t, projet.id).run();
		return json({ rush: await rushPublic(env, await lireRush(env, id)), repris: false }, 201);
	}

	// Un morceau du fichier
	if ((p = /^\/rushes\/([a-z0-9]+)\/parts\/(\d+)$/.exec(chemin)) && m === 'PUT') {
		const r = await lireRush(env, p[1]);
		if (r.statut !== 'envoi' || !r.upload_id || !r.cle_original) throw new ErreurHttp(409, 'Cet envoi est déjà terminé.');
		const numero = Number(p[2]);
		const attendu = tailleAttendue(numero, r.taille, r.taille_part ?? TAILLE_PART);
		const longueur = Number(req.headers.get('content-length'));
		if (attendu < 0 || longueur !== attendu || !req.body) throw new ErreurHttp(400, 'Morceau de fichier incorrect.');
		const envoi = env.FICHIERS.resumeMultipartUpload(r.cle_original, r.upload_id);
		const part = await envoi.uploadPart(numero, req.body);
		await env.DB.prepare('insert or replace into parts (rush_id, numero, etag) values (?, ?, ?)').bind(r.id, numero, part.etag).run();
		return json({ ok: true });
	}

	// Fin de l'envoi : on assemble puis on lance la préparation sur GitHub
	if ((p = /^\/rushes\/([a-z0-9]+)\/terminer$/.exec(chemin)) && m === 'POST') {
		const r = await lireRush(env, p[1]);
		if (r.statut !== 'envoi') return json({ rush: await rushPublic(env, r) });
		const { results } = await env.DB.prepare('select numero, etag from parts where rush_id = ? order by numero')
			.bind(r.id)
			.all<{ numero: number; etag: string }>();
		const n = nombreParts(r.taille, r.taille_part ?? TAILLE_PART);
		if (results.length !== n) throw new ErreurHttp(409, `Il manque ${n - results.length} morceau(x) du fichier.`);
		await env.FICHIERS.resumeMultipartUpload(r.cle_original!, r.upload_id!).complete(
			results.map((x) => ({ partNumber: x.numero, etag: x.etag }))
		);
		await env.DB.prepare('delete from parts where rush_id = ?').bind(r.id).run();
		await majRush(env, r.id, { statut: 'en_attente', etape: 'file', progression: 0, upload_id: null, message_erreur: null });
		const maj = await lireRush(env, r.id);
		ctx.waitUntil(lancerTraitement(env, maj, url.origin));
		return json({ rush: await rushPublic(env, maj) });
	}

	// Petite copie fabriquée par l'appareil (rush « local »)
	if ((p = /^\/rushes\/([a-z0-9]+)\/fichiers\/([a-z0-9]+\.(?:mp4|jpg|m4a|mov))(\/debut|\/fin|\/parts\/\d+)?$/.exec(chemin))) {
		const r = await lireRush(env, p[1]);
		const nomFichier = p[2];
		const type = FICHIERS_LOCAUX[nomFichier];
		if (r.source !== 'local' || !type) throw new ErreurHttp(400, 'Fichier refusé.');
		const cle = dossierRush(r.projet_id, r.id) + nomFichier;
		const suite = p[3] ?? '';
		if (!suite && m === 'PUT') {
			const longueur = Number(req.headers.get('content-length'));
			if (!req.body || !(longueur > 0) || longueur > MAX_ENVOI_DIRECT) throw new ErreurHttp(400, 'Fichier trop gros pour un envoi direct.');
			await env.FICHIERS.put(cle, req.body, { httpMetadata: { contentType: type } });
			return json({ ok: true });
		}
		if (suite === '/debut' && m === 'POST') {
			// Taille annoncée par l'app ; à défaut, celle du fichier d'origine connue de la fiche.
			await exigerPlace(env, Number(url.searchParams.get('taille')) || (nomFichier.startsWith('original') ? r.taille : 0));
			const envoi = await env.FICHIERS.createMultipartUpload(cle, { httpMetadata: { contentType: type } });
			return json({ upload_id: envoi.uploadId });
		}
		if (suite.startsWith('/parts/') && m === 'PUT') {
			const numero = Number(suite.slice('/parts/'.length));
			const uploadId = url.searchParams.get('upload') ?? '';
			const longueur = Number(req.headers.get('content-length'));
			if (!req.body || !(numero >= 1) || !(longueur > 0) || longueur > MAX_ENVOI_DIRECT) throw new ErreurHttp(400, 'Morceau refusé.');
			const part = await env.FICHIERS.resumeMultipartUpload(cle, uploadId).uploadPart(numero, req.body);
			return json({ etag: part.etag });
		}
		if (suite === '/fin' && m === 'POST') {
			const { upload_id, parts } = (await req.json()) as { upload_id: string; parts: { partNumber: number; etag: string }[] };
			await env.FICHIERS.resumeMultipartUpload(cle, upload_id).complete(parts);
			return json({ ok: true });
		}
	}

	// L'original en pleine qualité est arrivé : l'export l'utilisera directement (plus rien à préparer sur l'appareil).
	if ((p = /^\/rushes\/([a-z0-9]+)\/original-pret$/.exec(chemin)) && m === 'POST') {
		const r = await lireRush(env, p[1]);
		if (r.source !== 'local') throw new ErreurHttp(400, 'Ce rush n’est pas sur l’appareil.');
		const { nom } = (await req.json()) as { nom?: string };
		if (nom !== 'original.mov' && nom !== 'original.mp4') throw new ErreurHttp(400, 'Fichier refusé.');
		const cle = dossierRush(r.projet_id, r.id) + nom;
		const o = await env.FICHIERS.head(cle);
		if (!o || o.size < r.taille * 0.98) throw new ErreurHttp(409, 'La vidéo d’origine n’est pas complète. Réessaie.');
		await majRush(env, r.id, { cle_original: cle });
		return json({ ok: true });
	}

	if ((p = /^\/rushes\/([a-z0-9]+)\/pret-local$/.exec(chemin)) && m === 'POST') {
		const r = await lireRush(env, p[1]);
		if (r.source !== 'local') throw new ErreurHttp(400, 'Ce rush n’est pas préparé sur l’appareil.');
		const dossier = dossierRush(r.projet_id, r.id);
		// La petite copie vidéo est facultative (import rapide : son + images clés).
		const liste = await env.FICHIERS.list({ prefix: dossier });
		const presents = new Set(liste.objects.map((o) => o.key.slice(dossier.length)));
		if (!presents.has('miniature.jpg') || !presents.has('vignettes.jpg')) throw new ErreurHttp(409, 'Les images de cette vidéo ne sont pas complètes. Réessaie.');
		const { metadonnees } = (await req.json()) as { metadonnees?: Record<string, unknown> };
		await majRush(env, r.id, {
			statut: 'pret',
			etape: 'pret',
			progression: 1,
			message_erreur: null,
			cle_proxy: presents.has('proxy.mp4') ? `${dossier}proxy.mp4` : null,
			cle_miniature: `${dossier}miniature.jpg`,
			cle_vignettes: `${dossier}vignettes.jpg`,
			metadonnees: metadonnees ? JSON.stringify({ ...metadonnees, fichiers: [...presents] }).slice(0, 200000) : null
		});
		await env.DB.prepare('update projets set maj_le = ? where id = ?').bind(maintenant(), r.projet_id).run();
		return json({ rush: await rushPublic(env, await lireRush(env, r.id)) });
	}

	if ((p = /^\/rushes\/([a-z0-9]+)\/proxy-local$/.exec(chemin)) && m === 'POST') {
		const r = await lireRush(env, p[1]);
		const cle = `${dossierRush(r.projet_id, r.id)}proxy.mp4`;
		if (!(await env.FICHIERS.head(cle))) throw new ErreurHttp(409, 'Aperçu introuvable.');
		await majRush(env, r.id, { cle_proxy: cle });
		return json({ ok: true });
	}

	// Tri des vidéos : Nicolas corrige le classement de l'IA (ou revient à son choix avec null).
	if ((p = /^\/rushes\/([a-z0-9]+)\/tri$/.exec(chemin)) && m === 'POST') {
		const r = await lireRush(env, p[1]);
		const c = (await req.json()) as { tri?: string | null };
		const tri = c.tri && ['parole', 'ambiance', 'ratee', 'exclu'].includes(c.tri) ? c.tri : null;
		await env.DB.prepare('update rushes set tri = ?, maj_le = ? where id = ?').bind(tri, maintenant(), r.id).run();
		return json({ ok: true, tri });
	}

	if ((p = /^\/rushes\/([a-z0-9]+)\/relancer$/.exec(chemin)) && m === 'POST') {
		const r = await lireRush(env, p[1]);
		if (!r.cle_original || !(await env.FICHIERS.head(r.cle_original)))
			throw new ErreurHttp(409, "Le fichier d'origine n'est plus là : supprime ce rush et renvoie-le.");
		await majRush(env, r.id, { statut: 'en_attente', etape: 'file', progression: 0, message_erreur: null });
		const maj = await lireRush(env, r.id);
		await lancerTraitement(env, maj, url.origin);
		return json({ rush: await rushPublic(env, await lireRush(env, r.id)) });
	}

	if ((p = /^\/rushes\/([a-z0-9]+)$/.exec(chemin)) && m === 'DELETE') {
		const r = await lireRush(env, p[1]);
		await abandonnerEnvoi(env, r);
		await supprimerDossier(env, dossierRush(r.projet_id, r.id));
		await env.DB.batch([
			env.DB.prepare('delete from parts where rush_id = ?').bind(r.id),
			env.DB.prepare('delete from rushes where id = ?').bind(r.id)
		]);
		return json({ ok: true });
	}

	const suite = await routesAppPhase2(req, env, url, chemin, ctx);
	if (suite) return suite;
	throw new ErreurHttp(404, 'Page introuvable.');
}

// ---------------------------------------------------------------- routes du traitement (GitHub Actions)

async function routesTraitement(req: Request, env: Env, url: URL): Promise<Response> {
	await exigerTraitementGithub(req, env);
	const m = req.method;
	const chemin = url.pathname.replace(/^\/api\/traitement/, '');
	let p: RegExpExecArray | null;

	if ((p = /^\/rushes\/([a-z0-9]+)$/.exec(chemin)) && m === 'GET') {
		const r = await lireRush(env, p[1]);
		const secret = await secretDesLiens(env);
		return json({
			rush: { id: r.id, projet_id: r.projet_id, nom_fichier: r.nom_fichier, taille: r.taille, statut: r.statut },
			dossier: dossierRush(r.projet_id, r.id),
			original: r.cle_original ? await lienSigne(secret, r.cle_original, 6 * 3600, url.origin) : null
		});
	}
	if ((p = /^\/rushes\/([a-z0-9]+)\/etat$/.exec(chemin)) && m === 'POST') {
		const r = await lireRush(env, p[1]);
		const c = (await req.json()) as { statut?: string; etape?: string; progression?: number; message?: string; metadonnees?: unknown };
		const champs: Partial<Rush> = {};
		if (c.statut && ['traitement', 'erreur'].includes(c.statut)) champs.statut = c.statut;
		if (c.etape) champs.etape = String(c.etape).slice(0, 40);
		if (typeof c.progression === 'number') champs.progression = Math.max(0, Math.min(1, c.progression));
		if (c.message !== undefined) champs.message_erreur = c.message ? String(c.message).slice(0, 300) : null;
		if (c.metadonnees) champs.metadonnees = JSON.stringify(c.metadonnees);
		await majRush(env, r.id, champs);
		return json({ ok: true });
	}
	if ((p = /^\/rushes\/([a-z0-9]+)\/fini$/.exec(chemin)) && m === 'POST') {
		const r = await lireRush(env, p[1]);
		const dossier = dossierRush(r.projet_id, r.id);
		const c = (await req.json()) as { metadonnees?: unknown; cles?: Record<string, string> };
		const cles = c.cles ?? {};
		for (const cle of Object.values(cles)) {
			if (!cleAutorisee(cle, dossier) || !(await env.FICHIERS.head(cle))) throw new ErreurHttp(400, `Fichier manquant : ${cle}`);
		}
		// L'original 4K n'est plus utile : la version de travail 1080p le remplace (stockage gratuit).
		if (r.cle_original) await env.FICHIERS.delete(r.cle_original);
		await majRush(env, r.id, {
			statut: 'pret',
			etape: 'pret',
			progression: 1,
			message_erreur: null,
			cle_original: null,
			cle_travail: cles.travail ?? null,
			cle_proxy: cles.proxy ?? null,
			cle_miniature: cles.miniature ?? null,
			cle_vignettes: cles.vignettes ?? null,
			metadonnees: c.metadonnees ? JSON.stringify(c.metadonnees) : r.metadonnees
		});
		return json({ ok: true });
	}

	// Envoi des fichiers produits (petits : en une fois ; gros : en morceaux)
	if (chemin === '/fichier' && m === 'PUT') {
		const cle = url.searchParams.get('cle') ?? '';
		const rush = await lireRush(env, url.searchParams.get('rush') ?? '');
		if (!cleAutorisee(cle, dossierRush(rush.projet_id, rush.id)) || !req.body) throw new ErreurHttp(400, 'Clé refusée.');
		await env.FICHIERS.put(cle, req.body, { httpMetadata: { contentType: req.headers.get('content-type') ?? undefined } });
		return json({ ok: true });
	}
	if (chemin === '/multipart' && m === 'POST') {
		const { cle, rush: rushId, type } = (await req.json()) as { cle: string; rush: string; type?: string };
		const rush = await lireRush(env, rushId);
		if (!cleAutorisee(cle, dossierRush(rush.projet_id, rush.id))) throw new ErreurHttp(400, 'Clé refusée.');
		const envoi = await env.FICHIERS.createMultipartUpload(cle, { httpMetadata: { contentType: type } });
		return json({ upload_id: envoi.uploadId });
	}
	if (chemin === '/multipart' && m === 'PUT') {
		const cle = url.searchParams.get('cle') ?? '';
		const uploadId = url.searchParams.get('upload') ?? '';
		const numero = Number(url.searchParams.get('n'));
		const rush = await lireRush(env, url.searchParams.get('rush') ?? '');
		if (!cleAutorisee(cle, dossierRush(rush.projet_id, rush.id)) || !req.body || !(numero >= 1)) throw new ErreurHttp(400, 'Morceau refusé.');
		const part = await env.FICHIERS.resumeMultipartUpload(cle, uploadId).uploadPart(numero, req.body);
		return json({ etag: part.etag });
	}
	if (chemin === '/multipart/fin' && m === 'POST') {
		const { cle, rush: rushId, upload_id, parts } = (await req.json()) as {
			cle: string;
			rush: string;
			upload_id: string;
			parts: { partNumber: number; etag: string }[];
		};
		const rush = await lireRush(env, rushId);
		if (!cleAutorisee(cle, dossierRush(rush.projet_id, rush.id))) throw new ErreurHttp(400, 'Clé refusée.');
		await env.FICHIERS.resumeMultipartUpload(cle, upload_id).complete(parts);
		return json({ ok: true });
	}
	const suite = await routesTraitementPhase2(req, env, url, chemin);
	if (suite) return suite;
	throw new ErreurHttp(404, 'Route inconnue.');
}

// ---------------------------------------------------------------- lecture des fichiers (liens signés)

async function servirMedia(req: Request, env: Env, url: URL): Promise<Response> {
	const cle = decodeURIComponent(url.pathname.slice('/media/'.length));
	const ok = await verifierSignature(await secretDesLiens(env), cle, url.searchParams.get('e'), url.searchParams.get('s'));
	if (!ok) return new Response('Lien expiré', { status: 403 });
	const objet = await env.FICHIERS.get(cle, { range: req.headers });
	if (!objet) return new Response('Introuvable', { status: 404 });
	const entetes = new Headers();
	objet.writeHttpMetadata(entetes);
	entetes.set('etag', objet.httpEtag);
	entetes.set('accept-ranges', 'bytes');
	entetes.set('cache-control', 'private, max-age=3600');
	const nom = url.searchParams.get('nom');
	if (nom) entetes.set('content-disposition', `attachment; filename="${nom.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100)}"`);
	const aRange = req.headers.has('range') && objet.range;
	if (aRange) {
		const { debut, fin } = contentRange(objet.range as { offset?: number; length?: number; suffix?: number }, objet.size);
		entetes.set('content-range', `bytes ${debut}-${fin}/${objet.size}`);
		entetes.set('content-length', String(fin - debut + 1));
		return new Response(req.method === 'HEAD' ? null : objet.body, { status: 206, headers: entetes });
	}
	entetes.set('content-length', String(objet.size));
	return new Response(req.method === 'HEAD' ? null : objet.body, { status: 200, headers: entetes });
}

// ---------------------------------------------------------------- point d'entrée

export default {
	async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(req.url);
		try {
			if (url.pathname.startsWith('/media/')) return await servirMedia(req, env, url);
			if (url.pathname === '/api/sante') return json({ ok: true });
			if (url.pathname.startsWith('/api/traitement/')) return await routesTraitement(req, env, url);
			if (url.pathname.startsWith('/api/')) return await routesApp(req, env, url, ctx);
			return env.ASSETS.fetch(req);
		} catch (e) {
			if (e instanceof ErreurHttp) return json({ erreur: e.message }, e.statut);
			console.log('erreur serveur', e instanceof Error ? e.stack : e);
			return json({ erreur: 'Petit souci côté serveur. Réessaie dans un instant.' }, 500);
		}
	}
} satisfies ExportedHandler<Env>;
