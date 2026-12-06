// Mélange du son de l'export, EN LOCAL (dans le navigateur) : la voix des plans + la musique (qui
// baisse quand tu parles) + les voix off, mixées en une seule piste. On décode chaque source avec
// mediabunny (fiable pour les .mov/.mp4 de l'iPhone) puis on mixe avec un OfflineAudioContext.
import { AudioBufferSink, Input } from 'mediabunny';
import { placer, volumeMusique } from '../montage/plan';
import type { Montage } from '../montage/schema';

export interface SourceAudio {
	/** Entrée mediabunny déjà ouverte (ou null si le plan n'a pas de son). */
	input: Input | null;
}

/** Courbe de gain de la musique (échantillonnée), pour la baisse pendant la parole. Pure, testable. */
export function courbeGainMusique(m: Montage['musiques'][number], parole: [number, number][], dureeTotale: number, pasMs = 50): Float32Array {
	const n = Math.max(1, Math.ceil((dureeTotale * 1000) / pasMs) + 1);
	const courbe = new Float32Array(n);
	for (let i = 0; i < n; i++) courbe[i] = volumeMusique(m, parole, (i * pasMs) / 1000);
	return courbe;
}

async function bufferDe(input: Input, debut: number, fin: number, ctx: OfflineAudioContext): Promise<AudioBuffer | null> {
	const piste = await input.getPrimaryAudioTrack().catch(() => null);
	if (!piste || !(await piste.canDecode().catch(() => false))) return null;
	const sink = new AudioBufferSink(piste);
	const morceaux: { buffer: AudioBuffer; timestamp: number }[] = [];
	for await (const m of sink.buffers(Math.max(0, debut), fin)) morceaux.push(m as { buffer: AudioBuffer; timestamp: number });
	if (!morceaux.length) return null;
	// On recolle les morceaux décodés en un seul buffer couvrant [debut, fin].
	const taux = morceaux[0].buffer.sampleRate;
	const canaux = Math.min(2, morceaux[0].buffer.numberOfChannels);
	const longueur = Math.max(1, Math.round((fin - debut) * taux));
	const out = ctx.createBuffer(canaux, longueur, taux);
	for (const { buffer, timestamp } of morceaux) {
		const decalage = Math.round((timestamp - debut) * taux);
		for (let c = 0; c < canaux; c++) {
			const src = buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1));
			const dst = out.getChannelData(c);
			for (let i = 0; i < src.length; i++) {
				const j = decalage + i;
				if (j >= 0 && j < longueur) dst[j] = src[i];
			}
		}
	}
	return out;
}

/**
 * Construit la piste son complète du montage. `sources.get(rush_id)` donne l'entrée mediabunny du
 * rush (ou null), `audios.get(id)` celle d'une musique ou d'une voix off.
 */
export async function construireSon(
	montage: Montage,
	ouvrir: (id: string) => Input | null,
	taux = 48000
): Promise<AudioBuffer> {
	const places = placer(montage.clips);
	const dureeTotale = Math.max(
		0.1,
		places.length ? places[places.length - 1].debut + places[places.length - 1].duree : 0,
		...montage.sons.map((v) => v.debut + v.duree),
		...montage.musiques.map((m) => m.debut + m.duree)
	);
	const ctx = new OfflineAudioContext(2, Math.ceil(dureeTotale * taux), taux);
	const parole = montage.parole ?? [];

	// 1) Voix des plans (seulement ceux dont on garde le son : volume > 0).
	for (const pl of places) {
		const clip = pl.clip;
		if (clip.volume <= 0 || clip.gel) continue;
		const input = ouvrir(clip.rush_id);
		if (!input) continue;
		const buf = await bufferDe(input, clip.entree, clip.sortie, ctx).catch(() => null);
		if (!buf) continue;
		const src = ctx.createBufferSource();
		src.buffer = buf;
		src.playbackRate.value = clip.vitesse || 1;
		const gain = ctx.createGain();
		gain.gain.value = Math.min(clip.volume, 2);
		src.connect(gain).connect(ctx.destination);
		src.start(pl.debut);
	}

	// 2) Musiques, avec baisse pendant la parole (ducking).
	for (const m of montage.musiques) {
		const input = ouvrir(m.musique_id);
		if (!input) continue;
		const buf = await bufferDe(input, m.entree, m.entree + m.duree, ctx).catch(() => null);
		if (!buf) continue;
		const src = ctx.createBufferSource();
		src.buffer = buf;
		const gain = ctx.createGain();
		const courbe = courbeGainMusique(m, parole, Math.min(m.duree, dureeTotale - m.debut));
		try {
			gain.gain.setValueCurveAtTime(courbe, Math.max(0, m.debut), Math.max(0.05, Math.min(m.duree, dureeTotale - m.debut)));
		} catch {
			gain.gain.value = m.volume;
		}
		src.connect(gain).connect(ctx.destination);
		src.start(m.debut);
	}

	// 3) Voix off enregistrées dans l'app.
	for (const v of montage.sons) {
		const input = ouvrir(v.son_id);
		if (!input) continue;
		const buf = await bufferDe(input, v.entree, v.entree + v.duree, ctx).catch(() => null);
		if (!buf) continue;
		const src = ctx.createBufferSource();
		src.buffer = buf;
		const gain = ctx.createGain();
		gain.gain.value = Math.min(v.volume, 2);
		src.connect(gain).connect(ctx.destination);
		src.start(v.debut);
	}

	return ctx.startRendering();
}
