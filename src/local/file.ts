// File d'attente des vidéos préparées SUR L'APPAREIL (une à la fois).
// Pour chaque vidéo : fiche sur le serveur → petite copie + images faites ici → envoi de ces
// petits fichiers seulement. L'original reste sur la carte SD / dans Photos / sur le PC.
import { appel, api, type Rush } from '../api';
import { jetonActuel } from '../auth';
import { garderEcranAllume } from '../ecran';
import { ajouterFichiers as envoyerEnEntier } from '../envois';
import { estImage } from './analyse';
import { copieEnCours, garder, lireCoffre } from './coffre';
import { preparerPhoto } from './photo';

export type EtatPrep = 'attente' | 'lecture' | 'conversion' | 'images' | 'envoi' | 'fini' | 'erreur' | 'illisible';

export interface Preparation {
	idLocal: string;
	projetId: string;
	fichier: File;
	nom: string;
	taille: number;
	etat: EtatPrep;
	progression: number;
	message?: string;
	rushId?: string;
}

let liste: Preparation[] = [];
const abonnes = new Set<() => void>();
const surFin = new Set<(projetId: string) => void>();
let enCours = false;

/** Fichiers d'origine utilisables maintenant (choisis pendant la séance, ou relus dans le coffre). */
export const originaux = new Map<string, File>();

/** Relie une vidéo à son fichier d'origine et en garde une copie dans l'app pour la prochaine fois. */
export function relierOriginal(projetId: string, rushId: string, fichier: File) {
	originaux.set(rushId, fichier);
	// Une fois copiée, on lit la copie : la carte SD peut être retirée.
	garder({ projetId, rushId, fichier, fini: (f) => originaux.has(rushId) && originaux.set(rushId, nommer(f, fichier)) });
}
const nommer = (f: File, o: { name: string; type?: string; lastModified?: number }) => new File([f], o.name, { type: o.type || f.type, lastModified: o.lastModified ?? f.lastModified });

/** À l'ouverture d'un projet : retrouve tout seul les vidéos gardées dans l'app. */
export async function restaurerOriginaux(projetId: string, rushes: { id: string; nom_fichier: string; source?: string; type_mime?: string | null; derniere_modif?: number | null }[]): Promise<number> {
	const manquants = rushes.filter((r) => r.source === 'local' && !originaux.has(r.id));
	if (!manquants.length) return 0;
	const gardes = await lireCoffre(projetId);
	let n = 0;
	for (const r of manquants) {
		const f = gardes.get(r.id);
		if (!f || originaux.has(r.id)) continue;
		originaux.set(r.id, nommer(f, { name: r.nom_fichier, type: r.type_mime ?? '', lastModified: r.derniere_modif ?? undefined }));
		n++;
	}
	if (n) publier();
	return n;
}

/** Import coupé par un rechargement : on le termine avec la copie gardée, sans rien redemander. */
export function reprendreImports(projetId: string, rushes: { id: string; statut: string; source?: string }[]) {
	const f = rushes.filter((r) => r.source === 'local' && r.statut === 'preparation_locale' && !liste.some((p) => p.rushId === r.id)).flatMap((r) => originaux.get(r.id) ?? []);
	if (f.length) preparerFichiers(projetId, f);
}

function publier() {
	liste = [...liste];
	abonnes.forEach((f) => f());
}
function maj(p: Preparation, champs: Partial<Preparation>) {
	Object.assign(p, champs);
	publier();
}

export function abonnerPreparations(f: () => void) {
	abonnes.add(f);
	return () => void abonnes.delete(f);
}
export function listePreparations() {
	return liste;
}
export function quandPreparationFinie(f: (projetId: string) => void) {
	surFin.add(f);
	return () => void surFin.delete(f);
}
export function preparationsActives() {
	return liste.some((p) => !['fini', 'erreur', 'illisible'].includes(p.etat));
}

if (typeof window !== 'undefined') {
	window.addEventListener('beforeunload', (ev) => {
		if (preparationsActives() || copieEnCours()) ev.preventDefault();
	});
}

