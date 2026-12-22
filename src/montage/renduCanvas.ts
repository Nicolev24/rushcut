// Compositeur d'image de l'export SUR L'APPAREIL : dessine une image finale du montage sur un canvas.
// Il suit pas à pas src/montage/rendu/Composition.tsx (l'aperçu) : mêmes tailles, mêmes animations,
// mêmes transitions, même look. Toute modification visuelle doit être faite des DEUX côtés.
// Le flou est calculé ici, sur une petite image : il marche aussi sur iPad et iPhone, où Safari ignore
// le réglage « filter » des canvas.
import { enImages, placer, type Place } from './plan';
import type { Effet, Encart, ImageEcran, LigneSousTitre, Montage, Superposition, Texte } from './schema';
import { fondSansRecadrageAbusif, rayonFlou } from './rendu/fond';
import { renduLook } from './rendu/looks';
import { TAILLES_TEXTE, couperEnLignes, ligneEnValeur, policeTexte, rampe, ressort, zoomAccent } from './rendu/regles';

export type Image2D = HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
type Ctx = OffscreenCanvasRenderingContext2D;

export interface SourcesRendu {
	width: number;
	height: number;
	/** Image source du moment pour un plan ou une superposition (par son id), ou null. */
	image: (idPlan: string) => Image2D | null;
	/** Logo / image / capture de la bibliothèque, par son id. */
	bitmap: (id: string) => Image2D | null;
}

/** Un élément à l'écran entre deux numéros d'image (fin exclue). */
interface Element<T> {
	debut: number;
	fin: number;
	v: T;
}

export interface RenduPrepare {
	montage: Montage;
	fps: number;
	plans: Element<Place>[];
	superpositions: Element<Superposition>[];
	textes: Element<Texte>[];
	images: Element<ImageEcran>[];
	encarts: Element<Encart>[];
	lignes: (LigneSousTitre & { enValeur: boolean })[];
}

/** Calcule une fois pour toutes ce qui apparaît et quand, en numéros d'image (comme l'aperçu). */
export function preparerRendu(montage: Montage, fps: number): RenduPrepare {
	const bloc = <T,>(v: T, debut: number, duree: number): Element<T> => {
		const d = enImages(debut, fps);
		return { debut: d, fin: d + Math.max(1, enImages(duree, fps)), v };
	};
	const st = montage.sous_titres;
	const lignes = st.actif ? (st.pistes[st.langue] ?? st.pistes[st.langue_origine] ?? []) : [];
	const avecCles = lignes.some((l) => l.cle);
	return {
		montage,
		fps,
		plans: placer(montage.clips).map((p) => {
			const d = enImages(p.debut, fps);
			return { debut: d, fin: d + Math.max(1, enImages(p.debut + p.duree, fps) - d), v: p };
		}),
		superpositions: montage.superpositions.map((s) => bloc(s, s.debut, (s.sortie - s.entree) / s.vitesse)),
		textes: montage.textes.map((t) => bloc(t, t.debut, t.duree)),
		images: montage.images.map((i) => bloc(i, i.debut, i.duree)),
		encarts: montage.encarts.map((e) => bloc(e, e.debut, e.duree)),
		lignes: lignes.map((l, i) => ({ ...l, enValeur: avecCles ? l.cle : ligneEnValeur(l.texte, i) }))
	};
}

export const visibles = <T,>(liste: Element<T>[], f: number): Element<T>[] => liste.filter((e) => f >= e.debut && f < e.fin);

const POLICE = (n: string) => `'${n}', -apple-system, 'Helvetica Neue', Arial, sans-serif`;
const DEG = Math.PI / 180;

// ------------------------------------------------------------------ calques de travail et filtres

const reserve = new Map<string, OffscreenCanvas>();
/** Canvas de travail réutilisé d'une image à l'autre (vidé). */
function calque(nom: string, w: number, h: number, lecture = false): { c: OffscreenCanvas; x: Ctx } {
	let c = reserve.get(nom);
	if (!c) reserve.set(nom, (c = new OffscreenCanvas(w, h)));
	if (c.width !== w || c.height !== h) {
		c.width = w;
		c.height = h;
	}
	const x = c.getContext('2d', lecture ? { willReadFrequently: true } : undefined)!;
	x.setTransform(1, 0, 0, 1, 0, 0);
	x.globalAlpha = 1;
	x.globalCompositeOperation = 'source-over';
	x.clearRect(0, 0, w, h);
	x.imageSmoothingQuality = 'high';
	return { c, x };
}

let filtreConnu: boolean | null = null;
/** Le navigateur sait-il appliquer un filtre de couleur en dessinant ? (Safari : non) */
function filtreDisponible(ctx: Ctx): boolean {
	return (filtreConnu ??= 'filter' in ctx);
}

