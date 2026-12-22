#!/usr/bin/env node
// L'export sur l'appareil doit être IDENTIQUE à l'aperçu. On fabrique un montage qui utilise tout
// (sous-titres, textes, transitions, effets, looks, cartes, logos, encart), on l'exporte dans le
// navigateur, on dessine les mêmes instants avec le moteur de l'aperçu, et on compare.
//
//   1) VITE_SANS_CONNEXION=1 npx vite --port 5340
//   2) node outils/banc-essai/fidelite.cjs [dossier]           → comparaison (planche.png)
//      node outils/banc-essai/fidelite.cjs [dossier] long 30   → vidéo de 30 min : temps et mémoire
const { chromium } = require('playwright-core');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const DOS = process.argv[2] || path.join(os.tmpdir(), 'rushcut-fidelite');
const LONG = process.argv[3] === 'long' ? Number(process.argv[4] || 30) : 0;
const URL_BASE = process.env.BANC_URL || 'http://localhost:5340';
const CHROME = process.env.CHROME_BIN || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...a]);
const F = (n) => path.join(DOS, n);
fs.mkdirSync(DOS, { recursive: true });

const texte = (debut, style, position, animation = 'fondu', t = 'Départ pour Lisbonne') => ({ id: `t${debut}${style}`, debut, duree: 1.4, texte: t, style, position, animation });
const REGLAGES = { luminosite: 0, contraste: 0, saturation: 0, temperature: 0 };
const riche = {
	titre: 'Fidélité', format: '16:9', fps: 30, look: { preset: 'chaud', reglages: REGLAGES },
	clips: [
		{ id: 'c1', rush_id: 'paysage', entree: 0, sortie: 3, effets: [{ type: 'zoom_avant', intensite: 1 }] },
		{ id: 'c2', rush_id: 'portrait', entree: 0, sortie: 3, transition: { type: 'fondu', duree: 1 } },
		{ id: 'c3', rush_id: 'carre', entree: 0, sortie: 3, transition: { type: 'glissement', duree: 1 }, look: { preset: 'cinematique', reglages: REGLAGES } },
		{ id: 'c4', rush_id: 'paysage', entree: 1, sortie: 4, cadrage: { x: 0.2, y: 0.8, zoom: 1.5 }, transition: { type: 'flou', duree: 1 }, look: { preset: 'vintage', reglages: REGLAGES } },
		{ id: 'c5', rush_id: 'paysage', entree: 0, sortie: 4, look: { preset: 'noir_blanc', reglages: REGLAGES }, accents: [{ t: 0.5, duree: 2, zoom: 1.3 }] },
		{ id: 'c6', rush_id: 'paysage', entree: 0, sortie: 4, transition: { type: 'zoom', duree: 1 } }
	],
	superpositions: [{ id: 's1', rush_id: 'portrait', debut: 10.6, entree: 0, sortie: 1.6, style: 'carte' }, { id: 's2', rush_id: 'carre', debut: 12.6, entree: 0, sortie: 1.4, style: 'plein' }],
	textes: [texte(0.2, 'titre', 'centre', 'pop'), texte(0.2, 'lieu', 'bas'), texte(3.4, 'chapitre', 'haut', 'glisse'), texte(5.6, 'gros', 'centre', 'zoom', 'Une très longue phrase qui passe sur deux lignes'), texte(5.6, 'date', 'haut'), texte(7.6, 'legende', 'haut')],
	images: [{ id: 'i1', image_id: 'logo', debut: 1, duree: 2, position: 'haut_droite', cadre: 'pastille' }, { id: 'i2', image_id: 'logo', debut: 3.2, duree: 2, position: 'haut_gauche', cadre: 'aucun' }, { id: 'i3', image_id: 'logo', debut: 8.6, duree: 1.6, cadre: 'carte' }],
	encarts: [{ id: 'e1', debut: 14.3, duree: 2.8, titre: 'Prendre rendez-vous', etapes: ['Ouvre l’app', 'Choisis une date', 'Confirme'], captures: ['capture'], icone: 'logo' }],
	sous_titres: { actif: true, style: { modele: 'reels', position: 'bas' }, pistes: { fr: Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, debut: i * 1.4, fin: i * 1.4 + 1.3, texte: ['on arrive enfin à la gare,', 'le quartier d’Alfama', 'j’adore cette lumière.'][i % 3], cle: i % 3 === 1, mots: [] })) } }
};
const instants = [0.7, 1.6, 2.4, 3.9, 4.5, 6.2, 7.0, 8.0, 9.4, 11.4, 13.3, 15.6];

