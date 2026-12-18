// Compositeur d'image pour l'export LOCAL : dessine une image finale du montage sur un canvas, à
// l'instant t, à partir des images sources déjà décodées + des logos/images. On reprend les mêmes
// réglages que l'aperçu (looks, sous-titres, textes) pour que le rendu colle à ce que Nicolas voit.
// Volontairement proche de src/montage/rendu/Composition.tsx. Pur sauf le dessin (canvas).
import { placer, tempsSource } from './plan';
import { fondSansRecadrageAbusif, filtreFondFlou } from './rendu/fond';
import { renduLook } from './rendu/looks';
import type { Montage } from './schema';

export type Image2D = HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface SourcesRendu {
	width: number;
	height: number;
	/** Image source d'un plan à l'instant `tSource` (secondes dans le rush), ou null. */
	frame: (rushId: string, tSource: number) => Image2D | null;
	/** Logo / image / capture de la bibliothèque, par son id. */
	bitmap: (id: string) => Image2D | null;
	police?: (nom: string) => string;
}

const largeurImg = (i: Image2D) => ('width' in i ? i.width : (i as ImageBitmap).width);
const hauteurImg = (i: Image2D) => ('height' in i ? i.height : (i as ImageBitmap).height);

/** Dessine une image source dans un cadre (remplir = couvre, contain = entier) avec cadrage/zoom. */
function dessinerVideo(ctx: Ctx, img: Image2D, W: number, H: number, fond: 'remplir' | 'flou' | 'noir', cad: { x: number; y: number; zoom: number }, zoomSup = 1) {
	const iw = largeurImg(img);
	const ih = hauteurImg(img);
	if (!iw || !ih) return;
	const zoom = (cad.zoom || 1) * zoomSup;
	// Ne jamais zoomer-couper une source très verticale (ou horizontale) dans un cadre de forme différente :
	// « remplir » couperait l'essentiel (ex. interview filmée en portrait dans un montage 16:9) → image
	// entière sur fond flou. S'applique même à un montage déjà fabriqué resté en « remplir ».
	fond = fondSansRecadrageAbusif(fond, iw, ih, W, H);
	if (fond === 'flou' || fond === 'noir') {
		if (fond === 'flou') {
			// Fond : la même image étirée et TRÈS floutée (on ne doit plus distinguer l'image sur les côtés).
			ctx.save();
			ctx.filter = filtreFondFlou(W, H);
			const couvre = Math.max(W / iw, H / ih) * 1.3;
			ctx.drawImage(img, (W - iw * couvre) / 2, (H - ih * couvre) / 2, iw * couvre, ih * couvre);
			ctx.restore();
		} else {
			ctx.fillStyle = '#000';
			ctx.fillRect(0, 0, W, H);
		}
		// Image entière au centre.
		const ech = Math.min(W / iw, H / ih) * zoom;
		const w = iw * ech;
		const h = ih * ech;
		ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
		return;
	}
	// Remplir : on couvre tout le cadre, centré sur (x,y).
	const ech = Math.max(W / iw, H / ih) * zoom;
	const w = iw * ech;
	const h = ih * ech;
	const x = (W - w) * (cad.x ?? 0.5);
	const y = (H - h) * (cad.y ?? 0.5);
	ctx.drawImage(img, x, y, w, h);
}

/** Zoom d'accent (punch-in) à l'instant t du plan. */
function zoomAccent(accents: Montage['clips'][number]['accents'], tPlan: number): number {
	for (const a of accents ?? []) {
		if (tPlan < a.t || tPlan > a.t + a.duree) continue;
		const e = Math.min(1, (tPlan - a.t) / 0.06);
		return 1 + (a.zoom - 1) * e;
	}
	return 1;
}

/** Zoom/translation des effets simples (les plus voyants sont approchés). */
function effet(clip: Montage['clips'][number], tPlan: number, duree: number): { zoom: number; dx: number; flash: number } {
	let zoom = 1;
	let dx = 0;
	let flash = 0;
	for (const e of clip.effets ?? []) {
		const p = duree > 0 ? tPlan / duree : 0;
		const i = e.intensite ?? 0.5;
		if (e.type === 'zoom_avant') zoom *= 1 + 0.12 * i * p;
		else if (e.type === 'zoom_arriere') zoom *= 1 + 0.12 * i * (1 - p);
		else if (e.type === 'ken_burns') zoom *= 1 + 0.08 * i * p;
		else if (e.type === 'punch_in') zoom *= 1 + 0.12 * i;
		else if (e.type === 'secousse') dx = Math.sin(tPlan * 40) * 6 * i;
		else if (e.type === 'flash') flash = Math.max(0, 1 - tPlan / 0.25) * i;
		else if (e.type === 'glitch') dx = (Math.random() - 0.5) * 8 * i;
	}
	return { zoom, dx, flash };
}

