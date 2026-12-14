import { jetonActuel } from './auth';

export interface Metadonnees {
	duree: number;
	largeur: number;
	hauteur: number;
	orientation: 'paysage' | 'portrait' | 'carre';
	fps: number;
	fps_cible: number;
	codec: string | null;
	hdr: 'HLG' | 'PQ' | null;
	dolby_vision: boolean;
	date_prise: string | null;
	gps: { lat: number; lon: number } | null;
	appareil: string | null;
	son: boolean;
	intervalle_vignettes?: number;
	/** Rush « photo » : image fixe (pas de vidéo ni de son). `duree` = durée par défaut à l'écran. */
	photo?: boolean;
}

/** Rush qui est une photo (image fixe) et non une vidéo. */
export function estPhotoRush(r: { metadonnees: Metadonnees | null }): boolean {
	return r.metadonnees?.photo === true;
}

export type StatutRush = 'envoi' | 'en_attente' | 'traitement' | 'pret' | 'erreur' | 'preparation_locale';

export interface Rush {
	id: string;
	projet_id: string;
	nom_fichier: string;
	taille: number;
	derniere_modif: number | null;
	statut: StatutRush;
	source: 'local' | 'cloud';
	etape: string | null;
	progression: number;
	message_erreur: string | null;
	taille_part: number;
	nb_parts: number;
	parts_faites: number[];
	metadonnees: Metadonnees | null;
	miniature: string | null;
	proxy: string | null;
	vignettes: string | null;
	analyse: string | null;
	analyse_le: string | null;
	/** Ce que l'IA a compris de la vidéo (tri). */
	fiche: { type: 'parole' | 'ambiance' | 'ratee' | 'exclu'; qui_parle?: string; resume?: string; raison?: string; note?: number; source?: string; scene?: string; choisie?: boolean | null; probleme?: string } | null;
	/** Vidéo d'origine déjà envoyée en pleine qualité (export rapide). */
	original_envoye?: boolean;
	/** Choix de Nicolas (remplace celui de l'IA). */
	tri: 'parole' | 'ambiance' | 'ratee' | 'exclu' | null;
	cree_le: string;
	maj_le: string;
}

export interface Projet {
	id: string;
	nom: string;
	cree_le: string;
	maj_le: string;
	nb_rushes?: number;
	taille_totale?: number;
	couverture?: string | null;
}

export class ErreurApi extends Error {
	constructor(
		message: string,
		public statut: number
	) {
		super(message);
	}
}

export async function appel<T>(chemin: string, options: RequestInit = {}): Promise<T> {
	const jeton = await jetonActuel();
	let rep: Response;
	try {
		rep = await fetch(`/api${chemin}`, {
			...options,
			headers: {
				...(options.body && typeof options.body === 'string' ? { 'content-type': 'application/json' } : {}),
				...(options.headers ?? {}),
				...(jeton ? { authorization: `Bearer ${jeton}` } : {})
			}
		});
	} catch {
		throw new ErreurApi("Pas de connexion internet. Vérifie ton réseau puis réessaie.", 0);
	}
	const corps = await rep.json().catch(() => null);
	if (!rep.ok) {
		if (corps?.erreur) throw new ErreurApi(corps.erreur, rep.status);
		// Réponse qui ne vient pas de l'app (souvent le pare-feu d'un réseau d'entreprise ou d'un wifi public).
		const reseau = rep.status === 403 || rep.status === 407 || rep.status === 401 || rep.status === 451;
		throw new ErreurApi(
			reseau
				? `Ce réseau bloque l’app (erreur ${rep.status}). Sur un réseau d’entreprise, le pare-feu filtre souvent ce genre de site : essaie en 4G ou sur ton wifi perso.`
				: `Le serveur n’a pas répondu correctement (erreur ${rep.status}). Réessaie dans un instant.`,
			rep.status
		);
	}
	if (corps === null) throw new ErreurApi('Réponse illisible : ce réseau modifie peut-être les échanges avec l’app (pare-feu d’entreprise ?). Essaie en 4G ou sur ton wifi perso.', rep.status);
	return corps as T;
}

export const api = {
	projets: () => appel<{ projets: Projet[] }>('/projets'),
	creerProjet: (nom: string) => appel<{ projet: Projet }>('/projets', { method: 'POST', body: JSON.stringify({ nom }) }),
	projet: (id: string) => appel<{ projet: Projet; rushes: Rush[] }>(`/projets/${id}`),
	renommerProjet: (id: string, nom: string) =>
		appel<{ ok: true }>(`/projets/${id}`, { method: 'PATCH', body: JSON.stringify({ nom }) }),
	supprimerProjet: (id: string) => appel<{ ok: true }>(`/projets/${id}`, { method: 'DELETE' }),
	supprimerRush: (id: string) => appel<{ ok: true }>(`/rushes/${id}`, { method: 'DELETE' }),
	relancerRush: (id: string) => appel<{ rush: Rush }>(`/rushes/${id}/relancer`, { method: 'POST' }),
	trierRush: (id: string, tri: Rush['tri']) => appel<{ ok: true }>(`/rushes/${id}/tri`, { method: 'POST', body: JSON.stringify({ tri }) })
};
