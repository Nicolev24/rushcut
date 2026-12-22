// Dérushage, comme le ferait un monteur avant de monter : chaque vidéo est découpée en
// passages PROPRES et numérotés (C1, C2…) — une phrase entière sans « euh », ou un plan
// visuel sans parole — avec leur durée exacte. L'IA choisit ensuite parmi ces passages :
// impossible de couper dans un mot ou de se tromper de vidéo, et la durée totale se calcule.
// Fonctions pures, testées dans tests/derushage.test.ts.
import { affinerPassage } from './affiner';
import { qualiteA, type AnalyseRush } from './analyse';
import type { InfoRush } from './auto';
import { longueurPlan, type Brief } from './brief';
import { estLongue } from './longues';
import { fusionner } from './plan';
import { typeFinal, voixDe, zoneUtile } from './tri';

export type Alerte = 'hors_texte' | 'autre_prise' | 'mise_en_place' | 'fin_de_prise' | 'prise_interrompue';

export interface PassageCandidat {
	id: string; // C1, C2…
	rush_id: string;
	rush: string; // R1, R2… (numéro lisible du rush)
	entree: number;
	sortie: number;
	duree: number;
	type: 'parole' | 'image';
	texte?: string;
	description?: string;
	score: number; // 0 à 1
	/** Problème repéré au dérushage : ce passage ne doit (presque) jamais être monté. */
	alerte?: Alerte;
	/** Groupe de prises (même phrase dite plusieurs fois) et meilleure prise du groupe. */
	groupe?: string;
	meilleure?: string;
	/** Voix entendue au micro mais pas comprise par la transcription. */
	voixSansTexte?: boolean;
	/** Plan d'un rush classé « ambiance » : son coupé, musique. */
	ambiance?: boolean;
	/** Longue prise : plusieurs passages de cette vidéo peuvent être montés. */
	multi?: boolean;
}

/** Phrases « hors texte » : on se prépare, on recommence, on rate. */
export const HORS_TEXTE =
	/\b(on (la |le )?(re)?commence|je (re)?commence|on (la |le )?refait|on refait|je (la |le )?refais|c'?est bon\s*\?|c'?est parti|ça tourne|ca tourne|tu filmes|ça filme|ca filme|ça enregistre|moteur action|coupez|attends|attendez|vas[- ]y|allez on y va|on y va\s*\?|moteur|stop|merde|putain|mince|zut|pardon|désolé|desole|oups|je me suis trompée?|trompée?|non non|euh non|une seconde|deux secondes|je reprends|reprends)\b/i;

const MOTS_VIDES = new Set(['les', 'des', 'une', 'pour', 'que', 'qui', 'dans', 'est', 'avec', 'sur', 'pas', 'vous', 'nous', 'mais', 'aux', 'par', 'the', 'and', 'you', 'this', 'that', 'ces', 'son', 'ses', 'sont', 'ont', 'cette', 'tout', 'plus', 'très']);

export function motsCles(texte: string): Set<string> {
	return new Set(
		texte
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '')
			.toLowerCase()
			.replace(/[^a-z0-9 ]+/g, ' ')
			.split(/\s+/)
			.filter((m) => m.length >= 3 && !MOTS_VIDES.has(m))
	);
}

/** Même phrase (au moins 60 % des mots du plus court en commun) ? */
export function memePhrase(a: string, b: string): boolean {
	const x = motsCles(a);
	const y = motsCles(b);
	if (x.size < 3 || y.size < 3) return false;
	let commun = 0;
	for (const m of x) if (y.has(m)) commun++;
	return commun / Math.min(x.size, y.size) >= 0.6;
}

const arrondi = (x: number) => Math.round(x * 100) / 100;

/** Pause maximale (s) entre deux phrases d'une même prise pour qu'elles restent un seul bloc. */
export const ECART_BLOC = 1.5;

