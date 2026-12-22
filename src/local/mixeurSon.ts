// Mélange du son de l'export, fabriqué PAR PETITES TRANCHES : une vidéo d'1 h ne prend pas plus de
// mémoire qu'une vidéo d'1 minute. Voix des plans, sons des superpositions, musique (qui baisse pendant
// la parole) et voix off. Du calcul pur sur des nombres : marche dans la page comme dans le Web Worker.
import { AudioSampleSink, type Input } from 'mediabunny';
import { placer, volumeMusique } from '../montage/plan';
import type { Montage } from '../montage/schema';

export const TAUX = 48000;

/** Un son posé dans le montage. */
export interface SourceSon {
	id: string; // rush, musique ou voix off
	debut: number; // dans le montage (s)
	duree: number;
	entree: number; // dans le fichier (s)
	vitesse: number;
	/** Adoucissement des bords (s), pour ne jamais entendre de « clic » à une coupe. */
	bordDebut: number;
	bordFin: number;
	gain: (t: number) => number;
}

const BORD = 0.008;

/** Tous les sons du montage, avec leur place et leur volume. */
export function sourcesSon(m: Montage): SourceSon[] {
	const out: SourceSon[] = [];
	const places = placer(m.clips);
	places.forEach((p, i) => {
		const c = p.clip;
		if (c.volume <= 0 || c.gel) return;
		// Deux plans qui se suivent dans la même prise : le son continue, on n'adoucit pas la jonction.
		const suite = (a?: (typeof places)[number], b?: (typeof places)[number]) =>
			!!a && !!b && a.clip.rush_id === b.clip.rush_id && a.clip.vitesse === b.clip.vitesse && a.clip.volume === b.clip.volume && b.transition === 0 && Math.abs(a.clip.sortie - b.clip.entree) < 0.002;
		out.push({ id: c.rush_id, debut: p.debut, duree: p.duree, entree: c.entree, vitesse: c.vitesse, bordDebut: suite(places[i - 1], p) ? 0 : BORD, bordFin: suite(p, places[i + 1]) ? 0 : BORD, gain: () => c.volume });
	});
	for (const s of m.superpositions) if (s.volume > 0) out.push({ id: s.rush_id, debut: s.debut, duree: (s.sortie - s.entree) / s.vitesse, entree: s.entree, vitesse: s.vitesse, bordDebut: BORD, bordFin: BORD, gain: () => s.volume });
	for (const v of m.sons) out.push({ id: v.son_id, debut: v.debut, duree: v.duree, entree: v.entree, vitesse: 1, bordDebut: BORD, bordFin: BORD, gain: () => v.volume });
	// La musique baisse pendant la parole ET pendant les voix off (comme dans l'aperçu).
	const parole: [number, number][] = [...m.parole, ...m.sons.map((v) => [v.debut, v.debut + v.duree] as [number, number])];
	for (const mu of m.musiques) {
		const proches = parole.filter(([a, b]) => b > mu.debut - 1 && a < mu.debut + mu.duree + 1);
		out.push({ id: mu.musique_id, debut: mu.debut, duree: mu.duree, entree: mu.entree, vitesse: 1, bordDebut: BORD, bordFin: BORD, gain: (t) => volumeMusique(mu, proches, t) });
	}
	return out;
}

// Interpolation de qualité (sinus fenêtré, 16 points) pour passer de 44,1 à 48 kHz ou changer la vitesse.
const DEMI = 8;
const PHASES = 256;
let table: Float32Array | null = null;
function noyau(): Float32Array {
	if (table) return table;
	table = new Float32Array((PHASES + 1) * DEMI * 2);
	for (let p = 0; p <= PHASES; p++) {
		let somme = 0;
		for (let k = 0; k < DEMI * 2; k++) {
			const x = k - DEMI + 1 - p / PHASES;
			const s = Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
			const v = Math.abs(x) >= DEMI ? 0 : s * (0.5 + 0.5 * Math.cos((Math.PI * x) / DEMI));
			table[p * DEMI * 2 + k] = v;
			somme += v;
		}
		for (let k = 0; k < DEMI * 2; k++) table[p * DEMI * 2 + k] /= somme;
	}
	return table;
}

export interface MorceauSon {
	timestamp: number;
	taux: number;
	canaux: Float32Array[];
}

/** Ramène un son à deux canaux (mono → les deux côtés ; 5.1 → la voix du centre est gardée). */
function stereo(c: Float32Array[]): [Float32Array, Float32Array] {
	if (c.length === 1) return [c[0], c[0]];
	if (c.length < 5) return [c[0], c[1]];
	const avec = (x: Float32Array) => x.map((v, i) => 0.7 * v + 0.5 * c[2][i]);
	return [avec(c[0]), avec(c[1])];
}

