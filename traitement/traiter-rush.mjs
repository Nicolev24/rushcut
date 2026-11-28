// Préparation d'un rush, lancée par GitHub Actions (.github/workflows/traitement.yml).
// Télécharge l'original, crée la version de travail 1080p, le proxy 720p, la miniature et
// la bande de vignettes, les renvoie au serveur RushCut, qui efface ensuite l'original.
// Rien de personnel n'est écrit dans le journal (il est public) : seulement des pourcentages.
import { spawn, execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { open, stat, statfs, mkdir, rm } from 'node:fs/promises';
import { analyserSonde, argumentsFfmpeg, intervalleVignettes } from './sonde.mjs';

const RUSH_ID = process.env.RUSH_ID ?? '';
const API = (process.env.API ?? '').replace(/\/$/, '');
const DEV = process.env.MODE_DEV === '1';
const DOSSIER = process.env.DOSSIER_TRAVAIL ?? '/tmp/rushcut';

if (!/^[a-z0-9]+$/.test(RUSH_ID)) throw new Error('rush_id invalide');
const apiOk = DEV ? /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(API) : /^https:\/\/rushcut\.[a-z0-9-]+\.workers\.dev$/.test(API) || API === process.env.API_AUTORISEE;
if (!apiOk) throw new Error('adresse du serveur refusée');

// ------------------------------------------------------------ jeton GitHub (OIDC)
let jeton = null;
let jetonExpire = 0;
async function jetonGithub() {
	if (DEV) return 'dev';
	if (jeton && Date.now() < jetonExpire) return jeton;
	const url = `${process.env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=rushcut`;
	const rep = await fetch(url, { headers: { authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
	if (!rep.ok) throw new Error(`jeton OIDC refusé (${rep.status})`);
	jeton = (await rep.json()).value;
	jetonExpire = Date.now() + 4 * 60 * 1000;
	return jeton;
}

async function api(chemin, options = {}, essais = 4) {
	for (let i = 1; ; i++) {
		try {
			const rep = await fetch(`${API}/api/traitement${chemin}`, {
				...options,
				headers: { ...(options.headers ?? {}), authorization: `Bearer ${await jetonGithub()}` }
			});
			if (rep.status === 404) throw Object.assign(new Error('rush supprimé'), { definitif: true });
			if (!rep.ok) throw new Error(`serveur ${rep.status}: ${(await rep.text()).slice(0, 200)}`);
			return await rep.json();
		} catch (e) {
			if (e.definitif || i >= essais) throw e;
			await new Promise((r) => setTimeout(r, 2000 * i));
		}
	}
}

const etat = (corps) =>
	api(`/rushes/${RUSH_ID}/etat`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(corps)
	}).catch((e) => console.log('état non transmis :', e.message));

// ------------------------------------------------------------ outils
function lancer(cmd, args, surLigne) {
	return new Promise((resolve, reject) => {
		const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
		let erreurs = '';
		let reste = '';
		p.stdout.on('data', (d) => {
			reste += d;
			const lignes = reste.split('\n');
			reste = lignes.pop();
			for (const l of lignes) surLigne?.(l);
		});
		p.stderr.on('data', (d) => (erreurs = (erreurs + d).slice(-4000)));
		p.on('error', reject);
		p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} a échoué (${code}) : ${erreurs.slice(-600)}`))));
	});
}

async function libererDisque(besoin) {
	const fs = await statfs(DOSSIER);
	const libre = fs.bavail * fs.bsize;
	if (libre > besoin || DEV) return;
	console.log(`Libération d'espace disque (libre : ${(libre / 1e9).toFixed(1)} Go)`);
	for (const d of ['/usr/share/dotnet', '/usr/local/lib/android', '/opt/ghc', '/opt/hostedtoolcache/CodeQL', '/usr/local/share/boost']) {
		try {
			execFileSync('sudo', ['rm', '-rf', d]);
		} catch {
			/* rien */
		}
	}
}

async function telecharger(url, chemin, taille) {
	let dernier = 0;
	const suivi = setInterval(async () => {
		const s = await stat(chemin).catch(() => null);
		if (s && Date.now() - dernier > 5000) {
			dernier = Date.now();
			await etat({ statut: 'traitement', etape: 'telechargement', progression: Math.min(1, s.size / taille) });
		}
	}, 5000);
	try {
		// curl reprend tout seul si la connexion coupe (-C -).
		await lancer('curl', ['-fsSL', '--retry', '8', '--retry-all-errors', '--retry-delay', '3', '-C', '-', '-o', chemin, url]);
	} finally {
		clearInterval(suivi);
	}
	const s = await stat(chemin);
	if (s.size !== taille) throw new Error(`fichier incomplet (${s.size} / ${taille})`);
}

const MORCEAU = Number(process.env.MORCEAU_MO ?? 48) * 1024 * 1024;
async function envoyer(chemin, cle, type) {
	const taille = (await stat(chemin)).size;
	const commun = `rush=${RUSH_ID}&cle=${encodeURIComponent(cle)}`;
	const fichier = await open(chemin, 'r');
	try {
		if (taille <= MORCEAU) {
			const tampon = Buffer.alloc(taille);
			await fichier.read(tampon, 0, taille, 0);
			await api(`/fichier?${commun}`, { method: 'PUT', headers: { 'content-type': type }, body: tampon });
			return;
		}
		const { upload_id } = await api('/multipart', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ cle, rush: RUSH_ID, type })
		});
		const parts = [];
		const n = Math.ceil(taille / MORCEAU);
		for (let i = 0; i < n; i++) {
			const longueur = Math.min(MORCEAU, taille - i * MORCEAU);
			const tampon = Buffer.alloc(longueur);
			await fichier.read(tampon, 0, longueur, i * MORCEAU);
			const { etag } = await api(`/multipart?${commun}&upload=${encodeURIComponent(upload_id)}&n=${i + 1}`, {
				method: 'PUT',
				body: tampon
			});
			parts.push({ partNumber: i + 1, etag });
		}
		await api('/multipart/fin', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ cle, rush: RUSH_ID, upload_id, parts })
		});
	} finally {
		await fichier.close();
	}
}

