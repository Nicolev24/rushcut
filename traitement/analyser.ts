// Analyse d'un rush (une seule fois) : plans, silences, qualité image, images clés pour Claude.
// Fonctions de lecture des sorties FFmpeg pures et testées (tests/analyser.test.ts).
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Mesure } from '../src/montage/analyse';
import { lancer } from './commun';

export function lireScenes(texte: string): number[] {
	const out: number[] = [];
	for (const m of texte.matchAll(/pts_time:([0-9.]+)/g)) out.push(Math.round(Number(m[1]) * 100) / 100);
	return out;
}

export function lireSilences(texte: string): [number, number][] {
	const out: [number, number][] = [];
	let debut: number | null = null;
	for (const ligne of texte.split('\n')) {
		const a = /silence_start: (-?[0-9.]+)/.exec(ligne);
		const b = /silence_end: ([0-9.]+)/.exec(ligne);
		if (a) debut = Math.max(0, Number(a[1]));
		if (b && debut !== null) {
			out.push([Math.round(debut * 100) / 100, Math.round(Number(b[1]) * 100) / 100]);
			debut = null;
		}
	}
	return out;
}

/** Sortie de `metadata=print` : une mesure par image (2 par seconde). */
export function lireMesures(texte: string): Mesure[] {
	const out: Mesure[] = [];
	let cur: Partial<{ t: number; blur: number; yavg: number; ydif: number }> = {};
	const pousser = () => {
		if (cur.t === undefined) return;
		out.push({
			t: Math.round(cur.t * 100) / 100,
			luminosite: Math.round(((cur.yavg ?? 128) / 255) * 1000) / 1000,
			nettete: Math.round(Math.max(0, Math.min(1, (12 - (cur.blur ?? 5)) / 7)) * 1000) / 1000,
			mouvement: Math.round(Math.max(0, Math.min(1, (cur.ydif ?? 0) / 30)) * 1000) / 1000,
			son_db: -60
		});
	};
	for (const ligne of texte.split('\n')) {
		const f = /pts_time:([0-9.]+)/.exec(ligne);
		if (f) {
			pousser();
			cur = { t: Number(f[1]) };
			continue;
		}
		const kv = /^lavfi\.(blur|signalstats\.YAVG|signalstats\.YDIF)=([0-9.]+)/.exec(ligne.trim());
		if (kv) {
			const v = Number(kv[2]);
			if (kv[1] === 'blur') cur.blur = v;
			else if (kv[1].endsWith('YAVG')) cur.yavg = v;
			else cur.ydif = v;
		}
	}
	pousser();
	// moyenne par seconde pour alléger
	const parSeconde = new Map<number, Mesure[]>();
	for (const m of out) {
		const s = Math.floor(m.t);
		parSeconde.set(s, [...(parSeconde.get(s) ?? []), m]);
	}
	return [...parSeconde.entries()].map(([s, l]) => ({
		t: s + 0.5,
		luminosite: moyenne(l.map((x) => x.luminosite)),
		nettete: moyenne(l.map((x) => x.nettete)),
		mouvement: moyenne(l.map((x) => x.mouvement)),
		son_db: -60
	}));
}

const moyenne = (l: number[]) => Math.round((l.reduce((a, b) => a + b, 0) / Math.max(1, l.length)) * 1000) / 1000;

/**
 * Instants des images montrées à Claude pour qu'il « regarde » le rush comme un monteur.
 * Échantillonnage DENSE et conscient des plans : on couvre chaque plan (entre deux changements
 * de scène) avec plusieurs images — une juste après la coupe, puis régulièrement — pour voir les
 * gestes, les regards, les moments ratés ou pas prêts, et la qualité. Une image toutes ~1,2 s,
 * jusqu'à `max`, en gardant toujours un point par plan même sur une vidéo longue.
 */
