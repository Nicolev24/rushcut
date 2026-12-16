// Export LOCAL de la vidéo finale, dans le navigateur (sur l'ordinateur de Nicolas) : plus d'envoi
// dans le cloud. On décode les plans, on dessine chaque image (src/montage/renduCanvas) et on
// ré-encode en MP4 avec mediabunny ; le son est mixé en local. Écrit directement sur le disque
// quand le navigateur le permet (gros vlogs), sinon en mémoire.
import { AudioBufferSource, BlobSource, BufferTarget, CanvasSink, CanvasSource, Input, Mp4OutputFormat, Output, StreamTarget, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, canEncodeVideo } from 'mediabunny';
import { dureeMontage, placer, tempsSource } from '../montage/plan';
import { planExport, partCopiee, type SegmentExport } from '../montage/planExport';
import { dimensions, type Qualite } from '../montage/rendu/dimensions';
import { dessinerImage, type Image2D } from '../montage/renduCanvas';
import { construireSon } from './audioMix';
import type { Montage } from '../montage/schema';

export interface AccesFichiers {
	/** Fichier d'origine d'un rush (sur l'appareil) ou null. */
	fichierRush: (rushId: string) => File | Blob | null;
	/** URL (locale/blob) d'une musique ou voix off. */
	urlAudio: (id: string) => string | null;
	/** URL (locale/blob) d'un logo / image / capture (image fixe ou petite vidéo). */
	urlImage: (id: string) => string | null;
	/** Ce rush est-il une photo (image fixe) plutôt qu'une vidéo ? */
	estPhoto?: (rushId: string) => boolean;
}

export interface OptionsExport {
	qualite: Qualite;
	fps: number;
	onProgress?: (p: number, etape: string) => void;
	/** Fichier de sortie sur le disque (File System Access). Sinon, rendu en mémoire. */
	writable?: WritableStream;
	signal?: AbortSignal;
}

const DEBIT: Record<Qualite, number> = { '720p': 8e6, '1080p': 16e6, '4k': 45e6 };

export function navigateurGereExport(): boolean {
	return typeof VideoEncoder !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof OfflineAudioContext !== 'undefined';
}

async function ouvrirVideo(blob: File | Blob): Promise<Input> {
	return new Input({ source: new BlobSource(blob), formats: (await import('mediabunny')).ALL_FORMATS });
}

/**
 * Est-ce qu'au moins un des rushes utilisés est en HDR (iPhone 4K HDR : HLG ou PQ) ? Dessiner du HDR
 * sur un canvas ordinaire délave/brûle les couleurs (surtout le PQ, irrécupérable). Dans ce cas on
 * repasse par le serveur, qui convertit proprement le HDR en SDR (tonemap). Vérif rapide (en-têtes).
 */
export async function utiliseHDR(acces: AccesFichiers, rushIds: string[]): Promise<boolean> {
	for (const id of rushIds) {
		const f = acces.fichierRush(id);
		if (!f) continue;
		try {
			const input = await ouvrirVideo(f);
			const piste = await input.getPrimaryVideoTrack();
			const hdr = piste ? await piste.hasHighDynamicRange().catch(() => false) : false;
			input.dispose?.();
			if (hdr) return true;
		} catch {
			/* illisible : on laissera le reste décider */
		}
	}
	return false;
}