export function preparerFichiers(projetId: string, fichiers: File[]) {
	for (const f of fichiers) {
		const deja = liste.find((p) => p.projetId === projetId && p.nom === f.name && p.taille === f.size);
		if (deja && deja.etat !== 'erreur') continue;
		if (deja) liste = liste.filter((p) => p !== deja);
		liste.push({ idLocal: crypto.randomUUID(), projetId, fichier: f, nom: f.name, taille: f.size, etat: 'attente', progression: 0 });
	}
	publier();
	void traiter();
}

export function reessayerPreparation(idLocal: string) {
	const p = liste.find((x) => x.idLocal === idLocal);
	if (p && p.etat === 'erreur') {
		maj(p, { etat: 'attente', progression: 0, message: undefined });
		void traiter();
	}
}

export function retirerPreparation(idLocal: string) {
	liste = liste.filter((p) => !(p.idLocal === idLocal && ['erreur', 'illisible', 'fini', 'attente'].includes(p.etat)));
	publier();
}

export function masquerTerminees() {
	liste = liste.filter((p) => p.etat !== 'fini');
	publier();
}

/** Vidéo illisible ici : on envoie le fichier complet, il sera préparé sur GitHub. */
export async function envoyerComplet(idLocal: string) {
	const p = liste.find((x) => x.idLocal === idLocal);
	if (!p) return;
	if (p.rushId) await api.supprimerRush(p.rushId).catch(() => undefined);
	liste = liste.filter((x) => x !== p);
	publier();
	envoyerEnEntier(p.projetId, [p.fichier]);
}

// ------------------------------------------------------------------ envois des petits fichiers

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function envoyer(url: string, methode: string, corps: Blob, progres?: (o: number) => void): Promise<string> {
	return jetonActuel().then(
		(jeton) =>
			new Promise((resolve, reject) => {
				const xhr = new XMLHttpRequest();
				xhr.open(methode, url);
				if (jeton) xhr.setRequestHeader('authorization', `Bearer ${jeton}`);
				if (progres) xhr.upload.onprogress = (e) => progres(e.loaded);
				xhr.onload = () =>
					xhr.status >= 200 && xhr.status < 300
						? resolve(xhr.responseText)
						: reject(Object.assign(new Error(`Erreur ${xhr.status}`), { statut: xhr.status }));
				xhr.onerror = () => reject(Object.assign(new Error('réseau'), { statut: 0 }));
				xhr.send(corps);
			})
	);
}

async function avecEssais<T>(f: () => Promise<T>): Promise<T> {
	for (let essai = 1; ; essai++) {
		try {
			return await f();
		} catch (e) {
			const statut = (e as { statut?: number }).statut ?? 0;
			if ((statut >= 400 && statut < 500 && statut !== 408 && statut !== 429) || essai >= 8) throw e;
			if (!navigator.onLine) await new Promise((r) => window.addEventListener('online', () => r(null), { once: true }));
			await pause(Math.min(20000, 1000 * 2 ** essai));
		}
	}
}

const MORCEAU = 32 * 1024 * 1024;

async function envoyerFichier(rushId: string, nom: string, blob: Blob, progres?: (part: number) => void) {
	const base = `/api/rushes/${rushId}/fichiers/${nom}`;
	if (blob.size <= 90 * 1024 * 1024) {
		await avecEssais(() => envoyer(base, 'PUT', blob, (o) => progres?.(o / blob.size)));
		return;
	}
	const { upload_id } = await appel<{ upload_id: string }>(`/rushes/${rushId}/fichiers/${nom}/debut?taille=${blob.size}`, { method: 'POST' });
	const parts: { partNumber: number; etag: string }[] = [];
	const n = Math.ceil(blob.size / MORCEAU);
	for (let i = 0; i < n; i++) {
		const morceau = blob.slice(i * MORCEAU, Math.min(blob.size, (i + 1) * MORCEAU));
		const rep = await avecEssais(() =>
			envoyer(`${base}/parts/${i + 1}?upload=${encodeURIComponent(upload_id)}`, 'PUT', morceau, (o) =>
				progres?.((i * MORCEAU + o) / blob.size)
			)
		);
		parts.push({ partNumber: i + 1, etag: JSON.parse(rep).etag });
	}
	await appel(`/rushes/${rushId}/fichiers/${nom}/fin`, { method: 'POST', body: JSON.stringify({ upload_id, parts }) });
}

// ------------------------------------------------------------------ traitement