export function instantsCles(duree: number, plans: number[] = [], max = 60, pasVise = 1.2): number[] {
	if (duree <= 0) return [];
	// Bornes des plans : début, chaque changement de scène net, fin.
	const coupes = [0, ...plans.filter((t) => t > 0.3 && t < duree - 0.2).sort((a, b) => a - b), duree];
	const out: number[] = [];
	for (let i = 0; i < coupes.length - 1; i++) {
		const [d, f] = [coupes[i], coupes[i + 1]];
		const longueur = f - d;
		if (longueur < 0.25) continue;
		// Au moins une image par plan (un peu après la coupe), puis une tous les ~pasVise secondes.
		const n = Math.max(1, Math.round(longueur / pasVise));
		for (let k = 0; k < n; k++) {
			const t = d + longueur * ((k + 0.5) / n);
			out.push(Math.round(Math.min(duree - 0.1, Math.max(0.05, t)) * 10) / 10);
		}
	}
	const uniques = [...new Set(out)].sort((a, b) => a - b);
	// Trop d'images (vidéo longue) : on garde `max` instants répartis régulièrement.
	if (uniques.length <= max) return uniques.length ? uniques : [Math.round((duree / 2) * 10) / 10];
	const pas = uniques.length / max;
	return Array.from({ length: max }, (_, i) => uniques[Math.floor(i * pas)]);
}

export async function analyserVideo(chemin: string, dossier: string): Promise<{ plans: number[]; silences: [number, number][]; mesures: Mesure[] }> {
	const scenes = await lancer('ffmpeg', ['-hide_banner', '-nostats', '-i', chemin, '-an', '-vf', "scale=320:-2,select='gt(scene,0.32)',showinfo", '-f', 'null', '-'], { stderrVersSortie: true }).catch(() => '');
	const silences = await lancer('ffmpeg', ['-hide_banner', '-nostats', '-i', chemin, '-vn', '-af', 'silencedetect=n=-35dB:d=0.6', '-f', 'null', '-'], { stderrVersSortie: true }).catch(() => '');
	const fichierMesures = join(dossier, 'mesures.txt');
	await lancer('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', chemin, '-an', '-vf', `fps=2,scale=320:-2,blurdetect=block_width=32:block_height=32,signalstats,metadata=print:file=${fichierMesures}`, '-f', 'null', '-']).catch(() => '');
	const { readFile } = await import('node:fs/promises');
	const mesures = await readFile(fichierMesures, 'utf8').catch(() => '');
	return { plans: lireScenes(scenes), silences: lireSilences(silences), mesures: lireMesures(mesures) };
}