function arrondi(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
	ctx.beginPath();
	ctx.moveTo(x + r, y);
	ctx.arcTo(x + w, y, x + w, y + h, r);
	ctx.arcTo(x + w, y + h, x, y + h, r);
	ctx.arcTo(x, y + h, x, y, r);
	ctx.arcTo(x, y, x + w, y, r);
	ctx.closePath();
}

/** Mise en avant : image du dessous floutée/assombrie, l'élément en grand au centre (jamais sur un visage). */
function miseEnAvant(ctx: Ctx, W: number, H: number, apparue: number, dessiner: (opac: number) => void) {
	ctx.save();
	ctx.fillStyle = `rgba(0,0,0,${0.42 * apparue})`;
	ctx.fillRect(0, 0, W, H);
	ctx.restore();
	dessiner(apparue);
}

const NORM = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Dessine une image complète du montage à l'instant t. */
export function dessinerImage(ctx: Ctx, montage: Montage, t: number, s: SourcesRendu) {
	const { width: W, height: H } = s;
	const police = s.police ?? ((n) => n);
	ctx.clearRect(0, 0, W, H);
	ctx.fillStyle = '#000';
	ctx.fillRect(0, 0, W, H);

	const places = placer(montage.clips);
	const place = (() => {
		let trouve = places[0] ?? null;
		for (const p of places) if (p.debut <= t + 1e-6 && t < p.debut + p.duree) trouve = p;
		return trouve;
	})();

	// --- 1. Plan principal (+ fondu d'entrée depuis le plan précédent / du noir)
	if (place) {
		const clip = place.clip;
		const tPlan = t - place.debut;
		const img = s.frame(clip.rush_id, tempsSource(place, t));
		const look = renduLook(clip.look);
		const z = zoomAccent(clip.accents, tPlan);
		const ef = effet(clip, tPlan, place.duree);
		ctx.save();
		ctx.filter = look.filtre || 'none';
		if (ef.dx) ctx.translate(ef.dx, 0);
		if (img) dessinerVideo(ctx, img, W, H, clip.fond, clip.cadrage ?? { x: 0.5, y: 0.5, zoom: 1 }, z * ef.zoom);
		ctx.restore();
		if (look.calque) {
			ctx.save();
			ctx.globalCompositeOperation = 'soft-light';
			ctx.globalAlpha = look.calque.opacite;
			ctx.fillStyle = look.calque.couleur;
			ctx.fillRect(0, 0, W, H);
			ctx.restore();
		}
		if (ef.flash > 0) {
			ctx.save();
			ctx.globalAlpha = ef.flash;
			ctx.fillStyle = '#fff';
			ctx.fillRect(0, 0, W, H);
			ctx.restore();
		}
		// Transition d'entrée (fondu / fondu au noir / flash) sur les premières fractions du plan.
		const tr = clip.transition;
		if (tr && tr.type !== 'coupe' && tPlan < tr.duree) {
			const p = tPlan / tr.duree; // 0 → 1
			if (tr.type === 'fondu_noir' || tr.type === 'fondu') {
				ctx.save();
				ctx.globalAlpha = 1 - p;
				ctx.fillStyle = tr.type === 'fondu_noir' ? '#000' : '#000';
				ctx.fillRect(0, 0, W, H);
				ctx.restore();
			} else if (tr.type === 'flash') {
				ctx.save();
				ctx.globalAlpha = 1 - p;
				ctx.fillStyle = '#fff';
				ctx.fillRect(0, 0, W, H);
				ctx.restore();
			}
		}
	}

	// --- 2. Superpositions (plans de coupe : plein écran ou mise en avant « carte »)
	for (const sp of montage.superpositions) {
		const duree = (sp.sortie - sp.entree) / (sp.vitesse || 1);
		if (t < sp.debut || t > sp.debut + duree) continue;
		const local = t - sp.debut;
		const img = s.frame(sp.rush_id, sp.entree + local * (sp.vitesse || 1));
		if (!img) continue;
		const apparue = Math.min(1, local / 0.3) * Math.min(1, (sp.debut + duree - t) / 0.3 + 1);
		if (sp.style === 'carte') {
			const portrait = H > W;
			const largeur = W * (portrait ? 0.86 : 0.7);
			const hauteur = (largeur * hauteurImg(img)) / Math.max(1, largeurImg(img));
			miseEnAvant(ctx, W, H, Math.min(1, local / 0.35), () => {
				const x = (W - largeur) / 2;
				const y = (H - hauteur) / 2 - H * 0.05;
				ctx.save();
				arrondi(ctx, x, y, largeur, Math.min(hauteur, H * 0.7), Math.min(W, H) * 0.03);
				ctx.clip();
				ctx.drawImage(img, x, y, largeur, (largeur * hauteurImg(img)) / Math.max(1, largeurImg(img)));
				ctx.restore();
			});
		} else {
			ctx.save();
			ctx.globalAlpha = Math.max(0, Math.min(1, apparue));
			dessinerVideo(ctx, img, W, H, 'remplir', sp.cadrage ?? { x: 0.5, y: 0.5, zoom: 1 });
			ctx.restore();
		}
	}

	// --- 3. Logos et images de la bibliothèque
	for (const im of montage.images ?? []) {
		if (t < im.debut || t > im.debut + im.duree) continue;
		const bmp = s.bitmap(im.image_id);
		if (!bmp) continue;
		const local = t - im.debut;
		const apparue = Math.min(1, local / 0.3) * Math.min(1, (im.debut + im.duree - t) / 0.3 + 0.0001 + 1);
		const marge = Math.min(W, H) * 0.05;
		if (im.cadre === 'carte') {
			const portrait = H > W;
			const largeur = W * (portrait ? 0.88 : 0.72);
			const ratio = hauteurImg(bmp) / Math.max(1, largeurImg(bmp));
			const hauteur = Math.min(largeur * ratio, H * 0.7);
			miseEnAvant(ctx, W, H, Math.min(1, local / 0.35), () => {
				const w = Math.min(largeur, hauteur / ratio);
				const x = (W - w) / 2;
				const y = (H - w * ratio) / 2 - H * 0.04;
				ctx.drawImage(bmp, x, y, w, w * ratio);
			});
		} else {
			const w = W * im.taille;
			const ratio = hauteurImg(bmp) / Math.max(1, largeurImg(bmp));
			const p = im.position;
			const x = p.endsWith('gauche') ? marge : p === 'centre' || p === 'haut' ? (W - w) / 2 : W - w - marge;
			const y = p.startsWith('bas') ? H - w * ratio - marge - H * 0.12 : p === 'centre' ? (H - w * ratio) / 2 : marge;
			ctx.save();
			ctx.globalAlpha = Math.max(0, Math.min(1, apparue));
			if (im.cadre === 'pastille') {
				const pad = w * 0.12;
				ctx.fillStyle = 'rgba(255,255,255,0.96)';
				arrondi(ctx, x - pad, y - pad, w + pad * 2, w * ratio + pad * 2, w * 0.14);
				ctx.fill();
			}
			ctx.drawImage(bmp, x, y, w, w * ratio);
			ctx.restore();
		}
	}

	// --- 4. Encarts « étapes » (approché : cadre sombre + titre + étapes + capture)
	for (const e of montage.encarts ?? []) {
		if (t < e.debut || t > e.debut + e.duree) continue;
		dessinerEncart(ctx, e, W, H, t - e.debut, s, police);
	}

	// --- 5. Textes
	for (const txt of montage.textes) {
		if (t < txt.debut || t > txt.debut + txt.duree) continue;
		dessinerTexte(ctx, txt, W, H, police);
	}

	// --- 6. Sous-titres
	const st = montage.sous_titres;
	if (st?.actif) {
		const lignes = st.pistes[st.langue] ?? st.pistes[st.langue_origine] ?? [];
		const ligne = lignes.find((l) => t >= l.debut && t < l.fin);
		if (ligne) dessinerSousTitre(ctx, ligne, st.style, W, H, t, police);
	}
}