export function trierRushes(rushes: InfoRush[]): InfoRush[] {
	return [...rushes].sort((a, b) => {
		const da = a.date ? Date.parse(a.date) : NaN;
		const db = b.date ? Date.parse(b.date) : NaN;
		if (!Number.isNaN(da) && !Number.isNaN(db) && da !== db) return da - db;
		return a.nom.localeCompare(b.nom, 'fr', { numeric: true });
	});
}

function decrire(a: AnalyseRush | undefined, e: number, s: number): string {
	const m = (a?.moments ?? []).filter((x) => x.t >= e - 1 && x.t <= s + 1).sort((x, y) => y.score - x.score)[0];
	if (!m) return '';
	const details = [m.cadre && `plan ${m.cadre}`, m.mouvement, m.qualite !== 'ok' && m.qualite, `${m.score}/10`].filter(Boolean).join(', ');
	return `${m.description}${m.lieu ? ` (${m.lieu})` : ''}${details ? ` — ${details}` : ''}`;
}

export function derusher(rushes: InfoRush[], analyses: Record<string, AnalyseRush>, brief: Brief): PassageCandidat[] {
	const L = longueurPlan(brief.rythme);
	const sortie: PassageCandidat[] = [];
	let n = 0;
	trierRushes(rushes).forEach((r, i) => {
		const a = analyses[r.id];
		const duree = Math.max(0, r.duree);
		if (duree < 0.5) return;
		const local: Omit<PassageCandidat, 'id'>[] = [];
		const nom = `R${i + 1}`;
		const type = r.type ?? typeFinal(a, null, r.son);
		// Prise ratée, inutilisable, ou écartée au choix des prises : rien de ce rush n'entre dans le montage.
		if (type === 'ratee' || type === 'exclu') return;
		if (a?.fiche?.choisie === false) return;
		// Longue prise (vlog) : les bons moments notés par Claude, chacun est un passage.
		const multi = estLongue(duree) || undefined;
		const extraits = multi ? (a?.fiche?.extraits ?? []).filter((x) => type !== 'ambiance' || x.type === 'ambiance') : [];
		if (extraits.length) {
			const mots = (a?.phrases ?? []).flatMap((p) => (p.mots.length ? p.mots : [{ debut: p.debut, fin: p.fin, texte: p.texte }]));
			for (const x of extraits) {
				const base = { id: `C${++n}`, rush_id: r.id, rush: nom, entree: arrondi(x.debut), sortie: arrondi(Math.min(duree, x.fin)), duree: arrondi(Math.min(duree, x.fin) - x.debut), multi };
				const description = [x.sujet, decrire(a, x.debut, x.fin)].filter(Boolean).join(' — ');
				const texte = mots.filter((m) => m.debut >= x.debut - 0.05 && m.fin <= x.fin + 0.05).map((m) => m.texte.trim()).join(' ');
				if (x.type === 'parole') sortie.push({ ...base, type: 'parole', texte: texte || '(voix non comprise par la transcription)', description, score: arrondi(0.5 + x.note / 20), voixSansTexte: !texte || undefined });
				else sortie.push({ ...base, type: 'image', description, score: arrondi(x.note / 10), ambiance: true });
			}
			return;
		}
		const [utileD, utileF] = zoneUtile(a, duree);
		// Prise parlée déjà choisie et découpée aux mots : un seul passage, exactement cette découpe.
		if (type === 'parole' && !multi && a?.fiche?.choisie === true && utileF - utileD >= 0.5) {
			const texte = (a.phrases ?? []).flatMap((p) => (p.mots.length ? p.mots : [{ debut: p.debut, fin: p.fin, texte: p.texte }])).filter((m) => m.debut >= utileD - 0.05 && m.fin <= utileF + 0.05).map((m) => m.texte.trim()).join(' ');
			sortie.push({ id: `C${++n}`, rush_id: r.id, rush: nom, entree: arrondi(utileD), sortie: arrondi(utileF), duree: arrondi(utileF - utileD), type: 'parole', texte: texte || '(voix non comprise par la transcription)', description: decrire(a, utileD, utileF), score: arrondi(0.5 + (a.fiche.note ?? 5) / 20), voixSansTexte: !texte || undefined });
			return;
		}
		// Plan d'ambiance : on ignore les sons de voix (bruit de fond), tout est image, son coupé.
		const voix = type === 'ambiance' ? [] : voixDe(a).filter(([x, y]) => y > utileD && x < utileF);
		const phrases = type === 'ambiance' ? [] : (a?.phrases ?? []).filter((p) => p.fin > utileD && p.debut < utileF);

		// 1) La parole d'une prise reste ENTIÈRE : les phrases qui se suivent (et la voix entendue
		//    au micro autour d'elles) forment un seul bloc, du premier au dernier mot. On ne coupe
		//    jamais quelqu'un qui parle ; seul un « on recommence » sépare deux blocs.
		type Seg = { entree: number; fin: number; texte: string; horsTexte: boolean };
		const segs: Seg[] = [];
		phrases.forEach((ph, k) => {
			const af = affinerPassage(ph.debut - 0.05, ph.fin + 0.1, a, duree);
			if (!af || af.sortie - af.entree < 0.3) return;
			const precedente = k > 0 ? phrases[k - 1].fin : 0;
			const suivante = k < phrases.length - 1 ? phrases[k + 1].debut : duree;
			let { entree, sortie: fin } = af;
			for (const [x, y] of voix) {
				if (x < entree && y > entree && entree - x < 1.5) entree = Math.max(precedente + 0.05, x - 0.1);
				if (x < fin && y > fin) fin = Math.min(suivante - 0.05, y + 0.15, fin + 3);
			}
			const texte = ph.texte.trim();
			const horsTexte = HORS_TEXTE.test(texte) && (motsCles(texte).size <= 6 || /recommence|refait|refais|reprends/i.test(texte));
			segs.push({ entree: Math.max(0, entree), fin: Math.min(duree, fin), texte, horsTexte });
		});
		// Voix entendue mais pas transcrite : elle compte aussi comme de la parole.
		for (const [x, y] of voix) {
			if (y - x < 0.6 || segs.some((g) => g.entree < y && g.fin > x)) continue;
			segs.push({ entree: Math.max(0, x - 0.1), fin: Math.min(duree, y + 0.15), texte: '', horsTexte: false });
		}
		segs.sort((x, y) => x.entree - y.entree);
		const blocs: Seg[][] = [];
		for (const g of segs) {
			const dernier = blocs[blocs.length - 1];
			const prec = dernier?.[dernier.length - 1];
			if (prec && g.entree - prec.fin <= ECART_BLOC && !prec.horsTexte && !g.horsTexte) dernier.push(g);
			else blocs.push([g]);
		}
		const parole: [number, number][] = [];
		for (const b of blocs) {
			const entree = arrondi(b[0].entree);
			const fin = arrondi(Math.max(...b.map((g) => g.fin)));
			if (fin - entree < 0.5) continue;
			parole.push([entree, fin]);
			const textes = b.map((g) => g.texte).filter(Boolean);
			const sansTexte = !textes.length;
			const q = qualiteA(a, (entree + fin) / 2);
			local.push({
				rush_id: r.id,
				rush: nom,
				entree,
				sortie: fin,
				duree: arrondi(fin - entree),
				type: 'parole',
				texte: sansTexte ? '(voix non comprise par la transcription)' : textes.join(' '),
				description: decrire(a, entree, fin),
				score: sansTexte ? 0.45 : arrondi(0.5 + q * 0.5),
				alerte: b.every((g) => g.horsTexte) ? 'hors_texte' : undefined,
				voixSansTexte: sansTexte || undefined
			});
		}
		// Prise interrompue : un bloc suivi d'un « on recommence », ou coupé par la fin de la vidéo.
		const parles = local.filter((c) => c.type === 'parole');
		parles.forEach((c, k) => {
			if (c.alerte) return;
			const suite = parles[k + 1];
			const inachevee = !c.voixSansTexte && !/[.!?…]$/.test(c.texte ?? '') && c.sortie >= duree - 0.3;
			if ((suite && suite.alerte === 'hors_texte' && suite.entree - c.sortie < 2) || inachevee) c.alerte = 'prise_interrompue';
		});

		// 3) Plans visuels SANS voix (sinon on couperait quelqu'un qui parle), sur les changements de plan
		const occupe = fusionner([...parole, ...voix], 0.4);
		const marge = Math.min(0.4, duree * 0.08);
		const debutI = Math.max(marge, utileD);
		const finI = Math.min(duree - Math.min(0.25, duree * 0.05), utileF);
		const bornes = [debutI, ...(a?.plans ?? []).filter((t) => t > debutI + 0.5 && t < finI - 0.5), finI];
		const longueur = Math.max(L.cible, 3);
		const premiereVraie = parles.find((c) => !c.alerte);
		for (let k = 0; k < bornes.length - 1; k++) {
			let zones: [number, number][] = [[bornes[k], bornes[k + 1]]];
			for (const [x, y] of occupe) zones = zones.flatMap(([d, f]) => (y <= d || x >= f ? [[d, f]] : [[d, Math.max(d, x - 0.1)], [Math.min(f, y + 0.1), f]] as [number, number][]));
			for (const [d, f] of zones) {
				let t = d;
				while (f - t >= Math.min(L.min, 1)) {
					const fin = f - t < longueur * 1.6 ? f : t + longueur;
					const q = (qualiteA(a, t + (fin - t) * 0.3) + qualiteA(a, t + (fin - t) * 0.7)) / 2;
					// Dans une prise parlée, ce qui précède la première phrase est la mise en place.
					const vuEnPlace = (a?.moments ?? []).some((m) => m.mise_en_place && m.t >= t - 0.5 && m.t <= fin + 0.5);
					// Dans une prise où l'on parle, tout ce qui n'est pas la parole est du temps mort.
					const alerte: Alerte | undefined =
						vuEnPlace || (premiereVraie && fin <= premiereVraie.entree + 0.1) ? 'mise_en_place' : parles.length ? 'fin_de_prise' : undefined;
					if (q >= 0.25) local.push({ rush_id: r.id, rush: nom, entree: arrondi(t), sortie: arrondi(fin), duree: arrondi(fin - t), type: 'image', description: decrire(a, t, fin), score: arrondi(q), alerte, ambiance: type === 'ambiance' || undefined });
					t = fin;
				}
			}
		}
		local.sort((x, y) => x.entree - y.entree);
		for (const c of local) sortie.push({ id: `C${++n}`, ...c, multi });
	});
	return regrouperPrises(sortie);
}

