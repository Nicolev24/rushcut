// Export : l'appareil relit les vidéos d'origine (carte SD, Photos, PC) et n'envoie que les
// passages utilisés dans le montage, à la qualité de l'export.
import {
	ALL_FORMATS,
	BlobSource,
	BufferTarget,
	Conversion,
	Input,
	Mp4OutputFormat,
	Output,
	getFirstEncodableAudioCodec,
	getFirstEncodableVideoCodec
} from 'mediabunny';
import { appel } from '../api';
import { jetonActuel } from '../auth';
import { ajuster } from './analyse';

export interface SegmentDemande {
	plan_id: string;
	rush_id: string;
	entree: number;
	sortie: number;
	nom_fichier: string;
	taille: number;
}

const COTE: Record<string, number> = { '720p': 1280, '1080p': 1920, '4k': 3840 };
const DEBIT: Record<string, number> = { '720p': 8_000_000, '1080p': 16_000_000, '4k': 45_000_000 };

export async function fabriquerSegment(fichier: File, s: SegmentDemande, qualite: string, fps: number, progres: (p: number) => void): Promise<Blob> {
	const input = new Input({ source: new BlobSource(fichier), formats: ALL_FORMATS });
	const video = await input.getPrimaryVideoTrack();
	if (!video || !(await video.canDecode())) throw new Error('Cet appareil ne sait pas relire cette vidéo.');
	const audio = await input.getPrimaryAudioTrack().catch(() => null);
	const sonLisible = audio ? await audio.canDecode().catch(() => false) : false;
	const d = ajuster(video.displayWidth, video.displayHeight, COTE[qualite] ?? 1920);
	const codecVideo = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9'], { width: d.l, height: d.h });
	if (!codecVideo) throw new Error('Cet appareil ne sait pas fabriquer la vidéo d’export.');
	const codecAudio = sonLisible ? await getFirstEncodableAudioCodec(['aac', 'opus', 'pcm-s16'], { numberOfChannels: 2, sampleRate: 48000 }) : null;
	const sortie = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
	const conversion = await Conversion.init({
		input,
		output: sortie,
		tracks: 'primary',
		trim: { start: Math.max(0, s.entree), end: s.sortie },
		video: { width: d.l, height: d.h, fit: 'fill', allowRotationMetadata: false, frameRate: fps, codec: codecVideo, bitrate: DEBIT[qualite] ?? 16_000_000, forceTranscode: true },
		audio: codecAudio ? { codec: codecAudio, numberOfChannels: 2, sampleRate: 48000, ...(codecAudio === 'pcm-s16' ? {} : { bitrate: 192_000 }), forceTranscode: true } : { discard: true },
		showWarnings: false
	});
	if (!conversion.isValid) throw new Error('Ce passage ne peut pas être préparé.');
	conversion.onProgress = progres;
	await conversion.execute();
	const tampon = (sortie.target as BufferTarget).buffer;
	if (!tampon) throw new Error('Passage vide.');
	return new Blob([tampon], { type: 'video/mp4' });
}

function envoyer(url: string, methode: string, corps: Blob, progres?: (o: number) => void): Promise<string> {
	return jetonActuel().then(
		(jeton) =>
			new Promise((resolve, reject) => {
				const xhr = new XMLHttpRequest();
				xhr.open(methode, url);
				if (jeton) xhr.setRequestHeader('authorization', `Bearer ${jeton}`);
				if (progres) xhr.upload.onprogress = (e) => progres(e.loaded);
				xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve(xhr.responseText) : reject(Object.assign(new Error(`Erreur ${xhr.status}`), { statut: xhr.status })));
				xhr.onerror = () => reject(Object.assign(new Error('réseau'), { statut: 0 }));
				xhr.send(corps);
			})
	);
}

async function avecEssais<T>(f: () => Promise<T>): Promise<T> {
	for (let essai = 1; ; essai++) {
		try {
			return await f();
		} catch (e) {
			const statut = (e as { statut?: number }).statut ?? 0;
			if ((statut >= 400 && statut < 500 && statut !== 408 && statut !== 429) || essai >= 8) throw e;
			await new Promise((r) => setTimeout(r, Math.min(20000, 1000 * 2 ** essai)));
		}
	}
}

const MORCEAU = 32 * 1024 * 1024;

export async function envoyerSegment(exportId: string, planId: string, blob: Blob, progres: (p: number) => void) {
	const base = `/api/exports/${exportId}/segments/${planId}`;
	if (blob.size <= 90 * 1024 * 1024) {
		await avecEssais(() => envoyer(base, 'PUT', blob, (o) => progres(o / blob.size)));
		return;
	}
	const { upload_id } = await appel<{ upload_id: string }>(`/exports/${exportId}/segments/${planId}/debut`, { method: 'POST' });
	const parts: { partNumber: number; etag: string }[] = [];
	const n = Math.ceil(blob.size / MORCEAU);
	for (let i = 0; i < n; i++) {
		const morceau = blob.slice(i * MORCEAU, Math.min(blob.size, (i + 1) * MORCEAU));
		const rep = await avecEssais(() => envoyer(`${base}/parts/${i + 1}?upload=${encodeURIComponent(upload_id)}`, 'PUT', morceau, (o) => progres((i * MORCEAU + o) / blob.size)));
		parts.push({ partNumber: i + 1, etag: JSON.parse(rep).etag });
	}
	await appel(`/exports/${exportId}/segments/${planId}/fin`, { method: 'POST', body: JSON.stringify({ upload_id, parts }) });
}

/** Retrouve, parmi des fichiers choisis, celui d'un rush (même nom et même taille). */
export function associer(fichiers: File[], besoins: { rush_id: string; nom_fichier: string; taille: number }[]): Record<string, File> {
	const out: Record<string, File> = {};
	for (const b of besoins) {
		const f = fichiers.find((x) => x.name === b.nom_fichier && x.size === b.taille) ?? fichiers.find((x) => x.name === b.nom_fichier);
		if (f) out[b.rush_id] = f;
	}
	return out;
}