/** Lit un son du début à la fin, en ne gardant que la partie utile du moment. */
export class LecteurSon {
	private g = new Float32Array(0);
	private d = new Float32Array(0);
	private base = 0; // numéro du premier échantillon gardé (dans le fichier)
	private taux = 0;
	private fini = false;
	constructor(private flux: AsyncIterator<MorceauSon>) {}

	private async avancer(): Promise<void> {
		const r = await this.flux.next();
		if (r.done) {
			this.fini = true;
			return;
		}
		const [g, d] = stereo(r.value.canaux);
		const pos = Math.round(r.value.timestamp * r.value.taux);
		if (!this.taux) {
			this.taux = r.value.taux;
			this.base = pos;
		}
		const debut = Math.max(this.g.length, pos - this.base); // un trou dans le son = du silence
		const n = debut + g.length;
		const ng = new Float32Array(n);
		const nd = new Float32Array(n);
		ng.set(this.g);
		nd.set(this.d);
		ng.set(g, debut);
		nd.set(d, debut);
		this.g = ng;
		this.d = nd;
	}

	/** Ajoute `n` échantillons (à 48 kHz) à partir du temps `t` du fichier, dans out[pos…]. */
	async ajouter(t: number, vitesse: number, n: number, out: [Float32Array, Float32Array], pos: number, gain: Float32Array): Promise<void> {
		while (!this.fini && (!this.taux || (this.base + this.g.length) / this.taux < t + (n / TAUX) * vitesse + DEMI / this.taux + 0.001)) await this.avancer();
		if (!this.taux) return;
		const jeter = Math.min(this.g.length, Math.floor(t * this.taux) - this.base - DEMI - 2);
		if (jeter > 0) {
			this.g = this.g.slice(jeter);
			this.d = this.d.slice(jeter);
			this.base += jeter;
		}
		const h = noyau();
		const { g, d } = this;
		const long = g.length;
		const depart = t * this.taux - this.base;
		const pas = (vitesse * this.taux) / TAUX;
		const exact = Math.abs(pas - 1) < 1e-9;
		for (let i = 0; i < n; i++) {
			const x = exact ? Math.round(depart) + i : depart + i * pas;
			const e = Math.floor(x);
			if (e < -DEMI || e > long + DEMI) continue;
			let a = 0;
			let b = 0;
			if (exact) {
				if (e < 0 || e >= long) continue;
				a = g[e];
				b = d[e];
			} else {
				const o = Math.round((x - e) * PHASES) * DEMI * 2;
				for (let k = 0; k < DEMI * 2; k++) {
					const j = e - DEMI + 1 + k;
					if (j < 0 || j >= long) continue;
					a += g[j] * h[o + k];
					b += d[j] * h[o + k];
				}
			}
			out[0][pos + i] += a * gain[i];
			out[1][pos + i] += b * gain[i];
		}
	}

	async fermer() {
		await this.flux.return?.().catch(() => undefined);
	}
}

export type OuvrirFlux = (s: SourceSon) => Promise<AsyncIterator<MorceauSon> | null>;

/** Lecture d'une piste son avec mediabunny (démarre un peu avant : les premiers instants décodés sont instables). */
export function fluxMediabunny(ouvrir: (id: string) => Promise<Input | null>): OuvrirFlux {
	return async (s) => {
		const input = await ouvrir(s.id);
		const piste = input ? await input.getPrimaryAudioTrack().catch(() => null) : null;
		if (!piste || !(await piste.canDecode().catch(() => false))) return null;
		async function* lire(): AsyncGenerator<MorceauSon> {
			for await (const m of new AudioSampleSink(piste!).samples(Math.max(0, s.entree - 0.1), s.entree + s.duree * s.vitesse + 0.1)) {
				const canaux = Array.from({ length: m.numberOfChannels }, (_, c) => {
					const x = new Float32Array(m.numberOfFrames);
					m.copyTo(x, { planeIndex: c, format: 'f32-planar' });
					return x;
				});
				const r = { timestamp: m.timestamp, taux: m.sampleRate, canaux };
				m.close();
				yield r;
			}
		}
		return lire();
	};
}

/** Fabrique le son du montage tranche après tranche (toujours dans l'ordre). */
export class MixeurSon {
	private lecteurs = new Map<SourceSon, LecteurSon | null>();
	constructor(
		private sources: SourceSon[],
		private ouvrir: OuvrirFlux
	) {}

