// Banc d'essai de l'app : l'app tourne en local (sans connexion), le serveur est SIMULÉ (projet, vidéos,
// musiques, montage), et un navigateur parcourt les écrans sur iPad / iPhone comme le ferait Nicolas.
// Il signale tout ce qui coince (erreurs, boutons cachés ou impossibles à toucher, panneaux qui débordent).
// Usage : node outils/banc-essai/banc.mjs   (ffmpeg et Playwright doivent être disponibles)
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, devices } from 'playwright-core';

const RACINE = resolve(new URL('../..', import.meta.url).pathname);
const MEDIAS = process.env.BANC_MEDIAS ?? '/tmp/rushcut-banc';
const PORT = 5310;
mkdirSync(MEDIAS, { recursive: true });

// ---------------------------------------------------------------- médias d'essai (fabriqués par ffmpeg)
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]);
if (!existsSync(join(MEDIAS, 'r1.mp4'))) ff('-f', 'lavfi', '-i', 'testsrc2=s=960x540:r=30:d=12', '-f', 'lavfi', '-i', 'sine=f=220:d=12', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(MEDIAS, 'r1.mp4'));
if (!existsSync(join(MEDIAS, 'r2.mp4'))) ff('-f', 'lavfi', '-i', 'smptebars=s=960x540:r=30:d=10', '-f', 'lavfi', '-i', 'anoisesrc=d=10:a=0.05', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(MEDIAS, 'r2.mp4'));
if (!existsSync(join(MEDIAS, 'musique.mp3'))) ff('-f', 'lavfi', '-i', 'sine=f=330:d=40', '-c:a', 'libmp3lame', join(MEDIAS, 'musique.mp3'));

// ---------------------------------------------------------------- serveur simulé
const maintenant = new Date().toISOString();
const mot = (debut, fin, texte) => ({ debut, fin, texte });
const analyse = (id) => ({
	rush_id: id, version: 7, duree: id === 'r1' ? 12 : 10, langue: 'fr',
	// Whisper découpe « rendez-vous » en deux morceaux : les sous-titres doivent les recoller.
	phrases: id === 'r1' ? [{ debut: 1, fin: 6, texte: 'Pour prendre rendez-vous chez Proximus, c’est très simple.', mots: [mot(1, 1.3, 'Pour'), mot(1.3, 1.7, 'prendre'), mot(1.7, 2.1, 'rendez'), mot(2.1, 2.4, '-vous'), mot(2.4, 2.8, 'chez'), mot(2.8, 3.5, 'Proximus,'), mot(3.6, 3.9, 'c’est'), mot(3.9, 4.2, 'très'), mot(4.2, 5, 'simple.')] }] : [],
	voix: id === 'r1' ? [[0.9, 5.2]] : [], activite: [], silences: [], hesitations: [], plans: [], mesures: [], moments: [], resume: '', vision: false, visage: null, bouche: [], bouche_silence: null,
	fiche: { type: id === 'r1' ? 'parole' : 'ambiance', qui_parle: 'Nicolas', resume: '', raison: 'essai', debut_utile: 0, fin_utile: -1, note: 7, source: 'claude', scene: id === 'r1' ? 'S1' : '', choisie: true, complete: true, probleme: '' }
});
const rush = (id, nom, duree) => ({
	id, projet_id: 'p1', nom_fichier: nom, taille: 1000, derniere_modif: null, statut: 'pret', source: 'local', etape: 'pret', progression: 1, message_erreur: null, taille_part: 1, nb_parts: 1, parts_faites: [],
	metadonnees: { duree, largeur: 960, hauteur: 540, fps: 30, orientation: 'paysage', son: true }, miniature: null, proxy: `/essai-media/${id}.mp4`, vignettes: null,
	analyse: `/essai-media/analyse-${id}.json`, analyse_le: maintenant, fiche: { type: id === 'r1' ? 'parole' : 'ambiance', raison: 'essai', choisie: true }, tri: null, original_envoye: false, cree_le: maintenant, maj_le: maintenant
});
const montage = {
	titre: 'Essai', format: '16:9', fps: 30,
	clips: [
		{ id: 'c1', rush_id: 'r1', entree: 0.9, sortie: 5.5, volume: 1, accents: [{ t: 2, duree: 1.5, zoom: 1.12 }] },
		{ id: 'c2', rush_id: 'r2', entree: 1, sortie: 5, volume: 0 }
	],
	musiques: [{ id: 'm1', musique_id: 'mu1', debut: 0, entree: 0, duree: 8.6, volume: 0.5, ducking: true, niveau_ducking: 0.2 }],
	sous_titres: { actif: true, langue: 'fr', langue_origine: 'fr', style: { modele: 'reels', position: 'bas' }, pistes: { fr: [] } }
};
const routes = {
	'GET /api/projets': { projets: [{ id: 'p1', nom: 'Essai', cree_le: maintenant, maj_le: maintenant, nb_rushes: 2 }] },
	'GET /api/projets/p1': { projet: { id: 'p1', nom: 'Essai', cree_le: maintenant, maj_le: maintenant }, rushes: [rush('r1', 'IMG_0001.MOV', 12), rush('r2', 'IMG_0002.MOV', 10)] },
	'GET /api/projets/p1/montages': { versions: [{ id: 'v1', numero: 1, source: 'ia', resume: 'Montage d’essai', cree_le: maintenant }], courant: { id: 'v1', numero: 1, source: 'ia', resume: 'Montage d’essai', cree_le: maintenant, montage, brief: null, alternatives: [] }, brief: null, generation: null },
	'GET /api/musiques': { musiques: [{ id: 'mu1', nom: 'Calme', duree: 40, bpm: 90, energie: 0.4, ambiances: ['douce'], taille: 641193, url: '/essai-media/musique.mp3', nb_beats: 0 }, { id: 'mu2', nom: 'Pro', duree: 40, bpm: 110, energie: 0.6, ambiances: ['pro'], taille: 641193, url: '/essai-media/musique.mp3', nb_beats: 0 }] },
	'GET /api/images': { images: [] },
	'GET /api/projets/p1/sons': { sons: [] },
	'GET /api/projets/p1/exports': { exports: [] },
	'GET /api/modeles': { modeles: [] }
};

