// Import RAPIDE d'une vidéo (quelques secondes, même pour un long fichier 4K) :
// au lieu de réencoder toute la vidéo, l'appareil lit seulement
//  - le son (léger, pour la transcription),
//  - une image clé toutes les quelques secondes (planches pour l'IA, miniature, vignettes),
//  - des mesures simples (luminosité, netteté, changements de plan).
// L'aperçu dans l'éditeur utilise directement la vidéo d'origine de l'appareil.
import {
	ALL_FORMATS,
	BlobSource,
	BufferTarget,
	CanvasSink,
	Conversion,
	EncodedPacketSink,
	Input,
	Mp4OutputFormat,
	Output,
	getFirstEncodableAudioCodec
} from 'mediabunny';
import type { Metadonnees } from '../api';
import { nombreImages } from '../montage/longues';
import { cadenceStandard, lireGps, texteBrut } from './analyse';
import { VideoIllisible } from './preparer';

export interface ResultatRapide {
	audio: Blob | null;
	planches: Blob[];
	miniature: Blob;
	vignettes: Blob;
	metadonnees: Metadonnees & Record<string, unknown>;
}

const L = 384;
const H = 216;
const COURT = 36;
/** Bande de vignettes : une image plus large que 16 000 points est refusée par Safari. */
const MAX_VIGNETTES = 90;

function versJpeg(canvas: HTMLCanvasElement, qualite = 0.72): Promise<Blob> {
	return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('image impossible'))), 'image/jpeg', qualite));
}

/** Instants visés : 36 au plus pour une courte vidéo, un toutes les 4 s (360 au plus) pour une longue. */
export function instantsVises(duree: number): number[] {
	if (duree <= 0) return [0];
	const max = nombreImages(duree, COURT);
	const pas = Math.max(2.5, duree / max);
	const out: number[] = [];
	for (let t = Math.min(0.5, duree / 2); t < duree - 0.1 && out.length < max; t += pas) out.push(t);
	return out.length ? out : [duree / 2];
}

/** Mesures d'une petite image : luminosité moyenne et « netteté » (variance du laplacien). */
export function mesurerImage(px: Uint8ClampedArray, l: number, h: number): { lum: number; lap: number; hist: number[] } {
	const gris = new Float32Array(l * h);
	const hist = new Array(64).fill(0);
	let somme = 0;
	for (let i = 0; i < l * h; i++) {
		const r = px[i * 4];
		const g = px[i * 4 + 1];
		const b = px[i * 4 + 2];
		const y = 0.299 * r + 0.587 * g + 0.114 * b;
		gris[i] = y;
		somme += y;
		hist[(r >> 6) * 16 + (g >> 6) * 4 + (b >> 6)]++;
	}
	let m = 0;
	let m2 = 0;
	let n = 0;
	for (let y = 1; y < h - 1; y++)
		for (let x = 1; x < l - 1; x++) {
			const i = y * l + x;
			const v = 4 * gris[i] - gris[i - 1] - gris[i + 1] - gris[i - l] - gris[i + l];
			m += v;
			m2 += v * v;
			n++;
		}
	const moy = m / Math.max(1, n);
	return { lum: somme / (l * h) / 255, lap: m2 / Math.max(1, n) - moy * moy, hist: hist.map((c) => c / (l * h)) };
}

/** Distance entre deux histogrammes (0 = identiques, 1 = complètement différents). */
export function distance(a: number[], b: number[]): number {
	let d = 0;
	for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
	return d / 2;
}

function nouvellePlanche(): HTMLCanvasElement {
	const p = document.createElement('canvas');
	p.width = L * 3;
	p.height = H * 3;
	const ctx = p.getContext('2d')!;
	ctx.fillStyle = '#000';
	ctx.fillRect(0, 0, p.width, p.height);
	return p;
}