/** Matrice de couleur équivalente à une suite de filtres CSS (brightness, contrast, saturate, grayscale, sepia). */
export function matriceFiltre(filtre: string): number[] {
	let m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]; // 3 lignes de [r, g, b, décalage]
	const puis = (n: number[]) => {
		const r: number[] = [];
		for (let l = 0; l < 3; l++)
			for (let c = 0; c < 4; c++) r.push(n[l * 4] * m[c] + n[l * 4 + 1] * m[4 + c] + n[l * 4 + 2] * m[8 + c] + (c === 3 ? n[l * 4 + 3] : 0));
		m = r;
	};
	const melange = (a: number[], k: number) => a.map((v, i) => v * k + ([0, 5, 10].includes(i) ? 1 - k : 0));
	const gris = [0.213, 0.715, 0.072, 0, 0.213, 0.715, 0.072, 0, 0.213, 0.715, 0.072, 0];
	for (const [, nom, val] of filtre.matchAll(/([a-z]+)\(([-0-9.]+)\)/g)) {
		const k = Number(val);
		if (nom === 'brightness') puis([k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0]);
		else if (nom === 'contrast') puis([k, 0, 0, 0.5 - k / 2, 0, k, 0, 0.5 - k / 2, 0, 0, k, 0.5 - k / 2]);
		else if (nom === 'saturate') puis(melange(gris, 1 - k));
		else if (nom === 'grayscale') puis(melange(gris, k));
		else if (nom === 'sepia') puis(melange([0.393, 0.769, 0.189, 0, 0.349, 0.686, 0.168, 0, 0.272, 0.534, 0.131, 0], k));
	}
	return m;
}

function appliquerMatrice(px: Uint8ClampedArray, m: number[]) {
	for (let i = 0; i < px.length; i += 4) {
		const r = px[i];
		const g = px[i + 1];
		const b = px[i + 2];
		px[i] = m[0] * r + m[1] * g + m[2] * b + m[3] * 255;
		px[i + 1] = m[4] * r + m[5] * g + m[6] * b + m[7] * 255;
		px[i + 2] = m[8] * r + m[9] * g + m[10] * b + m[11] * 255;
	}
}

/** Flou doux (trois passages de moyenne, bords prolongés) sur une petite image. */
export function flouterPixels(px: Uint8ClampedArray, w: number, h: number, rayon: number) {
	const r = Math.max(1, Math.round(rayon));
	const n = 2 * r + 1;
	const tmp = new Uint8ClampedArray(px.length);
	const passe = (src: Uint8ClampedArray, dst: Uint8ClampedArray, long: number, larg: number, pas: number, saut: number) => {
		for (let l = 0; l < larg; l++)
			for (let c = 0; c < 4; c++) {
				const o = l * saut + c;
				let s = src[o] * (r + 1);
				for (let i = 1; i <= r; i++) s += src[o + Math.min(long - 1, i) * pas];
				for (let i = 0; i < long; i++) {
					dst[o + i * pas] = s / n;
					s += src[o + Math.min(long - 1, i + r + 1) * pas] - src[o + Math.max(0, i - r) * pas];
				}
			}
	};
	for (let k = 0; k < 3; k++) {
		passe(px, tmp, w, h, 4, w * 4);
		passe(tmp, px, h, w, w * 4, 4);
	}
}

/**
 * Version floutée d'un dessin W×H : dessiné en petit, flouté, à agrandir ensuite. `sigma` est le rayon
 * CSS (écart-type). Le résultat est le même partout, et rapide même en 4K.
 */
function imageFloue(W: number, H: number, sigma: number, filtre: string, dessiner: (x: Ctx) => void): OffscreenCanvas {
	const e = Math.min(1, 5 / Math.max(0.5, sigma));
	const w = Math.max(2, Math.round(W * e));
	const h = Math.max(2, Math.round(H * e));
	const { c, x } = calque('flou', w, h, true);
	x.save();
	x.scale(w / W, h / H);
	dessiner(x);
	x.restore();
	const d = x.getImageData(0, 0, w, h);
	if (sigma >= 0.5) flouterPixels(d.data, w, h, sigma * e);
	if (filtre) appliquerMatrice(d.data, matriceFiltre(filtre));
	x.putImageData(d, 0, 0);
	return c;
}

// ------------------------------------------------------------------ vidéo

/** Dessine l'image source dans un cadre W×H (couvre, ou entière sur fond flou / noir). */
function dessinerVideo(ctx: Ctx, img: Image2D, W: number, H: number, fond: 'remplir' | 'flou' | 'noir', cad: { x: number; y: number; zoom: number }) {
	const iw = img.width;
	const ih = img.height;
	if (!iw || !ih) return;
	if (fond === 'flou') {
		const e = Math.max(W / iw, H / ih) * 1.3;
		const f = imageFloue(W, H, rayonFlou(W, H), 'brightness(0.55) saturate(1.2)', (x) => x.drawImage(img, (W - iw * e) / 2, (H - ih * e) / 2, iw * e, ih * e));
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(f, 0, 0, W, H);
	}
	const remplir = fond === 'remplir';
	const e = remplir ? Math.max(W / iw, H / ih) : Math.min(W / iw, H / ih);
	const w = iw * e;
	const h = ih * e;
	ctx.save();
	if (cad.zoom > 1) {
		ctx.translate(cad.x * W, cad.y * H);
		ctx.scale(cad.zoom, cad.zoom);
		ctx.translate(-cad.x * W, -cad.y * H);
	}
	ctx.drawImage(img, (W - w) * (remplir ? cad.x : 0.5), (H - h) * (remplir ? cad.y : 0.5), w, h);
	ctx.restore();
}