export async function extraireAudio(chemin: string, sortie: string): Promise<boolean> {
	try {
		await lancer('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', chemin, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', sortie]);
		return true;
	} catch {
		return false;
	}
}

/** Planches de 3×3 images numérotées (temps en secondes écrit dessus), pour Claude. */
export async function planches(chemin: string, dossier: string, instants: number[]): Promise<string[]> {
	await mkdir(dossier, { recursive: true });
	const images: string[] = [];
	for (const [i, t] of instants.entries()) {
		const f = join(dossier, `i${String(i).padStart(3, '0')}.jpg`);
		const base = 'scale=384:216:force_original_aspect_ratio=decrease,pad=384:216:(ow-iw)/2:(oh-ih)/2';
		const extraire = (vf: string) => lancer('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(t), '-i', chemin, '-frames:v', '1', '-vf', vf, '-q:v', '5', f]);
		await extraire(`${base},drawtext=text='${t.toFixed(1)} s':x=8:y=8:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.6`)
			.catch(() => extraire(base))
			.catch(() => null);
		images.push(f);
	}
	const sorties: string[] = [];
	for (let p = 0; p * 9 < images.length; p++) {
		const lot = images.slice(p * 9, p * 9 + 9);
		const sortie = join(dossier, `planche${p + 1}.jpg`);
		const args = ['-hide_banner', '-loglevel', 'error', '-y'];
		for (const f of lot) args.push('-i', f);
		const n = lot.length;
		const filtre = n === 1 ? '[0:v]copy[o]' : `${lot.map((_, i) => `[${i}:v]`).join('')}xstack=inputs=${n}:layout=${lot.map((_, i) => `${(i % 3) * 384}_${Math.floor(i / 3) * 216}`).join('|')}:fill=black[o]`;
		args.push('-filter_complex', filtre, '-map', '[o]', '-frames:v', '1', '-q:v', '4', sortie);
		await lancer('ffmpeg', args).catch(() => null);
		sorties.push(sortie);
	}
	return sorties;
}

/**
 * « Bande-film » d'un rush pour Claude : des images rapprochées (jusqu'à 24), conscientes des plans,
 * avec le temps en haut et, en bas, les mots prononcés à cet instant (comme un film sous-titré).
 * Claude voit ainsi finement ce qui se passe ET ce qui est dit au même moment.
 */
export async function bandeFilm(video: string, dossier: string, nom: string, duree: number, mots: { debut: number; fin: number; texte: string }[], portrait = false, plans: number[] = []): Promise<string | null> {
	const [L, H] = portrait ? [270, 480] : [480, 270];
	const col = portrait ? 8 : 4;
	await mkdir(dossier, { recursive: true });
	// Dense et conscient des plans (≈ 1 image / 1,1 s), 24 au plus pour une bande-film lisible.
	const instants = instantsCles(duree, plans, 24, 1.1);
	const police = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
	const images: string[] = [];
	for (const [i, t] of instants.entries()) {
		const f = join(dossier, `${nom}_b${String(i).padStart(2, '0')}.jpg`);
		const dits = mots.filter((m) => m.fin >= t - 0.7 && m.debut <= t + 0.7).map((m) => m.texte.trim()).join(' ');
		const texte = join(dossier, `${nom}_t${i}.txt`);
		// texte coupé en lignes courtes pour tenir dans l'image
		const lignes = (dits || '(silence)').slice(0, 90).split(' ').reduce<string[]>((l, m) => (l.length && (l[l.length - 1] + ' ' + m).length <= (portrait ? 22 : 40) ? [...l.slice(0, -1), l[l.length - 1] + ' ' + m] : [...l, m]), []);
		await writeFile(texte, lignes.slice(-3).join('\n'));
		const base = `scale=${L}:${H}:force_original_aspect_ratio=decrease,pad=${L}:${H}:(ow-iw)/2:(oh-ih)/2`;
		const dessins = `drawtext=fontfile=${police}:text='${t.toFixed(1)} s':x=8:y=8:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.65,drawtext=fontfile=${police}:textfile='${texte}':x=(w-tw)/2:y=h-th-10:fontsize=${portrait ? 16 : 19}:fontcolor=yellow:box=1:boxcolor=black@0.7:boxborderw=5`;
		const extraire = (vf: string) => lancer('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(t), '-i', video, '-frames:v', '1', '-vf', vf, '-q:v', '5', f]);
		const ok = await extraire(`${base},${dessins}`)
			.then(() => true)
			.catch(() => extraire(base).then(() => true))
			.catch(() => false);
		if (ok) images.push(f);
	}
	if (!images.length) return null;
	const sortie = join(dossier, `bande_${nom}.jpg`);
	const args = ['-hide_banner', '-loglevel', 'error', '-y'];
	for (const f of images) args.push('-i', f);
	const filtre = images.length === 1 ? '[0:v]copy[o]' : `${images.map((_, i) => `[${i}:v]`).join('')}xstack=inputs=${images.length}:layout=${images.map((_, i) => `${(i % col) * L}_${Math.floor(i / col) * H}`).join('|')}:fill=black[o]`;
	args.push('-filter_complex', filtre, '-map', '[o]', '-frames:v', '1', '-q:v', '4', sortie);
	return lancer('ffmpeg', args).then(() => sortie).catch(() => null);
}