export async function preparerRapide(fichier: File, progres: (etape: 'lecture' | 'images' | 'son', p: number) => void): Promise<ResultatRapide> {
	progres('lecture', 0);
	const input = new Input({ source: new BlobSource(fichier), formats: ALL_FORMATS });
	let video;
	try {
		video = await input.getPrimaryVideoTrack();
	} catch {
		throw new VideoIllisible('format inconnu');
	}
	if (!video || !(await video.canDecode())) throw new VideoIllisible('décodage impossible');
	const audioPiste = await input.getPrimaryAudioTrack().catch(() => null);
	const sonLisible = audioPiste ? await audioPiste.canDecode().catch(() => false) : false;
	const duree = await input.computeDuration();
	const stats = await video.computePacketStats(120).catch(() => null);
	const fps = stats?.averagePacketRate ?? 30;
	const hdr = await video.hasHighDynamicRange().catch(() => false);
	const espace = await video.getColorSpace().catch(() => ({}) as VideoColorSpaceInit);
	const tags = await input.getMetadataTags().catch(() => ({}) as Awaited<ReturnType<Input['getMetadataTags']>>);
	const raw = tags.raw as Record<string, unknown> | undefined;
	const date = tags.creationTime ?? tags.date ?? (fichier.lastModified ? new Date(fichier.lastModified) : null);
	const largeur = video.displayWidth;
	const hauteur = video.displayHeight;

	// 1) Images clés seulement (aucun réencodage de la vidéo)
	progres('images', 0);
	const paquets = new EncodedPacketSink(video);
	const temps = new Set<number>();
	for (const t of instantsVises(duree)) {
		const p = await paquets.getKeyPacket(t, { metadataOnly: true }).catch(() => null);
		// L'image clé est la plus rapide à lire ; si elle est loin (capture d'écran, vidéo déjà exportée),
		// on lit l'image exacte : sinon plusieurs instants donneraient la même image.
		temps.add(p && t - p.timestamp <= 1.2 ? Math.max(0, p.timestamp) : t);
	}
	const instants = [...temps].sort((a, b) => a - b);
	const sink = new CanvasSink(video, { width: L, height: H, fit: 'contain', poolSize: 2 });
	// Une seule planche en mémoire à la fois : elle devient un fichier léger dès qu'elle est pleine.
	const blobsPlanches: Blob[] = [];
	let planche: HTMLCanvasElement | null = null;
	const mesures: { t: number; luminosite: number; nettete: number; mouvement: number; son_db: number }[] = [];
	const laps: number[] = [];
	const plans: number[] = [];
	let histPrec: number[] | null = null;
	const petit = document.createElement('canvas');
	petit.width = 96;
	petit.height = 54;
	const pctx = petit.getContext('2d', { willReadFrequently: true })!;
	const lV = Math.max(2, Math.round((90 * largeur) / hauteur));
	const bande = document.createElement('canvas');
	const saut = Math.ceil(instants.length / MAX_VIGNETTES);
	const nbVignettes = Math.ceil(instants.length / saut);
	bande.width = lV * nbVignettes;
	bande.height = 90;
	const bctx = bande.getContext('2d')!;
	let miniature: HTMLCanvasElement | null = null;
	let i = 0;
	for await (const c of sink.canvasesAtTimestamps(instants)) {
		const t = instants[i];
		if (c) {
			planche ??= nouvellePlanche();
			const ctx = planche.getContext('2d')!;
			const x = (i % 9) % 3;
			const y = Math.floor((i % 9) / 3);
			ctx.drawImage(c.canvas, x * L, y * H, L, H);
			ctx.fillStyle = 'rgba(0,0,0,0.6)';
			ctx.fillRect(x * L + 6, y * H + 6, 74, 26);
			ctx.fillStyle = '#fff';
			ctx.font = '600 18px -apple-system, Arial, sans-serif';
			ctx.fillText(`${t.toFixed(1)} s`, x * L + 12, y * H + 25);
			// vignette (recadrée pour remplir) et mesures
			const src = c.canvas;
			const sw = src.width;
			const sh = src.height;
			const ratio = largeur / hauteur;
			const cw = Math.min(sw, sh * ratio);
			const ch = cw / ratio;
			if (i % saut === 0) bctx.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, (i / saut) * lV, 0, lV, 90);
			pctx.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, 96, 54);
			const m = mesurerImage(pctx.getImageData(0, 0, 96, 54).data, 96, 54);
			laps.push(m.lap);
			mesures.push({ t, luminosite: Math.round(m.lum * 1000) / 1000, nettete: 0, mouvement: 0, son_db: -60 });
			if (histPrec && distance(histPrec, m.hist) > 0.45) plans.push(Math.round(t * 100) / 100);
			histPrec = m.hist;
			if (!miniature && (t >= Math.min(1, duree * 0.1) || i === instants.length - 1)) {
				miniature = document.createElement('canvas');
				miniature.height = 270;
				miniature.width = Math.round((270 * largeur) / hauteur);
				miniature.getContext('2d')!.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, miniature.width, 270);
			}
		}
		i++;
		if (i % 9 === 0 || i === instants.length) {
			blobsPlanches.push(await versJpeg(planche ?? nouvellePlanche(), 0.7));
			planche = null;
		}
		progres('images', i / instants.length);
	}
	// Netteté relative au rush : seuls les plans bien plus flous que les autres sont signalés.
	const tries = [...laps].sort((a, b) => a - b);
	const mediane = tries[Math.floor(tries.length / 2)] || 1;
	mesures.forEach((m, k) => (m.nettete = Math.round(Math.min(1, laps[k] / (mediane * 0.8)) * 1000) / 1000));

	// 2) Son seul (léger), pour la transcription
	let audio: Blob | null = null;
	if (sonLisible) {
		progres('son', 0);
		const codec = await getFirstEncodableAudioCodec(['aac', 'opus', 'pcm-s16'], { numberOfChannels: 1, sampleRate: 24000 });
		if (codec) {
			const sortie = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
			const conv = await Conversion.init({
				input,
				output: sortie,
				tracks: 'primary',
				video: { discard: true },
				audio: { codec, numberOfChannels: 1, sampleRate: codec === 'pcm-s16' ? 16000 : 24000, ...(codec === 'pcm-s16' ? {} : { bitrate: 48_000 }), forceTranscode: true },
				showWarnings: false
			});
			if (conv.isValid) {
				conv.onProgress = (p) => progres('son', p);
				await conv.execute();
				const b = (sortie.target as BufferTarget).buffer;
				if (b) audio = new Blob([b], { type: 'audio/mp4' });
			}
		}
	}

	const fichiers = ['miniature.jpg', 'vignettes.jpg', ...blobsPlanches.map((_, k) => `planche${k + 1}.jpg`), ...(audio ? ['audio.m4a'] : [])];
	return {
		audio,
		planches: blobsPlanches,
		miniature: await versJpeg(miniature ?? nouvellePlanche(), 0.8),
		vignettes: await versJpeg(bande, 0.7),
		metadonnees: {
			duree,
			largeur,
			hauteur,
			orientation: largeur > hauteur ? 'paysage' : largeur < hauteur ? 'portrait' : 'carre',
			fps: Math.round(fps * 100) / 100,
			fps_cible: cadenceStandard(fps),
			codec: video.codec ?? null,
			hdr: hdr ? (String(espace.transfer) === 'pq' ? 'PQ' : 'HLG') : null,
			dolby_vision: false,
			date_prise: date ? date.toISOString() : null,
			gps: lireGps(texteBrut(raw, ['com.apple.quicktime.location.ISO6709', '©xyz', 'location'])),
			appareil: texteBrut(raw, ['com.apple.quicktime.model', '©mod', 'model', 'Make']) ?? (/^G[HXL]\d{6}\./i.test(fichier.name) ? 'GoPro' : null),
			son: Boolean(audioPiste),
			intervalle_vignettes: nbVignettes ? duree / nbVignettes : 1,
			cles: instants.map((t) => Math.round(t * 100) / 100),
			mesures,
			plans,
			fichiers,
			nom_original: fichier.name,
			modifie_le: fichier.lastModified || null
		} as ResultatRapide['metadonnees']
	};
}