/**
 * Prises multiples : la même phrase dite dans plusieurs vidéos. On garde la meilleure
 * (complète, sans problème, la plus récente en cas d'égalité) ; les autres sont « autre prise ».
 * Une vidéo dont toutes les phrases sont d'autres prises est une prise abandonnée : ses plans aussi.
 */
export function regrouperPrises(cands: PassageCandidat[]): PassageCandidat[] {
	const parole = cands.filter((c) => c.type === 'parole' && !c.multi && !c.voixSansTexte && c.texte);
	const parent = new Map<string, string>(parole.map((c) => [c.id, c.id]));
	const racine = (x: string): string => (parent.get(x) === x ? x : racine(parent.get(x)!));
	for (let i = 0; i < parole.length; i++)
		for (let j = i + 1; j < parole.length; j++) if (memePhrase(parole[i].texte!, parole[j].texte!)) parent.set(racine(parole[j].id), racine(parole[i].id));
	const groupes = new Map<string, PassageCandidat[]>();
	for (const c of parole) groupes.set(racine(c.id), [...(groupes.get(racine(c.id)) ?? []), c]);
	let g = 0;
	const ordre = new Map(cands.map((c, i) => [c.id, i]));
	for (const membres of groupes.values()) {
		if (membres.length < 2) continue;
		const nom = `P${++g}`;
		const note = (c: PassageCandidat) => (c.alerte ? -5 : 0) + (/[.!?…]$/.test(c.texte ?? '') ? 1 : 0) + motsCles(c.texte ?? '').size / 20 + c.score + (ordre.get(c.id) ?? 0) / 10000;
		const meilleure = [...membres].sort((a, b) => note(b) - note(a))[0];
		for (const c of membres) {
			c.groupe = nom;
			c.meilleure = meilleure.id;
			if (c !== meilleure && !c.alerte) c.alerte = 'autre_prise';
		}
	}
	// Prises abandonnées : toutes les phrases d'une vidéo écartées → ses plans visuels aussi.
	const parRush = new Map<string, PassageCandidat[]>();
	for (const c of cands) parRush.set(c.rush_id, [...(parRush.get(c.rush_id) ?? []), c]);
	for (const l of parRush.values()) {
		const ph = l.filter((c) => c.type === 'parole' && !c.voixSansTexte);
		if (ph.length && ph.every((c) => c.alerte)) for (const c of l) if (c.type === 'image' && !c.alerte) c.alerte = 'autre_prise';
	}
	return cands;
}

