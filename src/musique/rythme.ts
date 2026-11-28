// Analyse d'un morceau dans le navigateur (gratuit, rien n'est envoyé) : tempo, temps forts, énergie.
// Fonctions pures sur des échantillons mono, testées dans tests/rythme.test.ts.

export interface AnalyseMusique {
	duree: number;
	bpm: number | null;
	beats: number[];
	energie: number; // 0 à 1
	ambiances: string[];
}

/** Enveloppe d'attaque (augmentations d'énergie), une valeur toutes les `hop` échantillons. */
export function enveloppe(ech: Float32Array, frequence: number, hop = 256): { env: Float32Array; pas: number } {
	const n = Math.floor(ech.length / hop);
	const energie = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		let s = 0;
		for (let j = 0; j < hop; j++) {
			const v = ech[i * hop + j];
			s += v * v;
		}
		energie[i] = Math.sqrt(s / hop);
	}
	const env = new Float32Array(n);
	for (let i = 1; i < n; i++) env[i] = Math.max(0, energie[i] - energie[i - 1]);
	return { env, pas: hop / frequence };
}

export function tempo(env: Float32Array, pas: number, min = 70, max = 180): number | null {
	const lagMin = Math.floor(60 / max / pas);
	const lagMax = Math.ceil(60 / min / pas);
	if (env.length < lagMax * 4) return null;
	let meilleur = 0;
	let lagChoisi = 0;
	const scores: number[] = [];
	for (let lag = lagMin; lag <= lagMax; lag++) {
		let s = 0;
		for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
		const bpm = 60 / (lag * pas);
		// légère préférence pour les tempos courants (90-140)
		const poids = bpm >= 90 && bpm <= 140 ? 1.08 : 1;
		scores[lag] = s * poids;
		if (s * poids > meilleur) {
			meilleur = s * poids;
			lagChoisi = lag;
		}
	}
	if (!lagChoisi || meilleur <= 0) return null;
	// affinage parabolique
	const a = scores[lagChoisi - 1] ?? 0;
	const b = scores[lagChoisi];
	const c = scores[lagChoisi + 1] ?? 0;
	const d = a - 2 * b + c;
	const lagFin = d !== 0 ? lagChoisi + (0.5 * (a - c)) / d : lagChoisi;
	return Math.round((60 / (lagFin * pas)) * 10) / 10;
}

export function temps(env: Float32Array, pas: number, bpm: number, duree: number): number[] {
	const periode = 60 / bpm / pas;
	let meilleurDecalage = 0;
	let meilleur = -1;
	for (let d = 0; d < periode; d++) {
		let s = 0;
		for (let k = d; k < env.length; k += periode) s += env[Math.round(k)] ?? 0;
		if (s > meilleur) {
			meilleur = s;
			meilleurDecalage = d;
		}
	}
	const out: number[] = [];
	for (let t = meilleurDecalage * pas; t < duree; t += 60 / bpm) out.push(Math.round(t * 1000) / 1000);
	return out;
}

export function energieGlobale(ech: Float32Array): number {
	let s = 0;
	for (let i = 0; i < ech.length; i++) s += ech[i] * ech[i];
	const rms = Math.sqrt(s / Math.max(1, ech.length));
	const db = 20 * Math.log10(rms + 1e-9);
	return Math.max(0, Math.min(1, (db + 32) / 22));
}

export function ambiancesDe(energie: number, bpm: number | null): string[] {
	if (energie < 0.35) return bpm && bpm > 115 ? ['chill', 'douce'] : ['douce', 'emouvante', 'chill'];
	if (energie < 0.65) return bpm && bpm >= 110 ? ['joyeuse', 'energique'] : ['joyeuse', 'douce', 'pro'];
	return bpm && bpm < 100 ? ['epique', 'emouvante'] : ['energique', 'epique'];
}

export function analyserEchantillons(ech: Float32Array, frequence: number): AnalyseMusique {
	const duree = ech.length / frequence;
	const { env, pas } = enveloppe(ech, frequence);
	const bpm = tempo(env, pas);
	const beats = bpm ? temps(env, pas, bpm, duree) : [];
	const energie = Math.round(energieGlobale(ech) * 100) / 100;
	return { duree: Math.round(duree * 100) / 100, bpm, beats, energie, ambiances: ambiancesDe(energie, bpm) };
}

/** Dans le navigateur : décode le fichier, passe en mono 11 025 Hz, analyse. */
export async function analyserFichier(fichier: File): Promise<AnalyseMusique> {
	const Contexte = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
	const ctx = new Contexte();
	try {
		const audio = await ctx.decodeAudioData(await fichier.arrayBuffer());
		const pasEch = Math.max(1, Math.round(audio.sampleRate / 11025));
		const n = Math.floor(audio.length / pasEch);
		const mono = new Float32Array(n);
		for (let c = 0; c < audio.numberOfChannels; c++) {
			const d = audio.getChannelData(c);
			for (let i = 0; i < n; i++) mono[i] += d[i * pasEch] / audio.numberOfChannels;
		}
		return analyserEchantillons(mono, audio.sampleRate / pasEch);
	} finally {
		void ctx.close();
	}
}
