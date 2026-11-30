// Tri des vidéos, comme un monteur avant de monter : chaque rush est classé
//   parole   — quelqu'un explique quelque chose : on garde son son, c'est la colonne du montage ;
//   ambiance — images d'illustration : son coupé, musique de fond ;
//   ratee    — prise ratée ou moins bonne qu'une autre : jamais montée ;
//   exclu    — inutilisable.
// Ordre de décision : le choix de Nicolas > la fiche de Claude (qui a regardé et lu) > les règles.
// Fonctions pures, testées dans tests/tri.test.ts.
import { TYPES_RUSH, type AnalyseRush, type TypeRush } from './analyse';
import { fusionner } from './plan';

/** Voix humaine d'un rush : détecteur Silero si disponible, sinon le volume (moins fiable). */
export function voixDe(a: AnalyseRush | undefined, avecPhrases = false): [number, number][] {
	if (!a) return [];
	if (a.voix) return a.voix.map(([x, y]) => [x, y] as [number, number]);
	// Ancienne analyse (pas encore écoutée par Silero) : volume + phrases transcrites.
	return fusionner([...a.activite.map(([x, y]) => [x, y] as [number, number]), ...(avecPhrases ? a.phrases : []).map((p) => [p.debut, p.fin] as [number, number])].sort((x, y) => x[0] - y[0]), 0.3);
}

export const dureeVoix = (a: AnalyseRush | undefined) => voixDe(a, true).reduce((s, [x, y]) => s + (y - x), 0);

/** Nombre de mots transcrits pendant la voix humaine. */
export function motsEntendus(a: AnalyseRush | undefined): number {
	if (!a) return 0;
	const v = voixDe(a, true);
	const mots = a.phrases.flatMap((p) => (p.mots.length ? p.mots : [{ debut: p.debut, fin: p.fin, texte: p.texte }]));
	return mots.filter((m) => !a.voix || v.some(([x, y]) => m.fin > x - 0.3 && m.debut < y + 0.3)).length;
}

/** La bouche de la personne filmée bouge-t-elle pendant la voix ? (0 à 1, null = pas regardé) */
export function boucheParle(a: AnalyseRush | undefined): number | null {
	if (!a || a.visage === null || !a.bouche.length) return null;
	const total = a.bouche.reduce((s, [x, y]) => s + (y - x), 0);
	if (!total) return null;
	const moyenne = a.bouche.reduce((s, [x, y, sc]) => s + sc * (y - x), 0) / total;
	// Une caméra qui bouge fait « bouger » une bouche immobile : on compare au silence.
	const ref = a.bouche_silence ?? 0;
	return Math.max(0, Math.min(1, moyenne - ref * 0.5));
}

export interface TypeAuto {
	type: TypeRush;
	qui_parle: string;
	raison: string;
}

/** Classement sans IA, d'après ce qu'on entend (voix humaine, mots) et ce qu'on voit (bouche). */
export function typeParRegles(a: AnalyseRush | undefined, avecSon = true): TypeAuto {
	if (!a) return { type: 'ambiance', qui_parle: '', raison: 'Pas encore analysée.' };
	const voix = dureeVoix(a);
	const mots = motsEntendus(a);
	const bouche = boucheParle(a);
	if (!avecSon || voix < 1) return { type: 'ambiance', qui_parle: 'personne', raison: 'Aucune voix humaine entendue : plan d’ambiance.' };
	if (mots < 3 && voix < 2.5) return { type: 'ambiance', qui_parle: 'personne', raison: 'Quelques sons de voix seulement, pas de phrase : plan d’ambiance.' };
	if (bouche !== null && bouche >= 0.35) return { type: 'parole', qui_parle: 'la personne filmée (face caméra)', raison: `On voit sa bouche bouger pendant ${Math.round(voix)} s de parole : elle explique quelque chose.` };
	if (bouche !== null && bouche < 0.1 && mots < 6) return { type: 'ambiance', qui_parle: 'voix de fond', raison: 'On entend des voix mais personne ne parle à la caméra : plan d’ambiance.' };
	if (mots >= 3) return { type: 'parole', qui_parle: bouche !== null ? 'une voix hors champ' : 'quelqu’un', raison: `${mots} mots compris pendant ${Math.round(voix)} s : quelqu’un explique quelque chose.` };
	return { type: 'ambiance', qui_parle: 'voix de fond', raison: 'Des voix au loin mais pas d’explication claire : plan d’ambiance.' };
}

/** Le classement final d'un rush. */
export function typeFinal(a: AnalyseRush | undefined, tri: string | null | undefined, avecSon = true): TypeRush {
	if (tri && (TYPES_RUSH as readonly string[]).includes(tri)) return tri as TypeRush;
	if (a?.fiche?.source === 'claude') {
		// Impossible de « parler » sans voix humaine : Claude a pu se fier à l'image seule.
		if (a.fiche.type === 'parole' && a.voix && dureeVoix(a) < 0.8) return 'ambiance';
		return a.fiche.type;
	}
	return typeParRegles(a, avecSon).type;
}

/** Partie utile d'un rush selon la fiche (sans mise en place ni fin), bornée à la vidéo. */
export function zoneUtile(a: AnalyseRush | undefined, duree: number): [number, number] {
	const f = a?.fiche;
	if (!f) return [0, duree];
	const d = Math.max(0, Math.min(duree, f.debut_utile || 0));
	const fin = f.fin_utile > d + 0.5 ? Math.min(duree, f.fin_utile) : duree;
	return [d, fin];
}

export const NOMS_TYPES: Record<TypeRush, string> = { parole: 'Je parle', ambiance: 'Ambiance', ratee: 'Prise ratée', exclu: 'Ne pas utiliser' };