export const TEXTES_ALERTES: Record<Alerte, string> = {
	hors_texte: 'HORS TEXTE (on se prépare / on recommence) : ne pas monter',
	autre_prise: 'AUTRE PRISE de la même scène : ne pas monter',
	mise_en_place: 'MISE EN PLACE avant de parler : ne pas monter',
	fin_de_prise: 'TEMPS MORT d\'une prise parlée (avant, entre ou après la parole) : ne pas monter',
	prise_interrompue: 'PRISE INTERROMPUE (phrase ratée) : ne pas monter'
};

/**
 * Texte du dérushage donné à l'IA : par rush, chaque passage avec sa durée et son contenu.
 * Trop long (gros vlog) : on raccourcit les textes, puis on retire les passages les plus faibles ;
 * la fin du voyage n'est jamais coupée en silence.
 */
export function texteDerushage(candidats: PassageCandidat[], rushes: InfoRush[], analyses: Record<string, AnalyseRush>, maxCar = 240000): string {
	let texte = '';
	for (const coupe of [Infinity, 400, 200, 120, 70]) {
		texte = ecrireDerushage(candidats, rushes, analyses, coupe);
		if (texte.length <= maxCar) return texte;
	}
	// Le meilleur passage de chaque vidéo d'abord, puis le deuxième… : toutes les étapes du voyage restent.
	const rang = new Map<PassageCandidat, number>();
	const vus = new Map<string, number>();
	for (const c of [...candidats].sort((x, y) => Number(Boolean(x.alerte)) - Number(Boolean(y.alerte)) || y.score - x.score)) {
		rang.set(c, (c.alerte ? 1000 : 0) + (vus.get(c.rush) ?? 0));
		vus.set(c.rush, (vus.get(c.rush) ?? 0) + 1);
	}
	const etale = new Map(candidats.map((c, i) => [c, (i * 0.618034) % 1])); // à égalité : répartis sur tout le film
	const classes = [...candidats].sort((x, y) => rang.get(x)! - rang.get(y)! || y.score - x.score || etale.get(x)! - etale.get(y)!);
	for (let garde = 0.8; garde > 0.05 && texte.length > maxCar; garde *= 0.8) {
		const pris = new Set(classes.slice(0, Math.ceil(classes.length * garde)));
		texte = ecrireDerushage(candidats.filter((c) => pris.has(c)), rushes, analyses, 70);
	}
	return texte;
}