// ------------------------------------------------------------ programme principal
async function principal() {
	await mkdir(DOSSIER, { recursive: true });
	const infos = await api(`/rushes/${RUSH_ID}`);
	if (!infos.original) throw Object.assign(new Error("l'original n'est plus disponible"), { message_fr: "Le fichier d'origine n'est plus là : supprime ce rush et renvoie-le." });
	const taille = infos.rush.taille;
	await libererDisque(taille * 1.6 + 2e9);

	const ext = (/\.([a-z0-9]+)$/i.exec(infos.rush.nom_fichier)?.[1] ?? 'mov').toLowerCase();
	const source = `${DOSSIER}/source.${ext}`;
	await etat({ statut: 'traitement', etape: 'telechargement', progression: 0, message: '' });
	try {
		await telecharger(infos.original, source, taille);
	} catch (e) {
		throw Object.assign(e, { message_fr: 'Impossible de récupérer le fichier envoyé. Réessaie avec « Relancer ».' });
	}

	let info;
	try {
		const brut = execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', source], {
			maxBuffer: 20e6
		}).toString();
		info = analyserSonde(JSON.parse(brut));
	} catch (e) {
		throw Object.assign(e, { message_fr: "Ce fichier n'est pas une vidéo lisible." });
	}
	const metadonnees = { ...info };
	delete metadonnees.index_video;
	delete metadonnees.index_audio;
	await etat({ statut: 'traitement', etape: 'conversion', progression: 0, metadonnees });
	console.log(`Vidéo : ${Math.round(info.duree)} s, ${info.largeur}x${info.hauteur}, ${info.fps} i/s, HDR : ${info.hdr ?? 'non'}`);

	const chemins = {
		source,
		travail: `${DOSSIER}/travail.mp4`,
		proxy: `${DOSSIER}/proxy.mp4`,
		vignettes: `${DOSSIER}/vignettes.jpg`,
		miniature: `${DOSSIER}/miniature.jpg`
	};
	let dernier = 0;
	const debut = Date.now();
	try {
		await lancer('ffmpeg', argumentsFfmpeg(info, chemins), (ligne) => {
			const m = /^out_time_us=(\d+)/.exec(ligne);
			if (m && Date.now() - dernier > 5000 && info.duree > 0) {
				dernier = Date.now();
				const pr = Math.min(0.99, Number(m[1]) / 1e6 / info.duree);
				const vitesse = Number(m[1]) / 1e6 / ((Date.now() - debut) / 1000);
				console.log(`conversion ${(pr * 100).toFixed(0)} % (x${vitesse.toFixed(2)})`);
				etat({ statut: 'traitement', etape: 'conversion', progression: pr });
			}
		});
		const instant = Math.min(1, info.duree * 0.1).toFixed(2);
		await lancer('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', instant, '-i', chemins.proxy, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', chemins.miniature]);
	} catch (e) {
		throw Object.assign(e, { message_fr: "Cette vidéo n'a pas pu être convertie. Son format n'est peut-être pas pris en charge." });
	}
	await rm(source, { force: true });

	await etat({ statut: 'traitement', etape: 'envoi', progression: 0 });
	const dossier = infos.dossier;
	const cles = {
		travail: `${dossier}travail.mp4`,
		proxy: `${dossier}proxy.mp4`,
		miniature: `${dossier}miniature.jpg`,
		vignettes: `${dossier}vignettes.jpg`
	};
	await envoyer(chemins.miniature, cles.miniature, 'image/jpeg');
	await envoyer(chemins.vignettes, cles.vignettes, 'image/jpeg');
	await envoyer(chemins.proxy, cles.proxy, 'video/mp4');
	await etat({ statut: 'traitement', etape: 'envoi', progression: 0.3 });
	await envoyer(chemins.travail, cles.travail, 'video/mp4');
	metadonnees.intervalle_vignettes = intervalleVignettes(info.duree);
	await api(`/rushes/${RUSH_ID}/fini`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ metadonnees, cles })
	});
	console.log(`Terminé en ${Math.round((Date.now() - debut) / 1000)} s.`);
}

/** Dernière étape du workflow si quelque chose a planté avant ou pendant le script. */
async function signalerEchec() {
	const infos = await api(`/rushes/${RUSH_ID}`);
	if (infos.rush.statut === 'en_attente' || infos.rush.statut === 'traitement') {
		await etat({ statut: 'erreur', message: 'La préparation a été interrompue. Touche « Relancer ».' });
	}
}

const programme = process.env.SIGNALER_ECHEC === '1' ? signalerEchec : principal;
programme().catch(async (e) => {
	if (process.env.SIGNALER_ECHEC === '1') process.exit(0);
	console.log('Échec :', e.message);
	if (!e.definitif) {
		await etat({ statut: 'erreur', message: e.message_fr ?? 'La préparation de ce rush a échoué. Réessaie avec « Relancer ».' });
	}
	process.exit(1);
});