/** Fichier illisible ici : on retire sa fiche (sa copie part au prochain ménage). */
async function oublier(p: Preparation) {
	if (!p.rushId) return;
	originaux.delete(p.rushId);
	await api.supprimerRush(p.rushId).catch(() => undefined);
	p.rushId = undefined;
}

/** Crée la fiche sur le serveur (ou reprend celle du même fichier) et garde la copie dans l'app. */
async function inscrire(p: Preparation): Promise<Rush> {
	const { rush } = await appel<{ rush: Rush }>(`/projets/${p.projetId}/rushes`, {
		method: 'POST',
		body: JSON.stringify({
			mode: 'local',
			nom_fichier: p.nom,
			taille: p.taille,
			type_mime: p.fichier.type || (estImage(p.nom, p.fichier.type) ? 'image/jpeg' : ''),
			derniere_modif: p.fichier.lastModified
		})
	});
	maj(p, { rushId: rush.id });
	relierOriginal(p.projetId, rush.id, p.fichier);
	return rush;
}

/**
 * Tous les fichiers choisis sont inscrits et copiés dès le départ, avant la préparation (plus longue) :
 * si la page se recharge en plein import, aucun n'est perdu.
 */
async function inscrireLesNouveaux() {
	for (;;) {
		const p = liste.find((x) => x.etat === 'attente' && !x.rushId);
		if (!p) return;
		try {
			await inscrire(p);
		} catch {
			return; // réseau ou serveur : la préparation réessaiera et dira l'erreur
		}
	}
}

async function preparerUne(p: Preparation) {
	if (estImage(p.nom, p.fichier.type)) return preparerUnePhoto(p);
	maj(p, { etat: 'lecture', progression: 0, message: undefined });
	const rush = await inscrire(p);
	if (rush.statut === 'pret') {
		maj(p, { etat: 'fini', progression: 1, message: 'Déjà importée' });
		if (!rush.proxy) aProxifier.push({ rushId: rush.id, fichier: p.fichier, projetId: p.projetId });
		return;
	}
	// Import rapide : son + images clés seulement (le moteur vidéo n'est chargé qu'au premier besoin).
	const { preparerRapide } = await import('./rapide');
	const r = await preparerRapide(p.fichier, (etape, x) => {
		if (etape === 'images') maj(p, { etat: 'images', progression: x * 0.6 });
		else if (etape === 'son') maj(p, { etat: 'conversion', progression: 0.6 + x * 0.3 });
	});
	maj(p, { etat: 'envoi', progression: 0.9 });
	await envoyerFichier(rush.id, 'miniature.jpg', r.miniature);
	await envoyerFichier(rush.id, 'vignettes.jpg', r.vignettes);
	for (const [k, b] of r.planches.entries()) await envoyerFichier(rush.id, `planche${k + 1}.jpg`, b);
	if (r.audio) await envoyerFichier(rush.id, 'audio.m4a', r.audio, (x) => maj(p, { progression: 0.9 + x * 0.1 }));
	await appel(`/rushes/${rush.id}/pret-local`, { method: 'POST', body: JSON.stringify({ metadonnees: r.metadonnees }) });
	maj(p, { etat: 'fini', progression: 1 });
	aProxifier.push({ rushId: rush.id, fichier: p.fichier, projetId: p.projetId });
}

// Une PHOTO : pas de son, pas de petite copie vidéo. On lit l'image, on envoie une version réduite
// (miniature) et la fiche ; l'image d'origine reste sur l'ordinateur pour l'export en pleine qualité.
async function preparerUnePhoto(p: Preparation) {
	maj(p, { etat: 'images', progression: 0.2, message: undefined });
	let r;
	try {
		r = await preparerPhoto(p.fichier);
	} catch {
		await oublier(p);
		maj(p, { etat: 'illisible', message: 'Photo illisible sur cet ordinateur. Les photos « HEIC » de l’iPhone ne s’ouvrent pas ici : sur l’iPhone, Réglages → Appareil photo → Formats → « Le plus compatible », ou exporte-les en JPEG.' });
		return;
	}
	const rush = await inscrire(p);
	if (rush.statut === 'pret') {
		maj(p, { etat: 'fini', progression: 1, message: 'Déjà importée' });
		return;
	}
	maj(p, { etat: 'envoi', progression: 0.7 });
	// pret-local exige miniature.jpg ET vignettes.jpg : pour une photo, la même petite image fait les deux.
	await envoyerFichier(rush.id, 'miniature.jpg', r.miniature);
	await envoyerFichier(rush.id, 'vignettes.jpg', r.miniature);
	await appel(`/rushes/${rush.id}/pret-local`, { method: 'POST', body: JSON.stringify({ metadonnees: r.metadonnees }) });
	maj(p, { etat: 'fini', progression: 1 });
}