function ecrireDerushage(candidats: PassageCandidat[], rushes: InfoRush[], analyses: Record<string, AnalyseRush>, coupe: number): string {
	const court = (t: string | undefined) => (t && t.length > coupe ? `${t.slice(0, coupe * 0.6).trim()} […] ${t.slice(-coupe * 0.4).trim()}` : (t ?? ''));
	const parRush = new Map<string, PassageCandidat[]>();
	for (const c of candidats) parRush.set(c.rush, [...(parRush.get(c.rush) ?? []), c]);
	const blocs: string[] = [];
	const tries = trierRushes(rushes);
	tries.forEach((r, i) => {
		const nom = `R${i + 1}`;
		const a = analyses[r.id];
		const l = parRush.get(nom) ?? [];
		const f = a?.fiche;
		const type = r.type ?? typeFinal(a, null, r.son);
		const nomType = type === 'parole' ? 'PAROLE' : type === 'ambiance' ? 'AMBIANCE' : 'ÉCARTÉ';
		const entete = `### ${nom} — ${nomType} — « ${r.nom} » — ${r.duree.toFixed(1)} s${r.date ? ` — filmé le ${r.date.slice(0, 16).replace('T', ' ')}` : ''}${r.son ? '' : ' — sans son'}${f?.qui_parle && type === 'parole' ? `\nQui parle : ${f.qui_parle}` : ''}${f?.resume || a?.resume ? `\n${court(f?.resume || a?.resume)}` : ''}${f?.note ? ` (note ${f.note}/10)` : ''}`;
		const lignes = l.map((c) => {
			const base =
				c.type === 'parole'
					? `${c.id} [PAROLE, ${c.duree.toFixed(1)} s, son gardé] « ${court(c.texte)} »${c.description ? ` — image : ${court(c.description)}` : ''}`
					: `${c.id} [${c.ambiance ? 'AMBIANCE' : 'image'}, ${c.duree.toFixed(1)} s, son coupé + musique] ${court(c.description) || 'plan sans description'} — qualité ${Math.round(c.score * 10)}/10`;
			return `${base}${c.groupe ? ` — prise ${c.groupe}${c.meilleure === c.id ? ' ★ MEILLEURE PRISE' : ''}` : ''}${c.alerte ? ` — ⚠ ${TEXTES_ALERTES[c.alerte]}${c.alerte === 'autre_prise' && c.meilleure ? ` (garde plutôt ${c.meilleure})` : ''}` : ''}`;
		});
		if (lignes.length) blocs.push([entete, ...lignes].join('\n'));
	});
	return blocs.join('\n\n');
}

