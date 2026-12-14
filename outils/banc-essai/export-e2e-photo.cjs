#!/usr/bin/env node
// Essai bout-en-bout de l'EXPORT LOCAL avec une PHOTO dans le montage : on vérifie qu'un montage
// « 1 vidéo + 1 photo plein écran » fabrique bien un vrai MP4 lisible dans le navigateur, sans cloud.
//
// Usage :
//   1) démarrer le serveur de dev sans connexion :  VITE_SANS_CONNEXION=1 npx vite --port 5340
//   2) node outils/banc-essai/export-e2e-photo.cjs [url] [sortie.mp4]
// Les fixtures (vidéo + photo) sont fabriquées avec ffmpeg (rien n'est commité). Pas lancé par `npm test`.
const { chromium } = require('playwright-core');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const URL_BASE = process.argv[2] || process.env.BANC_URL || 'http://localhost:5340';
const SORTIE = process.argv[3] || path.join(os.tmpdir(), 'rushcut-export-e2e-photo.mp4');
const CHROME = process.env.CHROME_BIN || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';

function fabriquerFixtures(dir) {
	fs.mkdirSync(dir, { recursive: true });
	const r1 = path.join(dir, 'r1.mp4');
	const ph = path.join(dir, 'photo1.jpg');
	if (!fs.existsSync(r1)) execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=30:duration=5', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', r1], { stdio: 'ignore' });
	if (!fs.existsSync(ph)) execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=1600x1067', '-frames:v', '1', ph], { stdio: 'ignore' });
	return { dir, photoTaille: fs.statSync(ph).size };
}

(async () => {
	const fx = fabriquerFixtures(path.join(os.tmpdir(), 'rushcut-fixtures'));
	const MED = fx.dir;
	const maint = new Date().toISOString();
	const rush = (id, nom, d) => ({ id, nom, nom_fichier: nom, source: 'local', duree: d, largeur: 1920, hauteur: 1080, fps: 30, taille: 1, cree_le: maint, url: '/r/' + nom, apercu: null, mesures: null });
	// Photo : rush local avec metadonnees.photo = true, sa miniature sert d'aperçu.
	const photo = { id: 'p1', nom: 'photo1.jpg', nom_fichier: 'photo1.jpg', source: 'local', duree: 4, largeur: 1600, hauteur: 1067, fps: 0, taille: fx.photoTaille, cree_le: maint, url: '/r/photo1.jpg', miniature: '/r/photo1.jpg', vignettes: '/r/photo1.jpg', apercu: null, mesures: null, metadonnees: { photo: true, duree: 4, largeur: 1600, hauteur: 1067, orientation: 'paysage', fps: 0, son: false, hdr: null } };
	const montage = { titre: 'Essai photo', format: '16:9', fps: 30, clips: [{ id: 'c1', rush_id: 'r1', entree: 1, sortie: 4, volume: 1 }, { id: 'c2', rush_id: 'p1', entree: 0, sortie: 4, volume: 0, fond: 'remplir' }], musiques: [], sous_titres: { actif: false, langue: 'fr', langue_origine: 'fr', style: { modele: 'reels', position: 'bas' }, pistes: {} } };
	const routes = { 'GET /api/projets/p1': { projet: { id: 'p1', nom: 'Essai', cree_le: maint, maj_le: maint }, rushes: [rush('r1', 'r1.mp4', 12), photo] }, 'GET /api/projets/p1/montages': { versions: [{ id: 'v1', numero: 1, source: 'ia', resume: '', cree_le: maint }], courant: { id: 'v1', numero: 1, source: 'ia', resume: '', cree_le: maint, montage, brief: null, alternatives: [] }, brief: null, generation: null }, 'GET /api/musiques': { musiques: [] }, 'GET /api/images': { images: [] }, 'GET /api/projets/p1/sons': { sons: [] }, 'GET /api/projets/p1/exports': { exports: [] }, 'GET /api/modeles': { modeles: [] } };

	const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--headless=new'] });
	const p = await b.newPage({ acceptDownloads: true });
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
	await fc.setFiles([path.join(MED, 'r1.mp4'), path.join(MED, 'photo1.jpg')]);
	const dl = await dlP;
	if (!dl) {
		await b.close();
		console.error('ÉCHEC : aucun fichier produit.' + err);
		process.exit(1);
	}
	await dl.saveAs(SORTIE);
	await b.close();
	const taille = fs.statSync(SORTIE).size;
	console.log('OK : ' + dl.suggestedFilename() + ' (' + Math.round(taille / 1024) + ' Ko) → ' + SORTIE + (err ? ' [erreurs page:' + err + ']' : ''));
	if (taille < 10000) {
		console.error('ÉCHEC : fichier trop petit, probablement vide.');
		process.exit(1);
	}
})().catch((e) => {
	console.error('ÉCHEC : ' + String(e).slice(0, 300));
	process.exit(1);
});
