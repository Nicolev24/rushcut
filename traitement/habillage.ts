// Étape 6 du montage : HABILLAGE AUTOMATIQUE. Claude lit le montage fini (ce qui est dit, à quel moment)
// et décide lui-même s'il faut montrer quelque chose : le logo d'une marque, le site internet à la bonne
// page avec le bouton entouré, ou les étapes dans une app (avec ses images officielles de l'App Store).
// La machine GitHub fabrique ensuite ces éléments (rien à télécharger pour Nicolas) et ils sont posés
// dans le montage, avec retenue. Tout échec est simplement ignoré (et signalé dans le résumé).
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Montage } from '../src/montage/schema';
import type { Brief } from '../src/montage/brief';
import { placerHabillage, sujetA, type ElementHabillage } from '../src/montage/habillage';
import type { AnalyseRush } from '../src/montage/analyse';
import { api, claudeJsonRepli, lancer, postJson } from './commun';
import { SKILL_HABILLAGE } from './regles';

const NAVIGATEUR = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', 'accept-language': 'fr-BE,fr;q=0.9' };

const SCHEMA = {
	type: 'object',
	properties: {
		reflexion: { type: 'string' },
		elements: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					type: { type: 'string', enum: ['logo', 'site', 'app'] },
					debut: { type: 'number' },
					duree: { type: 'number' },
					marque: { type: 'string' },
					site: { type: 'string' },
					page: { type: 'string' },
					cible: { type: 'array', items: { type: 'string' } },
					app: { type: 'string' },
					titre: { type: 'string' },
					etapes: { type: 'array', items: { type: 'string' } },
					raison: { type: 'string' }
				},
				required: ['type', 'debut', 'duree', 'marque', 'site', 'page', 'cible', 'app', 'titre', 'etapes', 'raison']
			}
		}
	},
	required: ['reflexion', 'elements']
};

/** Ce que Claude veut montrer (décision prise en lisant le montage fini). */
export async function deciderHabillage(m: Montage, brief: Brief, logos: { id: string; nom: string }[]): Promise<ElementHabillage[]> {
	const lignes = (m.sous_titres.pistes[m.sous_titres.langue_origine] ?? m.sous_titres.pistes[m.sous_titres.langue] ?? []).map((l) => `[${l.debut.toFixed(1)}–${l.fin.toFixed(1)} s] ${l.texte}`);
	if (!lignes.length) return [];
	const duree = m.clips.reduce((t, c) => t + (c.sortie - c.entree) / c.vitesse, 0);
	const r = await claudeJsonRepli<{ elements?: ElementHabillage[] }>({
		modeles: ['sonnet', 'opus', 'haiku'],
		systeme: 'Tu es le monteur vidéo de Nicolas. Tu réponds uniquement en JSON, en français.',
		prompt: `${SKILL_HABILLAGE}

## Le brief
${brief.texte || '(pas de texte)'} — format ${m.format}

## Logos déjà dans la bibliothèque de Nicolas
${logos.map((l) => `- ${l.nom}`).join('\n') || '(aucun)'}

## Ce qui est dit dans le montage fini (${duree.toFixed(0)} s), avec les temps
${lignes.join('\n')}

Décide ce qu'il faut montrer (souvent rien, ou un ou deux éléments). Pour chaque élément : type, debut et duree (en secondes dans le montage), et les champs utiles (les autres en chaîne vide ou liste vide).`,
		schema: SCHEMA,
		delaiMs: 6 * 60 * 1000
	});
	return (r.elements ?? []).filter((e) => ['logo', 'site', 'app'].includes(e.type) && Number(e.debut) >= 0 && Number(e.duree) > 0);
}

// ------------------------------------------------------------------ fabrication

async function envoyer(nom: string, fichier: string, type: string): Promise<string> {
	const taille = (await stat(fichier)).size;
	const { id } = await postJson<{ id: string }>('/images', { nom, taille, type });
	await api(`/images/${id}/fichier`, { method: 'PUT', headers: { 'content-type': type }, body: await readFile(fichier) });
	return id;
}