export const dureeCandidats = (ids: string[], candidats: PassageCandidat[]) =>
	ids.reduce((s, id) => s + (candidats.find((c) => c.id === id)?.duree ?? 0), 0);

// ------------------------------------------------------------------ choix de l'IA → passages

export interface ChoixIA {
	c: string;
	entree?: number | null;
	sortie?: number | null;
	role?: string;
	son?: 'normal' | 'ambiance' | 'muet';
	transition?: string;
	effet?: string;
	texte?: string;
	style_texte?: string;
	broll?: { c: string; debut_relatif: number; style?: string }[];
	accents?: number[];
	logos?: { image_id: string; debut_relatif: number; duree: number; position?: string }[];
	raison?: string;
}

export interface PassageChoisi {
	rush_id: string;
	entree: number;
	sortie: number;
	candidat: PassageCandidat;
	choix: ChoixIA;
	broll: { rush_id: string; entree: number; sortie: number; debut_relatif: number; style: 'plein' | 'carte' }[];
}

type Morceau = { rush_id: string; entree: number; sortie: number };
export const chevauche = (a: Morceau, b: Morceau) => a.rush_id === b.rush_id && a.entree < b.sortie - 0.05 && b.entree < a.sortie - 0.05;

/**
 * Filet de sécurité final : un même moment d'une vidéo n'apparaît qu'une fois dans le montage.
 * Un passage qui recouvre un passage déjà placé est raccourci (on garde la plus grande partie
 * libre) ou retiré s'il ne reste presque rien.
 */
