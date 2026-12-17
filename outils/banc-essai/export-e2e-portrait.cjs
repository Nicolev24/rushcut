#!/usr/bin/env node
// Essai bout-en-bout de l'EXPORT LOCAL (méthode 2) : on ouvre une page Montage simulée, on clique
// « Exporter la vidéo (sur cet ordinateur) », on choisit les vidéos d'origine, et on vérifie qu'un
// vrai fichier MP4 lisible est fabriqué dans le navigateur — sans cloud.
//
// Usage :
//   1) démarrer le serveur de dev sans connexion :  VITE_SANS_CONNEXION=1 npx vite --port 5340
//   2) node outils/banc-essai/export-e2e.cjs [url] [sortie.mp4]
// Les petites vidéos d'essai sont fabriquées avec ffmpeg (rien n'est commité).
//
// Dépend de Playwright (déjà présent) et de ffmpeg sur la machine. Ce n'est PAS lancé par `npm test`
// (qui reste rapide, sans navigateur) : c'est un outil de vérification à lancer à la main.
const { chromium } = require('playwright-core');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const URL_BASE = process.argv[2] || process.env.BANC_URL || 'http://localhost:5340';
const SORTIE = process.argv[3] || path.join(os.tmpdir(), 'rushcut-export-portrait.mp4');
const CHROME = process.env.CHROME_BIN || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';

function fabriquerFixtures(dir) {
	fs.mkdirSync(dir, { recursive: true });
	const r1 = path.join(dir, 'r1.mp4');
	const r2 = path.join(dir, 'r2.mp4');
	const mu = path.join(dir, 'musique.mp3');
	// r1 = PORTRAIT 1080x1920 avec un carré jaune centré (détecte la déformation).
	execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=navy:s=1080x1920:rate=30:duration=5', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-vf', 'drawbox=x=390:y=810:w=300:h=300:color=yellow@1:t=fill,format=yuv420p', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', r1], { stdio: 'ignore' });
	if (!fs.existsSync(r2)) execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', r2], { stdio: 'ignore' });
	if (!fs.existsSync(mu)) execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=10', '-c:a', 'libmp3lame', mu], { stdio: 'ignore' });
	return { dir };
}

(async () => {
	const MED = fabriquerFixtures(path.join(os.tmpdir(), 'rushcut-fixtures')).dir;
	const maint = new Date().toISOString();
	const rush = (id, nom, d) => ({ id, nom, nom_fichier: nom, source: 'local', duree: d, largeur: 1920, hauteur: 1080, fps: 30, taille: 1, cree_le: maint, url: '/r/' + nom, apercu: null, mesures: null });
	const montage = { titre: 'Essai', format: '16:9', fps: 30, clips: [{ id: 'c1', rush_id: 'r1', entree: 1, sortie: 4, volume: 1 }, { id: 'c2', rush_id: 'r2', entree: 0, sortie: 3, volume: 0 }], musiques: [{ id: 'm1', musique_id: 'mu', debut: 0, entree: 0, duree: 6, volume: 0.5, ducking: true, niveau_ducking: 0.2 }], sous_titres: { actif: true, langue: 'fr', langue_origine: 'fr', style: { modele: 'reels', position: 'bas' }, pistes: { fr: [{ id: 's1', debut: 0.5, fin: 3.5, texte: 'Bonjour', mots: [], cle: true }] } } };
	const routes = { 'GET /api/projets/p1': { projet: { id: 'p1', nom: 'Essai', cree_le: maint, maj_le: maint }, rushes: [rush('r1', 'r1.mp4', 12), rush('r2', 'r2.mp4', 10)] }, 'GET /api/projets/p1/montages': { versions: [{ id: 'v1', numero: 1, source: 'ia', resume: '', cree_le: maint }], courant: { id: 'v1', numero: 1, source: 'ia', resume: '', cree_le: maint, montage, brief: null, alternatives: [] }, brief: null, generation: null }, 'GET /api/musiques': { musiques: [{ id: 'mu', nom: 'Calme', duree: 40, bpm: 90, energie: 0.4, ambiances: ['douce'], taille: 1, url: '/m/musique.mp3', nb_beats: 0 }] }, 'GET /api/images': { images: [] }, 'GET /api/projets/p1/sons': { sons: [] }, 'GET /api/projets/p1/exports': { exports: [] }, 'GET /api/modeles': { modeles: [] } };

	const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--headless=new'] });
	const p = await b.newPage({ acceptDownloads: true });
	// On retire showSaveFilePicker pour suivre le chemin « téléchargement » (comme Safari / iPad).
	await p.addInitScript(() => { try { Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true }); } catch (e) {} });
	let err = '';
	p.on('pageerror', (e) => (err += ' PE:' + String(e).slice(0, 160)));
	await p.route('**/*', async (route) => {
		const u = new URL(route.request().url());
		const k = route.request().method() + ' ' + u.pathname;
		if (routes[k]) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(routes[k]) });
		if (u.pathname.startsWith('/r/') || u.pathname.startsWith('/m/')) return route.fulfill({ status: 200, body: fs.readFileSync(path.join(MED, u.pathname.split('/').pop())) });
		if (route.request().method() !== 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
		return route.continue();
	});
	await p.goto(URL_BASE + '/projet/p1/montage', { waitUntil: 'load' });
	await p.waitForTimeout(3000);
	await p.getByRole('button', { name: 'Exporter', exact: true }).first().click();
	await p.waitForTimeout(600);
	await p.getByRole('button', { name: /Exporter la vidéo|Exporter en MP4/ }).first().click();
	await p.waitForTimeout(700);
	const dlP = p.waitForEvent('download', { timeout: 120000 }).catch(() => null);
	const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: /Choisir les vidéos/ }).first().click()]);
	await fc.setFiles([path.join(MED, 'r1.mp4'), path.join(MED, 'r2.mp4')]);
	const dl = await dlP;
	if (!dl) {
		await b.close();
		console.error('ÉCHEC : aucun fichier produit.' + err);
		process.exit(1);
	}
	await dl.saveAs(SORTIE);
	await b.close();
	const taille = fs.statSync(SORTIE).size;
	console.log('OK : ' + dl.suggestedFilename() + ' (' + Math.round(taille / 1024) + ' Ko) → ' + SORTIE);
	if (taille < 10000) {
		console.error('ÉCHEC : fichier trop petit, probablement vide.');
		process.exit(1);
	}
	// Image pendant le plan PORTRAIT (c1 = r1, à ~1,5 s du montage) pour voir le rendu réel.
	const frame = path.join(path.dirname(SORTIE), 'portrait-frame.png');
	execFileSync('ffmpeg', ['-y', '-ss', '1.5', '-i', SORTIE, '-frames:v', '1', frame], { stdio: 'ignore' });
	const dim = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', SORTIE])).streams[0];
	console.log('export ' + dim.width + 'x' + dim.height + ' — image du plan portrait : ' + frame);
})().catch((e) => {
	console.error('ÉCHEC : ' + String(e).slice(0, 300));
	process.exit(1);
});