function longMontage(min) {
	const n = Math.round((min * 60) / 6);
	const clips = Array.from({ length: Math.min(790, n) }, (_, i) => ({ id: `c${i}`, rush_id: ['paysage60', 'portrait'][i % 5 === 4 ? 1 : 0], entree: (i * 7) % (i % 5 === 4 ? 1 : 50), sortie: ((i * 7) % (i % 5 === 4 ? 1 : 50)) + 6, volume: 1 }));
	return { titre: 'Long', format: '16:9', fps: 30, clips, musiques: [{ id: 'm', musique_id: 'mus', debut: 0, duree: Math.min(120, min * 60), volume: 0.5 }], sous_titres: { actif: true, style: { modele: 'reels', position: 'bas' }, pistes: { fr: Array.from({ length: min * 20 }, (_, i) => ({ id: `l${i}`, debut: i * 3, fin: i * 3 + 2.5, texte: 'une phrase du vlog', mots: [] })) } } };
}

(async () => {
	const son = (f, d) => ['-f', 'lavfi', '-i', `sine=frequency=${f}:duration=${d}`];
	const video = (nom, taille, d, f) => fs.existsSync(F(nom)) || ff('-f', 'lavfi', '-i', `testsrc2=size=${taille}:rate=30:duration=${d}`, ...son(f, d), '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', F(nom));
	video('paysage.mp4', '1920x1080', 5, 440);
	video('portrait.mp4', '1080x1920', 8, 330);
	video('carre.mp4', '1440x1080', 5, 550);
	if (LONG) video('paysage60.mp4', '1920x1080', 60, 440);
	if (!fs.existsSync(F('mus.mp3'))) ff(...son(220, 130), '-c:a', 'libmp3lame', F('mus.mp3'));
	if (!fs.existsSync(F('logo.png'))) ff('-f', 'lavfi', '-i', 'color=c=0xff5c35:s=400x200', '-vf', 'drawbox=x=40:y=40:w=120:h=120:color=white:t=fill', '-frames:v', '1', F('logo.png'));
	if (!fs.existsSync(F('capture.png'))) ff('-f', 'lavfi', '-i', 'testsrc=size=540x1120', '-frames:v', '1', F('capture.png'));

	const montage = LONG ? longMontage(LONG) : riche;
	const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--headless=new'] });
	const p = await b.newPage({ acceptDownloads: true });
	p.on('console', (m) => /export/.test(m.text()) && console.log('  ' + m.text()));
	p.on('pageerror', (e) => console.log('  erreur page : ' + e.message));
	await p.route('**/fid/*', (r) => r.fulfill({ status: 200, body: fs.readFileSync(F(r.request().url().split('/').pop())) }));
	await p.goto(URL_BASE, { waitUntil: 'load' });
	const debut = Date.now();
	let memoire = 0;
	const suivi = setInterval(() => {
		// Mémoire de tous les processus du navigateur (rendu, worker, décodeurs)
		const l = execFileSync('ps', ['-eo', 'rss,args']).toString().split('\n').filter((x) => /type=renderer/.test(x));
		memoire = Math.max(memoire, Math.max(0, ...l.map((x) => parseInt(x))) / 1024);
	}, 2000);
	const dl = p.waitForEvent('download', { timeout: 3.6e6 });
	await p.evaluate(async ({ montage, qualite }) => {
		const { exporterLocalAuto } = await import('/src/local/exportLocalAuto.ts');
		const { Montage } = await import('/src/montage/schema.ts');
		const noms = ['paysage', 'portrait', 'carre', 'paysage60'];
		const f = {};
		for (const n of noms) if (montage.clips.some((c) => c.rush_id === n) || (montage.superpositions || []).some((c) => c.rush_id === n)) f[n] = await (await fetch(`/fid/${n}.mp4`)).blob();
		const blob = await exporterLocalAuto(Montage.parse(montage), { fichierRush: (id) => f[id] ?? null, urlAudio: (id) => `/fid/${id}.mp3`, urlImage: (id) => `/fid/${id}.png` }, { qualite, fps: 30 });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = 'x.mp4';
		a.click();
	}, { montage, qualite: LONG ? '720p' : '1080p' });
	await (await dl).saveAs(F('export.mp4'));
	clearInterval(suivi);
	await b.close();
	const s = (Date.now() - debut) / 1000;
	const duree = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', F('export.mp4')]));
	console.log(`Export : ${duree.toFixed(1)} s de vidéo en ${s.toFixed(0)} s, mémoire max ${memoire.toFixed(0)} Mo, fichier ${(fs.statSync(F('export.mp4')).size / 1e6).toFixed(0)} Mo`);
	if (LONG) return;

	// Les mêmes instants, dessinés par le moteur de l'aperçu
	const { bundle } = require('@remotion/bundler');
	const { selectComposition, renderStill } = require('@remotion/renderer');
	const pub = F('public');
	fs.cpSync(path.resolve('public'), pub, { recursive: true });
	for (const n of ['paysage.mp4', 'portrait.mp4', 'carre.mp4', 'logo.png', 'capture.png']) fs.copyFileSync(F(n), path.join(pub, n));
	const serveUrl = await bundle({ entryPoint: path.resolve('remotion/index.ts'), publicDir: pub, onProgress: () => undefined });
	const medias = { paysage: { url: 'paysage.mp4', largeur: 1920, hauteur: 1080 }, portrait: { url: 'portrait.mp4', largeur: 1080, hauteur: 1920 }, carre: { url: 'carre.mp4', largeur: 1440, hauteur: 1080 } };
	const inputProps = { montage: riche, medias, audios: { logo: 'logo.png', capture: 'capture.png' }, qualite: '1080p', apercu: false };
	const { createServer } = await import('vite');
	const v = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error', configFile: false });
	inputProps.montage = (await v.ssrLoadModule('/src/montage/schema.ts')).Montage.parse(riche);
	await v.close();
	const composition = await selectComposition({ serveUrl, id: 'Montage', inputProps, browserExecutable: CHROME, chromeMode: 'chrome-for-testing' });
	let pire = 0;
	await Promise.all(
		[0, 1, 2].map(async (k) => {
			for (let i = k; i < instants.length; i += 3) {
				const f = Math.round(instants[i] * 30);
				const n = String(i).padStart(2, '0');
				await renderStill({ composition, serveUrl, inputProps, frame: f, output: F(`a${n}.png`), browserExecutable: CHROME, chromeMode: 'chrome-for-testing' });
				ff('-ss', String(f / 30 + 0.005), '-i', F('export.mp4'), '-frames:v', '1', F(`e${n}.png`));
			}
		})
	);
	ff('-i', F('a%02d.png'), '-i', F('e%02d.png'), '-filter_complex', '[0]scale=640:-1[a];[1]scale=640:-1[b];[a][b]hstack,tile=2x6', '-frames:v', '1', F('planche.png'));
	ff('-i', F('a%02d.png'), '-i', F('e%02d.png'), '-lavfi', `[0]format=gbrp[a];[1]format=gbrp[b];[a][b]ssim=stats_file=${F('ssim.txt')}`, '-f', 'null', '-');
	fs.readFileSync(F('ssim.txt'), 'utf8').trim().split('\n').forEach((l, i) => {
		const x = Number(/All:([\d.]+)/.exec(l)[1]);
		pire = Math.max(pire, 1 - x);
		console.log(`  ${instants[i].toFixed(1)} s : ressemblance ${(x * 100).toFixed(1)} %`);
	});
	console.log(`Planche (aperçu à gauche, export à droite) : ${F('planche.png')}`);
	if (pire > 0.15) process.exitCode = 1;
})().catch((e) => {
	console.error('ÉCHEC : ' + String(e.stack || e).slice(0, 900));
	process.exit(1);
});
