// Préparation d'une vidéo SUR L'APPAREIL : rien de lourd n'est envoyé.
// L'appareil (iPad, iPhone, PC) lit la vidéo, fabrique une petite copie 960 px (pour la lecture
// et l'analyse IA), une miniature et une bande de vignettes, et relève les infos utiles.
import {
	ALL_FORMATS,
	BlobSource,
	BufferSource,
	BufferTarget,
	CanvasSink,
	Conversion,
	Input,
	Mp4OutputFormat,
	Output,
	getFirstEncodableAudioCodec,
	getFirstEncodableVideoCodec
} from 'mediabunny';
import type { Metadonnees } from '../api';
import { ajuster, cadenceStandard, instantsVignettes, intervalleVignettes, lireGps, texteBrut } from './analyse';

export class VideoIllisible extends Error {
	override name = 'VideoIllisible';
}

export interface Resultat {
	proxy: Blob;
	miniature: Blob;
	vignettes: Blob;
	metadonnees: Metadonnees & Record<string, unknown>;
}

const COTE_PROXY = 960;

function versJpeg(canvas: HTMLCanvasElement, qualite = 0.75): Promise<Blob> {
	return new Promise((resolve, reject) =>
		canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('image impossible'))), 'image/jpeg', qualite)
	);
}

export async function preparerSurAppareil(
	fichier: File,
	progres: (etape: 'lecture' | 'conversion' | 'images', p: number) => void,
	signal?: AbortSignal,
	seulementCopie = false
): Promise<Resultat> {
	progres('lecture', 0);
	const input = new Input({ source: new BlobSource(fichier), formats: ALL_FORMATS });
	let video;
	try {
		video = await input.getPrimaryVideoTrack();
	} catch {
		throw new VideoIllisible('format inconnu');
	}
	if (!video || !(await video.canDecode())) throw new VideoIllisible('décodage impossible');

	const audio = await input.getPrimaryAudioTrack().catch(() => null);
	const sonLisible = audio ? await audio.canDecode().catch(() => false) : false;
	const duree = await input.computeDuration();
	const stats = await video.computePacketStats(120).catch(() => null);
	const fps = stats?.averagePacketRate ?? 30;
	const hdr = await video.hasHighDynamicRange().catch(() => false);
	const espace = await video.getColorSpace().catch(() => ({}) as VideoColorSpaceInit);
	const tags = await input.getMetadataTags().catch(() => ({}) as Awaited<ReturnType<Input['getMetadataTags']>>);
	const raw = tags.raw as Record<string, unknown> | undefined;
	// Date de tournage : celle écrite dans la vidéo, sinon la date du fichier (carte SD).
	const date = tags.creationTime ?? tags.date ?? (fichier.lastModified ? new Date(fichier.lastModified) : null);
	const largeur = video.displayWidth;
	const hauteur = video.displayHeight;

	const codecVideo = await getFirstEncodableVideoCodec(['avc', 'vp9'], { width: 960, height: 960 });
	if (!codecVideo) throw new VideoIllisible('aucun encodeur vidéo');
	// AAC ou Opus si l'appareil sait les fabriquer ; sinon son brut mono (plus lourd mais toujours possible).
	const codecAudio = sonLisible ? await getFirstEncodableAudioCodec(['aac', 'opus', 'pcm-s16'], { numberOfChannels: 2, sampleRate: 48000 }) : null;
	const sonBrut = codecAudio === 'pcm-s16';

	// 1) Petite copie
	const p = ajuster(largeur, hauteur, COTE_PROXY);
	const sortie = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
	const conversion = await Conversion.init({
		input,
		output: sortie,
		tracks: 'primary',
		video: {
			width: p.l,
			height: p.h,
			fit: 'fill',
			allowRotationMetadata: false,
			frameRate: Math.min(30, cadenceStandard(fps)),
			codec: codecVideo,
			bitrate: 1_200_000,
			keyFrameInterval: 1,
			forceTranscode: true
		},
		audio: codecAudio
			? sonBrut
				? { codec: codecAudio, numberOfChannels: 1, sampleRate: 24000, forceTranscode: true }
				: { codec: codecAudio, numberOfChannels: 2, sampleRate: 48000, bitrate: 96_000, forceTranscode: true }
			: { discard: true },
		showWarnings: false
	});
	if (!conversion.isValid) throw new VideoIllisible('conversion impossible');
	conversion.onProgress = (x) => progres('conversion', x);
	const annuler = () => void conversion.cancel();
	signal?.addEventListener('abort', annuler, { once: true });
	try {
		await conversion.execute();
	} finally {
		signal?.removeEventListener('abort', annuler);
	}
	const tampon = (sortie.target as BufferTarget).buffer;
	if (!tampon) throw new Error('copie vide');
	const proxy = new Blob([tampon], { type: 'video/mp4' });

	if (seulementCopie) return { proxy, miniature: new Blob(), vignettes: new Blob(), metadonnees: {} as Resultat['metadonnees'] };

	// 2) Miniature et vignettes, lues dans la petite copie (déjà droite et en couleurs normales)
	progres('images', 0);
	const copie = new Input({ source: new BufferSource(tampon), formats: ALL_FORMATS });
	const pisteCopie = (await copie.getPrimaryVideoTrack())!;
	const dureeCopie = await copie.computeDuration();

	const grande = new CanvasSink(pisteCopie, { height: 270, poolSize: 1 });
	const image = await grande.getCanvas(Math.min(1, dureeCopie * 0.1));
	if (!image) throw new Error('miniature impossible');
	const cMini = document.createElement('canvas');
	cMini.width = image.canvas.width;
	cMini.height = image.canvas.height;
	cMini.getContext('2d')!.drawImage(image.canvas, 0, 0);
	const miniature = await versJpeg(cMini, 0.8);

	const instants = instantsVignettes(dureeCopie);
	const hV = 90;
	const lV = Math.max(2, Math.round((hV * pisteCopie.displayWidth) / pisteCopie.displayHeight));
	const bande = document.createElement('canvas');
	bande.width = lV * instants.length;
	bande.height = hV;
	const ctx = bande.getContext('2d')!;
	const petite = new CanvasSink(pisteCopie, { width: lV, height: hV, fit: 'cover', poolSize: 2 });
	let i = 0;
	for await (const c of petite.canvasesAtTimestamps(instants)) {
		if (c) ctx.drawImage(c.canvas, i * lV, 0, lV, hV);
		i++;
		progres('images', i / instants.length);
	}
	const vignettes = await versJpeg(bande, 0.7);

	const metadonnees = {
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
		appareil: texteBrut(raw, ['com.apple.quicktime.model', '©mod', 'model', 'Make']) ?? (/^G[HX]\d{6}\./i.test(fichier.name) ? 'GoPro' : null),
		son: Boolean(audio),
		intervalle_vignettes: intervalleVignettes(dureeCopie),
		nom_original: fichier.name,
		modifie_le: fichier.lastModified || null
	} as Resultat['metadonnees'];

	return { proxy, miniature, vignettes, metadonnees };
}
