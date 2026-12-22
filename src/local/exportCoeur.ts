// Cœur de l'export sur l'appareil : le MÊME code tourne dans le Web Worker (en arrière-plan) et, en
// secours, dans la page. Pensé pour les longs vlogs : chaque plan est lu dans l'ordre par son propre
// décodeur (ouvert juste avant, refermé juste après), le son est mélangé par tranches et tout est
// écrit au fil de l'eau.
import {
	ALL_FORMATS,
	AudioSample,
	AudioSampleSource,
	BlobSource,
	CanvasSink,
	CanvasSource,
	Input,
	Mp4OutputFormat,
	Output,
	getFirstEncodableAudioCodec,
	getFirstEncodableVideoCodec,
	type InputVideoTrack,
	type Target
} from 'mediabunny';
import { dimensions, dureeImages } from '../montage/rendu/dimensions';
import { fondSansRecadrageAbusif } from '../montage/rendu/fond';
import { dessinerImage, preparerRendu, visibles, type Image2D } from '../montage/renduCanvas';
import type { Montage } from '../montage/schema';
import type { MatiereExport } from './exportTypes';
import { MesureVolume, MixeurSon, TAUX, fluxMediabunny, gainVers14, niveler, sourcesSon } from './mixeurSon';

const DEBIT = { '720p': 8e6, '1080p': 16e6, '4k': 45e6 } as const;
const TRANCHE = 5; // secondes de son par tranche

export interface OptionsCoeur {
	target: Target;
	surDisque: boolean;
	progres: (p: number, etape: string) => void;
	annule?: () => boolean;
}

/** Une source d'images : donne l'image suivante à chaque appel. */
interface Lecture {
	suivante: () => Promise<Image2D | null>;
	fermer: () => Promise<void>;
}

const fixe = (img: Image2D | null, fermer?: () => void): Lecture => ({ suivante: async () => img, fermer: async () => fermer?.() });

