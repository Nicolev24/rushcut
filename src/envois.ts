// Gestionnaire d'envoi des rushes : fichiers découpés en morceaux de 32 Mo, 3 morceaux en
// parallèle, nouvel essai automatique si la connexion coupe, reprise là où on s'était arrêté
// (le serveur se souvient des morceaux déjà reçus). L'écran reste allumé pendant l'envoi.
import { appel, type Rush } from './api';
import { jetonActuel } from './auth';

export type EtatEnvoi = 'attente' | 'envoi' | 'pause_reseau' | 'fini' | 'erreur';

export interface Envoi {
	idLocal: string;
	projetId: string;
	fichier: File;
	nom: string;
	taille: number;
	etat: EtatEnvoi;
	envoye: number;
	vitesse: number; // octets/s
	message?: string;
	rushId?: string;
}

const PARALLELE = 3;

export function partsRestantes(nbParts: number, faites: number[]): number[] {
	const ok = new Set(faites);
	const reste: number[] = [];
	for (let n = 1; n <= nbParts; n++) if (!ok.has(n)) reste.push(n);
	return reste;
}

export function tranche(numero: number, taillePart: number, taille: number): [number, number] {
	const debut = (numero - 1) * taillePart;
	return [debut, Math.min(debut + taillePart, taille)];
}

// ------------------------------------------------------------------ état partagé

let envois: Envoi[] = [];
const abonnes = new Set<() => void>();
const surFin = new Set<(projetId: string) => void>();
let enCours = false;

function publier() {
	envois = [...envois];
	abonnes.forEach((f) => f());
}

export function abonner(f: () => void) {
	abonnes.add(f);
	return () => void abonnes.delete(f);
}
export function listeEnvois() {
	return envois;
}
export function quandRushEnvoye(f: (projetId: string) => void) {
	surFin.add(f);
	return () => void surFin.delete(f);
}
export function envoisActifs() {
	return envois.some((e) => e.etat === 'attente' || e.etat === 'envoi' || e.etat === 'pause_reseau');
}

function maj(e: Envoi, champs: Partial<Envoi>) {
	Object.assign(e, champs);
	publier();
}

export function ajouterFichiers(projetId: string, fichiers: File[]) {
	for (const f of fichiers) {
		if (envois.some((e) => e.projetId === projetId && e.nom === f.name && e.taille === f.size && e.etat !== 'fini' && e.etat !== 'erreur'))
			continue;
		envois.push({
			idLocal: crypto.randomUUID(),
			projetId,
			fichier: f,
			nom: f.name,
			taille: f.size,
			etat: 'attente',
			envoye: 0,
			vitesse: 0
		});
	}
	publier();
	void traiterFile();
}

export function retirerTermines() {
	envois = envois.filter((e) => e.etat !== 'fini');
	publier();
}

export function reessayer(idLocal: string) {
	const e = envois.find((x) => x.idLocal === idLocal);
	if (e && e.etat === 'erreur') {
		maj(e, { etat: 'attente', message: undefined });
		void traiterFile();
	}
}

/** Retire de la liste un envoi pas encore commencé ou en échec. */
export function retirer(idLocal: string) {
	envois = envois.filter((x) => x.idLocal !== idLocal || x.etat === 'envoi' || x.etat === 'pause_reseau');
	publier();
}

// ------------------------------------------------------------------ écran allumé

let verrou: WakeLockSentinel | null = null;
async function garderEcranAllume(actif: boolean) {
	try {
		if (actif && !verrou && 'wakeLock' in navigator && document.visibilityState === 'visible') {
			verrou = await navigator.wakeLock.request('screen');
			verrou.addEventListener('release', () => (verrou = null));
		} else if (!actif && verrou) {
			await verrou.release();
			verrou = null;
		}
	} catch {
		/* non pris en charge : tant pis */
	}
}
if (typeof document !== 'undefined') {
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible' && enCours) void garderEcranAllume(true);
	});
	window.addEventListener('beforeunload', (ev) => {
		if (envoisActifs()) ev.preventDefault();
	});
}

// ------------------------------------------------------------------ envoi

