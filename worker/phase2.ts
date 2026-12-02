// Phase 2+ : montages (versions), générations par l'IA, exports, musiques, modèles de brief.
import { Montage, valider } from '../src/montage/schema';
import { ErreurHttp, json, lancerWorkflow, maj, secretDesLiens, type Env } from './commun';
import { dossierRush, lienSigne, maintenant, nouvelId } from './outils';

const MAX_DIRECT = 95 * 1024 * 1024;
const DUREE_LIEN = 12 * 3600;

interface LigneMontage {
	id: string;
	projet_id: string;
	numero: number;
	json: string;
	source: string;
	resume: string | null;
	brief: string | null;
	alternatives: string | null;
	cree_le: string;
	maj_le: string;
}

interface LigneExport {
	id: string;
	projet_id: string;
	montage_id: string;
	statut: string;
	etape: string | null;
	progression: number;
	message: string | null;
	qualite: string;
	fps: number;
	langue: string | null;
	cle_resultat: string | null;
	taille: number | null;
	montage_json: string | null;
	options?: string | null;
	cree_le: string;
	maj_le: string;
}

const parse = <T>(s: string | null | undefined, defaut: T): T => {
	if (!s) return defaut;
	try {
		return JSON.parse(s) as T;
	} catch {
		return defaut;
	}
};

async function un<T>(env: Env, sql: string, ...params: unknown[]): Promise<T | null> {
	return env.DB.prepare(sql).bind(...params).first<T>();
}
async function tous<T>(env: Env, sql: string, ...params: unknown[]): Promise<T[]> {
	return (await env.DB.prepare(sql).bind(...params).all<T>()).results;
}

async function exigerProjet(env: Env, id: string) {
	const p = await un<{ id: string; nom: string; brief: string | null }>(env, 'select id, nom, brief from projets where id = ?', id);
	if (!p) throw new ErreurHttp(404, "Ce projet n'existe plus.");
	return p;
}

function montagePublic(m: LigneMontage, complet: boolean) {
	return {
		id: m.id,
		numero: m.numero,
		source: m.source,
		resume: m.resume,
		cree_le: m.cree_le,
		maj_le: m.maj_le,
		...(complet ? { montage: parse(m.json, null), brief: parse(m.brief, null), alternatives: parse(m.alternatives, []) } : {})
	};
}

async function nouvelleVersion(env: Env, projetId: string, montage: Montage, source: string, resume: string | null, brief: unknown, alternatives: unknown) {
	const dernier = await un<{ n: number }>(env, 'select coalesce(max(numero), 0) as n from montages where projet_id = ?', projetId);
	const id = nouvelId();
	const t = maintenant();
	await env.DB.prepare(
		'insert into montages (id, projet_id, numero, json, source, resume, brief, alternatives, cree_le, maj_le) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
	)
		.bind(id, projetId, (dernier?.n ?? 0) + 1, JSON.stringify(montage), source, resume, brief ? JSON.stringify(brief) : null, alternatives ? JSON.stringify(alternatives) : null, t, t)
		.run();
	// On garde les 40 dernières versions.
	await env.DB.prepare(
		'delete from montages where projet_id = ? and id not in (select id from montages where projet_id = ? order by numero desc limit 40)'
	)
		.bind(projetId, projetId)
		.run();
	await env.DB.prepare('update projets set maj_le = ? where id = ?').bind(t, projetId).run();
	return id;
}

async function supprimerPrefixe(env: Env, prefixe: string) {
	let curseur: string | undefined;
	do {
		const l = await env.FICHIERS.list({ prefix: prefixe, cursor: curseur, limit: 1000 });
		if (l.objects.length) await env.FICHIERS.delete(l.objects.map((o) => o.key));
		curseur = l.truncated ? l.cursor : undefined;
	} while (curseur);
}

function nomFichierExport(titre: string, qualite: string): string {
	const base = titre
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/[^a-zA-Z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 60);
	return `${base || 'montage'}-${qualite}.mp4`;
}

async function exportPublic(env: Env, e: LigneExport, origine = '') {
	let url: string | null = null;
	if (e.statut === 'fini' && e.cle_resultat) {
		const titre = parse<{ titre?: string }>(e.montage_json, {}).titre ?? 'montage';
		url = `${await lienSigne(await secretDesLiens(env), e.cle_resultat, DUREE_LIEN, origine)}&nom=${encodeURIComponent(nomFichierExport(titre, e.qualite))}`;
	}
	return {
		id: e.id,
		projet_id: e.projet_id,
		montage_id: e.montage_id,
		statut: e.statut,
		etape: e.etape,
		progression: e.progression,
		message: e.message,
		qualite: e.qualite,
		fps: e.fps,
		langue: e.langue,
		taille: e.taille,
		url,
		cree_le: e.cree_le,
		maj_le: e.maj_le
	};
}

/** Envoi d'un fichier en une fois ou en morceaux, sous une clé imposée. */
async function envoiFichier(req: Request, env: Env, url: URL, cle: string, suite: string, type: string): Promise<Response | null> {
	const m = req.method;
	if (!suite && m === 'PUT') {
		const longueur = Number(req.headers.get('content-length'));
		if (!req.body || !(longueur > 0) || longueur > MAX_DIRECT) throw new ErreurHttp(400, 'Fichier trop gros pour un envoi direct.');
		await env.FICHIERS.put(cle, req.body, { httpMetadata: { contentType: type } });
		return json({ ok: true });
	}
	if (suite === '/debut' && m === 'POST') {
		const envoi = await env.FICHIERS.createMultipartUpload(cle, { httpMetadata: { contentType: type } });
		return json({ upload_id: envoi.uploadId });
	}
	const p = /^\/parts\/(\d+)$/.exec(suite);
	if (p && m === 'PUT') {
		const longueur = Number(req.headers.get('content-length'));
		if (!req.body || !(longueur > 0) || longueur > MAX_DIRECT) throw new ErreurHttp(400, 'Morceau refusé.');
		const part = await env.FICHIERS.resumeMultipartUpload(cle, url.searchParams.get('upload') ?? '').uploadPart(Number(p[1]), req.body);
		return json({ etag: part.etag });
	}
	if (suite === '/fin' && m === 'POST') {
		const { upload_id, parts } = (await req.json()) as { upload_id: string; parts: { partNumber: number; etag: string }[] };
		await env.FICHIERS.resumeMultipartUpload(cle, upload_id).complete(parts);
		return json({ ok: true });
	}
	return null;
}