async function recuperer(url: string, fichier: string): Promise<string | null> {
	const rep = await fetch(url, { headers: NAVIGATEUR, redirect: 'follow' });
	if (!rep.ok) return null;
	const type = (rep.headers.get('content-type') ?? '').split(';')[0].trim();
	await writeFile(fichier, Buffer.from(await rep.arrayBuffer()));
	return type;
}

const domaine = (site: string) => site.replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim();

/**
 * Logo officiel d'une marque : d'abord celui de sa page Wikipédia (logo officiel, souvent en SVG net),
 * sinon l'image « logo » de l'en-tête de son site (qui doit porter le nom de la marque).
 */
export async function trouverLogo(site: string, dossier: string, marque = ''): Promise<{ fichier: string; type: string } | null> {
	if (marque) {
		for (const langue of ['fr', 'en', 'nl']) {
			try {
				const api = `https://${langue}.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages|pageprops&piprop=original&titles=${encodeURIComponent(marque)}`;
				const d = (await (await fetch(api, { headers: { 'user-agent': 'RushCut/1.0 (montage video personnel)' } })).json()) as { query?: { pages?: Record<string, { original?: { source: string }; pageprops?: { disambiguation?: string } }> } };
				const pageW = Object.values(d.query?.pages ?? {})[0];
				const src = pageW?.original?.source;
				// Le logo d'une entreprise est en général l'image principale de sa page, avec « logo » dans le nom.
				if (src && !pageW?.pageprops?.disambiguation && /logo/i.test(decodeURIComponent(src))) {
					const f = join(dossier, `logo-wiki${src.endsWith('.svg') ? '.svg' : ''}`);
					const type = await recuperer(src, f).catch(() => null);
					if (type && /^image\//.test(type)) return { fichier: f, type };
				}
			} catch {
				/* langue suivante */
			}
		}
	}
	const base = `https://${domaine(site)}`;
	const rep = await fetch(base, { headers: NAVIGATEUR, redirect: 'follow' });
	if (!rep.ok) return null;
	const html = await rep.text();
	const absolu = (u: string) => new URL(u.replace(/&amp;/g, '&'), rep.url).toString();
	const candidats: string[] = [];
	for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
		const balise = m[0];
		const src = /\bsrc=["']([^"']+)["']/i.exec(balise)?.[1];
		const nomMarque = marque.toLowerCase().replace(/[^a-z0-9]/g, '');
		if (src && /logo/i.test(balise) && !/data:/.test(src) && (!nomMarque || balise.toLowerCase().replace(/[^a-z0-9]/g, '').includes(nomMarque))) candidats.push(absolu(src));
	}
	// SVG en premier (net à toute taille), puis les grandes icônes PNG.
	candidats.sort((a, b) => Number(/\.svg/i.test(b)) - Number(/\.svg/i.test(a)));
	for (const [i, u] of candidats.slice(0, 6).entries()) {
		const f = join(dossier, `logo${i}`);
		const type = await recuperer(u, f).catch(() => null);
		if (type && /^image\/(svg\+xml|png|jpeg|webp)$/.test(type) && (await stat(f)).size > 300) return { fichier: f, type };
	}
	return null;
}

