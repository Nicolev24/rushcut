// Lecture des informations d'une vidéo (ffprobe) et construction de la commande FFmpeg.
// Fonctions pures, testées dans tests/sonde.test.ts.

const CODECS_AUDIO_OK = /^(aac|alac|mp3|opus|ac3|eac3|flac|pcm_.*)$/;

function fraction(txt) {
	if (!txt || txt === '0/0') return 0;
	const [a, b] = String(txt).split('/').map(Number);
	return b ? a / b : a;
}

/** Ramène une cadence à une valeur standard (24, 25, 30, 50, 60). */
export function cadenceStandard(fps) {
	if (!fps || !Number.isFinite(fps)) return 30;
	const standards = [24, 25, 30, 50, 60];
	let meilleur = 30;
	let ecart = Infinity;
	for (const s of standards) {
		if (Math.abs(s - fps) < ecart) {
			ecart = Math.abs(s - fps);
			meilleur = s;
		}
	}
	return fps > 60 ? 60 : meilleur;
}

/** « +50.6123+003.7845+045.000/ » → { lat, lon } */
export function lireGps(iso) {
	const m = /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/.exec(iso ?? '');
	return m ? { lat: Number(m[1]), lon: Number(m[2]) } : null;
}

function rotationDe(flux) {
	for (const sd of flux.side_data_list ?? []) {
		if (typeof sd.rotation === 'number') return sd.rotation;
	}
	const r = Number(flux.tags?.rotate);
	return Number.isFinite(r) ? -r : 0;
}

/** Résumé utile d'un rapport ffprobe (-show_format -show_streams, JSON). */
export function analyserSonde(sonde) {
	const flux = sonde.streams ?? [];
	const video = flux.find((f) => f.codec_type === 'video' && !f.disposition?.attached_pic);
	if (!video) throw new Error('aucune piste vidéo');
	const audios = flux.filter((f) => f.codec_type === 'audio' && CODECS_AUDIO_OK.test(f.codec_name ?? ''));
	const audio = audios.find((a) => a.channels === 2) ?? audios[0] ?? null;
	const rotation = rotationDe(video);
	const tourne = Math.abs(rotation) % 180 === 90;
	const largeur = tourne ? video.height : video.width;
	const hauteur = tourne ? video.width : video.height;
	const fps = fraction(video.avg_frame_rate) || fraction(video.r_frame_rate);
	const transfert = video.color_transfer ?? '';
	const hdr = transfert === 'arib-std-b67' ? 'HLG' : transfert === 'smpte2084' ? 'PQ' : null;
	const dolby = (video.side_data_list ?? []).some((sd) => /DOVI/i.test(sd.side_data_type ?? ''));
	const tags = sonde.format?.tags ?? {};
	const duree = Number(sonde.format?.duration ?? video.duration ?? 0);
	return {
		duree,
		largeur,
		hauteur,
		orientation: largeur > hauteur ? 'paysage' : largeur < hauteur ? 'portrait' : 'carre',
		fps: Math.round(fps * 100) / 100,
		fps_cible: cadenceStandard(fps),
		codec: video.codec_name ?? null,
		hdr,
		dolby_vision: dolby,
		couleurs: {
			primaires: video.color_primaries ?? null,
			transfert: transfert || null,
			matrice: video.color_space ?? null,
			plage: video.color_range ?? null
		},
		date_prise: tags['com.apple.quicktime.creationdate'] ?? tags.creation_time ?? null,
		gps: lireGps(tags['com.apple.quicktime.location.ISO6709'] ?? tags.location),
		appareil: tags['com.apple.quicktime.model'] ?? null,
		index_video: video.index,
		index_audio: audio ? audio.index : null,
		son: Boolean(audio)
	};
}

/** Dimensions paires qui tiennent dans un côté maximal. */
export function ajuster(largeur, hauteur, coteMax) {
	const ratio = Math.min(1, coteMax / Math.max(largeur, hauteur));
	const pair = (x) => Math.max(2, Math.round((x * ratio) / 2) * 2);
	return { l: pair(largeur), h: pair(hauteur) };
}

export function intervalleVignettes(duree) {
	return Math.max(1, Math.ceil(duree / 100));
}

/**
 * Une seule lecture de l'original produit :
 *  - travail.mp4 : 1080p SDR (H.264, cadence d'origine plafonnée à 60), sert au rendu final ;
 *  - proxy.mp4   : 720p 30 i/s léger pour la lecture sur iPad ;
 *  - vignettes.jpg : une bande de petites images pour la timeline.
 */