/** Dessine avec un filtre de couleur, même quand le navigateur ne sait pas filtrer un canvas. */
function avecFiltre(ctx: Ctx, W: number, H: number, filtre: string, dessiner: (x: Ctx) => void) {
	if (filtreDisponible(ctx)) {
		// Calque à part : le filtre s'applique une fois à l'ensemble, comme en CSS.
		const { c, x } = calque('filtre', W, H);
		dessiner(x);
		ctx.save();
		ctx.filter = filtre;
		ctx.drawImage(c, 0, 0);
		ctx.restore();
		return;
	}
	const { c, x } = calque('filtre', W, H, true);
	dessiner(x);
	const d = x.getImageData(0, 0, W, H);
	appliquerMatrice(d.data, matriceFiltre(filtre));
	x.putImageData(d, 0, 0);
	ctx.drawImage(c, 0, 0);
}

const hasard = (n: number) => {
	const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
	return x - Math.floor(x);
};

function mouvement(effets: Effet[], f: number, duree: number, fps: number) {
	let zoom = 1;
	let tx = 0;
	let ty = 0;
	let blanc = 0;
	let glitch = 0;
	const p = duree > 0 ? Math.min(1, f / duree) : 0;
	for (const e of effets) {
		const k = e.intensite;
		if (e.type === 'zoom_avant') zoom *= 1 + 0.2 * k * p;
		else if (e.type === 'zoom_arriere') zoom *= 1 + 0.2 * k * (1 - p);
		else if (e.type === 'ken_burns') {
			zoom *= 1.05 + 0.12 * k * p;
			tx -= 3 * k * p;
			ty -= 2 * k * p;
		} else if (e.type === 'punch_in') zoom *= p > 0.45 ? 1 + 0.25 * k : 1;
		else if (e.type === 'secousse') {
			tx += (hasard(f) - 0.5) * 2.4 * k;
			ty += (hasard(f + 0.5) - 0.5) * 2.4 * k;
			zoom *= 1 + 0.03 * k;
		} else if (e.type === 'flash') blanc = Math.max(blanc, 0.9 * (0.5 + k / 2) * (1 - rampe(f, 0, 0.25 * fps)));
		else if (e.type === 'glitch') glitch = f < 0.35 * fps && hasard(Math.floor(f / 2) + 7) > 0.35 ? k : 0;
	}
	return { zoom, tx, ty, blanc, glitch };
}

function voile(ctx: Ctx, W: number, H: number, couleur: string, opacite: number, melange: GlobalCompositeOperation = 'source-over') {
	if (opacite <= 0) return;
	ctx.save();
	ctx.globalAlpha = Math.min(1, opacite);
	ctx.globalCompositeOperation = melange;
	ctx.fillStyle = couleur;
	ctx.fillRect(0, 0, W, H);
	ctx.restore();
}

function dessinerPlan(ctx: Ctx, r: RenduPrepare, e: Element<Place>, f: number, s: SourcesRendu) {
	const { width: W, height: H } = s;
	const clip = e.v.clip;
	const local = f - e.debut;
	const img = s.image(clip.id);
	const look = renduLook(clip.look ?? r.montage.look);
	const m = mouvement(clip.effets, local, e.fin - e.debut, r.fps);
	const zoom = m.zoom * zoomAccent(clip.accents, local / r.fps / clip.vitesse);

	const contenu = (x: Ctx) => {
		if (!img) {
			voile(x, W, H, '#111', 1);
			return;
		}
		const fond = fondSansRecadrageAbusif(clip.fond, img.width, img.height, W, H);
		const image = (y: Ctx) => {
			y.save();
			y.translate(W / 2 + (m.tx / 100) * W, H / 2 + (m.ty / 100) * H);
			y.scale(zoom, zoom);
			y.translate(-W / 2, -H / 2);
			dessinerVideo(y, img, W, H, fond, clip.cadrage);
			if (m.glitch > 0) {
				y.globalCompositeOperation = 'screen';
				y.globalAlpha = 0.55;
				if (filtreDisponible(y)) y.filter = 'hue-rotate(160deg) saturate(3)';
				y.translate((m.glitch * 2.5 * W) / 100, 0);
				dessinerVideo(y, img, W, H, fond === 'flou' ? 'noir' : fond, clip.cadrage);
			}
			y.restore();
		};
		avecFiltre(x, W, H, look.filtre, image);
		if (look.calque) voile(x, W, H, look.calque.couleur, look.calque.opacite, 'soft-light');
		voile(x, W, H, '#fff', m.blanc);
	};

	const trF = enImages(e.v.transition, r.fps);
	const type = clip.transition?.type ?? 'coupe';
	if (type === 'coupe' || trF <= 0 || local >= trF) return contenu(ctx);
	const p = local / trF;
	const { c, x } = calque('plan', W, H);
	contenu(x);
	const poser = (opacite: number, dx = 0, echelle = 1, flou = 0) => {
		ctx.save();
		ctx.globalAlpha = Math.max(0, Math.min(1, opacite));
		ctx.translate(W / 2 + dx * W, H / 2);
		ctx.scale(echelle, echelle);
		if (flou > 0.5) ctx.drawImage(imageFloue(W, H, (flou * Math.min(W, H)) / 1080, '', (y) => y.drawImage(c, 0, 0)), -W / 2, -H / 2, W, H);
		else ctx.drawImage(c, -W / 2, -H / 2);
		ctx.restore();
	};
	if (type === 'fondu') poser(p);
	else if (type === 'glissement') poser(1, 1 - p);
	else if (type === 'zoom') poser(p * 1.5, 0, 1.35 - 0.35 * p);
	else if (type === 'whip') poser(1, (1 - p) * 1.1, 1, (1 - p) * 18);
	else if (type === 'flou') poser(p, 0, 1, (1 - p) * 24);
	else {
		// fondu au noir / flash : le plan change au milieu, caché par la couleur
		if (p >= 0.5) poser(1);
		voile(ctx, W, H, type === 'flash' ? '#fff' : '#000', p < 0.5 ? p * 2 : (1 - p) * 2);
	}
}