/** Images officielles d'une app (App Store belge) : icône et captures d'écran. */
export async function imagesApp(app: string, dossier: string, nombre: number): Promise<{ icone: string | null; captures: string[]; nom: string } | null> {
	const rep = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(app)}&country=be&entity=software&limit=3&lang=fr_fr`);
	if (!rep.ok) return null;
	const d = (await rep.json()) as { results?: { trackName: string; artworkUrl512?: string; screenshotUrls?: string[] }[] };
	const r = d.results?.[0];
	if (!r) return null;
	let icone: string | null = null;
	if (r.artworkUrl512) {
		const f = join(dossier, 'icone.jpg');
		if ((await recuperer(r.artworkUrl512, f).catch(() => null))?.startsWith('image/')) icone = f;
	}
	const captures: string[] = [];
	for (const [i, u] of (r.screenshotUrls ?? []).slice(0, Math.max(1, nombre)).entries()) {
		const f = join(dossier, `capture${i}.jpg`);
		if ((await recuperer(u, f).catch(() => null))?.startsWith('image/')) captures.push(f);
	}
	return { icone, captures, nom: r.trackName };
}

/**
 * Capture animée d'un site : un navigateur ouvre la page, accepte les cookies, trouve le lien ou le
 * bouton voulu (au besoin en suivant un lien), puis filme : défilement doux jusqu'au bouton, curseur
 * qui s'y pose, cercle qui l'entoure. Renvoie une vidéo MP4 (sans son) ou null si le site résiste.
 */
export async function filmerSite(site: string, page: string, cible: string[], dossier: string, portrait: boolean): Promise<{ fichier: string; note: string } | null> {
	const { chromium } = await import('playwright-core');
	const navigateur = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
	const mots = cible.map((c) => c.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')).filter(Boolean);
	const vue = portrait ? { width: 390, height: 780 } : { width: 1280, height: 760 };
	const contexte = { viewport: vue, deviceScaleFactor: portrait ? 2 : 1, locale: 'fr-BE', userAgent: NAVIGATEUR['user-agent'], isMobile: portrait, hasTouch: portrait };
	const accepterCookies = async (p: import('playwright-core').Page) => {
		for (const sel of ['#onetrust-accept-btn-handler', 'button:has-text("Tout accepter")', 'button:has-text("Accepter")', 'button:has-text("Accept all")', 'button:has-text("J\'accepte")', 'button:has-text("OK")']) {
			const b = p.locator(sel).first();
			if (await b.isVisible({ timeout: 800 }).catch(() => false)) {
				await b.click({ timeout: 2000 }).catch(() => undefined);
				await p.waitForTimeout(600);
				return;
			}
		}
	};
	// Repère l'élément le plus pertinent dont le texte contient un des mots visés.
	// Code exécuté DANS la page : écrit en texte (l'outil qui lance TypeScript ajoute sinon des fonctions
	// d'aide que la page ne connaît pas).
	const SCRIPT_TROUVER = `(mots, titreSiRien) => {
		const norm = (t) => t.toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/\\s+/g, ' ').trim();
		const els = Array.from(document.querySelectorAll('a, button, [role=button], h1, h2, h3'));
		let best = null;
		els.forEach((el, i) => {
			const r = el.getBoundingClientRect();
			if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') return;
			const t = norm(el.innerText || el.getAttribute('aria-label') || '');
			if (!t || t.length > 80) return;
			const trouve = mots.reduce((s, m) => s + (t.includes(m) ? 10 + m.length : 0), 0);
			if (!trouve) return;
			// On montre le contenu principal, jamais le menu, le fil d'Ariane ou le pied de page.
			if (el.closest('footer, nav, header, [class*="breadcrumb"], [class*="footer"], [aria-label*="readcrumb"], [role="navigation"]')) return;
			const score = trouve + (el.tagName === 'A' || el.tagName === 'BUTTON' ? 2 : 0) + (/^H[12]$/.test(el.tagName) ? 4 : 0) - t.length / 40 - (r.top + window.scrollY) / 3000;
			if (!best || score > best.score) best = { i, score, href: el.href || null };
		});
		if (!best && titreSiRien) {
			// Sur la bonne page sans bouton précis : on entoure son titre.
			const i = els.findIndex((el) => el.tagName === 'H1' && el.getBoundingClientRect().height);
			if (i >= 0) best = { i, score: 1, href: null };
		}
		if (!best) return null;
		els.forEach((el) => el.removeAttribute('data-rushcut'));
		els[best.i].setAttribute('data-rushcut', 'cible');
		return { href: best.href, texte: (els[best.i].innerText || '').trim().slice(0, 60) };
	}`;
	// La page peut se recharger (cookies acceptés, redirection) pendant qu'on la lit : on réessaie.
	const evaluer = async (p: import('playwright-core').Page, code: string): Promise<unknown> => {
		for (let i = 0; ; i++) {
			try {
				return await p.evaluate(code);
			} catch (e) {
				if (i >= 3 || !/context was destroyed|navigation/i.test((e as Error).message)) throw e;
				await p.waitForLoadState('domcontentloaded').catch(() => undefined);
				await p.waitForTimeout(1500);
			}
		}
	};
	// Le site s'ouvre parfois dans une autre langue : on passe en français si un lien le permet.
	const enFrancais = async (p: import('playwright-core').Page) => {
		const lang = String(await evaluer(p, 'document.documentElement.lang || ""')).toLowerCase();
		if (lang.startsWith('fr')) return;
		const href = (await evaluer(p, `(() => { const a = document.querySelector('a[hreflang^="fr"], link[rel="alternate"][hreflang^="fr"]') || Array.from(document.querySelectorAll('a')).find((x) => /^(fr|français|francais)$/i.test((x.innerText || '').trim())); return a ? a.href : null; })()`)) as string | null;
		if (href) {
			await p.goto(href, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
			await p.waitForTimeout(2000);
		}
	};
	// Tous les liens de la page (menus cachés et pied de page compris) dont le texte ou l'adresse parle de la cible.
	const SCRIPT_LIENS = `(mots) => {
		const norm = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
		const res = [];
		for (const a of Array.from(document.querySelectorAll('a[href]'))) {
			const t = norm(a.innerText || a.textContent || a.getAttribute('aria-label'));
			const h = norm(decodeURIComponent(a.getAttribute('href') || ''));
			let score = 0;
			for (const m of mots) {
				if (t.includes(m)) score += 20 + m.length;
				if (h.includes(m.replace(/ /g, '-'))) score += 10 + m.length;
			}
			if (score && a.href.startsWith('http')) res.push({ href: a.href, score });
		}
		res.sort((x, y) => y.score - x.score);
		return res[0] ? res[0].href : null;
	}`;
	const chercherLien = async (p: import('playwright-core').Page) => (await evaluer(p, `(${SCRIPT_LIENS})(${JSON.stringify(mots)})`)) as string | null;
	// Recours : le plan du site (sitemap), puis une recherche internet limitée au site (comme le ferait une personne).
	const racine = domaine(site).replace(/^www\./, '');
	const duSite = (u: string) => {
		try {
			return new URL(u).hostname.endsWith(racine);
		} catch {
			return false;
		}
	};
	const enUrl = mots.map((m) => m.replace(/ /g, '-'));
	const meilleure = (urls: string[]) =>
		urls
			.filter(duSite)
			.map((u) => ({ u, score: enUrl.reduce((sc, m) => sc + (decodeURIComponent(u).toLowerCase().includes(m) ? 10 + m.length : 0), 0) + (/\/fr[/_]/.test(u) ? 3 : 0) - u.length / 200 }))
			.filter((x) => x.score >= 10)
			.sort((a, b) => b.score - a.score)[0]?.u ?? null;
	const planDuSite = async (): Promise<string | null> => {
		try {
			const robots = await (await fetch(`https://${domaine(site)}/robots.txt`, { headers: NAVIGATEUR })).text().catch(() => '');
			const aLire = [...robots.matchAll(/^sitemap:\s*(\S+)/gim)].map((x) => x[1]);
			if (!aLire.length) aLire.push(`https://${domaine(site)}/sitemap.xml`);
			const urls: string[] = [];
			for (let i = 0; i < aLire.length && i < 25; i++) {
				const xml = await (await fetch(aLire[i], { headers: NAVIGATEUR })).text().catch(() => '');
				const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((x) => x[1].replace(/&amp;/g, '&'));
				if (/<sitemapindex/i.test(xml)) aLire.push(...locs.filter((l) => !/\/(nl|en|de)[/_-]/i.test(l)).slice(0, 30));
				else urls.push(...locs);
			}
			const u = meilleure(urls);
			if (process.env.DEBUG_HABILLAGE) console.log(`plan du site : ${urls.length} pages lues, retenue : ${u}`);
			return u;
		} catch {
			return null;
		}
	};
	const rechercheWeb = async (): Promise<string | null> => {
		for (const moteur of [`https://www.bing.com/search?setlang=fr&q=${encodeURIComponent(`site:${racine} ${cible[0] ?? ''}`)}`, `https://html.duckduckgo.com/html/?q=${encodeURIComponent(`site:${racine} ${cible[0] ?? ''}`)}`]) {
			try {
				const html = await (await fetch(moteur, { headers: NAVIGATEUR })).text();
				const liens = [...html.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((x) => x[1].replace(/&amp;/g, '&')).concat([...html.matchAll(/uddg=([^&"]+)/g)].map((x) => decodeURIComponent(x[1])));
				const u = meilleure(liens) ?? liens.find(duSite) ?? null;
				if (process.env.DEBUG_HABILLAGE) console.log(`recherche ${new URL(moteur).hostname} : ${liens.filter(duSite).length} liens du site, retenu : ${u}`);
				if (u) return u;
			} catch {
				/* moteur suivant */
			}
		}
		return null;
	};
	const trouver = async (p: import('playwright-core').Page, titreSiRien = false) => (await evaluer(p, `(${SCRIPT_TROUVER})(${JSON.stringify(mots)}, ${titreSiRien})`)) as { href: string | null; texte: string } | null;
	try {
		// 1) Repérage (sans filmer) : la bonne page et l'élément à montrer.
		const ctx1 = await navigateur.newContext(contexte);
		const p1 = await ctx1.newPage();
		const depart = page && /^https?:\/\//.test(page) ? page : `https://${domaine(site)}`;
		const r1 = await p1.goto(depart, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
		if (!r1 || r1.status() >= 400) {
			await ctx1.close();
			return null;
		}
		await p1.waitForTimeout(2500);
		await accepterCookies(p1);
		await enFrancais(p1);
		await accepterCookies(p1);
		let url = p1.url();
		let el = await trouver(p1);
		if (!el) {
			// Pas de bouton visible : un lien caché (menu, pied de page), sinon une recherche sur le site.
			const lien = (await chercherLien(p1)) ?? (await planDuSite()) ?? (await rechercheWeb());
			if (lien) el = { href: lien, texte: '' };
		}
		if (process.env.DEBUG_HABILLAGE)
			console.log('repérage :', url, await evaluer(p1, `JSON.stringify({ lang: document.documentElement.lang, titre: document.title, liens: document.querySelectorAll('a').length, exemples: Array.from(document.querySelectorAll('a, button')).map((x) => (x.innerText || '').trim()).filter((t) => t && t.length < 40).slice(0, 60) })`), el);
		// Le lien mène à une autre page (ex. « Prendre rendez-vous ») : on la suit et on y cherche le bouton.
		if (el?.href && !el.href.startsWith('javascript') && new URL(el.href).pathname !== new URL(url).pathname) {
			const r2 = await p1.goto(el.href, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
			if (r2 && r2.status() < 400) {
				await p1.waitForTimeout(2500);
				await accepterCookies(p1);
				url = p1.url();
				// Sur la bonne page : le bouton s'il y en a un, sinon la page elle-même (son titre).
				el = (await trouver(p1)) ?? { href: null, texte: '' };
			}
		}
		const etat = await ctx1.storageState();
		await ctx1.close();
		if (!el) return null;

		// 2) Le film : on revient sur la page (cookies déjà acceptés) et on fait la démonstration.
		const ctx2 = await navigateur.newContext({ ...contexte, storageState: etat, recordVideo: { dir: dossier, size: portrait ? { width: 390, height: 780 } : { width: 1280, height: 760 } } });
		const debutFilm = Date.now();
		const p2 = await ctx2.newPage();
		await p2.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
		await p2.waitForTimeout(2500);
		await accepterCookies(p2);
		const trouve = await trouver(p2, true);
		const debutDemo = (Date.now() - debutFilm) / 1000;
		await evaluer(p2, 'window.scrollTo({ top: 0 })');
		await p2.waitForTimeout(700);
		if (trouve) {
			await evaluer(p2, `document.querySelector('[data-rushcut]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })`);
			await p2.waitForTimeout(1400);
			await evaluer(p2, `(() => {
				const el = document.querySelector('[data-rushcut]');
				if (!el) return;
				const r = el.getBoundingClientRect();
				const style = document.createElement('style');
				style.textContent = '@keyframes rcPulse{0%{transform:scale(.9);opacity:0}30%{opacity:1}100%{transform:scale(1.06);opacity:1}}' +
					'#rc-cercle{position:fixed;z-index:2147483647;border:4px solid #ff5c35;border-radius:14px;box-shadow:0 0 0 6px rgba(255,92,53,.25);pointer-events:none;animation:rcPulse .6s ease-out forwards}' +
					'#rc-curseur{position:fixed;z-index:2147483647;width:26px;height:26px;pointer-events:none;transition:left 1s cubic-bezier(.3,.8,.3,1),top 1s cubic-bezier(.3,.8,.3,1)}';
				document.head.appendChild(style);
				const c = document.createElement('div');
				c.id = 'rc-curseur';
				c.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2l16 9-7 2-3 7z" fill="#111" stroke="#fff" stroke-width="1.5"/></svg>';
				c.style.left = (window.innerWidth * 0.75) + 'px';
				c.style.top = (window.innerHeight * 0.85) + 'px';
				document.body.appendChild(c);
				requestAnimationFrame(() => requestAnimationFrame(() => {
					c.style.left = (r.left + r.width * 0.6) + 'px';
					c.style.top = (r.top + r.height * 0.55) + 'px';
				}));
				setTimeout(() => {
					const o = document.createElement('div');
					o.id = 'rc-cercle';
					o.style.left = (r.left - 10) + 'px';
					o.style.top = (r.top - 8) + 'px';
					o.style.width = (r.width + 20) + 'px';
					o.style.height = (r.height + 16) + 'px';
					document.body.appendChild(o);
				}, 1100);
			})()`);
			await p2.waitForTimeout(3200);
		} else await p2.waitForTimeout(2500);
		const video = await p2.video()?.path();
		await ctx2.close();
		if (!video) return null;
		const sortie = join(dossier, 'site.mp4');
		await lancer('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', debutDemo.toFixed(2), '-i', video, '-an', '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-movflags', '+faststart', sortie]);
		return { fichier: sortie, note: trouve ? `« ${trouve.texte} » sur ${new URL(url).hostname}` : `page ${new URL(url).hostname}` };
	} catch (e) {
		console.log(`capture du site impossible : ${(e as Error).message.slice(0, 160)}`);
		return null;
	} finally {
		await navigateur.close();
	}
}

/** Fabrique les éléments décidés et les pose dans le montage. Renvoie le montage et un mot pour Nicolas. */
export async function habiller(m: Montage, brief: Brief, dossier: string, analyses: Record<string, AnalyseRush> = {}): Promise<{ montage: Montage; resume: string }> {
	const { images } = await api<{ images: { id: string; nom: string; type_mime: string | null }[] }>('/images');
	const logos = images.filter((i) => i.type_mime?.startsWith('image/'));
	let elements: ElementHabillage[] = [];
	try {
		elements = await deciderHabillage(m, brief, logos);
	} catch (e) {
		console.log(`habillage : pas de décision (${(e as Error).message.slice(0, 120)})`);
		return { montage: m, resume: '' };
	}
	console.log(`habillage : ${elements.length} élément(s) décidé(s) (${elements.map((e) => e.type).join(', ') || 'aucun'})`);
	await mkdir(dossier, { recursive: true });
	const faits: ElementHabillage[] = [];
	const notes: string[] = [];
	for (const [k, e] of elements.slice(0, 4).entries()) {
		const d = join(dossier, `e${k}`);
		await mkdir(d, { recursive: true });
		try {
			if (e.type === 'logo') {
				const nom = (e.marque || domaine(e.site)).trim();
				const existant = logos.find((l) => l.nom.toLowerCase().includes(nom.toLowerCase()) || nom.toLowerCase().includes(l.nom.toLowerCase()));
				let id = existant?.id ?? null;
				if (!id && e.site) {
					const l = await trouverLogo(e.site, d, nom);
					if (l) id = await envoyer(`Logo ${nom} (auto)`, l.fichier, l.type);
				}
				if (id) faits.push({ ...e, image_id: id });
				else notes.push(`logo ${nom} introuvable`);
			} else if (e.type === 'site') {
				const f = await filmerSite(e.site, e.page, e.cible, d, m.format === '9:16' || m.format === '4:5');
				if (f) {
					faits.push({ ...e, image_id: await envoyer(`Site ${domaine(e.site)} — ${e.cible[0] ?? ''} (auto)`.slice(0, 120), f.fichier, 'video/mp4'), note: f.note });
					console.log(`site filmé : ${f.note}`);
				} else notes.push(`le site ${domaine(e.site)} n’a pas pu être filmé`);
			} else if (e.type === 'app') {
				const a = await imagesApp(e.app, d, Math.max(1, e.etapes.length));
				const captures: string[] = [];
				let icone: string | undefined;
				if (a) {
					for (const [i, c] of a.captures.entries()) captures.push(await envoyer(`${a.nom} — image ${i + 1} (auto)`.slice(0, 120), c, 'image/jpeg'));
					if (a.icone) icone = await envoyer(`${a.nom} — icône (auto)`.slice(0, 120), a.icone, 'image/jpeg');
				}
				if (e.etapes.length) faits.push({ ...e, captures, icone });
				if (!a) notes.push(`app ${e.app} introuvable sur l’App Store (étapes sans images)`);
			}
		} catch (x) {
			console.log(`élément ${e.type} impossible : ${(x as Error).message.slice(0, 120)}`);
		}
	}
	await rm(dossier, { recursive: true, force: true }).catch(() => undefined);
	const montage = placerHabillage(m, faits, (t) => sujetA(m, analyses, t));
	const n = (montage.images.filter((i) => i.auto).length + montage.encarts.filter((x) => x.auto).length) as number;
	const resume = n ? ` J’ai ajouté ${n} élément${n > 1 ? 's' : ''} à l’écran (${faits.map((f) => (f.type === 'logo' ? `logo ${f.marque}` : f.type === 'site' ? `le site ${domaine(f.site)}` : `les étapes dans ${f.app}`)).join(', ')}).` : '';
	return { montage, resume: resume + (notes.length ? ` (Pas pu : ${notes.join(' ; ')}.)` : '') };
}

// ------------------------------------------------------------------ essai seul (workflow d'essai)
if (process.argv[2] === '--essai') {
	const dossier = '/tmp/rushcut-habillage';
	await mkdir(dossier, { recursive: true });
	const site = process.argv[3] ?? 'proximus.be';
	const cible = (process.argv[4] ?? 'rendez-vous').split('|');
	const l = await trouverLogo(site, dossier, process.argv[6] ?? 'Proximus').catch((e) => (console.log('logo :', (e as Error).message), null));
	console.log('logo :', l ? `${l.type}, ${(await stat(l.fichier)).size} octets` : 'introuvable');
	if (l) await writeFile(join(dossier, `logo.${l.type.includes('svg') ? 'svg' : 'png'}`), await readFile(l.fichier));
	for (const portrait of [false, true]) {
		const d = join(dossier, portrait ? 'portrait' : 'paysage');
		await mkdir(d, { recursive: true });
		const f = await filmerSite(site, '', cible, d, portrait);
		console.log(`site (${portrait ? 'vertical' : 'horizontal'}) :`, f ? f.note : 'échec');
	}
	const a = await imagesApp(process.argv[5] ?? 'MyProximus', dossier, 3).catch(() => null);
	console.log('app :', a ? `${a.nom}, icône ${a.icone ? 'oui' : 'non'}, ${a.captures.length} capture(s)` : 'introuvable');
	console.log('fichiers :', (await readdir(dossier, { recursive: true })).join(', '));
}
