// Découpage des sous-titres selon les règles des sous-titreurs professionnels (Netflix, BBC, chartes
// françaises) — voir la skill « regles-montage » :
//   • un mot n'est JAMAIS coupé en deux (« rendez » + « -vous », « aujourd » + « ’hui », « l’ » + « app ») ;
//   • une ligne ne finit pas sur un petit mot qui annonce la suite (article, préposition, « que », « et »…) ;
//   • on coupe d'abord sur la ponctuation, puis sur une pause de la voix ;
//   • longueur limitée (lisible d'un coup d'œil) et vitesse de lecture ≤ 17 caractères par seconde ;
//   • durée minimale à l'écran, et une petite respiration entre deux lignes.
// Fonctions pures, testées dans tests/decoupage.test.ts.

export interface MotTemps {
	debut: number;
	fin: number;
	texte: string;
}

/** Morceaux que Whisper sépare alors qu'ils appartiennent au mot précédent ou suivant. */
const COLLE_AU_PRECEDENT = /^([-‑–][\p{L}]|['’][\p{L}]|[.,;:!?…»)\]%]+$|-[tT]-)/u;
const COLLE_AU_SUIVANT = /^(?:[\p{L}]{1,3}['’]|«|\(|\[)$/u; // l’, d’, qu’, j’, n’, s’, c’, m’, t’, jusqu’…

/** Recolle les morceaux d'un même mot (« rendez » + « -vous » → « rendez-vous »). */
export function recollerMots(mots: MotTemps[]): MotTemps[] {
	const out: MotTemps[] = [];
	let attente: MotTemps | null = null; // « l’ » en attente du mot suivant
	for (const brut of mots) {
		const texte = brut.texte.trim();
		if (!texte) continue;
		let m: MotTemps = { ...brut, texte };
		if (attente) {
			m = { debut: attente.debut, fin: m.fin, texte: attente.texte + m.texte };
			attente = null;
		}
		const prec = out[out.length - 1];
		if (prec && COLLE_AU_PRECEDENT.test(m.texte)) {
			prec.texte += m.texte;
			prec.fin = Math.max(prec.fin, m.fin);
			continue;
		}
		if (COLLE_AU_SUIVANT.test(m.texte)) {
			attente = m;
			continue;
		}
		out.push(m);
	}
	if (attente) out.push(attente);
	return out;
}

/** Petits mots qui annoncent la suite : une ligne ne doit pas finir dessus. */
const MOTS_LIES = new Set(
	(
		'le la les l un une des du de d au aux à a en dans sur sous par pour avec sans chez vers entre et ou mais donc or ni car que qu qui dont où ' +
		'ce cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs je tu il elle on nous vous ils elles ne n se s me m te t y très plus moins si ' +
		'the a an of to in on at for and or but with by from your our my their is are'
	).split(' ')
);
const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}']/gu, '').replace(/['’]$/, '');

export interface OptionsLignes {
	maxCar: number; // caractères par ligne
	maxMots: number;
	pause: number; // silence (s) qui force une nouvelle ligne
	cps: number; // vitesse de lecture maximale (caractères par seconde)
	dureeMin: number; // durée minimale d'une ligne (s)
	ecart: number; // respiration entre deux lignes (s)
}

export const STYLE_BAS: OptionsLignes = { maxCar: 32, maxMots: 6, pause: 0.55, cps: 17, dureeMin: 0.8, ecart: 0.07 };
export const STYLE_COURT: OptionsLignes = { maxCar: 20, maxMots: 3, pause: 0.45, cps: 17, dureeMin: 0.6, ecart: 0.05 };
export const STYLE_LONG: OptionsLignes = { maxCar: 42, maxMots: 9, pause: 0.6, cps: 17, dureeMin: 1, ecart: 0.08 };

const longueur = (l: MotTemps[]) => l.map((m) => m.texte).join(' ').length;

/**
 * Regroupe les mots en lignes de sous-titres lisibles. Renvoie des groupes de mots (dans l'ordre),
 * avec début et fin à l'écran (fin prolongée si la ligne est trop courte pour être lue).
 */
export function decouperLignes(motsBruts: MotTemps[], o: OptionsLignes, finMax = Infinity): { debut: number; fin: number; mots: MotTemps[] }[] {
	const mots = recollerMots(motsBruts);
	const groupes: MotTemps[][] = [];
	let cur: MotTemps[] = [];
	const finPhrase = (m: MotTemps) => /[.!?…]["»]?$/.test(m.texte);
	const virgule = (m: MotTemps) => /[,;:]["»]?$/.test(m.texte);
	for (let i = 0; i < mots.length; i++) {
		const m = mots[i];
		const prec = cur[cur.length - 1];
		const tropLong = cur.length && (longueur([...cur, m]) > o.maxCar || cur.length >= o.maxMots);
		const pause = prec && m.debut - prec.fin > o.pause;
		if (cur.length && (tropLong || pause)) {
			// Ne pas laisser un petit mot lié seul en fin de ligne : il passe sur la ligne suivante.
			const sortis: MotTemps[] = [];
			if (!pause) while (cur.length > 1 && MOTS_LIES.has(norm(cur[cur.length - 1].texte))) sortis.unshift(cur.pop()!);
			// Ligne trop longue : couper plutôt après une virgule récente si elle existe.
			if (!pause && !sortis.length) {
				const v = cur.findLastIndex((x, k) => k > 0 && k < cur.length - 1 && virgule(x));
				if (v >= 1 && longueur(cur.slice(0, v + 1)) >= o.maxCar * 0.45) sortis.unshift(...cur.splice(v + 1));
			}
			groupes.push(cur);
			cur = sortis;
		}
		cur.push(m);
		if (finPhrase(m)) {
			groupes.push(cur);
			cur = [];
		}
	}
	if (cur.length) groupes.push(cur);
	// Temps à l'écran : assez long pour être lu (vitesse de lecture), sans chevaucher la ligne suivante.
	const lignes = groupes.filter((g) => g.length).map((g) => ({ debut: g[0].debut, fin: g[g.length - 1].fin, mots: g }));
	lignes.forEach((l, i) => {
		const suivante = lignes[i + 1];
		const limite = Math.min(finMax, suivante ? suivante.debut - o.ecart : Infinity);
		const besoin = Math.max(o.dureeMin, longueur(l.mots) / o.cps);
		const voulue = l.debut + Math.max(l.fin - l.debut + 0.15, besoin);
		l.fin = Math.max(l.fin, Math.min(voulue, limite));
	});
	return lignes;
}