// ------------------------------------------------------------------ mise en avant, superpositions, images

function chemin(ctx: Ctx, x: number, y: number, w: number, h: number, rayon: number) {
	const r = Math.max(0, Math.min(rayon, w / 2, h / 2));
	ctx.beginPath();
	ctx.moveTo(x + r, y);
	ctx.arcTo(x + w, y, x + w, y + h, r);
	ctx.arcTo(x + w, y + h, x, y + h, r);
	ctx.arcTo(x, y + h, x, y, r);
	ctx.arcTo(x, y, x + w, y, r);
	ctx.closePath();
}

function ombre(ctx: Ctx, u: number, dy: number, flou: number, alpha: number) {
	ctx.shadowColor = `rgba(0,0,0,${alpha})`;
	ctx.shadowOffsetY = dy * u;
	ctx.shadowBlur = flou * u;
}

/** L'image du dessous est floutée et assombrie ; `dessiner` reçoit le centre où poser le contenu. */
function miseEnAvant(ctx: Ctx, W: number, H: number, t: number, duree: number, dessiner: (cx: number, cy: number) => void) {
	const sortie = 1 - rampe(t, duree - 0.3, duree);
	const k = rampe(t, 0, 0.35) * sortie;
	if (k > 0.01) {
		const source = ctx.canvas;
		const f = imageFloue(W, H, (22 * k * Math.min(W, H)) / 1080, `brightness(${1 - 0.42 * k})`, (x) => x.drawImage(source, 0, 0));
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(f, 0, 0, W, H);
	}
	const pop = 0.86 + 0.14 * ressort(t, 16, 170);
	ctx.save();
	ctx.globalAlpha = sortie;
	ctx.translate(W / 2, H / 2);
	ctx.scale(pop, pop);
	ctx.translate(-W / 2, -H / 2);
	dessiner(W / 2, H * 0.45);
	ctx.restore();
}

function dessinerSuperposition(ctx: Ctx, r: RenduPrepare, e: Element<Superposition>, f: number, s: SourcesRendu) {
	const { width: W, height: H } = s;
	const img = s.image(e.v.id);
	if (!img) return;
	const t = (f - e.debut) / r.fps;
	const duree = (e.v.sortie - e.v.entree) / e.v.vitesse;
	const look = renduLook(r.montage.look);
	const fond = fondSansRecadrageAbusif('remplir', img.width, img.height, W, H);
	if (e.v.style === 'carte') {
		const u = Math.min(W, H) / 1080;
		const portrait = H > W;
		const l = Math.round(W * (portrait ? 0.86 : 0.7));
		const h = Math.round(portrait ? Math.min(H * 0.5, l * 1.25) : Math.min(H * 0.7, l * 0.5625));
		const { c, x } = calque('carte', l, h);
		avecFiltre(x, l, h, look.filtre, (y) => dessinerVideo(y, img, l, h, fond, e.v.cadrage));
		miseEnAvant(ctx, W, H, t, duree, (cx, cy) => {
			const rayon = Math.min(W, H) * 0.03;
			ctx.save();
			ombre(ctx, u, 24, 70, 0.55);
			ctx.fillStyle = '#000';
			chemin(ctx, cx - l / 2, cy - h / 2, l, h, rayon);
			ctx.fill();
			ctx.restore();
			ctx.save();
			chemin(ctx, cx - l / 2, cy - h / 2, l, h, rayon);
			ctx.clip();
			ctx.drawImage(c, cx - l / 2, cy - h / 2);
			ctx.restore();
		});
		return;
	}
	const opacite = Math.min(rampe(t, 0, 0.2), 1 - rampe(t, duree - 0.2, duree));
	if (opacite <= 0) return;
	const { c, x } = calque('superposition', W, H);
	avecFiltre(x, W, H, look.filtre, (y) => dessinerVideo(y, img, W, H, fond, e.v.cadrage));
	ctx.save();
	ctx.globalAlpha = opacite;
	ctx.drawImage(c, 0, 0);
	ctx.restore();
}