export function sansChevauchement<T extends Morceau>(passages: T[], minimum = 0.8): T[] {
	const places: Morceau[] = [];
	const out: T[] = [];
	for (const p of passages) {
		let libres: [number, number][] = [[p.entree, p.sortie]];
		for (const u of places) {
			if (u.rush_id !== p.rush_id) continue;
			libres = libres.flatMap(([d, f]) => (u.sortie <= d || u.entree >= f ? [[d, f]] : ([[d, Math.min(f, u.entree)], [Math.max(d, u.sortie), f]] as [number, number][]).filter(([x, y]) => y - x > 0.01)));
		}
		const [d, f] = libres.sort((x, y) => y[1] - y[0] - (x[1] - x[0]))[0] ?? [0, 0];
		if (f - d < Math.min(minimum, p.sortie - p.entree)) continue;
		const q = d === p.entree && f === p.sortie ? p : { ...p, entree: d, sortie: f };
		places.push(q);
		out.push(q);
	}
	return out;
}

const chercher = (id: string, candidats: PassageCandidat[]) => {
	const net = String(id ?? '').trim().toUpperCase().replace(/^([0-9])/, 'C$1');
	return candidats.find((c) => c.id.toUpperCase() === net);
};

/** Transforme les choix de l'IA (numéros de passages) en temps précis, sans jamais couper une phrase. */
export function passagesDepuisChoix(choix: ChoixIA[], candidats: PassageCandidat[]): PassageChoisi[] {
	const vus = new Set<string>();
	const out: PassageChoisi[] = [];
	for (const ch of choix) {
		let c = chercher(ch.c, candidats);
		if (c?.alerte === 'autre_prise' && c.meilleure) c = chercher(c.meilleure, candidats);
		if (!c || vus.has(c.id) || c.alerte) continue;
		// Jamais deux fois le même moment d'une vidéo (ni en plan principal, ni en plan de coupe).
		if (out.some((p) => chevauche(p, c) || p.broll.some((b) => chevauche(b, c)))) continue;
		// Une vidéo n'apparaît qu'une fois dans le montage (sinon le spectateur voit « deux fois le même plan »),
		// sauf une longue prise, qui donne plusieurs passages différents.
		if (!c.multi && out.some((p) => p.rush_id === c.rush_id || p.broll.some((b) => b.rush_id === c.rush_id))) continue;
		vus.add(c.id);
		let entree = c.entree;
		let sortie = c.sortie;
		// Un plan visuel peut être raccourci par l'IA (au moins 1 s) ; une phrase reste entière.
		if (c.type === 'image') {
			if (typeof ch.entree === 'number' && ch.entree >= 0 && ch.entree > c.entree && ch.entree < c.sortie - 1) entree = arrondi(ch.entree);
			if (typeof ch.sortie === 'number' && ch.sortie >= 0 && ch.sortie < c.sortie && ch.sortie > entree + 1) sortie = arrondi(ch.sortie);
		}
		const broll = (ch.broll ?? [])
			.map((b) => ({ b, cand: chercher(b.c, candidats) }))
			.filter((x) => x.cand && x.cand.type === 'image' && !x.cand.alerte && (x.cand.multi ? !chevauche(x.cand, c) && !out.some((p) => chevauche(p, x.cand!) || p.broll.some((b) => chevauche(b, x.cand!))) : x.cand.rush_id !== c.rush_id && !out.some((p) => p.rush_id === x.cand!.rush_id || p.broll.some((b) => b.rush_id === x.cand!.rush_id))))
			.map((x) => ({ rush_id: x.cand!.rush_id, entree: x.cand!.entree, sortie: x.cand!.sortie, debut_relatif: Math.max(0, Number(x.b.debut_relatif) || 0), style: x.b.style === 'carte' ? ('carte' as const) : ('plein' as const) }));
		out.push({ rush_id: c.rush_id, entree, sortie, candidat: c, choix: ch, broll });
	}
	return out;
}