const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: RACINE, env: { ...process.env, VITE_SANS_CONNEXION: '1' }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 6000));

const problemes = [];
const noter = (ecran, texte) => {
	problemes.push(`[${ecran}] ${texte}`);
	console.log(`✗ [${ecran}] ${texte}`);
};

async function ouvrir(appareil, nom) {
	const navigateur = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome' });
	const contexte = await navigateur.newContext({ ...appareil });
	const page = await contexte.newPage();
	page.on('pageerror', (e) => noter(nom, `erreur JavaScript : ${e.message.slice(0, 160)}`));
	page.on('console', (m) => m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text()) && noter(nom, `console : ${m.text().slice(0, 160)}`));
	await page.route('**/*', async (route) => {
		const u = new URL(route.request().url());
		const cle = `${route.request().method()} ${u.pathname}`;
		if (u.pathname.startsWith('/essai-media/')) {
			const f = u.pathname.slice('/essai-media/'.length);
			if (f.startsWith('analyse-')) return route.fulfill({ json: analyse(f.slice(8, 10)) });
			return route.fulfill({ path: join(MEDIAS, f), contentType: f.endsWith('.mp3') ? 'audio/mpeg' : 'video/mp4' });
		}
		if (u.pathname.startsWith('/api/')) {
			if (routes[cle]) return route.fulfill({ json: routes[cle] });
			if (route.request().method() !== 'GET') return route.fulfill({ json: { ok: true, maj_le: maintenant } });
			return route.fulfill({ status: 404, json: { erreur: 'introuvable' } });
		}
		return route.continue();
	});
	return { navigateur, page };
}

/** Un élément est-il visible, dans l'écran, assez grand et réellement touchable (rien par-dessus) ? */
async function touchable(page, locator, nom, ecran) {
	const el = locator.first();
	if (!(await el.isVisible().catch(() => false))) return noter(ecran, `« ${nom} » invisible`);
	await el.scrollIntoViewIfNeeded().catch(() => undefined);
	const b = await el.boundingBox();
	const vue = page.viewportSize();
	if (!b || b.x < 0 || b.y < 0 || b.x + b.width > vue.width + 1 || b.y + b.height > vue.height + 1) return noter(ecran, `« ${nom} » sort de l’écran`);
	if (b.width < 36 || b.height < 36) noter(ecran, `« ${nom} » trop petit pour le doigt (${Math.round(b.width)}×${Math.round(b.height)} px)`);
	const dessus = await el.evaluate((n) => {
		const r = n.getBoundingClientRect();
		const x = r.left + r.width / 2;
		const y = r.top + r.height / 2;
		const t = document.elementFromPoint(x, y);
		return t && (t === n || n.contains(t)) ? null : t ? `${t.tagName}.${String(t.className).slice(0, 60)}` : 'rien';
	});
	if (dessus) noter(ecran, `« ${nom} » recouvert par ${dessus}`);
}