function dessinerImageEcran(ctx: Ctx, r: RenduPrepare, e: Element<ImageEcran>, f: number, s: SourcesRendu) {
	const { width: W, height: H } = s;
	const im = e.v;
	const img = s.bitmap(im.image_id);
	if (!img || !img.width) return;
	const u = Math.min(W, H) / 1080;
	const t = (f - e.debut) / r.fps;
	const ratio = img.height / img.width;
	if (im.cadre === 'carte') {
		const l = W * (H > W ? 0.88 : 0.72);
		const h = Math.min(l * ratio, H * 0.7);
		miseEnAvant(ctx, W, H, t, im.duree, (cx, cy) => {
			const rayon = Math.min(W, H) * 0.025;
			ctx.save();
			ombre(ctx, u, 24, 70, 0.55);
			ctx.fillStyle = '#fff';
			chemin(ctx, cx - l / 2, cy - h / 2, l, h, rayon);
			ctx.fill();
			ctx.restore();
			ctx.save();
			chemin(ctx, cx - l / 2, cy - h / 2, l, h, rayon);
			ctx.clip();
			const w = h / ratio;
			ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
			ctx.restore();
		});
		return;
	}
	const arrivee = im.animation === 'fondu' ? rampe(t, 0, 0.3) : ressort(t, 14, 180);
	const opacite = Math.min(1, arrivee * 1.3) * (1 - rampe(t, im.duree - 0.3, im.duree));
	if (opacite <= 0) return;
	const pastille = im.cadre === 'pastille';
	const w = W * im.taille;
	const bord = pastille ? w * 0.12 : 0;
	const h = (w - 2 * bord) * ratio + 2 * bord;
	const marge = Math.min(W, H) * 0.05;
	const p = im.position;
	const x = p.endsWith('gauche') ? marge : p.endsWith('droite') ? W - w - marge : (W - w) / 2;
	const y = p.startsWith('haut') ? marge : p.startsWith('bas') ? H - h - marge - H * 0.12 : (H - h) / 2;
	ctx.save();
	ctx.globalAlpha = opacite;
	ctx.translate(x + w / 2, y + h / 2);
	if (im.animation === 'glisse') ctx.translate(0, (1 - arrivee) * 30 * u);
	else ctx.scale(0.6 + 0.4 * arrivee, 0.6 + 0.4 * arrivee);
	ctx.save();
	if (pastille) {
		ombre(ctx, u, 8, 22, 0.35);
		ctx.fillStyle = 'rgba(255,255,255,0.96)';
		chemin(ctx, -w / 2, -h / 2, w, h, w * 0.14);
		ctx.fill();
		ctx.restore();
	} else ombre(ctx, u, 6, 18, 0.45);
	ctx.drawImage(img, -w / 2 + bord, -h / 2 + bord, w - 2 * bord, h - 2 * bord);
	if (!pastille) ctx.restore();
	ctx.restore();
}

// ------------------------------------------------------------------ textes

/** Écrit une ligne (x = bord gauche) avec un espacement éventuel entre les lettres. */
function ecrire(ctx: Ctx, mode: 'fill' | 'stroke', texte: string, x: number, y: number, espace = 0) {
	const tracer = (t: string, px: number) => (mode === 'fill' ? ctx.fillText(t, px, y) : ctx.strokeText(t, px, y));
	if (!espace) return tracer(texte, x);
	let px = x;
	for (const l of texte) {
		tracer(l, px);
		px += ctx.measureText(l).width + espace;
	}
}
const largeurTexte = (ctx: Ctx, t: string, espace = 0) => (espace ? [...t].reduce((n, l) => n + ctx.measureText(l).width + espace, 0) : ctx.measureText(t).width);

/** Hauteur de la ligne de base dans une ligne de hauteur `hl` (centrage comme en CSS). */
function ligneDeBase(ctx: Ctx, hl: number, taille: number): number {
	const m = ctx.measureText('Hg');
	const a = m.fontBoundingBoxAscent ?? taille * 0.95;
	const d = m.fontBoundingBoxDescent ?? taille * 0.25;
	return (hl - a - d) / 2 + a;
}

