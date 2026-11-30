// Étapes 1 et 2 du montage, comme un monteur :
//   1. CHOIX DES PRISES : on compare toutes les vidéos ensemble (une scène tournée plusieurs fois =
//      une seule prise gardée, la complète et la meilleure ; les prises coupées ou ratées sont écartées) ;
//   2. DÉCOUPE : chaque prise gardée commence à son premier vrai mot (pas le « 1, 2, 3 ») et finit
//      après son dernier mot, sans jamais couper la voix ; un plan d'ambiance garde sa meilleure partie.
// Claude décide (il a regardé les bandes-film et lu les mots) ; ces fonctions pures transforment sa
// réponse en temps exacts et appliquent les choix de Nicolas. Testées dans tests/prises.test.ts.
import { FicheRush, TYPES_RUSH, type AnalyseRush, type TypeRush } from './analyse';
import { voixDe } from './tri';

export interface MotNumerote {
	i: number;
	debut: number;
	fin: number;
	texte: string;
}

export function motsNumerotes(a: AnalyseRush | undefined): MotNumerote[] {
	if (!a) return [];
	return a.phrases
		.flatMap((p) => (p.mots.length ? p.mots : [{ debut: p.debut, fin: p.fin, texte: p.texte }]))
		.filter((m) => m.texte.trim())
		.sort((x, y) => x.debut - y.debut)
		.map((m, i) => ({ i, debut: m.debut, fin: m.fin, texte: m.texte.trim() }));
}

/** Indices objectifs pour juger si la prise est allée au bout. */
export function signauxPrise(a: AnalyseRush | undefined, duree: number): string[] {
	const mots = motsNumerotes(a);
	const voix = voixDe(a);
	const s: string[] = [];
	const dernier = mots[mots.length - 1];
	if (voix.some(([, y]) => y >= duree - 0.3)) s.push('⚠ la voix continue jusqu’à la toute fin du fichier : la vidéo a sans doute été arrêtée pendant que tu parlais');
	if (dernier && dernier.fin >= duree - 0.35) s.push('⚠ le dernier mot touche la fin du fichier');
	if (dernier && !/[.!?…]$/.test(dernier.texte)) s.push('la dernière phrase ne se termine pas par un point');
	if (mots.length && mots[0].debut < 0.15) s.push('la parole commence dès la première image (début peut-être coupé)');
	return s;
}

export interface ChoixPrise {
	r: string; // R1, R2…
	type: string;
	scene?: string;
	choisie?: boolean;
	complete?: boolean;
	probleme?: string;
	mot_debut?: number;
	mot_fin?: number;
	debut?: number;
	fin?: number;
	raison?: string;
}

export interface ReponsePrises {
	scenes?: { id: string; sujet?: string; prises?: string[]; meilleure?: string; pourquoi?: string }[];
	rushes?: ChoixPrise[];
}

const AVANT = 0.12;
const APRES = 0.3;

/**
 * Découpe d'une prise parlée entre deux mots (indices), sans couper la voix : la fin est prolongée
 * tant que la voix continue (sans empiéter sur le mot suivant, qui n'est pas gardé).
 */
export function decoupeParole(a: AnalyseRush | undefined, duree: number, motDebut: number, motFin: number): [number, number] | null {
	const mots = motsNumerotes(a);
	if (!mots.length) return null;
	const d = Math.max(0, Math.min(mots.length - 1, Math.round(motDebut)));
	const f = Math.max(d, Math.min(mots.length - 1, Math.round(motFin)));
	const avant = mots[d - 1];
	const apres = mots[f + 1];
	let debut = Math.max(avant ? avant.fin + 0.05 : 0, mots[d].debut - AVANT);
	let fin = Math.min(apres ? apres.debut - 0.05 : duree, mots[f].fin + APRES);
	// La voix peut commencer un peu avant le premier mot reconnu, et finir après le dernier.
	for (const [x, y] of voixDe(a)) {
		if (x < mots[d].debut && y > mots[d].debut && mots[d].debut - x < 0.6) debut = Math.max(avant ? avant.fin + 0.05 : 0, Math.min(debut, x - 0.08));
		if (x < mots[f].fin && y > mots[f].fin) fin = Math.min(apres ? apres.debut - 0.05 : duree, Math.max(fin, y + 0.2), mots[f].fin + 1.5);
	}
	debut = Math.max(0, Math.round(debut * 100) / 100);
	fin = Math.min(duree, Math.round(fin * 100) / 100);
	return fin - debut >= 0.5 ? [debut, fin] : null;
}

/** Plan d'ambiance : la fenêtre choisie, ramenée entre 2 et 6 s, à l'intérieur de la vidéo. */
export function decoupeAmbiance(duree: number, debut?: number, fin?: number): [number, number] {
	let d = typeof debut === 'number' && debut >= 0 ? debut : Math.min(0.5, duree * 0.1);
	let f = typeof fin === 'number' && fin > d ? fin : duree - Math.min(0.3, duree * 0.05);
	d = Math.max(0, Math.min(d, duree - 0.5));
	f = Math.min(duree, f);
	if (f - d > 6) f = d + 6;
	if (f - d < 2) f = Math.min(duree, d + 2);
	if (f - d < 2) d = Math.max(0, f - 2);
	return [Math.round(d * 100) / 100, Math.round(f * 100) / 100];
}

