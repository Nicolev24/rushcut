// Essai de bout en bout SANS le vrai serveur : à lancer pendant que `wrangler dev` tourne en local
// (MODE_DEV=1). Crée un projet, 3 rushes « préparés sur l'appareil », une musique, génère un montage
// (script traitement/montage.ts) puis l'exporte (traitement/exporter.ts) et vérifie le MP4 obtenu.
// Usage : node outils/essai-complet.mjs [--sans-export]
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const API = process.env.API ?? 'http://localhost:8787';
const H = { authorization: 'Bearer dev' };
const D = mkdtempSync(join(tmpdir(), 'rushcut-essai-'));
const sansExport = process.argv.includes('--sans-export');

async function appel(chemin, options = {}, essai = 1) {
	let rep;
	try {
		rep = await fetch(`${API}/api${chemin}`, { ...options, headers: { ...H, ...(options.headers ?? {}) } });
	} catch (e) {
		// connexion gardée ouverte puis fermée par le serveur pendant une longue attente : on réessaie
		if (essai < 3) return appel(chemin, options, essai + 1);
		throw e;
	}
	const corps = await rep.json().catch(() => ({}));
	if (!rep.ok) throw new Error(`${chemin} → ${rep.status} ${JSON.stringify(corps)}`);
	return corps;
}
const post = (c, b) => appel(c, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const put = (c, fichier, type) => appel(c, { method: 'PUT', headers: { 'content-type': type }, body: readFileSync(fichier) });
const ff = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

function lancerScript(script, env) {
	const r = spawnSync('npx', ['tsx', script], { env: { ...process.env, API, MODE_DEV: '1', ...env }, stdio: 'inherit' });
	if (r.status !== 0) throw new Error(`${script} a échoué`);
}

const { projet } = await post('/projets', { nom: 'Essai complet' });
console.log('projet', projet.id);

// 3 rushes : paysage avec son, portrait, court
const rushes = [
	{ nom: 'GX010001.MP4', src: 'testsrc2=size=960x540:rate=30', duree: 12, son: 'sine=frequency=330:sample_rate=48000' },
	{ nom: 'IMG_0002.MOV', src: 'smptebars=size=540x960:rate=30', duree: 8, son: 'sine=frequency=550:sample_rate=48000' },
	{ nom: 'C0003.MP4', src: 'mandelbrot=size=960x540:rate=30', duree: 6, son: null }
];
for (const [i, r] of rushes.entries()) {
	const proxy = join(D, `p${i}.mp4`);
	const args = ['-f', 'lavfi', '-i', r.src];
	if (r.son && process.env.VOIX && i === 0) {
		const voix = join(D, 'voix.wav');
		execFileSync('espeak-ng', ['-v', 'fr', '-s', '140', '-w', voix, 'Bonjour à tous, on est à Kyoto. Aujourd’hui on visite un temple magnifique.']);
		args.push('-i', voix);
	} else if (r.son) args.push('-f', 'lavfi', '-i', r.son);
	args.push('-t', String(r.duree), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
	if (r.son) args.push('-c:a', 'aac');
	args.push(proxy);
	ff(...args);
	ff('-i', proxy, '-frames:v', '1', '-vf', 'scale=-2:270', join(D, `m${i}.jpg`));
	ff('-i', proxy, '-frames:v', '1', '-vf', 'scale=-2:90', join(D, `v${i}.jpg`));
	const { rush } = await post(`/projets/${projet.id}/rushes`, { mode: 'local', nom_fichier: r.nom, taille: 1e8 + i, type_mime: 'video/mp4' });
	let rapide = {};
	if (i === 1) {
		// Import rapide (comme sur l'iPad) : son seul + planche d'images clés, pas de vidéo.
		const son = join(D, 'son1.m4a');
		ff('-i', proxy, '-vn', '-ac', '1', '-ar', '24000', '-c:a', 'aac', son);
		await put(`/rushes/${rush.id}/fichiers/audio.m4a`, son, 'audio/mp4');
		const pl = join(D, 'planche1.jpg');
		ff('-i', proxy, '-vf', 'fps=1/2.5,scale=384:216:force_original_aspect_ratio=decrease,pad=384:216:(ow-iw)/2:(oh-ih)/2,tile=3x3', '-frames:v', '1', pl);
		await put(`/rushes/${rush.id}/fichiers/planche1.jpg`, pl, 'image/jpeg');
		rapide = { cles: [0.5, 3, 5.5], mesures: [{ t: 0.5, luminosite: 0.5, nettete: 1, mouvement: 0, son_db: -60 }], plans: [] };
	} else await put(`/rushes/${rush.id}/fichiers/proxy.mp4`, proxy, 'video/mp4');
	await put(`/rushes/${rush.id}/fichiers/miniature.jpg`, join(D, `m${i}.jpg`), 'image/jpeg');
	await put(`/rushes/${rush.id}/fichiers/vignettes.jpg`, join(D, `v${i}.jpg`), 'image/jpeg');
	const [l, h] = r.src.match(/size=(\d+)x(\d+)/).slice(1).map(Number);
	await post(`/rushes/${rush.id}/pret-local`, {
		metadonnees: { duree: r.duree, largeur: l * 4, hauteur: h * 4, orientation: l > h ? 'paysage' : 'portrait', fps: 60, fps_cible: 60, codec: 'hevc', hdr: null, dolby_vision: false, date_prise: `2026-10-1${i}T09:00:00Z`, gps: null, appareil: null, son: Boolean(r.son), ...rapide }
	});
	r.id = rush.id;
	r.proxy = proxy;
}
console.log('rushes prêts');

// une musique
const mp3 = join(D, 'musique.m4a');
ff('-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100:beep_factor=4', '-t', '40', '-c:a', 'aac', mp3);
const { id: musiqueId } = await post('/musiques', { nom: 'Essai.m4a', taille: statSync(mp3).size, type: 'audio/mp4', duree: 40, bpm: 120, energie: 0.4, ambiances: ['douce'], beats: Array.from({ length: 80 }, (_, i) => i * 0.5) });
await put(`/musiques/${musiqueId}/fichier`, mp3, 'audio/mp4');

// génération
const { generation } = await post(`/projets/${projet.id}/generations`, { type: 'montage', brief: { texte: 'Petit vlog', duree_cible: 15, rythme: 'equilibre', titre: 'Essai', format: '16:9', musique: true, sous_titres: true } });
lancerScript('traitement/montage.ts', { GENERATION_ID: generation.id });
const g = (await appel(`/generations/${generation.id}`)).generation;
if (g.statut !== 'fini') throw new Error(`génération : ${g.statut} ${g.message}`);
const { courant } = await appel(`/projets/${projet.id}/montages`);
console.log('montage v' + courant.numero, '—', courant.resume);
const proj = await appel(`/projets/${projet.id}`);
for (const r of proj.rushes) {
	if (!r.analyse) continue;
	const a = await (await fetch(r.analyse.startsWith('http') ? r.analyse : `${API}${r.analyse}`)).json();
	console.log(`analyse ${r.nom_fichier} : ${a.phrases.length} phrase(s) ${a.phrases.map((p) => `[${p.debut}-${p.fin}] ${p.texte}`).join(' | ').slice(0, 300)}`);
}
const dureeTotale = courant.montage.clips.reduce((t, c) => t + (c.sortie - c.entree) / c.vitesse, 0);
console.log(`durée du montage : ${dureeTotale.toFixed(1)} s pour 15 s visées — source : ${courant.source ?? '?'}`);
if (dureeTotale < 9) throw new Error('montage trop court');
console.log('plans retenus :', courant.montage.clips.map((c) => `${c.rush_id}:${c.entree}-${c.sortie} vol ${c.volume}`).join(' '));
const st = Object.values(courant.montage.sous_titres.pistes)[0] ?? [];
console.log('sous-titres :', st.map((l) => l.texte).join(' / ') || '(aucun)');
if (process.env.VOIX && !st.length) throw new Error('la transcription n’a rien donné');
console.log('plans', courant.montage.clips.map((c) => `${c.rush_id}:${c.entree.toFixed(1)}-${c.sortie.toFixed(1)}`).join(' '));
if (!courant.montage.clips.length || !courant.montage.musiques.length) throw new Error('montage incomplet');

// chat sans abonnement : doit expliquer le besoin
const { generation: chat } = await post(`/projets/${projet.id}/generations`, { type: 'chat', demande: 'raccourcis l’intro' });
spawnSync('npx', ['tsx', 'traitement/montage.ts'], { env: { ...process.env, API, MODE_DEV: '1', GENERATION_ID: chat.id, CLAUDE_CODE_OAUTH_TOKEN: '' }, stdio: 'ignore' });
const gc = (await appel(`/generations/${chat.id}`)).generation;
console.log('chat sans abonnement :', gc.statut, '—', gc.message);
if (gc.statut !== 'erreur' || !/abonnement Claude/.test(gc.message)) throw new Error('le chat aurait dû demander l’abonnement');

if (!sansExport) {
	// Retouches comme dans l'éditeur : fond flou, arrêt sur image, voix off.
	const voix = join(D, 'voix.m4a');
	ff('-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=44100', '-t', '3', '-c:a', 'aac', voix);
	const { id: sonId } = await post(`/projets/${projet.id}/sons`, { nom: 'Voix off 1', taille: statSync(voix).size, type: 'audio/mp4', duree: 3 });
	await put(`/sons/${sonId}/fichier`, voix, 'audio/mp4');
	const m = courant.montage;
	m.clips[0].fond = 'flou';
	if (m.clips[1]) m.clips[1].gel = true;
	m.sons = [{ id: 'v1', son_id: sonId, debut: 2, entree: 0, duree: 3, volume: 1, nom: 'Voix off 1' }];
	await appel(`/montages/${courant.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ montage: m }) });
	const { export: ex, segments } = await post(`/projets/${projet.id}/exports`, { montage_id: courant.id, qualite: '720p', fps: 30, debruitage: true });
	console.log('passages à envoyer :', segments.length);
	for (const s of segments) {
		const r = rushes.find((x) => x.id === s.rush_id);
		if (!r) throw new Error('rush introuvable');
		const seg = join(D, `seg_${s.plan_id}.mp4`);
		ff('-ss', String(s.entree), '-i', r.proxy, '-t', String(s.sortie - s.entree), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', seg);
		await put(`/exports/${ex.id}/segments/${s.plan_id}`, seg, 'video/mp4');
	}
	await post(`/exports/${ex.id}/lancer`, {});
	lancerScript('traitement/exporter.ts', { EXPORT_ID: ex.id });
	const fin = (await appel(`/exports/${ex.id}`)).export;
	if (fin.statut !== 'fini' || !fin.url) throw new Error(`export : ${fin.statut} ${fin.message}`);
	const video = join(D, 'resultat.mp4');
	const rep = await fetch(fin.url.startsWith("http") ? fin.url : `${API}${fin.url}`);
	const { writeFileSync } = await import('node:fs');
	writeFileSync(video, Buffer.from(await rep.arrayBuffer()));
	const info = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,avg_frame_rate:format=duration', '-of', 'compact', video]).toString();
	console.log(info.trim());
	console.log('VIDEO', video);
}
console.log('ESSAI RÉUSSI');