// ================================================================== routes de l'app

export async function routesAppPhase2(req: Request, env: Env, url: URL, chemin: string, ctx: ExecutionContext): Promise<Response | null> {
	const m = req.method;
	let p: RegExpExecArray | null;

	// ---- Montages
	if ((p = /^\/projets\/([a-z0-9]+)\/montages$/.exec(chemin))) {
		const projet = await exigerProjet(env, p[1]);
		if (m === 'GET') {
			const versions = await tous<LigneMontage>(env, 'select * from montages where projet_id = ? order by numero desc', projet.id);
			const generation = await un<Record<string, unknown>>(env, "select * from generations where projet_id = ? order by cree_le desc limit 1", projet.id);
			return json({
				versions: versions.map((v) => montagePublic(v, false)),
				courant: versions[0] ? montagePublic(versions[0], true) : null,
				brief: parse(projet.brief, null),
				generation
			});
		}
		if (m === 'POST') {
			const c = (await req.json()) as { montage: unknown; source?: string; resume?: string };
			const v = valider(c.montage);
			if (!v.ok) throw new ErreurHttp(400, `Montage invalide : ${v.erreurs[0]}`);
			const id = await nouvelleVersion(env, projet.id, v.montage, ['manuel', 'restauration', 'chat', 'auto', 'ia'].includes(c.source ?? '') ? c.source! : 'manuel', c.resume ?? null, null, null);
			return json({ id }, 201);
		}
	}
	if ((p = /^\/montages\/([a-z0-9]+)$/.exec(chemin))) {
		const ligne = await un<LigneMontage>(env, 'select * from montages where id = ?', p[1]);
		if (!ligne) throw new ErreurHttp(404, "Cette version n'existe plus.");
		if (m === 'GET') return json(montagePublic(ligne, true));
		if (m === 'PUT') {
			// Sauvegarde automatique : l'app a déjà validé le montage ; ici on reste léger
			// (l'offre gratuite de Cloudflare limite le calcul à quelques millisecondes).
			const texte = await req.text();
			if (texte.length > 1_800_000) throw new ErreurHttp(400, 'Montage trop gros.');
			const c = JSON.parse(texte) as { montage?: { clips?: unknown } };
			if (!c.montage || !Array.isArray(c.montage.clips)) throw new ErreurHttp(400, 'Montage invalide.');
			await env.DB.prepare('update montages set json = ?, maj_le = ? where id = ?').bind(JSON.stringify(c.montage), maintenant(), ligne.id).run();
			return json({ ok: true, maj_le: maintenant() });
		}
	}

	// ---- Générations (IA)
	if ((p = /^\/projets\/([a-z0-9]+)\/generations$/.exec(chemin)) && m === 'POST') {
		const projet = await exigerProjet(env, p[1]);
		const c = (await req.json()) as { type?: string; brief?: unknown; demande?: string; montage_id?: string; langues?: string[] };
		const type = ['montage', 'chat', 'traduction', 'analyse'].includes(c.type ?? '') ? c.type! : 'montage';
		const enCours = await un<{ id: string }>(env, "select id from generations where projet_id = ? and statut in ('attente','en_cours') and maj_le > ?", projet.id, new Date(Date.now() - 45 * 60 * 1000).toISOString());
		if (enCours) throw new ErreurHttp(409, 'Un travail de l’IA est déjà en cours pour ce projet. Attends qu’il se termine.');
		const prets = await un<{ n: number }>(env, "select count(*) as n from rushes where projet_id = ? and statut = 'pret'", projet.id);
		if (!prets?.n) throw new ErreurHttp(400, 'Ajoute au moins une vidéo prête avant de générer un montage.');
		if (type === 'montage' && c.brief) await env.DB.prepare('update projets set brief = ? where id = ?').bind(JSON.stringify(c.brief), projet.id).run();
		const id = nouvelId();
		const t = maintenant();
		const demande = JSON.stringify({ brief: c.brief ?? null, demande: (c.demande ?? '').slice(0, 2000), montage_id: c.montage_id ?? null, langues: c.langues ?? [] });
		await env.DB.prepare('insert into generations (id, projet_id, type, statut, etape, demande, cree_le, maj_le) values (?, ?, ?, ?, ?, ?, ?, ?)')
			.bind(id, projet.id, type, 'attente', 'file', demande, t, t)
			.run();
		const r = await lancerWorkflow(env, 'montage.yml', { generation_id: id, api: url.origin });
		if (!r.ok) await maj(env, 'generations', id, { statut: 'erreur', message: r.message });
		return json({ generation: await un(env, 'select * from generations where id = ?', id) }, 201);
	}
	if ((p = /^\/generations\/([a-z0-9]+)$/.exec(chemin)) && m === 'GET') {
		const g = await un(env, 'select * from generations where id = ?', p[1]);
		if (!g) throw new ErreurHttp(404, 'Introuvable.');
		return json({ generation: g });
	}

	// ---- Exports
	if ((p = /^\/projets\/([a-z0-9]+)\/exports$/.exec(chemin))) {
		const projet = await exigerProjet(env, p[1]);
		if (m === 'GET') {
			const l = await tous<LigneExport>(env, 'select * from exports where projet_id = ? order by cree_le desc limit 20', projet.id);
			return json({ exports: await Promise.all(l.map((e) => exportPublic(env, e, url.origin))) });
		}
		if (m === 'POST') {
			const c = (await req.json()) as { montage_id: string; qualite?: string; fps?: number; langue?: string; debruitage?: boolean };
			const ligne = await un<LigneMontage>(env, 'select * from montages where id = ? and projet_id = ?', c.montage_id, projet.id);
			if (!ligne) throw new ErreurHttp(404, "Cette version du montage n'existe plus.");
			const montage = Montage.parse(JSON.parse(ligne.json));
			if (!montage.clips.length) throw new ErreurHttp(400, 'Le montage est vide.');
			const qualite = ['720p', '1080p', '4k'].includes(c.qualite ?? '') ? c.qualite! : '1080p';
			const fps = [24, 25, 30, 60].includes(Number(c.fps)) ? Number(c.fps) : montage.fps;
			const id = nouvelId();
			const t = maintenant();
			await env.DB.prepare(
				'insert into exports (id, projet_id, montage_id, statut, etape, qualite, fps, langue, montage_json, options, cree_le, maj_le) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
			)
				.bind(id, projet.id, ligne.id, 'segments', 'segments', qualite, fps, c.langue ?? null, JSON.stringify({ ...montage, fps }), JSON.stringify({ debruitage: Boolean(c.debruitage) }), t, t)
				.run();
			// Les passages à fournir par l'appareil : plans tirés de vidéos restées sur l'appareil.
			const rushes = await tous<{ id: string; nom_fichier: string; taille: number; source: string; cle_travail: string | null; cle_original: string | null }>(
				env,
				'select id, nom_fichier, taille, source, cle_travail, cle_original from rushes where projet_id = ?',
				projet.id
			);
			const parId = new Map(rushes.map((r) => [r.id, r]));
			const plans = [...montage.clips, ...montage.superpositions];
			const manquants = plans.filter((x) => !parId.has(x.rush_id));
			if (manquants.length) throw new ErreurHttp(400, 'Le montage utilise une vidéo qui a été retirée du projet. Retire ce plan ou ajoute la vidéo.');
			const segments = plans
				// Vidéo restée sur l'appareil ET pas encore envoyée en pleine qualité : l'appareil fournit le passage.
				.filter((x) => parId.get(x.rush_id)!.source === 'local' && !parId.get(x.rush_id)!.cle_original)
				.map((x) => ({ plan_id: x.id, rush_id: x.rush_id, entree: x.entree, sortie: x.sortie, nom_fichier: parId.get(x.rush_id)!.nom_fichier, taille: parId.get(x.rush_id)!.taille }));
			if (!segments.length) {
				await maj(env, 'exports', id, { statut: 'attente', etape: 'file' });
				const r = await lancerWorkflow(env, 'export.yml', { export_id: id, api: url.origin });
				if (!r.ok) await maj(env, 'exports', id, { statut: 'erreur', message: r.message });
			}
			const e = await un<LigneExport>(env, 'select * from exports where id = ?', id);
			return json({ export: await exportPublic(env, e!, url.origin), segments }, 201);
		}
	}
	if ((p = /^\/exports\/([a-z0-9]+)\/segments\/([a-z0-9]+)(\/debut|\/fin|\/parts\/\d+)?$/.exec(chemin))) {
		const e = await un<LigneExport>(env, 'select * from exports where id = ?', p[1]);
		if (!e || e.statut !== 'segments') throw new ErreurHttp(409, 'Cet export ne reçoit plus de passages.');
		const r = await envoiFichier(req, env, url, `exports/${e.id}/seg_${p[2]}.mp4`, p[3] ?? '', 'video/mp4');
		if (r) return r;
	}
	if ((p = /^\/exports\/([a-z0-9]+)\/lancer$/.exec(chemin)) && m === 'POST') {
		const e = await un<LigneExport>(env, 'select * from exports where id = ?', p[1]);
		if (!e) throw new ErreurHttp(404, 'Export introuvable.');
		await maj(env, 'exports', e.id, { statut: 'attente', etape: 'file', progression: 0, message: null });
		const r = await lancerWorkflow(env, 'export.yml', { export_id: e.id, api: url.origin });
		if (!r.ok) await maj(env, 'exports', e.id, { statut: 'erreur', message: r.message });
		const e2 = await un<LigneExport>(env, 'select * from exports where id = ?', e.id);
		return json({ export: await exportPublic(env, e2!, url.origin) });
	}
	if ((p = /^\/exports\/([a-z0-9]+)$/.exec(chemin))) {
		const e = await un<LigneExport>(env, 'select * from exports where id = ?', p[1]);
		if (!e) throw new ErreurHttp(404, 'Export introuvable.');
		if (m === 'GET') return json({ export: await exportPublic(env, e, url.origin) });
		if (m === 'DELETE') {
			await supprimerPrefixe(env, `exports/${e.id}/`);
			await env.DB.prepare('delete from exports where id = ?').bind(e.id).run();
			return json({ ok: true });
		}
	}

	// ---- Rushes : tout retirer après l'export
	if ((p = /^\/projets\/([a-z0-9]+)\/rushes$/.exec(chemin)) && m === 'DELETE') {
		const projet = await exigerProjet(env, p[1]);
		const rushes = await tous<{ id: string; statut: string; upload_id: string | null; cle_original: string | null }>(
			env,
			'select id, statut, upload_id, cle_original from rushes where projet_id = ?',
			projet.id
		);
		for (const r of rushes) {
			if (r.statut === 'envoi' && r.upload_id && r.cle_original) {
				try {
					await env.FICHIERS.resumeMultipartUpload(r.cle_original, r.upload_id).abort();
				} catch {
					/* rien */
				}
			}
		}
		ctx.waitUntil(supprimerPrefixe(env, `projets/${projet.id}/rushes/`));
		await env.DB.batch([
			env.DB.prepare('delete from parts where rush_id in (select id from rushes where projet_id = ?)').bind(projet.id),
			env.DB.prepare('delete from rushes where projet_id = ?').bind(projet.id)
		]);
		return json({ ok: true, retires: rushes.length });
	}

	// ---- Musiques
	if (chemin === '/musiques' && m === 'GET') {
		const l = await tous<Record<string, unknown>>(env, 'select * from musiques order by cree_le desc');
		const secret = await secretDesLiens(env);
		return json({
			musiques: await Promise.all(
				l.map(async (x) => ({
					...x,
					ambiances: parse(String(x.ambiances), []),
					beats: undefined,
					nb_beats: parse<number[]>(String(x.beats), []).length,
					url: await lienSigne(secret, String(x.cle), DUREE_LIEN)
				}))
			)
		});
	}
	if (chemin === '/musiques' && m === 'POST') {
		const c = (await req.json()) as { nom?: string; taille?: number; type?: string; duree?: number; bpm?: number; energie?: number; ambiances?: string[]; beats?: number[] };
		const nom = (c.nom ?? '').trim().slice(0, 120);
		if (!nom || !(Number(c.taille) > 0)) throw new ErreurHttp(400, 'Morceau illisible.');
		if (Number(c.taille) > MAX_DIRECT) throw new ErreurHttp(400, 'Ce morceau est trop lourd (95 Mo maximum).');
		const id = nouvelId();
		const ext = /\.(mp3|m4a|aac|wav|ogg|flac)$/i.exec(nom)?.[1]?.toLowerCase() ?? 'mp3';
		await env.DB.prepare(
			'insert into musiques (id, nom, cle, type_mime, taille, duree, bpm, energie, ambiances, beats, cree_le) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
		)
			.bind(
				id,
				nom.replace(/\.[a-z0-9]{2,4}$/i, ''),
				`musiques/${id}.${ext}`,
				c.type ?? null,
				Number(c.taille),
				c.duree ?? null,
				c.bpm ?? null,
				c.energie ?? null,
				JSON.stringify((c.ambiances ?? []).slice(0, 8)),
				JSON.stringify((c.beats ?? []).slice(0, 5000).map((b) => Math.round(b * 1000) / 1000)),
				maintenant()
			)
			.run();
		return json({ id }, 201);
	}
	if ((p = /^\/musiques\/([a-z0-9]+)(\/fichier)?$/.exec(chemin))) {
		const mu = await un<{ id: string; cle: string; type_mime: string | null }>(env, 'select id, cle, type_mime from musiques where id = ?', p[1]);
		if (!mu) throw new ErreurHttp(404, 'Morceau introuvable.');
		if (p[2] && m === 'PUT') {
			const longueur = Number(req.headers.get('content-length'));
			if (!req.body || !(longueur > 0) || longueur > MAX_DIRECT) throw new ErreurHttp(400, 'Fichier refusé.');
			await env.FICHIERS.put(mu.cle, req.body, { httpMetadata: { contentType: mu.type_mime ?? 'audio/mpeg' } });
			return json({ ok: true });
		}
		if (!p[2] && m === 'PATCH') {
			const c = (await req.json()) as { nom?: string; ambiances?: string[] };
			if (c.nom) await env.DB.prepare('update musiques set nom = ? where id = ?').bind(c.nom.slice(0, 120), mu.id).run();
			if (c.ambiances) await env.DB.prepare('update musiques set ambiances = ? where id = ?').bind(JSON.stringify(c.ambiances.slice(0, 8)), mu.id).run();
			return json({ ok: true });
		}
		if (!p[2] && m === 'DELETE') {
			await env.FICHIERS.delete(mu.cle);
			await env.DB.prepare('delete from musiques where id = ?').bind(mu.id).run();
			return json({ ok: true });
		}
		if (!p[2] && m === 'GET') {
			const x = await un<Record<string, unknown>>(env, 'select * from musiques where id = ?', mu.id);
			return json({ musique: { ...x, ambiances: parse(String(x!.ambiances), []), beats: parse(String(x!.beats), []) } });
		}
	}

	// ---- Logos et images
	if (chemin === '/images' && m === 'GET') {
		const l = await tous<Record<string, unknown>>(env, 'select * from images order by cree_le desc');
		const secret = await secretDesLiens(env);
		return json({ images: await Promise.all(l.map(async (x) => ({ ...x, url: await lienSigne(secret, String(x.cle), DUREE_LIEN) }))) });
	}
	if (chemin === '/images' && m === 'POST') {
		const c = (await req.json()) as { nom?: string; taille?: number; type?: string };
		const nom = (c.nom ?? '').trim().slice(0, 120);
		const ext = /\.(png|jpe?g|webp|svg)$/i.exec(nom)?.[1]?.toLowerCase().replace('jpeg', 'jpg');
		if (!nom || !ext || !(Number(c.taille) > 0)) throw new ErreurHttp(400, 'Choisis une image PNG, JPG, WEBP ou SVG.');
		if (Number(c.taille) > 15 * 1024 * 1024) throw new ErreurHttp(400, 'Cette image est trop lourde (15 Mo maximum).');
		const id = nouvelId();
		const types: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };
		await env.DB.prepare('insert into images (id, nom, cle, type_mime, taille, cree_le) values (?, ?, ?, ?, ?, ?)')
			.bind(id, nom.replace(/\.[a-z0-9]{2,4}$/i, ''), `images/${id}.${ext}`, types[ext], Number(c.taille), maintenant())
			.run();
		return json({ id }, 201);
	}
	if ((p = /^\/images\/([a-z0-9]+)(\/fichier)?$/.exec(chemin))) {
		const im = await un<{ id: string; cle: string; type_mime: string | null }>(env, 'select id, cle, type_mime from images where id = ?', p[1]);
		if (!im) throw new ErreurHttp(404, 'Image introuvable.');
		if (p[2] && m === 'PUT') {
			const longueur = Number(req.headers.get('content-length'));
			if (!req.body || !(longueur > 0) || longueur > 15 * 1024 * 1024) throw new ErreurHttp(400, 'Fichier refusé.');
			await env.FICHIERS.put(im.cle, req.body, { httpMetadata: { contentType: im.type_mime ?? 'image/png' } });
			return json({ ok: true });
		}
		if (!p[2] && m === 'PATCH') {
			const c = (await req.json()) as { nom?: string };
			if (c.nom) await env.DB.prepare('update images set nom = ? where id = ?').bind(c.nom.slice(0, 120), im.id).run();
			return json({ ok: true });
		}
		if (!p[2] && m === 'DELETE') {
			await env.FICHIERS.delete(im.cle);
			await env.DB.prepare('delete from images where id = ?').bind(im.id).run();
			return json({ ok: true });
		}
	}

	// ---- Voix off (enregistrées dans l'app)
	if ((p = /^\/projets\/([a-z0-9]+)\/sons$/.exec(chemin))) {
		const projet = await exigerProjet(env, p[1]);
		if (m === 'GET') {
			const l = await tous<{ id: string; nom: string; cle: string; duree: number | null }>(env, 'select id, nom, cle, duree from sons where projet_id = ? order by cree_le', projet.id);
			const secret = await secretDesLiens(env);
			return json({ sons: await Promise.all(l.map(async (x) => ({ id: x.id, nom: x.nom, duree: x.duree, url: await lienSigne(secret, x.cle, DUREE_LIEN) }))) });
		}
		if (m === 'POST') {
			const c = (await req.json()) as { nom?: string; taille?: number; type?: string; duree?: number };
			if (!(Number(c.taille) > 0) || Number(c.taille) > MAX_DIRECT) throw new ErreurHttp(400, 'Enregistrement trop long.');
			const id = nouvelId();
			const ext = /mp4|m4a|aac/.test(c.type ?? '') ? 'm4a' : /ogg/.test(c.type ?? '') ? 'ogg' : 'webm';
			await env.DB.prepare('insert into sons (id, projet_id, nom, cle, type_mime, taille, duree, cree_le) values (?, ?, ?, ?, ?, ?, ?, ?)')
				.bind(id, projet.id, (c.nom ?? 'Voix off').slice(0, 80), `voix/${projet.id}/${id}.${ext}`, c.type ?? null, Number(c.taille), c.duree ?? null, maintenant())
				.run();
			return json({ id }, 201);
		}
	}
	if ((p = /^\/sons\/([a-z0-9]+)(\/fichier)?$/.exec(chemin))) {
		const so = await un<{ id: string; cle: string; type_mime: string | null }>(env, 'select id, cle, type_mime from sons where id = ?', p[1]);
		if (!so) throw new ErreurHttp(404, 'Enregistrement introuvable.');
		if (p[2] && m === 'PUT') {
			const longueur = Number(req.headers.get('content-length'));
			if (!req.body || !(longueur > 0) || longueur > MAX_DIRECT) throw new ErreurHttp(400, 'Fichier refusé.');
			await env.FICHIERS.put(so.cle, req.body, { httpMetadata: { contentType: so.type_mime ?? 'audio/mp4' } });
			return json({ ok: true });
		}
		if (!p[2] && m === 'DELETE') {
			await env.FICHIERS.delete(so.cle);
			await env.DB.prepare('delete from sons where id = ?').bind(so.id).run();
			return json({ ok: true });
		}
	}

	// ---- Modèles de brief personnels
	if (chemin === '/modeles' && m === 'GET') {
		const l = await tous<{ id: string; nom: string; brief: string }>(env, 'select * from modeles_brief order by cree_le');
		return json({ modeles: l.map((x) => ({ id: x.id, nom: x.nom, brief: parse(x.brief, {}), perso: true })) });
	}
	if (chemin === '/modeles' && m === 'POST') {
		const c = (await req.json()) as { nom?: string; brief?: unknown };
		const nom = (c.nom ?? '').trim().slice(0, 60);
		if (!nom || !c.brief) throw new ErreurHttp(400, 'Donne un nom au modèle.');
		const id = nouvelId();
		await env.DB.prepare('insert into modeles_brief (id, nom, brief, cree_le) values (?, ?, ?, ?)').bind(id, nom, JSON.stringify(c.brief), maintenant()).run();
		return json({ id }, 201);
	}
	if ((p = /^\/modeles\/([a-z0-9]+)$/.exec(chemin)) && m === 'DELETE') {
		await env.DB.prepare('delete from modeles_brief where id = ?').bind(p[1]).run();
		return json({ ok: true });
	}

	return null;
}