export async function fabriquerVideo(d: MatiereExport, o: OptionsCoeur): Promise<boolean> {
	const { montage } = d;
	const { width: W, height: H } = dimensions(montage.format, d.qualite);
	const fps = d.fps || montage.fps || 30;
	const total = dureeImages({ ...montage, fps: fps as Montage['fps'] }); // même durée que l'aperçu
	const rendu = preparerRendu(montage, fps);

	// --- Fichiers : ouverts à la demande, une seule fois (seuls les en-têtes sont lus).
	const blobs = new Map([...d.rushes, ...d.sons].map((r) => [r.id, r.blob]));
	const photos = new Set(d.photos);
	const entrees = new Map<string, Promise<Input | null>>();
	const ouvrir = (id: string): Promise<Input | null> => {
		let e = entrees.get(id);
		if (!e) {
			const b = photos.has(id) ? undefined : blobs.get(id);
			e = Promise.resolve(b ? new Input({ source: new BlobSource(b), formats: ALL_FORMATS }) : null);
			entrees.set(id, e);
		}
		return e;
	};

	// --- Images fixes et captures
	const bitmaps = new Map<string, Image2D>();
	const captures = new Map<string, Blob>();
	for (const im of d.images) {
		try {
			if (im.video || im.blob.type.startsWith('video')) captures.set(im.id, im.blob);
			else bitmaps.set(im.id, await createImageBitmap(im.blob));
		} catch {
			/* logo illisible : on s'en passe */
		}
	}

	/** Taille à laquelle décoder : assez pour rester net, jamais plus que l'original. */
	const taille = (l: number, h: number, fond: 'remplir' | 'flou' | 'noir', zoom: number) => {
		const f = fondSansRecadrageAbusif(fond, l, h, W, H);
		const e = Math.min(1, (f === 'remplir' ? Math.max(W / l, H / h) : Math.min(W / l, H / h)) * Math.max(1, zoom));
		const pair = (x: number) => Math.max(2, Math.round((x * e) / 2) * 2);
		return { width: pair(l), height: pair(h) };
	};

	async function lirePhoto(id: string, fond: 'remplir' | 'flou' | 'noir', zoom: number): Promise<Lecture> {
		const brute = await createImageBitmap(blobs.get(id)!, { imageOrientation: 'from-image' });
		const t = taille(brute.width, brute.height, fond, zoom);
		const c = new OffscreenCanvas(t.width, t.height);
		const x = c.getContext('2d')!;
		x.imageSmoothingQuality = 'high';
		x.drawImage(brute, 0, 0, t.width, t.height);
		brute.close();
		return fixe(c);
	}

	async function lireVideo(piste: InputVideoTrack, options: { width?: number; height?: number }, temps: (i: number) => number, nombre: number, gel = false): Promise<Lecture> {
		const premier = await piste.getFirstTimestamp();
		const sink = new CanvasSink(piste, { ...options, ...(options.width ? { fit: 'fill' as const } : {}), poolSize: 2 });
		const t = (i: number) => Math.max(premier, temps(i));
		if (gel) return fixe(((await sink.getCanvas(t(0)))?.canvas as Image2D) ?? null);
		function* instants() {
			for (let i = 0; i < nombre; i++) yield t(i);
		}
		const flux = sink.canvasesAtTimestamps(instants());
		let derniere: Image2D | null = null;
		return {
			// Une image abîmée dans le fichier : on garde la précédente plutôt que de faire clignoter du noir.
			suivante: async () => {
				const r = await flux.next();
				return (derniere = (r.done ? null : ((r.value?.canvas as Image2D) ?? null)) ?? derniere);
			},
			fermer: async () => {
				await flux.return(undefined).catch(() => undefined);
			}
		};
	}

	async function ouvrirLecture(rush: string, fond: 'remplir' | 'flou' | 'noir', zoom: number, temps: (i: number) => number, nombre: number, gel = false): Promise<Lecture> {
		if (!blobs.has(rush)) throw new Error('Une vidéo du montage est introuvable sur cet appareil.');
		if (photos.has(rush)) return lirePhoto(rush, fond, zoom);
		const piste = await (await ouvrir(rush))!.getPrimaryVideoTrack();
		if (!piste) throw new Error('Une vidéo du montage n’a pas pu être lue.');
		return lireVideo(piste, taille(piste.displayWidth, piste.displayHeight, fond, zoom), temps, nombre, gel);
	}

	// --- Son : une première écoute rapide pour connaître le volume, puis le vrai mélange.
	const sons = sourcesSon(montage);
	const dureeSon = total / fps;
	let gain = 1;
	const codecAudio = sons.length ? await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: TAUX }) : null;
	if (sons.length && !codecAudio) throw new Error('Ce navigateur ne sait pas fabriquer le son de la vidéo. Utilise Chrome ou Edge à jour.');
	const totalSon = Math.round(dureeSon * TAUX);
	if (codecAudio) {
		const mesure = new MesureVolume();
		const m = new MixeurSon(sons, fluxMediabunny(ouvrir));
		for (let p = 0; p < totalSon; p += TRANCHE * TAUX) {
			if (o.annule?.()) return false;
			mesure.ajouter(await m.tranche(p, Math.min(TRANCHE * TAUX, totalSon - p)));
			o.progres(0.01 + 0.06 * (p / totalSon), 'préparation du son');
		}
		await m.fermer();
		gain = gainVers14(mesure.resultat());
	}

	// --- Sortie MP4
	const codecVideo = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width: W, height: H, bitrate: DEBIT[d.qualite] });
	if (!codecVideo) throw new Error('Ce navigateur ne sait pas fabriquer la vidéo. Utilise Chrome ou Edge à jour.');
	const sortie = new Output({ format: new Mp4OutputFormat({ fastStart: o.surDisque ? 'fragmented' : 'in-memory' }), target: o.target });
	const canvas = new OffscreenCanvas(W, H);
	const ctx = canvas.getContext('2d', { alpha: false })!;
	const video = new CanvasSource(canvas, { codec: codecVideo, bitrate: DEBIT[d.qualite], keyFrameInterval: 2 });
	sortie.addVideoTrack(video, { frameRate: fps });
	const audio = codecAudio ? new AudioSampleSource({ codec: codecAudio, bitrate: 192000 }) : null;
	if (audio) sortie.addAudioTrack(audio);
	await sortie.start();

	const mixeur = new MixeurSon(sons, fluxMediabunny(ouvrir));
	let posSon = 0;
	const lectures = new Map<string, { l: Lecture; fin: number }>();
	const actuelles = new Map<string, Image2D | null>();
	try {
		for (let f = 0; f < total; f++) {
			if (o.annule?.()) {
				await sortie.cancel();
				return false;
			}
			// Son et image avancent ensemble (le son a toujours une tranche d'avance).
			while (audio && posSon < totalSon && posSon <= (f / fps) * TAUX) {
				const n = Math.min(TRANCHE * TAUX, totalSon - posSon);
				const c = await mixeur.tranche(posSon, n);
				niveler(c, gain);
				const data = new Float32Array(n * 2);
				data.set(c[0]);
				data.set(c[1], n);
				const s = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: TAUX, timestamp: posSon / TAUX });
				await audio.add(s);
				s.close();
				posSon += n;
			}
			// Images nécessaires à cet instant : une lecture par plan, dans l'ordre.
			for (const [id, x] of lectures)
				if (f >= x.fin) {
					await x.l.fermer();
					lectures.delete(id);
					actuelles.delete(id);
				}
			for (const e of visibles(rendu.plans, f)) {
				const c = e.v.clip;
				if (!lectures.has(c.id)) {
					const zoom = c.cadrage.zoom * Math.max(1, ...c.accents.map((a) => a.zoom));
					lectures.set(c.id, { l: await ouvrirLecture(c.rush_id, c.fond, zoom, (i) => c.entree + ((f - e.debut + i) / fps) * c.vitesse, e.fin - f, c.gel), fin: e.fin });
				}
			}
			for (const e of visibles(rendu.superpositions, f)) {
				const s = e.v;
				if (!lectures.has(s.id)) lectures.set(s.id, { l: await ouvrirLecture(s.rush_id, 'remplir', s.cadrage.zoom, (i) => s.entree + ((f - e.debut + i) / fps) * s.vitesse, e.fin - f), fin: e.fin });
			}
			for (const e of visibles(rendu.images, f)) {
				const cle = `image:${e.v.id}`;
				const b = captures.get(e.v.image_id);
				if (!b || lectures.has(cle)) continue;
				const piste = await new Input({ source: new BlobSource(b), formats: ALL_FORMATS }).getPrimaryVideoTrack().catch(() => null);
				lectures.set(cle, { l: piste ? await lireVideo(piste, {}, (i) => i / fps, e.fin - f) : fixe(null), fin: e.fin });
			}
			for (const [id, x] of lectures) actuelles.set(id, await x.l.suivante());

			dessinerImage(ctx, rendu, f, {
				width: W,
				height: H,
				image: (id) => actuelles.get(id) ?? null,
				bitmap: (id) => {
					if (!captures.has(id)) return bitmaps.get(id) ?? null;
					const e = visibles(rendu.images, f).find((x) => x.v.image_id === id);
					return e ? (actuelles.get(`image:${e.v.id}`) ?? null) : null;
				}
			});
			await video.add(f / fps, 1 / fps);
			if (f % 10 === 0) o.progres(0.07 + (f / total) * 0.9, 'fabrication de la vidéo');
		}
		o.progres(0.98, 'finalisation');
		await sortie.finalize();
	} catch (e) {
		await sortie.cancel().catch(() => undefined);
		throw e;
	} finally {
		for (const x of lectures.values()) await x.l.fermer().catch(() => undefined);
		await mixeur.fermer().catch(() => undefined);
		for (const e of entrees.values()) (await e)?.dispose();
	}
	o.progres(1, 'fini');
	return true;
}