/**
 * Un plan d'ambiance passe son coupé : si quelqu'un parle dans la partie choisie, on glisse vers
 * la plus longue partie sans voix (2 s au moins), pour ne jamais montrer une parole muette.
 */
export function eviterVoix(a: AnalyseRush | undefined, duree: number, [d, f]: [number, number]): [number, number] {
	const voix = voixDe(a);
	if (!voix.some(([x, y]) => x < f && y > d)) return [d, f];
	let libres: [number, number][] = [[0.2, duree - 0.2]];
	for (const [x, y] of voix) libres = libres.flatMap(([p, q]) => (y <= p || x >= q ? [[p, q]] : ([[p, x - 0.15], [y + 0.15, q]] as [number, number][]).filter(([u, v]) => v - u > 0.1)));
	const meilleure = libres.filter(([p, q]) => q - p >= 2).sort((u, v) => v[1] - v[0] - (u[1] - u[0]))[0];
	if (!meilleure) return [d, f];
	const longueur = Math.min(f - d, meilleure[1] - meilleure[0], 6);
	return [Math.round(meilleure[0] * 100) / 100, Math.round((meilleure[0] + Math.max(2, longueur)) * 100) / 100];
}

export interface InfoPrise {
	id: string;
	nom: string; // R1…
	duree: number;
	tri: string | null;
}

/**
 * Applique le choix de Claude (et ceux de Nicolas, prioritaires) : renvoie la nouvelle fiche de
 * chaque rush (type, scène, gardée ou non, début et fin utiles, problème, raison).
 */
export function appliquerChoix(rushes: InfoPrise[], analyses: Record<string, AnalyseRush>, rep: ReponsePrises): Record<string, FicheRush> {
	const parNom = new Map((rep.rushes ?? []).map((c) => [String(c.r).trim().toUpperCase(), c]));
	const out: Record<string, FicheRush> = {};
	for (const r of rushes) {
		const a = analyses[r.id];
		const avant = a?.fiche;
		const c = parNom.get(r.nom.toUpperCase());
		const tri = r.tri && (TYPES_RUSH as readonly string[]).includes(r.tri) ? (r.tri as TypeRush) : null;
		let type: TypeRush = tri ?? ((TYPES_RUSH as readonly string[]).includes(c?.type ?? '') ? (c!.type as TypeRush) : (avant?.type ?? 'ambiance'));
		let choisie = tri ? tri === 'parole' || tri === 'ambiance' : type === 'ratee' || type === 'exclu' ? false : c?.choisie !== false;
		let debut = avant?.debut_utile ?? 0;
		let fin = avant?.fin_utile ?? -1;
		if (type === 'parole') {
			const mots = motsNumerotes(a);
			const z = c && typeof c.mot_debut === 'number' && c.mot_debut >= 0 ? decoupeParole(a, r.duree, c.mot_debut, typeof c.mot_fin === 'number' && c.mot_fin >= 0 ? c.mot_fin : mots.length - 1) : mots.length ? decoupeParole(a, r.duree, 0, mots.length - 1) : null;
			if (z) [debut, fin] = z;
			else if (!voixDe(a).length && !tri) type = 'ambiance'; // pas un mot ni une voix : ce n'est pas une prise parlée
		}
		if (type === 'ambiance') [debut, fin] = eviterVoix(a, r.duree, decoupeAmbiance(r.duree, c?.debut ?? (avant?.debut_utile || undefined), c?.fin ?? (avant && avant.fin_utile > 0 ? avant.fin_utile : undefined)));
		if (type === 'ratee' || type === 'exclu') choisie = false;
		out[r.id] = FicheRush.parse({
			...(avant ?? {}),
			type,
			scene: c?.scene ?? '',
			choisie,
			complete: c?.complete ?? null,
			probleme: c?.probleme ?? '',
			raison: c?.raison || avant?.raison || '',
			debut_utile: debut,
			fin_utile: fin,
			source: c ? 'claude' : (avant?.source ?? 'regles')
		});
	}
	// Une seule prise parlée par scène : celle que Nicolas a gardée, sinon la meilleure selon Claude.
	const scenes = new Map<string, string[]>();
	for (const r of rushes) {
		const f = out[r.id];
		if (f.type === 'parole' && f.choisie && f.scene) scenes.set(f.scene, [...(scenes.get(f.scene) ?? []), r.id]);
	}
	for (const [scene, ids] of scenes) {
		if (ids.length < 2) continue;
		const parNicolas = ids.filter((id) => rushes.find((r) => r.id === id)?.tri === 'parole');
		const meilleureNom = (rep.scenes ?? []).find((s) => s.id === scene)?.meilleure?.toUpperCase();
		const meilleure = parNicolas.length ? parNicolas : [ids.find((id) => rushes.find((r) => r.id === id)?.nom.toUpperCase() === meilleureNom) ?? ids.sort((x, y) => (out[y].note ?? 5) - (out[x].note ?? 5))[0]];
		for (const id of ids)
			if (!meilleure.includes(id)) {
				out[id].choisie = false;
				out[id].probleme ||= 'une autre prise de la même scène est meilleure';
			}
	}
	return out;
}
