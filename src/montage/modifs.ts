// Modifications demandées par le chat : l'IA renvoie seulement CE QUI CHANGE (rapide et sûr, même
// sur un film de 300 plans), jamais le montage entier. Fonction pure, testée dans tests/modifs.test.ts.
import type { Montage } from './schema';

export const LISTES = ['clips', 'superpositions', 'textes', 'musiques', 'sons', 'images', 'encarts'] as const;
type Liste = (typeof LISTES)[number];

export interface Modif {
	action: 'modifier' | 'supprimer' | 'ajouter' | 'deplacer' | 'reglage';
	liste?: string;
	/** Élément visé, ou plusieurs d'un coup (« * » : tous). */
	ids?: string[];
	/** Pour ajouter ou déplacer : juste après cet élément (vide = au début). */
	apres?: string;
	champs?: Record<string, unknown>;
}

const REGLAGES = new Set(['titre', 'format', 'fps', 'look', 'sous_titres', 'normaliser']);
const objet = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

function fusion(a: unknown, b: unknown): unknown {
	if (!objet(a) || !objet(b)) return b;
	const out = { ...a };
	for (const [k, v] of Object.entries(b)) out[k] = fusion(a[k], v);
	return out;
}

/** Applique les modifications ; renvoie aussi les problèmes trouvés (id inconnu…), à renvoyer à l'IA. */
export function appliquerModifs(m: Montage, modifs: Modif[], nouvelId: () => string): { montage: Record<string, unknown>; erreurs: string[] } {
	const out = structuredClone(m) as unknown as Record<string, unknown> & Record<Liste, Record<string, unknown>[]>;
	const erreurs: string[] = [];
	for (const x of modifs ?? []) {
		const champs = objet(x.champs) ? { ...x.champs } : {};
		if (x.action === 'reglage') {
			for (const [k, v] of Object.entries(champs)) {
				if (!REGLAGES.has(k)) {
					erreurs.push(`réglage inconnu : ${k}`);
					continue;
				}
				if (k === 'sous_titres' && objet(v)) delete v.pistes; // les lignes ne passent jamais par ici
				out[k] = fusion(out[k], v);
			}
			continue;
		}
		if (!(LISTES as readonly string[]).includes(x.liste ?? '')) {
			erreurs.push(`liste inconnue : ${x.liste}`);
			continue;
		}
		const nom = x.liste as Liste;
		const l = (out[nom] ??= []);
		const place = () => {
			if (!x.apres) return 0;
			const i = l.findIndex((e) => e.id === x.apres);
			if (i < 0) erreurs.push(`${nom} : élément « ${x.apres} » introuvable`);
			return i < 0 ? l.length : i + 1;
		};
		if (x.action === 'ajouter') {
			l.splice(place(), 0, { ...champs, id: nouvelId() });
			continue;
		}
		const vises = (x.ids ?? []).includes('*') ? l.map((e) => String(e.id)) : (x.ids ?? []);
		const inconnus = vises.filter((id) => !l.some((e) => e.id === id));
		if (!vises.length || inconnus.length) erreurs.push(`${nom} : ${inconnus.length ? `éléments introuvables (${inconnus.join(', ')})` : 'aucun élément visé'}`);
		if (x.action === 'supprimer') out[nom] = l.filter((e) => !vises.includes(String(e.id)));
		else if (x.action === 'modifier') {
			delete champs.id;
			out[nom] = l.map((e) => (vises.includes(String(e.id)) ? (fusion(e, champs) as Record<string, unknown>) : e));
		} else if (x.action === 'deplacer') {
			const bouges = l.filter((e) => vises.includes(String(e.id)));
			if (vises.includes(x.apres ?? '')) {
				erreurs.push(`${nom} : impossible de déplacer un élément après lui-même`);
				continue;
			}
			for (const e of bouges) l.splice(l.indexOf(e), 1);
			l.splice(place(), 0, ...bouges);
		}
	}
	return { montage: out, erreurs };
}
