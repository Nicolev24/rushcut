// Relecture des sous-titres : Claude corrige le TEXTE (noms propres, mots mal entendus, accents,
// ponctuation) ; les temps viennent toujours de l'écoute. On aligne le texte corrigé sur les mots
// entendus pour garder leur horodatage. Fonctions pures, testées dans tests/correction.test.ts.
import type { Phrase } from './analyse';

type Mot = Phrase['mots'][number];
const net = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const lettres = (l: string[]) => Math.max(1, l.reduce((s, x) => s + net(x).length, 0));

/** Paires de mots identiques dans les deux listes (plus longue suite commune). */
function communs(a: string[], b: string[]): [number, number][] {
	const t = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
	for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] && a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
	const out: [number, number][] = [];
	for (let i = 0, j = 0; i < a.length && j < b.length; ) {
		if (a[i] && a[i] === b[j]) out.push([i++, j++]);
		else if (t[i + 1][j] >= t[i][j + 1]) i++;
		else j++;
	}
	return out;
}

/** Distance entre deux textes (nombre de lettres à changer). */
function distance(a: string, b: string): number {
	let ligne = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const n = [i];
		for (let j = 1; j <= b.length; j++) n[j] = Math.min(ligne[j] + 1, n[j - 1] + 1, ligne[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		ligne = n;
	}
	return ligne[b.length];
}

/** Une correction garde ce qui a été dit : une reformulation, une coupe ou un ajout est refusé. */
export function correctionAcceptable(avant: string, apres: string): boolean {
	const [x, y] = [net(avant), net(apres)];
	if (!y || !x) return false;
	return distance(x, y) <= Math.max(4, Math.max(x.length, y.length) * 0.35);
}

/** Applique un texte corrigé à une phrase en gardant les temps des mots. */
export function corrigerPhrase(p: Phrase, texte: string): Phrase {
	// « ? », « ! », « : » restent collés au mot qui précède (espace insécable, comme en typographie française).
	const propre = texte.trim().replace(/[ \t\n]+/g, ' ').replace(/ ([?!:;»%€])/g, '\u00a0$1').replace(/« /g, '«\u00a0');
	if (!propre || propre === p.texte || !correctionAcceptable(p.texte, propre)) return p;
	const b = propre.split(' ');
	if (!p.mots.length) return { ...p, texte: propre };
	const a = p.mots;
	const paires: [number, number][] = [...communs(a.map((m) => net(m.texte)), b.map(net)), [a.length, b.length]];
	const mots: Mot[] = [];
	let [i, j] = [0, 0];
	for (const [x, y] of paires) {
		const nouveaux = b.slice(j, y);
		if (nouveaux.length) {
			// Mots changés : ils se partagent le temps des mots remplacés, selon leur longueur.
			let [debut, fin] = [a[i]?.debut ?? p.fin, a[x - 1]?.fin ?? p.fin];
			if (x === i) {
				// Mot ajouté : il prend une partie du temps du mot précédent (ou du suivant).
				const prec = mots[mots.length - 1];
				if (prec) {
					fin = prec.fin;
					debut = prec.fin = prec.debut + ((prec.fin - prec.debut) * lettres([prec.texte])) / lettres([prec.texte, ...nouveaux]);
				} else [debut, fin] = [p.debut, Math.max(p.debut, a[x]?.debut ?? p.fin)];
			}
			const total = lettres(nouveaux);
			let t = debut;
			for (const n of nouveaux) {
				const f = Math.min(fin, t + ((fin - debut) * lettres([n])) / total);
				mots.push({ debut: Math.round(t * 1000) / 1000, fin: Math.round(f * 1000) / 1000, texte: n });
				t = f;
			}
		}
		if (x < a.length) mots.push({ ...a[x], texte: b[y] });
		[i, j] = [x + 1, y + 1];
	}
	return { ...p, texte: propre, mots };
}

/** Lots de phrases à relire (environ `max` caractères), pour que Claude garde le fil sans se perdre. */
export function lotsDePhrases<T extends { texte: string }>(phrases: T[], max = 9000): T[][] {
	const lots: T[][] = [];
	let taille = Infinity;
	for (const p of phrases) {
		if (taille + p.texte.length > max) {
			lots.push([]);
			taille = 0;
		}
		lots[lots.length - 1].push(p);
		taille += p.texte.length + 12;
	}
	return lots;
}