function attendreReseau(): Promise<void> {
	if (navigator.onLine) return Promise.resolve();
	return new Promise((r) => window.addEventListener('online', () => r(), { once: true }));
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function envoyerMorceau(url: string, corps: Blob, jeton: string | null, progres: (o: number) => void): Promise<void> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open('PUT', url);
		if (jeton) xhr.setRequestHeader('authorization', `Bearer ${jeton}`);
		xhr.upload.onprogress = (ev) => progres(ev.loaded);
		xhr.onload = () => {
			if (xhr.status >= 200 && xhr.status < 300) resolve();
			else {
				let msg = '';
				try {
					msg = JSON.parse(xhr.responseText).erreur;
				} catch {
					/* rien */
				}
				reject(Object.assign(new Error(msg || `Erreur ${xhr.status}`), { statut: xhr.status }));
			}
		};
		xhr.onerror = () => reject(Object.assign(new Error('réseau'), { statut: 0 }));
		xhr.ontimeout = () => reject(Object.assign(new Error('délai'), { statut: 0 }));
		xhr.timeout = 10 * 60 * 1000;
		xhr.send(corps);
	});
}

async function envoyerUn(e: Envoi) {
	maj(e, { etat: 'envoi', message: undefined });
	const { rush } = await appel<{ rush: Rush }>(`/projets/${e.projetId}/rushes`, {
		method: 'POST',
		body: JSON.stringify({
			nom_fichier: e.nom,
			taille: e.taille,
			type_mime: e.fichier.type,
			derniere_modif: e.fichier.lastModified
		})
	});
	maj(e, { rushId: rush.id });
	if (rush.statut !== 'envoi') {
		maj(e, { etat: 'fini', envoye: e.taille });
		return;
	}
	const restantes = partsRestantes(rush.nb_parts, rush.parts_faites);
	const faitsOctets = e.taille - restantes.reduce((s, n) => s + (tranche(n, rush.taille_part, e.taille)[1] - tranche(n, rush.taille_part, e.taille)[0]), 0);
	const enVol = new Map<number, number>();
	let termines = faitsOctets;
	const debut = Date.now();
	const depart = termines;
	const rafraichir = () => {
		let vol = 0;
		enVol.forEach((v) => (vol += v));
		const envoye = termines + vol;
		const secondes = (Date.now() - debut) / 1000;
		maj(e, { envoye, vitesse: secondes > 2 ? (envoye - depart) / secondes : 0 });
	};
	rafraichir();

	const file = [...restantes];
	const ouvrier = async () => {
		while (file.length) {
			const n = file.shift()!;
			const [a, b] = tranche(n, rush.taille_part, e.taille);
			for (let essai = 1; ; essai++) {
				await attendreReseau();
				try {
					const jeton = await jetonActuel();
					await envoyerMorceau(`/api/rushes/${rush.id}/parts/${n}`, e.fichier.slice(a, b), jeton, (o) => {
						enVol.set(n, o);
						rafraichir();
					});
					enVol.delete(n);
					termines += b - a;
					rafraichir();
					if (e.etat === 'pause_reseau') maj(e, { etat: 'envoi', message: undefined });
					break;
				} catch (err) {
					enVol.delete(n);
					const statut = (err as { statut?: number }).statut ?? 0;
					if (statut >= 400 && statut < 500 && statut !== 408 && statut !== 429) throw err;
					if (essai >= 12) throw new Error('La connexion est trop instable. Touche « Réessayer » quand le réseau est revenu.');
					maj(e, { etat: 'pause_reseau', message: 'Connexion perdue, nouvel essai…' });
					await pause(Math.min(30000, 1500 * 2 ** (essai - 1)));
				}
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(PARALLELE, file.length) }, ouvrier));
	await appel(`/rushes/${rush.id}/terminer`, { method: 'POST' });
	maj(e, { etat: 'fini', envoye: e.taille, message: undefined });
}

async function traiterFile() {
	if (enCours) return;
	enCours = true;
	void garderEcranAllume(true);
	try {
		for (;;) {
			const e = envois.find((x) => x.etat === 'attente');
			if (!e) break;
			try {
				await envoyerUn(e);
				surFin.forEach((f) => f(e.projetId));
			} catch (err) {
				maj(e, { etat: 'erreur', message: err instanceof Error ? err.message : "L'envoi a échoué." });
				surFin.forEach((f) => f(e.projetId));
			}
		}
	} finally {
		enCours = false;
		void garderEcranAllume(false);
	}
}