export const dureePassages = (p: { entree: number; sortie: number }[]) => p.reduce((s, x) => s + (x.sortie - x.entree), 0);

/**
 * Dernier filet de sécurité sur la durée : si le montage est trop court, on ajoute les meilleurs
 * passages non utilisés (à leur place chronologique) ; trop long, on retire les moins bons
 * (jamais le premier ni le dernier).
 */
export function ajusterDuree(passages: PassageChoisi[], candidats: PassageCandidat[], cible: number, garderParole: boolean): PassageChoisi[] {
	let liste = [...passages];
	const ordre = new Map(candidats.map((c, i) => [c.id, i]));
	const utilises = new Set(liste.map((p) => p.candidat.id));
	if (dureePassages(liste) < cible * 0.85) {
		const reste = candidats
			.filter((c) => !utilises.has(c.id) && !c.alerte && !(c.groupe && liste.some((x) => x.candidat.groupe === c.groupe)) && !liste.some((x) => (c.multi ? chevauche(x, c) || x.broll.some((b) => chevauche(b, c)) : x.rush_id === c.rush_id || x.broll.some((b) => b.rush_id === c.rush_id))))
			.sort((a, b) => b.score + (garderParole && b.type === 'parole' ? 0.3 : 0) - (a.score + (garderParole && a.type === 'parole' ? 0.3 : 0)));
		for (const c of reste) {
			if (dureePassages(liste) >= cible * 0.95) break;
			if (dureePassages(liste) + c.duree > cible * 1.15) continue;
			const p: PassageChoisi = { rush_id: c.rush_id, entree: c.entree, sortie: c.sortie, candidat: c, choix: { c: c.id, son: c.type === 'parole' ? 'normal' : 'ambiance' }, broll: [] };
			// à sa place chronologique (ordre du dérushage), sauf avant l'accroche
			const idx = liste.findIndex((x, k) => k > 0 && (ordre.get(x.candidat.id) ?? 0) > (ordre.get(c.id) ?? 0));
			if (idx < 0) liste.splice(Math.max(1, liste.length - 1), 0, p);
			else liste.splice(idx, 0, p);
		}
	}
	while (dureePassages(liste) > cible * 1.2 && liste.length > 2) {
		const milieu = liste.slice(1, -1);
		const pire = milieu.reduce((a, b) => (b.candidat.score < a.candidat.score ? b : a));
		liste = liste.filter((x) => x !== pire);
	}
	return liste;
}

/** Sans IA : montage chronologique avec les bonnes prises seulement, jusqu'à la durée visée. */
export function planAutomatique(candidats: PassageCandidat[], cible: number, garderParole: boolean): PassageChoisi[] {
	const bons = candidats.filter((c) => !c.alerte);
	const choisis = new Set<string>();
	let total = 0;
	const priorite = [...bons].sort((a, b) => (garderParole ? (b.type === 'parole' ? 1 : 0) - (a.type === 'parole' ? 1 : 0) : 0) || b.score - a.score);
	for (const c of priorite) {
		if (total >= cible) break;
		if (total + c.duree > cible * 1.15 && total > cible * 0.6) continue;
		if (!c.multi && bons.some((x) => choisis.has(x.id) && x.rush_id === c.rush_id)) continue; // une vidéo, une fois
		choisis.add(c.id);
		total += c.duree;
	}
	return bons.filter((c) => choisis.has(c.id)).map((c) => ({ rush_id: c.rush_id, entree: c.entree, sortie: c.sortie, candidat: c, choix: { c: c.id, son: c.type === 'parole' ? 'normal' : 'ambiance' }, broll: [] }));
}
