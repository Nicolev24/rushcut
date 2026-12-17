// Web Worker d'export : fabrique la vidéo finale EN ARRIÈRE-PLAN pour que l'app reste fluide pendant
// l'export (gros vlogs d'1 h). Le rendu image par image est IDENTIQUE à celui de la page
// (src/montage/renduCanvas + planExport) ; seule la boucle tourne ici, hors du fil principal.
// Le son arrive déjà mixé (PCM) car le worker n'a pas d'OfflineAudioContext. La sortie est écrite au
// fil de l'eau sur le disque (fichier choisi ou fichier temporaire OPFS), jamais tout en mémoire.
import {
	AudioSample,
	AudioSampleSource,
	BlobSource,
	BufferTarget,
	CanvasSink,
	CanvasSource,
	Input,
	Mp4OutputFormat,
	Output,
	StreamTarget,
	getFirstEncodableAudioCodec,
	getFirstEncodableVideoCodec,
	ALL_FORMATS,
	type StreamTargetChunk
} from 'mediabunny';
import { dureeMontage, placer, tempsSource } from '../montage/plan';
import { planExport, type SegmentExport } from '../montage/planExport';
import { dimensions } from '../montage/rendu/dimensions';
import { dessinerImage, type Image2D } from '../montage/renduCanvas';
import type { DemandeExport, PoliceWorker, ReponseExport, SortieWorker } from './exportTypes';

const DEBIT = { '720p': 8e6, '1080p': 16e6, '4k': 45e6 } as const;

// OPFS : écriture synchrone (seule façon fiable d'écrire un gros fichier hors du navigateur Safari).
// Type minimal (il n'est pas dans la bibliothèque DOM de TypeScript, seulement dans celle des workers).
interface SyncHandle {
	write(buffer: BufferSource, options?: { at?: number }): number;
	truncate(to: number): void;
	flush(): void;
	close(): void;
}

const envoyer = (m: ReponseExport, transfert?: Transferable[]) => (self as unknown as Worker).postMessage(m, transfert ?? []);

self.onmessage = async (e: MessageEvent<DemandeExport>) => {
	const d = e.data;
	if (!d || d.type !== 'go') return;
	try {
		await exporter(d);
	} catch (err) {
		envoyer({ type: 'erreur', message: err instanceof Error ? err.message : String(err) });
	}
};

/** Charge les polices dans le worker (self.fonts) et VÉRIFIE qu'elles sont bien là. Si une seule
 * manque, on lève une erreur : la page repassera alors sur l'export classique (fil principal), où les
 * polices marchent — jamais de sous-titre dans la mauvaise police en silence. */
async function chargerPolicesWorker(polices: PoliceWorker[]): Promise<void> {
	const fonts = (self as unknown as { fonts?: FontFaceSet }).fonts;
	if (typeof FontFace === 'undefined' || !fonts) throw new Error('polices indisponibles dans le worker');
	for (const p of polices) {
		const f = new FontFace(p.famille, `url(${p.url}) format('woff2')`, { style: p.style, weight: p.poids, unicodeRange: p.plage, display: 'block' });
		await f.load(); // lève si le fichier ne charge pas
		fonts.add(f);
	}
}

function writableOPFS(sync: SyncHandle): WritableStream<StreamTargetChunk> {
	return new WritableStream<StreamTargetChunk>({
		write(chunk) {
			sync.write(chunk.data, { at: chunk.position });
		},
		close() {
			sync.flush();
			sync.close();
		},
		abort() {
			try {
				sync.close();
			} catch {
				/* déjà fermé */
			}
		}
	});
}