function dessinerTexte(ctx: Ctx, r: RenduPrepare, e: Element<Texte>, f: number, s: SourcesRendu) {
	const { width: W, height: H } = s;
	const t = e.v;
	const fps = r.fps;
	const uo = Math.min(W, H) / 1080;
	const u = W / 1080;
	const n = e.fin - e.debut;
	const local = f - e.debut;
	const complet = t.traductions[r.montage.sous_titres.langue] || t.texte;
	const sortie = 1 - rampe(local, n - 0.35 * fps, n);
	const p = rampe(local, 0, Math.min(0.5 * fps, n / 3));
	let opacite = p * sortie;
	let dy = 0;
	let echelle = 1;
	let texte = complet;
	if (t.animation === 'aucune') opacite = 1;
	else if (t.animation === 'glisse') dy = (1 - p) * 40 * uo;
	else if (t.animation === 'pop') {
		const k = ressort(local / fps, 11, 160);
		opacite = Math.min(1, k * 2) * sortie;
		echelle = 0.6 + 0.4 * k;
	} else if (t.animation === 'zoom') echelle = 1.25 - 0.25 * p;
	else if (t.animation === 'machine') {
		opacite = sortie;
		texte = complet.slice(0, Math.floor(complet.length * rampe(local, 0, Math.max(1, Math.min(n * 0.6, complet.length * 0.05 * fps)))));
	}
	if (opacite <= 0 || !texte) return;
	if (t.style === 'gros' || t.style === 'date') texte = texte.toUpperCase();

	const taille = TAILLES_TEXTE[t.style] * t.taille * u;
	const poids = { titre: 900, gros: 900, date: 600, lieu: 700, legende: 600, chapitre: 700 }[t.style];
	const espace = t.style === 'date' ? taille * 0.3 : 0;
	ctx.save();
	ctx.font = `${t.style === 'chapitre' ? 'italic ' : ''}${poids} ${taille}px ${POLICE(policeTexte(t))}`;
	ctx.textBaseline = 'alphabetic';
	ctx.textAlign = 'left';
	const [padX, padY] = t.style === 'lieu' ? [0.6 * taille, 0.3 * taille] : t.style === 'legende' ? [0.5 * taille, 0.25 * taille] : [0, 0];
	// Décor à gauche (repère du lieu) ou des deux côtés (filets de chapitre).
	const gauche = t.style === 'lieu' ? 1.25 * taille : t.style === 'chapitre' ? 1.7 * taille : 0;
	const droite = t.style === 'chapitre' ? gauche : 0;
	const dispo = (W - 120 * u) * 0.86 - 2 * padX - gauche - droite;
	const lignes = couperEnLignes(texte, dispo, (x) => largeurTexte(ctx, x, espace));
	// Comme dans l'aperçu : un texte de plusieurs lignes occupe toute la largeur disponible.
	const larg = lignes.length > 1 ? Math.max(dispo, ...lignes.map((l) => largeurTexte(ctx, l, espace))) : largeurTexte(ctx, lignes[0], espace);
	const hl = 1.1 * taille;
	const bw = larg + 2 * padX + gauche + droite;
	const bh = lignes.length * hl + 2 * padY;
	const bx = t.style === 'lieu' ? 60 * u : (W - bw) / 2;
	const by = t.position === 'haut' ? 80 * u : t.position === 'bas' ? H - 80 * u - bh : (H - bh) / 2;
	ctx.globalAlpha = Math.min(1, opacite);
	ctx.translate(bx + bw / 2, by + bh / 2 + dy);
	ctx.scale(echelle, echelle);
	ctx.translate(-bw / 2, -bh / 2);
	if (padX) {
		ctx.fillStyle = t.style === 'lieu' ? 'rgba(0,0,0,0.38)' : 'rgba(0,0,0,0.5)';
		chemin(ctx, 0, 0, bw, bh, (t.style === 'lieu' ? 0.35 : 0.25) * taille);
		ctx.fill();
	}
	ctx.fillStyle = t.couleur;
	if (t.style === 'lieu') {
		// Repère de carte (goutte), dessiné dans un carré de 24 unités
		const c = (taille * 0.9) / 24;
		ctx.save();
		ctx.translate(padX, bh / 2 - 12 * c);
		ctx.scale(c, c);
		ctx.beginPath();
		ctx.arc(12, 9, 7, 180 * DEG, 0);
		ctx.bezierCurveTo(19, 14, 12, 22, 12, 22);
		ctx.bezierCurveTo(12, 22, 5, 14, 5, 9);
		ctx.closePath();
		ctx.moveTo(14.5, 9);
		ctx.arc(12, 9, 2.5, 0, 360 * DEG, true);
		ctx.fill('evenodd');
		ctx.restore();
	} else if (t.style === 'chapitre') {
		const ep = Math.max(2, 0.04 * taille);
		ctx.fillRect(0, bh / 2 - ep / 2, 1.2 * taille, ep);
		ctx.fillRect(bw - 1.2 * taille, bh / 2 - ep / 2, 1.2 * taille, ep);
	}
	const base = ligneDeBase(ctx, hl, taille);
	for (const [odY, flou, alpha] of [[2, 12, 0.55], [1, 2, 0.6]] as const) {
		ombre(ctx, uo, odY, flou, alpha);
		lignes.forEach((l, i) => {
			const x = padX + gauche + (t.style === 'lieu' ? 0 : (larg - largeurTexte(ctx, l, espace)) / 2);
			ecrire(ctx, 'fill', l, x, padY + i * hl + base, espace);
		});
	}
	ctx.restore();
}

// ------------------------------------------------------------------ sous-titres