// ------------------------------------------------------------------ aperçu web (en arrière-plan)
// Petite copie vidéo pour revoir le montage sur un autre appareil ou après avoir fermé l'app.
// Facultative : sur cet appareil, l'éditeur lit directement la vidéo d'origine.

/** Très gros fichier (une heure de GoPro) : la copie prendrait des heures pour rien, l'original suffit ici. */
const PROXY_MAX = 12e9;
const aProxifier: { rushId: string; fichier: File; projetId: string }[] = [];
let apercuEnCours: { nom: string; progression: number } | null = null;
let restants = 0;
export function etatApercu() {
	return apercuEnCours ? { ...apercuEnCours, restants } : null;
}

async function fabriquerApercus() {
	while (aProxifier.length) {
		if (liste.some((x) => x.etat === 'attente')) return; // les imports passent d'abord
		const t = aProxifier.shift()!;
		if (t.fichier.size > PROXY_MAX) continue;
		restants = aProxifier.length;
		apercuEnCours = { nom: t.fichier.name, progression: 0 };
		publier();
		try {
			const { preparerSurAppareil } = await import('./preparer');
			const r = await preparerSurAppareil(t.fichier, (etape, x) => {
				if (etape === 'conversion' && apercuEnCours) {
					apercuEnCours = { ...apercuEnCours, progression: x };
					publier();
				}
			}, undefined, true);
			await envoyerFichier(t.rushId, 'proxy.mp4', r.proxy);
			await appel(`/rushes/${t.rushId}/proxy-local`, { method: 'POST' });
			surFin.forEach((f) => f(t.projetId));
		} catch (e) {
			console.warn('aperçu web non fabriqué', e);
		}
	}
	apercuEnCours = null;
	publier();
}

async function traiter() {
	if (enCours) return;
	enCours = true;
	const liberer = garderEcranAllume();
	try {
		for (;;) {
			await inscrireLesNouveaux();
			const p = liste.find((x) => x.etat === 'attente');
			if (!p) break;
			try {
				await preparerUne(p);
			} catch (e) {
				if (e instanceof Error && e.name === 'VideoIllisible') {
					await oublier(p);
					maj(p, {
						etat: 'illisible',
						message: 'Cet appareil ne sait pas lire cette vidéo. Tu peux l’envoyer en entier : elle sera préparée sur le serveur (plus long).'
					});
				} else {
					console.error(e);
					const msg = e instanceof Error && /[a-zàéè]{3,} .*[.!]$/i.test(e.message) && !/^Erreur \d+$/.test(e.message) ? e.message : '';
					maj(p, { etat: 'erreur', message: msg || 'La préparation a échoué. Touche « Réessayer ».' });
				}
			}
			surFin.forEach((f) => f(p.projetId));
		}
		await fabriquerApercus();
	} finally {
		enCours = false;
		liberer();
	}
}

// ------------------------------------------------------------------ lecture des vidéos d'origine
const liensOriginaux = new Map<string, string>();
/** Adresse locale de la vidéo d'origine (si elle a été choisie pendant cette séance). */
export function lienOriginal(rushId: string): string | null {
	const f = originaux.get(rushId);
	if (!f) return null;
	if (!liensOriginaux.has(rushId)) liensOriginaux.set(rushId, URL.createObjectURL(f));
	return liensOriginaux.get(rushId)!;
}
/** Associe des fichiers choisis aux rushes du projet (même nom et même taille). */
export function associerOriginaux(projetId: string, fichiers: File[], rushes: { id: string; nom_fichier: string; taille: number }[]): number {
	let n = 0;
	for (const r of rushes) {
		const f = fichiers.find((x) => x.name === r.nom_fichier && x.size === r.taille) ?? fichiers.find((x) => x.name === r.nom_fichier);
		if (f && !originaux.has(r.id)) {
			relierOriginal(projetId, r.id, f);
			n++;
		}
	}
	if (n) publier();
	return n;
}