async function cibleDe(sortie: SortieWorker): Promise<BufferTarget | StreamTarget> {
	if (sortie.mode === 'handle') {
		const writable = await (sortie.handle as unknown as { createWritable: () => Promise<WritableStream<StreamTargetChunk>> }).createWritable();
		return new StreamTarget(writable);
	}
	if (sortie.mode === 'opfs') {
		const dir = await (navigator as unknown as { storage: { getDirectory: () => Promise<FileSystemDirectoryHandle> } }).storage.getDirectory();
		const fh = await dir.getFileHandle(sortie.nom, { create: true });
		const sync = await (fh as unknown as { createSyncAccessHandle: () => Promise<SyncHandle> }).createSyncAccessHandle();
		sync.truncate(0);
		return new StreamTarget(writableOPFS(sync), { chunked: true });
	}
	return new BufferTarget();
}

async function ouvrirVideo(blob: Blob): Promise<Input> {
	return new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
}

async function exporter(d: DemandeExport): Promise<void> {
	const { montage } = d;
	await chargerPolicesWorker(d.polices);
	const { width: W, height: H } = dimensions(montage.format, d.qualite);
	const fps = d.fps || montage.fps || 30;
	const finSec = Math.max(
		dureeMontage(montage),
		...montage.textes.map((t) => t.debut + t.duree),
		...montage.superpositions.map((sp) => sp.debut + (sp.sortie - sp.entree) / (sp.vitesse || 1)),
		...(montage.images ?? []).map((i) => i.debut + i.duree),
		...(montage.encarts ?? []).map((ec) => ec.debut + ec.duree),
		0.5
	);
	const totalImages = Math.max(1, Math.round(finSec * fps));
	const progres = (p: number, et: string) => envoyer({ type: 'progres', p: Math.max(0, Math.min(1, p)), etape: et });

	const segments = planExport(montage);
	const segmentEn = (t: number): SegmentExport | null => segments.find((s) => t >= s.debut - 1e-6 && t < s.fin - 1e-6) ?? null;

	// --- Entrées vidéo
	const places = placer(montage.clips);
	const rushParId = new Map(d.rushes.map((r) => [r.id, r.blob]));
	const rushUtiles = new Set<string>([...places.map((p) => p.clip.rush_id), ...montage.superpositions.map((s) => s.rush_id)]);
	const inputsVideo = new Map<string, Input>();
	const sinks = new Map<string, CanvasSink>();
	const photos = new Map<string, Image2D>(); // rushes « photo » : une image fixe par rush
	const estPhoto = new Set(d.photos);
	for (const id of rushUtiles) {
		const blob = rushParId.get(id);
		if (!blob) continue;
		if (estPhoto.has(id)) {
			try {
				photos.set(id, await createImageBitmap(blob, { imageOrientation: 'from-image' }));
			} catch {
				/* photo illisible : image noire */
			}
			continue;
		}
		try {
			const input = await ouvrirVideo(blob);
			const piste = await input.getPrimaryVideoTrack();
			if (!piste) continue;
			inputsVideo.set(id, input);
			// On décode chaque image à sa VRAIE forme (portrait ou paysage), mise à
			// l'échelle pour tenir dans le cadre de sortie sans jamais être déformée.
			// Le compositeur (dessinerImage) s'occupe ensuite du cadrage et du flou.
			const dl = piste.displayWidth || W;
			const dh = piste.displayHeight || H;
			const e = Math.min(W / dl, H / dh);
			const pair = (x: number) => Math.max(2, Math.round((x * e) / 2) * 2);
			sinks.set(id, new CanvasSink(piste, { width: pair(dl), height: pair(dh), fit: 'fill' }));
		} catch {
			/* rush illisible : image noire */
		}
	}
	// Images (captures de site = vidéo, logos = image fixe)
	const imagesVideo = new Map<string, CanvasSink>();
	const bitmaps = new Map<string, Image2D>();
	for (const im of d.images) {
		if (bitmaps.has(im.id) || imagesVideo.has(im.id)) continue;
		try {
			if (im.video || im.blob.type.startsWith('video')) {
				const input = await ouvrirVideo(im.blob);
				const piste = await input.getPrimaryVideoTrack();
				if (piste) imagesVideo.set(im.id, new CanvasSink(piste));
			} else {
				bitmaps.set(im.id, await createImageBitmap(im.blob));
			}
		} catch {
			/* image indisponible */
		}
	}
	for (const b of d.bitmaps) {
		if (bitmaps.has(b.id)) continue;
		try {
			bitmaps.set(b.id, await createImageBitmap(b.blob));
		} catch {
			/* ignoré */
		}
	}

	// --- Sortie MP4
	const codecVideo = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width: W, height: H });
	if (!codecVideo) throw new Error("Ce navigateur ne sait pas fabriquer la vidéo. Utilise Chrome ou Edge à jour.");
	const aDuSon = !!d.audio && d.audio.canaux.length > 0 && d.audio.canaux[0].byteLength > 0;
	const codecAudio = aDuSon ? await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: d.audio!.canaux.length, sampleRate: d.audio!.taux }) : null;
	const surDisque = d.sortie.mode !== 'memoire';
	const format = new Mp4OutputFormat({ fastStart: surDisque ? 'fragmented' : 'in-memory' });
	const target = await cibleDe(d.sortie);
	const sortie = new Output({ format, target });
	const canvas = new OffscreenCanvas(W, H);
	const ctx = canvas.getContext('2d')!;
	const sourceVideo = new CanvasSource(canvas, { codec: codecVideo, bitrate: DEBIT[d.qualite] });
	sortie.addVideoTrack(sourceVideo);
	const sourceAudio = codecAudio ? new AudioSampleSource({ codec: codecAudio, bitrate: 192000 }) : null;
	if (sourceAudio) sortie.addAudioTrack(sourceAudio);
	await sortie.start();

	// --- Son : on pousse le PCM mixé par la page, par tranches de 30 s (mémoire contenue).
	if (sourceAudio && d.audio) {
		const taux = d.audio.taux;
		const canaux = d.audio.canaux.map((b) => new Float32Array(b));
		const nc = canaux.length;
		const total = canaux[0].length;
		const tranche = taux * 30;
		for (let off = 0; off < total; off += tranche) {
			const len = Math.min(tranche, total - off);
			const data = new Float32Array(len * nc);
			for (let c = 0; c < nc; c++) data.set(canaux[c].subarray(off, off + len), c * len);
			const s = new AudioSample({ data, format: 'f32-planar', numberOfChannels: nc, sampleRate: taux, timestamp: off / taux });
			await sourceAudio.add(s);
			s.close();
		}
	}

	// --- Boucle image par image (même logique que l'export sur le fil principal)
	const frames = new Map<string, Image2D>();
	const frameVideoImg = new Map<string, Image2D>();
	const pas = 1 / fps;
	for (let i = 0; i < totalImages; i++) {
		const t = i * pas;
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
			ctx.clearRect(0, 0, W, H);
			ctx.drawImage(imgCopie as CanvasImageSource, 0, 0, W, H);
		} else {
			dessinerImage(ctx as unknown as CanvasRenderingContext2D, montage, t, {
				width: W,
				height: H,
				frame: (rushId) => frames.get(rushId) ?? null,
				bitmap: (id) => frameVideoImg.get(id) ?? bitmaps.get(id) ?? null
			});
		}
		await sourceVideo.add(t, pas);
		if (i % 10 === 0) progres(0.05 + (i / totalImages) * 0.9, 'fabrication de la vidéo');
	}

	progres(0.97, 'finalisation');
	await sortie.finalize();
	for (const input of inputsVideo.values()) input.dispose?.();
	progres(1, 'fini');
	if (d.sortie.mode === 'memoire') {
		const buf = (target as BufferTarget).buffer;
		if (buf) envoyer({ type: 'fini', buffer: buf }, [buf]);
		else envoyer({ type: 'erreur', message: 'La vidéo n’a pas pu être fabriquée.' });
	} else {
		envoyer({ type: 'fini' });
	}
}