	async tranche(debut: number, n: number): Promise<[Float32Array, Float32Array]> {
		const out: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)];
		for (const s of this.sources) {
			const a = Math.round(s.debut * TAUX);
			const b = a + Math.round(s.duree * TAUX);
			const de = Math.max(debut, a);
			const fin = Math.min(debut + n, b);
			if (fin > de) {
				let l = this.lecteurs.get(s);
				if (l === undefined) {
					const flux = await this.ouvrir(s);
					l = flux ? new LecteurSon(flux) : null;
					this.lecteurs.set(s, l);
				}
				if (l) {
					const gain = new Float32Array(fin - de);
					let g0 = s.gain(de / TAUX);
					for (let i = 0; i < gain.length; i += 480) {
						// Volume recalculé tous les centièmes de seconde, relié en ligne droite.
						const g1 = s.gain(Math.min(s.debut + s.duree - 1e-4, (de + i + 480) / TAUX));
						for (let k = 0; k < 480 && i + k < gain.length; k++) {
							const x = de + i + k;
							const bord = Math.min(1, s.bordDebut ? (x - a) / (s.bordDebut * TAUX) : 1, s.bordFin ? (b - x) / (s.bordFin * TAUX) : 1);
							gain[i + k] = (g0 + ((g1 - g0) * k) / 480) * bord;
						}
						g0 = g1;
					}
					await l.ajouter(s.entree + ((de - a) / TAUX) * s.vitesse, s.vitesse, fin - de, out, de - debut, gain);
				}
			}
			if (b <= debut + n && this.lecteurs.get(s)) {
				await this.lecteurs.get(s)!.fermer();
				this.lecteurs.set(s, null);
			}
		}
		return out;
	}

	async fermer() {
		for (const l of this.lecteurs.values()) await l?.fermer();
		this.lecteurs.clear();
	}
}

/** Mesure du volume ressenti (norme ITU BS.1770, à 48 kHz), pour livrer un son au bon niveau. */
export class MesureVolume {
	private z = [new Float64Array(4), new Float64Array(4)];
	private blocs: number[] = [];
	private somme = 0;
	private n = 0;
	private pas: number[] = [];

	ajouter(canaux: [Float32Array, Float32Array]) {
		const long = canaux[0].length;
		for (let i = 0; i < long; i++) {
			for (let c = 0; c < 2; c++) {
				const z = this.z[c];
				const x = canaux[c][i];
				const y = 1.53512485958697 * x + z[0];
				z[0] = -2.69169618940638 * x + 1.69065929318241 * y + z[1];
				z[1] = 1.19839281085285 * x - 0.73248077421585 * y;
				const w = y + z[2];
				z[2] = -2 * y + 1.99004745483398 * w + z[3];
				z[3] = y - 0.99007225036621 * w;
				this.somme += w * w;
			}
			if (++this.n === 4800) {
				this.pas.push(this.somme / 4800);
				this.somme = 0;
				this.n = 0;
				if (this.pas.length > 4) this.pas.shift();
				if (this.pas.length === 4) this.blocs.push((this.pas[0] + this.pas[1] + this.pas[2] + this.pas[3]) / 4);
			}
		}
	}

	/** Volume global en LUFS, ou null si le montage est silencieux. */
	resultat(): number | null {
		const lufs = (e: number) => -0.691 + 10 * Math.log10(e);
		const moyenne = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
		const audibles = this.blocs.filter((e) => e > 0 && lufs(e) > -70);
		if (!audibles.length) return null;
		const seuil = lufs(moyenne(audibles)) - 10;
		return lufs(moyenne(audibles.filter((e) => lufs(e) > seuil)));
	}
}

/** Gain à appliquer pour viser -14 LUFS (YouTube, Instagram…), sans jamais exagérer. */
export function gainVers14(lufs: number | null): number {
	if (lufs === null) return 1;
	return 10 ** (Math.max(-12, Math.min(10, -14 - lufs)) / 20);
}

/** Applique le gain ; les pics trop forts sont arrondis au lieu de saturer. */
export function niveler(canaux: [Float32Array, Float32Array], gain: number) {
	const SEUIL = 0.75;
	const MAX = 0.89; // -1 dB
	for (const c of canaux)
		for (let i = 0; i < c.length; i++) {
			const x = c[i] * gain;
			const a = Math.abs(x);
			c[i] = a <= SEUIL ? x : Math.sign(x) * (SEUIL + (MAX - SEUIL) * Math.tanh((a - SEUIL) / (MAX - SEUIL)));
		}
}