for (const [nomAppareil, appareil] of [['iPad vertical', devices['iPad (gen 7)']], ['iPad horizontal', devices['iPad (gen 7) landscape']], ['iPhone', devices['iPhone 13']]]) {
	const { navigateur, page } = await ouvrir(appareil, nomAppareil);
	await page.goto(`http://localhost:${PORT}/projet/p1/montage`);
	await page.waitForTimeout(4000);
	const e = `${nomAppareil} · éditeur`;
	await touchable(page, page.getByRole('button', { name: 'Plein écran' }), 'Plein écran', e);
	await touchable(page, page.getByRole('button', { name: /Lecture|Pause/ }), 'Lecture', e);
	await touchable(page, page.getByRole('button', { name: 'Exporter' }), 'Exporter', e);
	// Chaque outil de la barre du bas : il s'ouvre sans erreur et son bouton « Terminer » est touchable.
	const outils = await page.locator('nav button, [data-outil]').allInnerTexts().catch(() => []);
	console.log(`${nomAppareil} : outils visibles → ${outils.map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ')}`);
	for (const nom of ['Vidéos', 'Musique', 'Voix off', 'Texte', 'Sous-titres', 'Filtres', 'Transitions', 'Format', 'IA', 'Traduire', 'Versions']) {
		const b = page.getByRole('button', { name: nom, exact: true }).first();
		if (!(await b.isVisible().catch(() => false))) continue;
		await b.click().catch((x) => noter(e, `outil ${nom} : clic impossible (${x.message.slice(0, 80)})`));
		await page.waitForTimeout(600);
		await touchable(page, page.getByRole('button', { name: 'Terminer' }), `Terminer (${nom})`, e);
		await page.getByRole('button', { name: 'Terminer' }).first().click().catch(() => undefined);
		await page.waitForTimeout(300);
	}
	// Plein écran avec un panneau ouvert (cas signalé par Nicolas)
	const audio = page.getByRole('button', { name: 'Musique', exact: true }).first();
	if (await audio.isVisible().catch(() => false)) {
		await audio.click();
		await page.waitForTimeout(500);
		await touchable(page, page.getByRole('button', { name: 'Agrandir' }), 'Agrandir (panneau ouvert)', e);
		await touchable(page, page.getByRole('button', { name: /Lire|Mettre en pause/ }), 'Lecture sur l’image (panneau ouvert)', e);
		await page.getByRole('button', { name: 'Agrandir' }).click();
		await page.waitForTimeout(500);
		await touchable(page, page.getByRole('button', { name: 'Quitter le plein écran' }), 'Quitter le plein écran', e);
		await page.getByRole('button', { name: 'Quitter le plein écran' }).first().click().catch(() => undefined);
		// Musique : écouter ne doit PAS changer le montage ; « Utiliser » le fait.
		const ecouter = page.getByRole('button', { name: /^Écouter / }).first();
		if (await ecouter.isVisible().catch(() => false)) {
			await touchable(page, ecouter, 'Écouter une musique', e);
			await ecouter.click();
			await page.waitForTimeout(400);
			if (await page.getByText('Musique changée.').isVisible().catch(() => false)) noter(e, 'écouter une musique l’a mise dans le montage');
			await touchable(page, page.getByRole('button', { name: /^(Utiliser|Ajouter)$/ }), 'Utiliser cette musique', e);
		} else noter(e, 'pas de bouton pour écouter une musique');
		await page.getByRole('button', { name: 'Terminer' }).first().click().catch(() => undefined);
	}
	// Un plan sélectionné : les outils du plan s'ouvrent aussi
	const bloc = page.locator('[data-bloc="clip"], [data-clip]').first();
	if (await bloc.isVisible().catch(() => false)) {
		await bloc.click();
		await page.waitForTimeout(400);
		const outilsPlan = await page.locator('nav button').allInnerTexts().catch(() => []);
		console.log(`${nomAppareil} : outils du plan → ${outilsPlan.map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ')}`);
	} else console.log(`${nomAppareil} : pas de bloc de plan repérable dans la timeline`);
	await page.screenshot({ path: join(MEDIAS, `ecran-${nomAppareil.replace(/\s/g, '-')}.png`) });
	await navigateur.close();
}

// ---------------------------------------------------------------- autres écrans
for (const [nomAppareil, appareil] of [['iPad vertical', devices['iPad (gen 7)']], ['iPhone', devices['iPhone 13']]]) {
	const { navigateur, page } = await ouvrir(appareil, nomAppareil);
	for (const [chemin, boutons] of [
		['/', ['Musiques']],
		['/projet/p1', ['Importer des vidéos', 'Montage']],
		['/musiques', ['Ajouter des musiques', 'Ajouter un logo ou une image']]
	]) {
		const e = `${nomAppareil} · ${chemin}`;
		await page.goto(`http://localhost:${PORT}${chemin}`);
		await page.waitForTimeout(2500);
		for (const b of boutons) await touchable(page, page.getByRole('button', { name: new RegExp(b) }), b, e);
		// Débordement horizontal (la page ne doit jamais défiler de côté)
		const deborde = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		if (deborde > 2) noter(e, `la page déborde sur le côté de ${deborde} px`);
		await page.screenshot({ path: join(MEDIAS, `ecran-${nomAppareil.replace(/\s/g, '-')}${chemin.replace(/\//g, '-')}.png`), fullPage: true });
	}
	await navigateur.close();
}

vite.kill();
console.log(`\n${problemes.length} problème(s) trouvé(s).`);
process.exit(0);