export function argumentsFfmpeg(info, chemins) {
	const t = ajuster(info.largeur, info.hauteur, 1920);
	const p = ajuster(info.largeur, info.hauteur, 1280);
	const nbVignettes = Math.max(1, Math.ceil(info.duree / intervalleVignettes(info.duree)));

	let base;
	if (info.hdr) {
		const c = info.couleurs;
		const tin = info.hdr === 'HLG' ? 'arib-std-b67' : 'smpte2084';
		const pin = c.primaires === 'bt709' ? 'bt709' : 'bt2020';
		const min = c.matrice === 'bt709' ? 'bt709' : 'bt2020nc';
		const rin = c.plage === 'pc' ? 'full' : 'limited';
		// Conversion HDR → SDR (sinon couleurs délavées) : linéarisation, compression des hautes lumières, BT.709.
		base =
			`zscale=w=${t.l}:h=${t.h}:filter=bicubic:tin=${tin}:pin=${pin}:min=${min}:rin=${rin}:t=linear:npl=100,` +
			`format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,` +
			`zscale=t=bt709:m=bt709:r=limited,format=yuv420p`;
	} else {
		base = `scale=${t.l}:${t.h}:flags=bicubic,format=yuv420p`;
	}
	const filtre =
		`[0:${info.index_video}]${base},split=3[t][p][v];` +
		`[p]scale=${p.l}:${p.h},fps=30[po];` +
		`[v]fps=1/${intervalleVignettes(info.duree)},scale=-2:90,tile=${nbVignettes}x1[vo]`;

	const audio = info.index_audio !== null ? ['-map', `0:${info.index_audio}`] : [];
	const couleurs = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
	return [
		'-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y',
		'-i', chemins.source,
		'-filter_complex', filtre,
		// travail
		'-map', '[t]', ...audio,
		'-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-profile:v', 'high',
		'-r', String(info.fps_cible), '-fps_mode', 'cfr', ...couleurs,
		'-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
		'-movflags', '+faststart', chemins.travail,
		// proxy
		'-map', '[po]', ...audio,
		'-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-maxrate', '2500k', '-bufsize', '5000k',
		'-g', '30', ...couleurs,
		'-c:a', 'aac', '-b:a', '96k', '-ar', '48000', '-ac', '2',
		'-movflags', '+faststart', chemins.proxy,
		// bande de vignettes
		'-map', '[vo]', '-frames:v', '1', '-q:v', '5', chemins.vignettes
	];
}

/**
 * Export rapide en pleine qualité : depuis la vidéo d'origine, on ne garde que la partie utilisée
 * (debut → debut + duree), à la taille de l'export, en H.264 SDR facile à relire image par image
 * (le rendu va ainsi beaucoup plus vite qu'en lisant directement un original 4K HEVC HDR).
 */
export function argumentsPassage(info, { source, sortie, debut, duree, cote, fps }) {
	const t = ajuster(info.largeur, info.hauteur, cote);
	let filtre;
	if (info.hdr) {
		const c = info.couleurs;
		const tin = info.hdr === 'HLG' ? 'arib-std-b67' : 'smpte2084';
		const pin = c.primaires === 'bt709' ? 'bt709' : 'bt2020';
		const min = c.matrice === 'bt709' ? 'bt709' : 'bt2020nc';
		const rin = c.plage === 'pc' ? 'full' : 'limited';
		filtre =
			`zscale=w=${t.l}:h=${t.h}:filter=bicubic:tin=${tin}:pin=${pin}:min=${min}:rin=${rin}:t=linear:npl=100,` +
			`format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,` +
			`zscale=t=bt709:m=bt709:r=limited,format=yuv420p`;
	} else filtre = `scale=${t.l}:${t.h}:flags=lanczos,format=yuv420p`;
	const audio = info.index_audio !== null ? ['-map', `0:${info.index_audio}`, '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2'] : [];
	return [
		'-hide_banner', '-loglevel', 'error', '-y',
		'-ss', String(Math.max(0, debut)), '-t', String(duree), '-i', source,
		'-map', `0:${info.index_video}`, '-vf', `${filtre},fps=${fps}`,
		// Qualité très haute (presque sans perte) et une image clé par seconde : relecture rapide et précise.
		'-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-g', String(fps),
		'-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
		...audio,
		'-movflags', '+faststart', sortie
	];
}
