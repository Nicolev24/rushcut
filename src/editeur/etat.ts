// État de l'éditeur : le montage en cours, l'historique (annuler / rétablir), la sélection et la
// sauvegarde automatique. Une seule instance à la fois (un projet ouvert).
import { useSyncExternalStore } from 'react';
import { appel } from '../api';
import type { AnalyseRush } from '../montage/analyse';
import { rafraichirParole } from '../montage/auto';
import { Montage, valider } from '../montage/schema';

export type TypeSelection = 'clip' | 'superposition' | 'texte' | 'musique' | 'sous_titre' | 'son';
export interface Selection {
	type: TypeSelection;
	id: string;
}

export interface EtatEditeur {
	montageId: string | null;
	montage: Montage | null;
	passe: Montage[];
	futur: Montage[];
	selection: Selection | null;
	sauvegarde: 'ok' | 'en_cours' | 'a_faire' | 'erreur';
	analyses: Record<string, AnalyseRush>;
}

let etat: EtatEditeur = { montageId: null, montage: null, passe: [], futur: [], selection: null, sauvegarde: 'ok', analyses: {} };
const abonnes = new Set<() => void>();
let minuteur: ReturnType<typeof setTimeout> | null = null;

function publier(champs: Partial<EtatEditeur>) {
	etat = { ...etat, ...champs };
	abonnes.forEach((f) => f());
}

export function useEditeur<T>(choix: (e: EtatEditeur) => T): T {
	return useSyncExternalStore(
		(f) => {
			abonnes.add(f);
			return () => void abonnes.delete(f);
		},
		() => choix(etat)
	);
}
export const lireEtat = () => etat;

export function ouvrir(montageId: string, montage: Montage) {
	if (minuteur) clearTimeout(minuteur);
	publier({ montageId, montage: Montage.parse(montage), passe: [], futur: [], selection: null, sauvegarde: 'ok' });
}

export function fermer() {
	void sauvegarderMaintenant();
	publier({ montageId: null, montage: null, passe: [], futur: [], selection: null });
}

export function definirAnalyses(analyses: Record<string, AnalyseRush>) {
	publier({ analyses });
}

export function selectionner(s: Selection | null) {
	publier({ selection: s });
}

/**
 * Modifie le montage. `plans: true` quand la piste principale change (recalcule la parole
 * et les sous-titres d'origine à partir des transcriptions).
 */
export function modifier(f: (m: Montage) => Montage, options: { plans?: boolean; fusion?: string } = {}) {
	if (!etat.montage) return;
	let suivant = f(structuredClone(etat.montage));
	const v = valider(suivant);
	if (!v.ok) {
		console.warn('modification refusée', v.erreurs);
		return;
	}
	suivant = v.montage;
	if (options.plans && Object.keys(etat.analyses).length) suivant = rafraichirParole(suivant, etat.analyses, true);
	// Les réglages continus (curseurs) ne remplissent pas l'historique à chaque pixel.
	const fusionner = options.fusion && derniereFusion === options.fusion && Date.now() - instantFusion < 1500;
	derniereFusion = options.fusion ?? null;
	instantFusion = Date.now();
	const passe = fusionner ? etat.passe : [...etat.passe, etat.montage].slice(-100);
	publier({ montage: suivant, passe, futur: [], sauvegarde: 'a_faire' });
	planifierSauvegarde();
}
let derniereFusion: string | null = null;
let instantFusion = 0;

export function annuler() {
	if (!etat.passe.length || !etat.montage) return;
	const precedent = etat.passe[etat.passe.length - 1];
	publier({ montage: precedent, passe: etat.passe.slice(0, -1), futur: [etat.montage, ...etat.futur], sauvegarde: 'a_faire' });
	planifierSauvegarde();
}

export function retablir() {
	if (!etat.futur.length || !etat.montage) return;
	const suivant = etat.futur[0];
	publier({ montage: suivant, passe: [...etat.passe, etat.montage], futur: etat.futur.slice(1), sauvegarde: 'a_faire' });
	planifierSauvegarde();
}

function planifierSauvegarde() {
	if (minuteur) clearTimeout(minuteur);
	minuteur = setTimeout(() => void sauvegarderMaintenant(), 1200);
}

export async function sauvegarderMaintenant(): Promise<void> {
	if (minuteur) {
		clearTimeout(minuteur);
		minuteur = null;
	}
	if (!etat.montageId || !etat.montage || etat.sauvegarde === 'ok') return;
	const id = etat.montageId;
	const m = etat.montage;
	publier({ sauvegarde: 'en_cours' });
	try {
		await appel(`/montages/${id}`, { method: 'PUT', body: JSON.stringify({ montage: m }) });
		if (etat.montage === m) publier({ sauvegarde: 'ok' });
	} catch {
		publier({ sauvegarde: 'erreur' });
		minuteur = setTimeout(() => void sauvegarderMaintenant(), 5000);
	}
}

if (typeof window !== 'undefined') {
	window.addEventListener('beforeunload', (e) => {
		if (etat.sauvegarde === 'a_faire' || etat.sauvegarde === 'en_cours') {
			void sauvegarderMaintenant();
			e.preventDefault();
		}
	});
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') void sauvegarderMaintenant();
	});
}

export const nid = (p: string) => `${p}${Date.now().toString(36).slice(-5)}${Math.floor(Math.random() * 1e5).toString(36)}`;