function dessinerSousTitre(ctx: Ctx, r: RenduPrepare, ligne: RenduPrepare['lignes'][number], t: number, s: SourcesRendu) {
	const { width: W, height: H } = s;
	const st = r.montage.sous_titres.style;
	const u = W / 1080;
	const uo = Math.min(W, H) / 1080;
	const reels = st.modele === 'reels';
	const bas = st.position === 'bas';
	const majuscules = st.modele === 'karaoke' || st.modele === 'gros_centre';
	const encadre = st.modele === 'encadre';
	const taille = reels ? Math.min(W, H) * (bas ? 0.052 : 0.085) * st.taille : (st.modele === 'gros_centre' ? 76 : st.modele === 'karaoke' ? 64 : 46) * st.taille * u;
	const poids = reels ? (bas ? 700 : 800) : st.modele === 'classique' ? 600 : 900;
	const hl = taille * (reels ? 1.05 : 1.15);
	const casse = (x: string) => (majuscules ? x.toUpperCase() : x);
	ctx.save();
	ctx.font = `${poids} ${taille}px ${POLICE(st.police)}`;
	ctx.textBaseline = 'alphabetic';
	ctx.textAlign = 'left';
	ctx.lineJoin = 'round';
	const espace = ctx.measureText(' ').width;
	const [padX, padY] = encadre ? [taille * 0.45, taille * 0.2] : [0, 0];
	const max = (W - 80 * u) * (reels ? 0.92 : 0.88) - 2 * padX;

	// Morceaux à placer : les mots un à un (karaoké : le mot prononcé est en couleur), sinon la ligne coupée.
	type Morceau = { texte: string; largeur: number; actif: boolean };
	const rangs: { morceaux: Morceau[]; largeur: number }[] = [];
	const karaoke = st.modele === 'karaoke' && ligne.mots.length > 0;
	if (karaoke) {
		const m = taille * 0.12;
		ligne.mots.forEach((mot, i) => {
			const texte = casse(mot.texte);
			const l = ctx.measureText(texte).width + 2 * m;
			const actif = t >= mot.debut && t < (ligne.mots[i + 1]?.debut ?? ligne.fin);
			const rang = rangs[rangs.length - 1];
			if (rang && rang.largeur + l <= max) {
				rang.morceaux.push({ texte, largeur: l, actif });
				rang.largeur += l;
			} else rangs.push({ morceaux: [{ texte, largeur: l, actif }], largeur: l });
		});
	} else {
		const texte = casse(reels ? ligne.texte.replace(/[.,;:…]+$/, '') : ligne.texte);
		for (const l of couperEnLignes(texte, max, (x) => ctx.measureText(x).width)) {
			const largeur = ctx.measureText(l).width;
			rangs.push({ morceaux: [{ texte: l, largeur, actif: false }], largeur });
		}
	}
	const larg = Math.max(...rangs.map((x) => x.largeur), espace);
	const bh = rangs.length * hl + 2 * padY;
	const bw = larg + 2 * padX;
	let y: number;
	if (reels) y = bas ? H - H * (H > W ? 0.15 : 0.065) - bh : H * (st.position === 'haut' ? 0.16 : 0.58);
	else y = st.position === 'haut' ? 110 * u : st.position === 'centre' ? (H - bh) / 2 : H - 110 * u - bh;
	const pop = reels ? 0.86 + 0.14 * rampe(t - ligne.debut, 0, 0.12) : 1;
	ctx.translate(W / 2, y + bh / 2);
	ctx.scale(pop, pop);
	ctx.translate(-bw / 2, -bh / 2);
	if (encadre) {
		ctx.fillStyle = 'rgba(0,0,0,0.72)';
		chemin(ctx, 0, 0, bw, bh, taille * 0.2);
		ctx.fill();
	}
	const base = ligneDeBase(ctx, hl, taille);
	const couleur = reels && ligne.enValeur ? st.surlignage : st.couleur;
	const contour = st.contour && !encadre;
	ctx.lineWidth = reels ? Math.max(1.5, taille * 0.035) : Math.max(2, taille * 0.07);
	ctx.strokeStyle = reels ? 'rgba(0,0,0,0.85)' : '#000';
	const passe = (fn: (m: Morceau, x: number, yy: number) => void) =>
		rangs.forEach((rang, i) => {
			let x = padX + (larg - rang.largeur) / 2;
			for (const m of rang.morceaux) {
				fn(m, x, padY + i * hl + base);
				x += m.largeur;
			}
		});
	const poser = (m: Morceau, x: number, yy: number) => {
		const marge = karaoke ? taille * 0.12 : 0;
		ctx.save();
		if (m.actif) {
			ctx.translate(x + m.largeur / 2, yy - base + hl / 2);
			ctx.scale(1.08, 1.08);
			ctx.translate(-x - m.largeur / 2, -(yy - base + hl / 2));
		}
		if (contour) ctx.strokeText(m.texte, x + marge, yy);
		ctx.fillStyle = m.actif ? st.surlignage : couleur;
		ctx.fillText(m.texte, x + marge, yy);
		ctx.restore();
	};
	if (!encadre) {
		if (reels) ombre(ctx, uo, 3, 14, 0.6);
		else ombre(ctx, uo, 2, 12, 0.55);
		passe(poser);
	}
	ctx.shadowColor = 'transparent';
	passe(poser);
	ctx.restore();
}

// ------------------------------------------------------------------ encart « étapes »

