// Garde-fous de monteur appliqués aux passages choisis (par l'IA ou par les règles) :
// jamais de coupe dans un mot, pas de phrase coupée net, pas d'hésitation au début.
// Fonctions pures, testées dans tests/affiner.test.ts.
import { HESITATIONS, type AnalyseRush } from './analyse';

interface Mot {
	debut: number;
	fin: number;
	texte: string;
}

export function motsDe(a: AnalyseRush | undefined): Mot[] {
	if (!a) return [];
	return a.phrases.flatMap((p) => (p.mots.length ? p.mots : [{ debut: p.debut, fin: p.fin, texte: p.texte }])).sort((x, y) => x.debut - y.debut);
}

const RESPIRATION_AVANT = 0.08;
const RESPIRATION_APRES = 0.14;
const PAUSE = 0.25; // silence minimal entre deux mots pour couper proprement

/** Recale un passage [entree, sortie] sur les mots et les pauses de la parole. */
export function affinerPassage(entree: number, sortie: number, a: AnalyseRush | undefined, duree: number): { entree: number; sortie: number } | null {
	let e = Math.max(0, Math.min(entree, duree));
	let s = Math.max(0, Math.min(sortie, duree));
	if (s - e < 0.3) return null;
	const mots = motsDe(a);
	if (mots.length) {
		// 1) Jamais dans un mot
		const dansE = mots.find((m) => m.debut < e && e < m.fin);
		if (dansE) e = dansE.debut - RESPIRATION_AVANT;
		const dansS = mots.find((m) => m.debut < s && s < m.fin);
		if (dansS) s = dansS.fin + RESPIRATION_APRES;

		// 2) Pas de phrase coupée net : on cherche la pause la plus proche (≤ 3 s), sinon la fin/le début de phrase (≤ 4 s)
		for (const ph of a!.phrases) {
			const pm = ph.mots.length ? ph.mots : [{ debut: ph.debut, fin: ph.fin, texte: ph.texte }];
			if (s > ph.debut + 0.05 && s < ph.fin - 0.15) {
				const pause = pm.findIndex((m, i) => m.fin >= s - 0.01 && pm[i + 1] && pm[i + 1].debut - m.fin >= PAUSE);
				if (pause >= 0 && pm[pause].fin - s <= 3) s = pm[pause].fin + RESPIRATION_APRES;
				else if (ph.fin - s <= 4) s = ph.fin + RESPIRATION_APRES;
			}
			if (e > ph.debut + 0.15 && e < ph.fin - 0.05) {
				let idx = -1;
				for (let i = pm.length - 1; i > 0; i--) {
					if (pm[i].debut <= e + 0.01 && pm[i].debut - pm[i - 1].fin >= PAUSE) {
						idx = i;
						break;
					}
				}
				if (idx > 0 && e - pm[idx].debut <= 3) e = pm[idx].debut - RESPIRATION_AVANT;
				else if (e - ph.debut <= 4) e = ph.debut - RESPIRATION_AVANT;
			}
		}

		// 3) Ne pas commencer ni finir sur une hésitation (« euh »)
		const premiers = mots.filter((m) => m.debut >= e - 0.01 && m.fin <= s + 0.01);
		let i = 0;
		while (i < premiers.length - 1 && HESITATIONS.test(premiers[i].texte.trim())) i++;
		if (i > 0) e = Math.max(e, premiers[i].debut - RESPIRATION_AVANT);
		let j = premiers.length - 1;
		while (j > i && HESITATIONS.test(premiers[j].texte.trim())) j--;
		if (j < premiers.length - 1 && premiers[j]) s = Math.min(s, premiers[j].fin + RESPIRATION_APRES);
	}
	e = Math.max(0, Math.round(e * 100) / 100);
	s = Math.min(duree, Math.round(s * 100) / 100);
	return s - e >= 0.4 ? { entree: e, sortie: s } : null;
}
