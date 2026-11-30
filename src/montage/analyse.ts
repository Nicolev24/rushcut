// Ce que l'analyse (faite une seule fois par rush, sur GitHub) sait d'un rush.
import { z } from 'zod';

export const MotAnalyse = z.object({ debut: z.number(), fin: z.number(), texte: z.string() });
export const Phrase = z.object({ debut: z.number(), fin: z.number(), texte: z.string(), mots: z.array(MotAnalyse).default([]) });
export type Phrase = z.infer<typeof Phrase>;

export const Moment = z.object({
	t: z.number(),
	description: z.string().default(''),
	lieu: z.string().default(''),
	action: z.string().default(''),
	qualite: z.enum(['ok', 'flou', 'tremble', 'sombre', 'surexpose']).default('ok'),
	score: z.number().min(1).max(10).default(5),
	sujet_x: z.number().min(0).max(1).default(0.5),
	sujet_y: z.number().min(0).max(1).default(0.5),
	/** Grosseur du plan : large, moyen, serre, detail, selfie (face caméra). */
	cadre: z.string().default(''),
	/** Mouvement : fixe, panoramique, marche, travelling, drone, tremble. */
	mouvement: z.string().default(''),
	/** Mise en place : la personne n'est pas prête (regarde ailleurs, s'installe, attend le signal). */
	mise_en_place: z.boolean().default(false)
});
export type Moment = z.infer<typeof Moment>;

export const Mesure = z.object({ t: z.number(), luminosite: z.number(), nettete: z.number(), mouvement: z.number().default(0), son_db: z.number().default(-60) });
export type Mesure = z.infer<typeof Mesure>;

export const AnalyseRush = z.object({
	rush_id: z.string(),
	version: z.number().default(1),
	duree: z.number(),
	langue: z.string().nullable().default(null),
	phrases: z.array(Phrase).default([]),
	silences: z.array(z.tuple([z.number(), z.number()])).default([]),
	/** Moments où le son est fort (voix au micro), d'après le volume. */
	activite: z.array(z.tuple([z.number(), z.number()])).default([]),
	hesitations: z.array(z.tuple([z.number(), z.number()])).default([]),
	plans: z.array(z.number()).default([]),
	mesures: z.array(Mesure).default([]),
	moments: z.array(Moment).default([]),
	resume: z.string().default(''),
	vision: z.boolean().default(false)
});
export type AnalyseRush = z.infer<typeof AnalyseRush>;

export const HESITATIONS = /^(euh+|heu+|hum+|bah|ben|uh+|um+|erm|hmm+|euhm)[.,!?…]*$/i;

/** Repère les hésitations (« euh », « hum »…) à partir des mots. */
export function hesitationsDe(phrases: Phrase[]): [number, number][] {
	const out: [number, number][] = [];
	for (const p of phrases) for (const m of p.mots) if (HESITATIONS.test(m.texte.trim())) out.push([m.debut, m.fin]);
	return out;
}

/** Qualité d'un instant : 0 (inutilisable) à 1 (parfait). */
export function qualiteA(a: AnalyseRush | undefined, t: number): number {
	if (!a) return 0.7;
	let q = 0.75;
	const mesure = plusProche(a.mesures, t);
	if (mesure && Math.abs(mesure.t - t) < 3) {
		if (mesure.luminosite < 0.12) q -= 0.4;
		else if (mesure.luminosite < 0.2) q -= 0.15;
		if (mesure.luminosite > 0.93) q -= 0.3;
		if (mesure.nettete < 0.2) q -= 0.35;
		if (mesure.mouvement > 0.6) q -= 0.2;
	}
	const moment = plusProche(a.moments, t);
	if (moment && Math.abs(moment.t - t) < 4) {
		if (moment.qualite !== 'ok') q -= 0.35;
		q += (moment.score - 5) / 12;
	}
	return Math.max(0, Math.min(1, q));
}

export function plusProche<T extends { t: number }>(liste: T[], t: number): T | null {
	let meilleur: T | null = null;
	for (const x of liste) if (!meilleur || Math.abs(x.t - t) < Math.abs(meilleur.t - t)) meilleur = x;
	return meilleur;
}

/** Quelqu'un parle-t-il entre e et s ? (phrases transcrites OU voix entendue au micro) */
export function parleEntre(a: AnalyseRush | undefined, e: number, s: number): boolean {
	if (!a) return false;
	return a.phrases.some((p) => p.fin > e + 0.15 && p.debut < s - 0.15) || a.activite.some(([x, y]) => y > e + 0.15 && x < s - 0.15);
}

/** Moments de parole d'un rush : phrases et voix entendue, fusionnés. */
export function zonesParole(a: AnalyseRush | undefined): [number, number][] {
	if (!a) return [];
	const z = [...a.phrases.map((p) => [p.debut, p.fin] as [number, number]), ...a.activite.map(([x, y]) => [x, y] as [number, number])].sort((x, y) => x[0] - y[0]);
	const out: [number, number][] = [];
	for (const [x, y] of z) {
		const d = out[out.length - 1];
		if (d && x <= d[1] + 0.3) d[1] = Math.max(d[1], y);
		else out.push([x, y]);
	}
	return out;
}
