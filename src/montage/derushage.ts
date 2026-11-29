// Dérushage, comme le ferait un monteur avant de monter : chaque vidéo est découpée en
// passages PROPRES et numérotés (C1, C2…) — une phrase entière sans « euh », ou un plan
// visuel sans parole — avec leur durée exacte. L'IA choisit ensuite parmi ces passages :
// impossible de couper dans un mot ou de se tromper de vidéo, et la durée totale se calcule.
// Fonctions pures, testées dans tests/derushage.test.ts.
import { affinerPassage } from './affiner';
import { qualiteA, type AnalyseRush } from './analyse';
import type { InfoRush } from './auto';
import { longueurPlan, type Brief } from './brief';
import { fusionner } from './plan';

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
}

const arrondi = (x: number) => Math.round(x * 100) / 100;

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

		// 1) Une phrase = un passage (propre : sans « euh », jamais coupé dans un mot)
		const parole: [number, number][] = [];
		for (const ph of a?.phrases ?? []) {
			const af = affinerPassage(ph.debut - 0.05, ph.fin + 0.1, a, duree);
			if (!af || af.sortie - af.entree < 0.6) continue;
			parole.push([af.entree, af.sortie]);
			const q = qualiteA(a, (af.entree + af.sortie) / 2);
			local.push({ rush_id: r.id, rush: nom, entree: arrondi(af.entree), sortie: arrondi(af.sortie), duree: arrondi(af.sortie - af.entree), type: 'parole', texte: ph.texte.trim(), description: decrire(a, af.entree, af.sortie), score: arrondi(0.5 + q * 0.5) });
		}

		// 2) Plans visuels hors parole, découpés sur les changements de plan
		const occupe = fusionner(parole, 0.4);
		const marge = Math.min(0.4, duree * 0.08);
		const bornes = [marge, ...(a?.plans ?? []).filter((t) => t > marge + 0.5 && t < duree - 0.5), duree - Math.min(0.25, duree * 0.05)];
		const longueur = Math.max(L.cible, 3);
		for (let k = 0; k < bornes.length - 1; k++) {
			// zones libres de parole dans ce plan
			let zones: [number, number][] = [[bornes[k], bornes[k + 1]]];
			for (const [x, y] of occupe) zones = zones.flatMap(([d, f]) => (y <= d || x >= f ? [[d, f]] : [[d, Math.max(d, x - 0.1)], [Math.min(f, y + 0.1), f]] as [number, number][]));
			for (const [d, f] of zones) {
				let t = d;
				while (f - t >= Math.min(L.min, 1)) {
					const fin = f - t < longueur * 1.6 ? f : t + longueur;
					const q = (qualiteA(a, t + (fin - t) * 0.3) + qualiteA(a, t + (fin - t) * 0.7)) / 2;
					if (q >= 0.25) local.push({ rush_id: r.id, rush: nom, entree: arrondi(t), sortie: arrondi(fin), duree: arrondi(fin - t), type: 'image', description: decrire(a, t, fin), score: arrondi(q) });
					t = fin;
				}
			}
		}
		local.sort((x, y) => x.entree - y.entree);
		for (const c of local) sortie.push({ id: `C${++n}`, ...c });
	});
	return sortie;
}

/** Texte du dérushage donné à l'IA : par rush, chaque passage avec sa durée et son contenu. */
export function texteDerushage(candidats: PassageCandidat[], rushes: InfoRush[], analyses: Record<string, AnalyseRush>, maxCar = 90000): string {
	const parRush = new Map<string, PassageCandidat[]>();
	for (const c of candidats) parRush.set(c.rush, [...(parRush.get(c.rush) ?? []), c]);
	const blocs: string[] = [];
	const tries = trierRushes(rushes);
	tries.forEach((r, i) => {
		const nom = `R${i + 1}`;
		const a = analyses[r.id];
		const l = parRush.get(nom) ?? [];
		const entete = `### ${nom} — « ${r.nom} » — ${r.duree.toFixed(1)} s${r.date ? ` — filmé le ${r.date.slice(0, 16).replace('T', ' ')}` : ''}${r.son ? '' : ' — sans son'}${a?.resume ? `\n${a.resume}` : ''}`;
		const lignes = l.map((c) =>
			c.type === 'parole'
				? `${c.id} [parole, ${c.duree.toFixed(1)} s] « ${c.texte} »${c.description ? ` — image : ${c.description}` : ''}`
				: `${c.id} [image, ${c.duree.toFixed(1)} s] ${c.description || 'plan sans description'} — qualité ${Math.round(c.score * 10)}/10`
		);
		blocs.push([entete, ...(lignes.length ? lignes : ['(aucun passage exploitable)'])].join('\n'));
	});
	return blocs.join('\n\n').slice(0, maxCar);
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
	broll?: { c: string; debut_relatif: number }[];
	raison?: string;
}

export interface PassageChoisi {
	rush_id: string;
	entree: number;
	sortie: number;
	candidat: PassageCandidat;
	choix: ChoixIA;
	broll: { rush_id: string; entree: number; sortie: number; debut_relatif: number }[];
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
		const c = chercher(ch.c, candidats);
		if (!c || vus.has(c.id)) continue;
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
			.filter((x) => x.cand && x.cand.type === 'image' && x.cand.id !== c.id)
			.map((x) => ({ rush_id: x.cand!.rush_id, entree: x.cand!.entree, sortie: x.cand!.sortie, debut_relatif: Math.max(0, Number(x.b.debut_relatif) || 0) }));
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
			.filter((c) => !utilises.has(c.id))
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