export async function exporterLocal(montage: Montage, acces: AccesFichiers, o: OptionsExport): Promise<Blob | null> {
	const { width: W, height: H } = dimensions(montage.format, o.qualite);
	const fps = o.fps || montage.fps || 30;
	const finSec = Math.max(
		dureeMontage(montage),
		...montage.textes.map((t) => t.debut + t.duree),
		...montage.superpositions.map((sp) => sp.debut + (sp.sortie - sp.entree) / (sp.vitesse || 1)),
		...(montage.images ?? []).map((i) => i.debut + i.duree),
		...(montage.encarts ?? []).map((e) => e.debut + e.duree),
		0.5
	);
	const totalImages = Math.max(1, Math.round(finSec * fps));
    const progres = (p: number, e: string) => o.onProgress?.(Math.max(0, Math.min(1, p)), e);

	// Méthode 2 : on repère les segments « copie » (un plan brut, rien par-dessus). Pour ces images on
	// recopie directement l'image d'origine sans repasser par tout le pipeline d'habillage (plus rapide,
	// qualité intacte). Le résultat reste identique à l'image que dessinerImage aurait produite.
	const segments = planExport(montage);
	const partCopie = partCopiee(segments);
	const segmentEn = (t: number): SegmentExport | null => segments.find((s) => t >= s.debut - 1e-6 && t < s.fin - 1e-6) ?? null;
	progres(0.01, `préparation (${Math.round(partCopie * 100)} % des images recopiées tel quel)`);

	// --- Entrées vidéo (un Input + un CanvasSink par rush/superposition/image-vidéo utilisés)
	const places = placer(montage.clips);
	const rushUtiles = new Set<string>([...places.map((p) => p.clip.rush_id), ...montage.superpositions.map((s) => s.rush_id)]);
	const inputsVideo = new Map<string, Input>();
	const sinks = new Map<string, CanvasSink>();
	const photos = new Map<string, Image2D>(); // rushes « photo » : une image fixe par rush
	for (const id of rushUtiles) {
		const f = acces.fichierRush(id);
		if (!f) continue;
		if (acces.estPhoto?.(id)) {
			try {
				photos.set(id, await createImageBitmap(f, { imageOrientation: 'from-image' }));
			} catch {
				/* photo illisible : image noire pour ce plan */
			}
			continue;
		}
		try {
			const input = await ouvrirVideo(f);
			const piste = await input.getPrimaryVideoTrack();
			if (!piste) continue;
			inputsVideo.set(id, input);
			sinks.set(id, new CanvasSink(piste, { width: W, height: H, fit: 'fill' }));
		} catch {
			/* rush illisible : image noire pour ce plan */
		}
	}
	// Images-vidéo (captures de site) : un sink par image_id ; les images fixes sont des bitmaps.
	const imagesVideo = new Map<string, CanvasSink>();
	const bitmaps = new Map<string, Image2D>();
	for (const im of montage.images ?? []) {
		const url = acces.urlImage(im.image_id);
		if (!url || bitmaps.has(im.image_id) || imagesVideo.has(im.image_id)) continue;
		try {
			const rep = await fetch(url);
			const blob = await rep.blob();
			if (im.video || blob.type.startsWith('video')) {
				const input = await ouvrirVideo(blob);
				const piste = await input.getPrimaryVideoTrack();
				if (piste) imagesVideo.set(im.image_id, new CanvasSink(piste));
			} else {
				bitmaps.set(im.image_id, await createImageBitmap(blob));
			}
		} catch {
			/* image indisponible : ignorée */
		}
	}
	for (const e of montage.encarts ?? []) {
		for (const id of [...(e.captures ?? []), e.icone].filter(Boolean) as string[]) {
			const url = acces.urlImage(id);
			if (!url || bitmaps.has(id)) continue;
			try {
				bitmaps.set(id, await createImageBitmap(await (await fetch(url)).blob()));
			} catch {
				/* ignoré */
			}
		}
	}

	// --- Son mixé en local (voix + musique + voix off)
	progres(0.02, 'préparation du son');
	const audioInputs = new Map<string, Input>();
	const ouvrirAudio = (id: string): Input | null => {
		if (inputsVideo.has(id)) return inputsVideo.get(id)!; // le rush a son son
		return audioInputs.get(id) ?? null;
	};
	for (const m of montage.musiques) await ouvrirAudioVers(audioInputs, acces.urlAudio(m.musique_id), m.musique_id);
	for (const v of montage.sons) await ouvrirAudioVers(audioInputs, acces.urlAudio(v.son_id), v.son_id);
	const son = await construireSon(montage, ouvrirAudio).catch(() => null);

	// --- Sortie MP4 (sur disque si possible, sinon en mémoire)
	const codecVideo = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width: W, height: H });
	if (!codecVideo) throw new Error("Ce navigateur ne sait pas fabriquer la vidéo. Utilise Chrome ou Edge à jour.");
	const codecAudio = son ? await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: 48000 }) : null;
	const format = new Mp4OutputFormat({ fastStart: o.writable ? 'fragmented' : 'in-memory' });
	const target = o.writable ? new StreamTarget(o.writable as never) : new BufferTarget();
	const sortie = new Output({ format, target });
	const canvas = new OffscreenCanvas(W, H);
	const ctx = canvas.getContext('2d')!;
	const sourceVideo = new CanvasSource(canvas, { codec: codecVideo, bitrate: DEBIT[o.qualite] });
	sortie.addVideoTrack(sourceVideo);
	const sourceAudio = codecAudio ? new AudioBufferSource({ codec: codecAudio, bitrate: 192000 }) : null;
	if (sourceAudio) sortie.addAudioTrack(sourceAudio);
	await sortie.start();
	if (sourceAudio && son) await sourceAudio.add(son);

	// --- Boucle image par image
	const frames = new Map<string, Image2D>();
	const frameVideoImg = new Map<string, Image2D>();
	const pas = 1 / fps;
	for (let i = 0; i < totalImages; i++) {
		if (o.signal?.aborted) {
			await sortie.cancel();
			return null;
		}
		const t = i * pas;
		// Préparer les images sources nécessaires à cet instant.
		frames.clear();
		const actifs = places.filter((p) => p.debut <= t + 1e-6 && t < p.debut + p.duree);
		const sups = montage.superpositions.filter((s) => t >= s.debut && t <= s.debut + (s.sortie - s.entree) / (s.vitesse || 1));
		for (const p of [...actifs, ...sups.map((s) => ({ clip: { rush_id: s.rush_id }, _sup: s }))] as never[]) {
			const pp = p as { clip: { rush_id: string }; debut?: number; _sup?: (typeof montage.superpositions)[number] };
			const rushId = pp.clip.rush_id;
			if (frames.has(rushId)) continue;
			const photo = photos.get(rushId);
			if (photo) {
				frames.set(rushId, photo); // photo : la même image, quel que soit l'instant
				continue;
			}
			const sink = sinks.get(rushId);
			if (!sink) continue;
			const tS = pp._sup ? pp._sup.entree + (t - pp._sup.debut) * (pp._sup.vitesse || 1) : tempsSource(pp as never, t);
			const wc = await sink.getCanvas(Math.max(0, tS)).catch(() => null);
			if (wc) frames.set(rushId, (wc as { canvas: Image2D }).canvas ?? (wc as unknown as Image2D));
		}
		frameVideoImg.clear();
		for (const [id, sink] of imagesVideo) {
			const im = (montage.images ?? []).find((x) => x.image_id === id && t >= x.debut && t <= x.debut + x.duree);
			if (!im) continue;
			const wc = await sink.getCanvas(Math.max(0, t - im.debut)).catch(() => null);
			if (wc) frameVideoImg.set(id, (wc as { canvas: Image2D }).canvas ?? (wc as unknown as Image2D));
		}
		const seg = segmentEn(t);
		const imgCopie = seg && seg.type === 'copie' ? frames.get(seg.rush_id) : null;
		if (imgCopie) {
			// Segment « copie » : l'image d'origine remplit le cadre, sans habillage.
			ctx.clearRect(0, 0, W, H);
			ctx.drawImage(imgCopie as CanvasImageSource, 0, 0, W, H);
		} else {
			dessinerImage(ctx as unknown as CanvasRenderingContext2D, montage, t, {
				width: W,
				height: H,
				frame: (rushId) => frames.get(rushId) ?? null,
				bitmap: (id) => frameVideoImg.get(id) ?? bitmaps.get(id) ?? null,
				police: (n) => n
			});
		}
		await sourceVideo.add(t, pas);
		if (i % 10 === 0) progres(0.05 + (i / totalImages) * 0.9, 'fabrication de la vidéo');
	}

	progres(0.97, 'finalisation');
	await sortie.finalize();
	for (const input of [...inputsVideo.values(), ...audioInputs.values()]) input.dispose?.();
	progres(1, 'fini');
	if (o.writable) return null;
	const buf = (target as BufferTarget).buffer;
	return buf ? new Blob([buf], { type: 'video/mp4' }) : null;
}

async function ouvrirAudioVers(map: Map<string, Input>, url: string | null, id: string) {
	if (!url || map.has(id)) return;
	try {
		const blob = await (await fetch(url)).blob();
		map.set(id, await ouvrirVideo(blob));
	} catch {
		/* audio indisponible */
	}
}