function dessinerTexte(ctx: Ctx, txt: Montage['textes'][number], W: number, H: number, police: (n: string) => string) {
	const u = Math.min(W, H) / 1080;
	const tailles: Record<string, number> = { titre: 64, gros: 90, chapitre: 54, lieu: 42, date: 36, legende: 40 };
	const taille = (tailles[txt.style] ?? 48) * (txt.taille || 1) * u;
	ctx.save();
	ctx.font = `${txt.style === 'titre' || txt.style === 'gros' ? 800 : 600} ${taille}px ${police(txt.police ?? 'Inter')}, sans-serif`;
	ctx.textAlign = txt.style === 'lieu' ? 'left' : 'center';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = txt.couleur || '#fff';
	ctx.strokeStyle = 'rgba(0,0,0,0.85)';
	ctx.lineWidth = Math.max(2, taille * 0.06);
	ctx.shadowColor = 'rgba(0,0,0,0.55)';
	ctx.shadowBlur = taille * 0.25;
	const x = txt.style === 'lieu' ? W * 0.06 : W / 2;
	const y = txt.position === 'haut' ? H * 0.16 : txt.position === 'bas' ? H * 0.82 : H / 2;
	ctx.lineJoin = 'round';
	ctx.strokeText(txt.texte, x, y);
	ctx.fillStyle = txt.couleur || '#fff';
	ctx.fillText(txt.texte, x, y);
	ctx.restore();
}