function dessinerEncart(ctx: Ctx, r: RenduPrepare, el: Element<Encart>, f: number, s: SourcesRendu) {
	const { width: W, height: H } = s;
	const e = el.v;
	const t = (f - el.debut) / r.fps;
	const portrait = H > W;
	const u = Math.min(W, H) / 1080;
	const n = Math.max(1, e.etapes.length);
	const parEtape = (e.duree - 0.6) / n;
	const active = Math.min(n - 1, Math.floor(Math.max(0, t - 0.4) / parEtape));
	const captures = e.captures.filter((c) => s.bitmap(c));
	const capture = captures.length ? s.bitmap(captures[Math.min(captures.length - 1, active)]) : null;
	const telH = H * (portrait ? 0.36 : 0.62);
	const telL = telH * 0.48;
	const pad = 26 * u;
	const police = (poids: number, taille: number) => (ctx.font = `${poids} ${taille * u}px ${POLICE('Inter')}`);

	miseEnAvant(ctx, W, H, t, e.duree, (cx, cy) => {
		ctx.globalAlpha *= 1 - rampe(t, e.duree - 0.35, e.duree);
		const fondA = ctx.globalAlpha;
		ctx.textBaseline = 'alphabetic';
		ctx.textAlign = 'left';
		const colX = capture ? telL + 28 * u : 0;
		const max = W * (portrait ? 0.92 : 0.72) - 2 * pad - colX;
		// Mesures
		const icone = e.icone ? s.bitmap(e.icone) : null;
		police(800, 38);
		const titre = e.titre ? couperEnLignes(e.titre, max - (icone ? 70 * u : 0), (x) => ctx.measureText(x).width) : [];
		const titreL = titre.length ? Math.max(...titre.map((l) => ctx.measureText(l).width)) : 0;
		const titreH = titre.length || icone ? Math.max(titre.length * 41.8 * u, icone ? 56 * u : 0) : 0;
		police(700, 30);
		const rangs = e.etapes.map((x) => couperEnLignes(x, max - 58 * u, (y) => ctx.measureText(y).width));
		const etapesL = rangs.length ? Math.max(...rangs.flat().map((l) => ctx.measureText(l).width)) + 58 * u : 0;
		const hauteurs = rangs.map((l) => Math.max(44 * u, l.length * 36 * u));
		const colL = Math.max(titreL + (icone ? 70 * u : 0), etapesL);
		const colH = (titreH ? titreH + 18 * u : 0) + hauteurs.reduce((a, b) => a + b, 0) + 10 * u * (rangs.length + (titreH ? 0 : 1));
		const bw = 2 * pad + colX + colL;
		const bh = 2 * pad + Math.max(capture ? telH : 0, colH);
		const x0 = cx - bw / 2;
		const y0 = cy - bh / 2;
		ctx.save();
		ombre(ctx, u, 24, 60, 0.45);
		ctx.fillStyle = 'rgba(15,15,20,0.88)';
		chemin(ctx, x0, y0, bw, bh, 34 * u);
		ctx.fill();
		ctx.restore();
		if (capture) {
			const tx = x0 + pad;
			const ty = cy - telH / 2;
			ctx.fillStyle = '#111';
			chemin(ctx, tx, ty, telL, telH, telL * 0.14);
			ctx.fill();
			const b = 6 * u;
			ctx.save();
			chemin(ctx, tx + b, ty + b, telL - 2 * b, telH - 2 * b, telL * 0.14 - b);
			ctx.clip();
			const k = Math.max((telL - 2 * b) / capture.width, (telH - 2 * b) / capture.height);
			ctx.drawImage(capture, tx + telL / 2 - (capture.width * k) / 2, ty + b, capture.width * k, capture.height * k);
			ctx.restore();
		}
		const x = x0 + pad + colX;
		let y = cy - colH / 2;
		if (titreH) {
			if (icone) {
				ctx.save();
				chemin(ctx, x, y + (titreH - 56 * u) / 2, 56 * u, 56 * u, 14 * u);
				ctx.clip();
				ctx.drawImage(icone, x, y + (titreH - 56 * u) / 2, 56 * u, 56 * u);
				ctx.restore();
			}
			police(800, 38);
			ctx.fillStyle = '#fff';
			const b = ligneDeBase(ctx, 41.8 * u, 38 * u);
			titre.forEach((l, i) => ctx.fillText(l, x + (icone ? 70 * u : 0), y + (titreH - titre.length * 41.8 * u) / 2 + i * 41.8 * u + b));
			y += titreH + 18 * u;
		} else y += 10 * u;
		rangs.forEach((lignes, i) => {
			const a = rampe(t, 0.3 + i * parEtape, 0.6 + i * parEtape);
			const enCours = i === active;
			const h = hauteurs[i];
			ctx.save();
			ctx.globalAlpha = fondA * a * (enCours ? 1 : 0.55);
			ctx.translate((1 - a) * 24 * u, 0);
			ctx.fillStyle = enCours ? '#ff5c35' : 'rgba(255,255,255,0.18)';
			ctx.beginPath();
			ctx.arc(x + 22 * u, y + h / 2, 22 * u, 0, Math.PI * 2);
			ctx.fill();
			ctx.fillStyle = '#fff';
			police(800, 24);
			ctx.textAlign = 'center';
			ctx.fillText(String(i + 1), x + 22 * u, y + h / 2 - 18 * u + ligneDeBase(ctx, 36 * u, 24 * u));
			ctx.textAlign = 'left';
			police(enCours ? 700 : 500, 30);
			const b = ligneDeBase(ctx, 36 * u, 30 * u);
			lignes.forEach((l, k) => ctx.fillText(l, x + 58 * u, y + (h - lignes.length * 36 * u) / 2 + k * 36 * u + b));
			ctx.restore();
			y += h + 10 * u;
		});
	});
}

// ------------------------------------------------------------------ image complète

/** Dessine l'image numéro `f` du montage. */
export function dessinerImage(ctx: Ctx, r: RenduPrepare, f: number, s: SourcesRendu) {
	const { width: W, height: H } = s;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.globalAlpha = 1;
	ctx.globalCompositeOperation = 'source-over';
	ctx.fillStyle = '#000';
	ctx.fillRect(0, 0, W, H);
	for (const e of visibles(r.plans, f)) dessinerPlan(ctx, r, e, f, s);
	for (const e of visibles(r.superpositions, f)) dessinerSuperposition(ctx, r, e, f, s);
	for (const e of visibles(r.textes, f)) dessinerTexte(ctx, r, e, f, s);
	for (const e of visibles(r.images, f)) dessinerImageEcran(ctx, r, e, f, s);
	for (const e of visibles(r.encarts, f)) dessinerEncart(ctx, r, e, f, s);
	const t = f / r.fps;
	const ligne = r.lignes.find((l) => t >= l.debut && t < l.fin);
	if (ligne) dessinerSousTitre(ctx, r, ligne, t, s);
}