// ================================================================== routes du travail sur GitHub

export async function routesTraitementPhase2(req: Request, env: Env, url: URL, chemin: string): Promise<Response | null> {
	const m = req.method;
	let p: RegExpExecArray | null;
	const secret = () => secretDesLiens(env);

	// ---- Habillage automatique : logos, captures de sites et d'apps fabriqués par le travail de montage
	if (chemin === '/images' && m === 'GET') {
		const l = await tous<{ id: string; nom: string; type_mime: string | null }>(env, 'select id, nom, type_mime from images');
		return json({ images: l });
	}
	if (chemin === '/images' && m === 'POST') {
		const c = (await req.json()) as { nom?: string; taille?: number; type?: string };
		const types: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'video/mp4': 'mp4' };
		const ext = types[c.type ?? ''];
		const nom = (c.nom ?? '').trim().slice(0, 120);
		if (!nom || !ext || !(Number(c.taille) > 0) || Number(c.taille) > 40 * 1024 * 1024) throw new ErreurHttp(400, 'Élément refusé.');
		const id = nouvelId();
		await env.DB.prepare('insert into images (id, nom, cle, type_mime, taille, cree_le) values (?, ?, ?, ?, ?, ?)').bind(id, nom, `images/${id}.${ext}`, c.type, Number(c.taille), maintenant()).run();
		return json({ id }, 201);
	}
	if ((p = /^\/images\/([a-z0-9]+)\/fichier$/.exec(chemin)) && m === 'PUT') {
		const im = await un<{ cle: string; type_mime: string | null }>(env, 'select cle, type_mime from images where id = ?', p[1]);
		if (!im) throw new ErreurHttp(404, 'Élément introuvable.');
		const longueur = Number(req.headers.get('content-length'));
		if (!req.body || !(longueur > 0) || longueur > 40 * 1024 * 1024) throw new ErreurHttp(400, 'Fichier refusé.');
		await env.FICHIERS.put(im.cle, req.body, { httpMetadata: { contentType: im.type_mime ?? 'image/png' } });
		return json({ ok: true });
	}

	// ---- Musiques ajoutées par le travail « musiques.yml » (téléchargées par GitHub, libres de droits)
	if (chemin === '/musiques' && m === 'GET') {
		const l = await tous<{ id: string; nom: string }>(env, 'select id, nom from musiques');
		return json({ noms: l.map((x) => x.nom), musiques: l });
	}
	if (chemin === '/musiques' && m === 'POST') {
		const c = (await req.json()) as { nom?: string; taille?: number; duree?: number; energie?: number; ambiances?: string[] };
		const nom = (c.nom ?? '').trim().slice(0, 120);
		if (!nom || !(Number(c.taille) > 0) || Number(c.taille) > MAX_DIRECT) throw new ErreurHttp(400, 'Morceau refusé.');
		const id = nouvelId();
		await env.DB.prepare('insert into musiques (id, nom, cle, type_mime, taille, duree, bpm, energie, ambiances, beats, cree_le) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
			.bind(id, nom, `musiques/${id}.mp3`, 'audio/mpeg', Number(c.taille), c.duree ?? null, null, c.energie ?? null, JSON.stringify((c.ambiances ?? []).slice(0, 8)), '[]', maintenant())
			.run();
		return json({ id }, 201);
	}
	// Correction des morceaux ajoutés par ce travail (nom provisoire = numéro) : renommer ou retirer.
	if ((p = /^\/musiques\/([a-z0-9]+)$/.exec(chemin)) && (m === 'PATCH' || m === 'DELETE')) {
		const mu = await un<{ id: string; nom: string; cle: string }>(env, 'select id, nom, cle from musiques where id = ?', p[1]);
		if (!mu) throw new ErreurHttp(404, 'Morceau introuvable.');
		if (!/^\d+$/.test(mu.nom)) throw new ErreurHttp(403, 'Seuls les morceaux au nom provisoire peuvent être corrigés ici.');
		if (m === 'DELETE') {
			await env.FICHIERS.delete(mu.cle);
			await env.DB.prepare('delete from musiques where id = ?').bind(mu.id).run();
			return json({ ok: true });
		}
		const c = (await req.json()) as { nom?: string; ambiances?: string[] };
		await env.DB.prepare('update musiques set nom = ?, ambiances = ? where id = ?').bind(String(c.nom ?? mu.nom).slice(0, 120), JSON.stringify((c.ambiances ?? []).slice(0, 8)), mu.id).run();
		return json({ ok: true });
	}
	if ((p = /^\/musiques\/([a-z0-9]+)\/fichier$/.exec(chemin)) && m === 'PUT') {
		const mu = await un<{ cle: string }>(env, 'select cle from musiques where id = ?', p[1]);
		if (!mu) throw new ErreurHttp(404, 'Morceau introuvable.');
		const longueur = Number(req.headers.get('content-length'));
		if (!req.body || !(longueur > 0) || longueur > MAX_DIRECT) throw new ErreurHttp(400, 'Fichier refusé.');
		await env.FICHIERS.put(mu.cle, req.body, { httpMetadata: { contentType: 'audio/mpeg' } });
		return json({ ok: true });
	}

	if ((p = /^\/generations\/([a-z0-9]+)$/.exec(chemin)) && m === 'GET') {
		const g = await un<Record<string, unknown> & { projet_id: string; demande: string }>(env, 'select * from generations where id = ?', p[1]);
		if (!g) throw new ErreurHttp(404, 'Introuvable.');
		const projet = await exigerProjet(env, g.projet_id);
		const rushes = await tous<Record<string, unknown> & { id: string; cle_proxy: string | null; cle_travail: string | null; cle_analyse: string | null }>(
			env,
			"select * from rushes where projet_id = ? and statut = 'pret' order by cree_le",
			projet.id
		);
		const s = await secret();
		const musiques = await tous<Record<string, unknown> & { cle: string }>(env, 'select * from musiques order by cree_le');
		const images = await tous<{ id: string; nom: string; type_mime: string | null }>(env, 'select id, nom, type_mime from images order by cree_le');
		const courant = await un<LigneMontage>(env, 'select * from montages where projet_id = ? order by numero desc limit 1', projet.id);
		const demande = parse<{ montage_id?: string | null }>(g.demande, {});
		const vise = demande.montage_id ? await un<LigneMontage>(env, 'select * from montages where id = ?', demande.montage_id) : null;
		return json({
			generation: g,
			projet: { id: projet.id, nom: projet.nom },
			demande: parse(g.demande, {}),
			rushes: await Promise.all(
				rushes.map(async (r) => {
					const meta = parse<{ fichiers?: string[] } | null>(String(r.metadonnees ?? ''), null);
					const dossier = dossierRush(r.projet_id as string, r.id);
					const fichiers = meta?.fichiers ?? [];
					return {
						id: r.id,
						nom: r.nom_fichier,
						source: r.source,
						metadonnees: meta,
						tri: r.tri ?? null,
						proxy: r.cle_proxy ? await lienSigne(s, r.cle_proxy, 6 * 3600, url.origin) : null,
						travail: r.cle_travail ? await lienSigne(s, r.cle_travail, 6 * 3600, url.origin) : null,
						analyse: r.cle_analyse ? await lienSigne(s, r.cle_analyse, 6 * 3600, url.origin) : null,
						audio: fichiers.includes('audio.m4a') ? await lienSigne(s, `${dossier}audio.m4a`, 6 * 3600, url.origin) : null,
						planches: await Promise.all(
							fichiers
								.filter((f) => /^planche\d+\.jpg$/.test(f))
								.sort((a, b) => Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, '')))
								.map((f) => lienSigne(s, `${dossier}${f}`, 6 * 3600, url.origin))
						)
					};
				})
			),
			musiques: musiques.map((x) => ({ id: x.id, nom: x.nom, duree: x.duree, bpm: x.bpm, energie: x.energie, ambiances: parse(String(x.ambiances), []), beats: parse(String(x.beats), []) })),
			images,
			montage: vise ? parse(vise.json, null) : courant ? parse(courant.json, null) : null,
			montage_id: vise?.id ?? courant?.id ?? null
		});
	}
	if ((p = /^\/generations\/([a-z0-9]+)\/etat$/.exec(chemin)) && m === 'POST') {
		const c = (await req.json()) as { statut?: string; etape?: string; progression?: number; message?: string };
		const champs: Record<string, unknown> = {};
		if (c.statut && ['en_cours', 'erreur', 'fini'].includes(c.statut)) champs.statut = c.statut;
		if (c.etape) champs.etape = String(c.etape).slice(0, 60);
		if (typeof c.progression === 'number') champs.progression = Math.max(0, Math.min(1, c.progression));
		if (c.message !== undefined) champs.message = c.message ? String(c.message).slice(0, 500) : null;
		await maj(env, 'generations', p[1], champs);
		return json({ ok: true });
	}
	if ((p = /^\/generations\/([a-z0-9]+)\/resultat$/.exec(chemin)) && m === 'POST') {
		const g = await un<{ id: string; projet_id: string; type: string; demande: string }>(env, 'select * from generations where id = ?', p[1]);
		if (!g) throw new ErreurHttp(404, 'Introuvable.');
		const c = (await req.json()) as { montage: unknown; resume?: string; alternatives?: unknown; source?: string };
		const v = valider(c.montage);
		if (!v.ok) throw new ErreurHttp(400, `Montage invalide : ${v.erreurs.join(' ; ')}`);
		const brief = parse<{ brief?: unknown }>(g.demande, {}).brief ?? null;
		const id = await nouvelleVersion(env, g.projet_id, v.montage, c.source ?? (g.type === 'montage' ? 'ia' : g.type), c.resume ?? null, brief, c.alternatives ?? null);
		await maj(env, 'generations', g.id, { statut: 'fini', etape: 'fini', progression: 1, montage_id: id, message: (c.resume ?? '').slice(0, 500) });
		return json({ id });
	}
	if ((p = /^\/rushes\/([a-z0-9]+)\/analyse$/.exec(chemin)) && m === 'PUT') {
		const r = await un<{ id: string; projet_id: string }>(env, 'select id, projet_id from rushes where id = ?', p[1]);
		if (!r) throw new ErreurHttp(404, 'Rush introuvable.');
		const texte = await req.text();
		if (texte.length > 8_000_000) throw new ErreurHttp(400, 'Analyse trop grosse.');
		const analyse = JSON.parse(texte) as { fiche?: Record<string, unknown> | null };
		const cle = `${dossierRush(r.projet_id, r.id)}analyse.json`;
		await env.FICHIERS.put(cle, texte, { httpMetadata: { contentType: 'application/json' } });
		// La fiche (petite) est gardée en base pour l'écran « Tri des vidéos ».
		const f = analyse.fiche;
		const fiche = f ? JSON.stringify({ type: f.type, qui_parle: String(f.qui_parle ?? '').slice(0, 120), resume: String(f.resume ?? '').slice(0, 300), raison: String(f.raison ?? '').slice(0, 300), note: f.note, source: f.source, scene: String(f.scene ?? '').slice(0, 40), choisie: f.choisie ?? null, probleme: String(f.probleme ?? '').slice(0, 200) }) : null;
		await env.DB.prepare('update rushes set cle_analyse = ?, analyse_le = ?, fiche = ?, maj_le = ? where id = ?').bind(cle, maintenant(), fiche, maintenant(), r.id).run();
		return json({ ok: true });
	}

	// ---- Diagnostic (chiffres seulement, aucun texte ni image) pour améliorer le monteur
	if (chemin === '/diagnostic' && m === 'GET') {
		const gens = await tous<{ id: string; projet_id: string; type: string; statut: string; demande: string; montage_id: string | null; cree_le: string }>(
			env,
			'select id, projet_id, type, statut, demande, montage_id, cree_le from generations order by cree_le desc limit 6'
		);
		const sortie = [];
		for (const g of gens) {
			const brief = parse<{ brief?: Record<string, unknown> }>(g.demande, {}).brief ?? {};
			const mo = g.montage_id ? await un<{ json: string; source: string }>(env, 'select json, source from montages where id = ?', g.montage_id) : null;
			const montage = mo ? parse<Record<string, any>>(mo.json, {}) : null;
			const rushes = await tous<{ id: string; metadonnees: string | null; cle_analyse: string | null }>(env, "select id, metadonnees, cle_analyse from rushes where projet_id = ? and statut = 'pret'", g.projet_id);
			const ids = rushes.map((r) => r.id);
			const infosRushes = [];
			for (const r of rushes) {
				let analyse: Record<string, any> | null = null;
				if (r.cle_analyse) {
					const o = await env.FICHIERS.get(r.cle_analyse);
					analyse = o ? parse<Record<string, any> | null>(await o.text(), null) : null;
				}
				infosRushes.push({
					n: ids.indexOf(r.id),
					duree: parse<{ duree?: number }>(r.metadonnees, {}).duree,
					son: parse<{ son?: boolean }>(r.metadonnees, {}).son,
					fichiers: parse<{ fichiers?: string[] }>(r.metadonnees, {}).fichiers ?? null,
					appareil: parse<{ appareil?: string }>(r.metadonnees, {}).appareil ?? null,
					mots_par_phrase: analyse ? (analyse.phrases ?? []).map((p: any) => String(p.texte ?? '').split(/\s+/).length) : null,
					phrases: analyse ? (analyse.phrases ?? []).map((p: any) => [p.debut, p.fin, (p.mots ?? []).length]) : null,
					langue: analyse?.langue ?? null,
					version: analyse?.version ?? null,
					activite: analyse ? (analyse.activite ?? []) : null,
					vision: analyse?.vision ?? null,
					moments: analyse ? (analyse.moments ?? []).length : null
				});
			}
			sortie.push({
				id: g.id,
				type: g.type,
				statut: g.statut,
				cree_le: g.cree_le,
				brief: { duree_cible: brief.duree_cible, format: brief.format, rythme: brief.rythme, sous_titres: brief.sous_titres, musique: brief.musique, garder_parole: brief.garder_parole, plateforme: brief.plateforme, longueur_texte: String(brief.texte ?? '').length },
				source: mo?.source ?? null,
				rushes: infosRushes,
				montage: montage && {
					clips: (montage.clips ?? []).map((c: any) => ({ r: ids.indexOf(c.rush_id), e: c.entree, s: c.sortie, v: c.volume, vit: c.vitesse, tr: c.transition?.type ?? null, eff: (c.effets ?? []).map((x: any) => x.type) })),
					superpositions: (montage.superpositions ?? []).map((x: any) => ({ r: ids.indexOf(x.rush_id), d: x.debut, e: x.entree, s: x.sortie })),
					textes: (montage.textes ?? []).map((t: any) => ({ d: t.debut, du: t.duree, style: t.style, pos: t.position, anim: t.animation, longueur: String(t.texte ?? '').length })),
					sous_titres: { actif: montage.sous_titres?.actif, position: montage.sous_titres?.style?.position, modele: montage.sous_titres?.style?.modele, lignes: Object.values(montage.sous_titres?.pistes ?? {})[0] ? (Object.values(montage.sous_titres.pistes)[0] as any[]).length : 0 },
					musiques: (montage.musiques ?? []).map((x: any) => ({ v: x.volume, du: x.duree, duck: x.ducking })),
					parole: (montage.parole ?? []).length
				}
			});
		}
		return json({ generations: sortie });
	}

	// ---- Exports
	if ((p = /^\/exports\/([a-z0-9]+)$/.exec(chemin)) && m === 'GET') {
		const e = await un<LigneExport>(env, 'select * from exports where id = ?', p[1]);
		if (!e) throw new ErreurHttp(404, 'Export introuvable.');
		const montage = Montage.parse(JSON.parse(e.montage_json ?? '{}'));
		const s = await secret();
		const rushes = await tous<{ id: string; source: string; cle_travail: string | null; cle_proxy: string | null; cle_original: string | null }>(
			env,
			'select id, source, cle_travail, cle_proxy, cle_original from rushes where projet_id = ?',
			e.projet_id
		);
		const medias: Record<string, { url: string; decalage: number; type: 'segment' | 'rush' }> = {};
		const segs = new Set<string>();
		let curseur: string | undefined;
		do {
			const l = await env.FICHIERS.list({ prefix: `exports/${e.id}/seg_`, cursor: curseur });
			l.objects.forEach((o) => segs.add(o.key));
			curseur = l.truncated ? l.cursor : undefined;
		} while (curseur);
		for (const plan of [...montage.clips, ...montage.superpositions]) {
			const seg = `exports/${e.id}/seg_${plan.id}.mp4`;
			if (segs.has(seg)) medias[plan.id] = { url: await lienSigne(s, seg, 6 * 3600, url.origin), decalage: -1, type: 'segment' };
		}
		for (const r of rushes) {
			const cle = r.source === 'local' ? r.cle_original : (r.cle_travail ?? r.cle_proxy);
			if (cle) medias[r.id] = { url: await lienSigne(s, cle, 6 * 3600, url.origin), decalage: 0, type: 'rush' };
		}
		const ids = [...new Set(montage.musiques.map((x) => x.musique_id))];
		const audios: Record<string, string> = {};
		for (const id of ids) {
			const mu = await un<{ cle: string }>(env, 'select cle from musiques where id = ?', id);
			if (mu) audios[id] = await lienSigne(s, mu.cle, 6 * 3600, url.origin);
		}
		for (const id of [...new Set((montage.images ?? []).map((x) => x.image_id))]) {
			const im = await un<{ cle: string }>(env, 'select cle from images where id = ?', id);
			if (im) audios[id] = await lienSigne(s, im.cle, 6 * 3600, url.origin);
		}
		const voix = await tous<{ id: string; cle: string }>(env, 'select id, cle from sons where projet_id = ?', e.projet_id);
		for (const v of voix) if (montage.sons.some((x) => x.son_id === v.id)) audios[v.id] = await lienSigne(s, v.cle, 6 * 3600, url.origin);
		return json({ export: { ...e, options: parse(e.options, {}) }, montage, medias, audios });
	}
	if ((p = /^\/exports\/([a-z0-9]+)\/etat$/.exec(chemin)) && m === 'POST') {
		const c = (await req.json()) as { statut?: string; etape?: string; progression?: number; message?: string };
		const champs: Record<string, unknown> = {};
		if (c.statut && ['rendu', 'erreur'].includes(c.statut)) champs.statut = c.statut;
		if (c.etape) champs.etape = String(c.etape).slice(0, 60);
		if (typeof c.progression === 'number') champs.progression = Math.max(0, Math.min(1, c.progression));
		if (c.message !== undefined) champs.message = c.message ? String(c.message).slice(0, 500) : null;
		await maj(env, 'exports', p[1], champs);
		return json({ ok: true });
	}
	if ((p = /^\/exports\/([a-z0-9]+)\/resultat(\/debut|\/fin|\/parts\/\d+)$/.exec(chemin))) {
		const e = await un<LigneExport>(env, 'select * from exports where id = ?', p[1]);
		if (!e) throw new ErreurHttp(404, 'Export introuvable.');
		const cle = `exports/${e.id}/resultat.mp4`;
		if (p[2] === '/fin' && m === 'POST') {
			const c = (await req.clone().json()) as { taille?: number };
			const r = await envoiFichier(req, env, url, cle, '/fin', 'video/mp4');
			// Les passages envoyés par l'appareil ne servent plus.
			const l = await env.FICHIERS.list({ prefix: `exports/${e.id}/seg_` });
			if (l.objects.length) await env.FICHIERS.delete(l.objects.map((o) => o.key));
			await maj(env, 'exports', e.id, { statut: 'fini', etape: 'fini', progression: 1, cle_resultat: cle, taille: c.taille ?? null, message: null });
			return r;
		}
		const r = await envoiFichier(req, env, url, cle, p[2], 'video/mp4');
		if (r) return r;
	}
	return null;
}