function dessinerSousTitre(ctx: Ctx, ligne: { texte: string; cle?: boolean }, style: Montage['sous_titres']['style'], W: number, H: number, t: number, police: (n: string) => string) {
	const bas = style.position === 'bas';
	const taille = Math.min(W, H) * (bas ? 0.052 : 0.085) * (style.taille || 1);
	const texte = ligne.texte.replace(/[.,;:…]+$/, '');
	ctx.save();
	ctx.font = `${bas ? 700 : 800} ${taille}px ${police(style.police || 'Inter')}, sans-serif`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	const portrait = H > W;
	const y = bas ? H - (portrait ? H * 0.15 : H * 0.065) - taille : H * 0.58;
	const couleur = ligne.cle ? style.surlignage || '#ffd400' : style.couleur || '#fff';
	ctx.lineJoin = 'round';
	ctx.lineWidth = Math.max(1.5, taille * (bas ? 0.07 : 0.035));
	ctx.strokeStyle = 'rgba(0,0,0,0.9)';
	ctx.shadowColor = 'rgba(0,0,0,0.6)';
	ctx.shadowBlur = taille * 0.2;
	ctx.strokeText(texte, W / 2, y);
	ctx.shadowBlur = 0;
	ctx.fillStyle = couleur;
	ctx.fillText(texte, W / 2, y);
	ctx.restore();
}

function dessinerEncart(ctx: Ctx, e: Montage['encarts'][number], W: number, H: number, local: number, s: SourcesRendu, police: (n: string) => string) {
	const u = Math.min(W, H) / 1080;
	const apparue = Math.min(1, local / 0.35) * Math.min(1, (e.duree - local) / 0.3 + 1);
	ctx.save();
	ctx.fillStyle = `rgba(0,0,0,${0.42 * Math.min(1, apparue)})`;
	ctx.fillRect(0, 0, W, H);
	const n = Math.max(1, e.etapes.length);
	const active = Math.min(n - 1, Math.floor(Math.max(0, local - 0.4) / ((e.duree - 0.6) / n)));
	const capId = e.captures[Math.min(e.captures.length - 1, active)];
	const cap = capId ? s.bitmap(capId) : null;
	const portrait = H > W;
	const telH = portrait ? H * 0.42 : H * 0.6;
    const telW = telH * 0.48;
	const boiteW = Math.min(W * 0.9, telW + 520 * u);
	const x0 = (W - boiteW) / 2;
	const y0 = (H - telH) / 2;
	if (cap) {
		ctx.save();
		arrondi(ctx, x0, y0, telW, telH, telW * 0.12);
		ctx.clip();
		const ech = Math.max(telW / largeurImg(cap), telH / hauteurImg(cap));
		ctx.drawImage(cap, x0 + (telW - largeurImg(cap) * ech) / 2, y0, largeurImg(cap) * ech, hauteurImg(cap) * ech);
		ctx.restore();
	}
	const tx = cap ? x0 + telW + 30 * u : x0;
	ctx.fillStyle = '#fff';
	ctx.textBaseline = 'top';
	ctx.textAlign = 'left';
	if (e.titre) {
		ctx.font = `800 ${38 * u}px ${police('Inter')}, sans-serif`;
		ctx.fillText(e.titre, tx, y0 + 10 * u);
	}
	ctx.font = `600 ${30 * u}px ${police('Inter')}, sans-serif`;
	e.etapes.forEach((etape, i) => {
		const yy = y0 + (70 + i * 54) * u;
		ctx.globalAlpha = i <= active ? 1 : 0.4;
		ctx.fillStyle = i === active ? '#ff5c35' : 'rgba(255,255,255,0.22)';
		ctx.beginPath();
		ctx.arc(tx + 22 * u, yy + 15 * u, 20 * u, 0, Math.PI * 2);
		ctx.fill();
		ctx.fillStyle = '#fff';
		ctx.fillText(`${i + 1}`, tx + 16 * u, yy + 4 * u);
		ctx.fillText(etape, tx + 52 * u, yy + 2 * u);
	});
	ctx.restore();
}
