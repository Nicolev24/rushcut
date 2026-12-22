import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type FormEvent } from 'react';
import { api, estPhotoRush, type Projet, type Rush } from '../api';
import Dialogue from '../composants/Dialogue';
import { Attention, Crayon, Envoyer, Film, Lecture, Poubelle, Relancer, Retour } from '../composants/Icones';
import Lecteur from '../composants/Lecteur';
import TriVideos from '../composants/TriVideos';
import { abonner, ajouterFichiers, listeEnvois, quandRushEnvoye, reessayer, retirer, retirerTermines, type Envoi } from '../envois';
import { ETAPES, duree, taille, tempsRestant } from '../format';
import { estImage, estVideo } from '../local/analyse';
import {
	abonnerPreparations,
	envoyerComplet,
	listePreparations,
	masquerTerminees,
	preparerFichiers,
	quandPreparationFinie,
	reprendreImports,
	restaurerOriginaux,
	reessayerPreparation,
	retirerPreparation,
	type Preparation
} from '../local/file';
import { retenirDossier } from '../local/poignees';
import EtatVideos from '../composants/EtatVideos';
import { menageProjet } from '../local/coffre';
import { aller } from '../navigation';

export default function PageProjet({ id }: { id: string }) {
	const [projet, setProjet] = useState<Projet | null>(null);
	const [rushes, setRushes] = useState<Rush[]>([]);
	const [erreur, setErreur] = useState<string | null>(null);
	const [ouvert, setOuvert] = useState<Rush | null>(null);
	const [renommer, setRenommer] = useState(false);
	const [nom, setNom] = useState('');
	const [supprimer, setSupprimer] = useState(false);
	const [survol, setSurvol] = useState(false);
	const choix = useRef<HTMLInputElement>(null);

	const envois = useSyncExternalStore(abonner, listeEnvois).filter((e) => e.projetId === id);
	const preps = useSyncExternalStore(abonnerPreparations, listePreparations).filter((p) => p.projetId === id);
	const dossierPossible = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

	const charger = useCallback(async () => {
		try {
			const avant = Date.now();
			const r = await api.projet(id);
			await restaurerOriginaux(id, r.rushes);
			reprendreImports(id, r.rushes);
			void menageProjet(id, r.rushes.map((x) => x.id), avant);
			setProjet(r.projet);
			setRushes(r.rushes);
			setErreur(null);
		} catch (e) {
			setErreur((e as Error).message);
		}
	}, [id]);

	useEffect(() => {
		void charger();
		const a = quandRushEnvoye((p) => p === id && void charger());
		const b = quandPreparationFinie((p) => p === id && void charger());
		return () => {
			a();
			b();
		};
	}, [charger, id]);

	// Tant que des rushes sont en préparation, on rafraîchit toutes les 4 secondes.
	const enPreparation = rushes.some((r) => r.statut === 'en_attente' || r.statut === 'traitement');
	useEffect(() => {
		if (!enPreparation) return;
		const t = setInterval(() => void charger(), 4000);
		return () => clearInterval(t);
	}, [enPreparation, charger]);

	function ajouter(fichiers: FileList | File[] | null) {
		if (!fichiers?.length) return;
		const tous = Array.from(fichiers);
		const medias = tous.filter((f) => estVideo(f.name, f.type) || estImage(f.name, f.type));
		if (!medias.length) {
			setErreur('Aucune vidéo ni photo trouvée dans ta sélection.');
			return;
		}
		if (medias.length < tous.length) setErreur('Certains fichiers ne sont ni des vidéos ni des photos : ils ont été ignorés.');
		// Un envoi complet de vidéo interrompu (ancien mode) reprend tel quel ; tout le reste (vidéos et
		// photos) est préparé ici. Les photos ne sont jamais dans « interrompus ».
		const interrompus = new Set(rushes.filter((r) => r.source === 'cloud' && r.statut === 'envoi').map((r) => `${r.nom_fichier}|${r.taille}`));
		const aReprendre = medias.filter((f) => estVideo(f.name, f.type) && interrompus.has(`${f.name}|${f.size}`));
		if (aReprendre.length) ajouterFichiers(id, aReprendre);
		preparerFichiers(id, medias.filter((f) => !interrompus.has(`${f.name}|${f.size}`)));
	}

	// Ordinateur (Chrome, Edge) : choisir directement la carte SD ou un dossier.
	async function ouvrirDossier() {
		try {
			const racine = await (window as unknown as { showDirectoryPicker: (o?: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker({ mode: 'read' });
			// On retient ce dossier : à l'export, l'app relira les vidéos toute seule (plus de re-choix).
			void retenirDossier(id, racine);
			const trouves: File[] = [];
			const parcourir = async (d: FileSystemDirectoryHandle, profondeur: number) => {
				for await (const h of (d as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
					if (h.kind === 'file' && (estVideo(h.name) || estImage(h.name))) trouves.push(await (h as FileSystemFileHandle).getFile());
					else if (h.kind === 'directory' && profondeur < 4 && !h.name.startsWith('.')) await parcourir(h as FileSystemDirectoryHandle, profondeur + 1);
				}
			};
			await parcourir(racine, 0);
			trouves.sort((a, b) => a.lastModified - b.lastModified || a.name.localeCompare(b.name));
			ajouter(trouves);
		} catch (e) {
			if ((e as Error).name !== 'AbortError') setErreur('Impossible de lire ce dossier.');
		}
	}

	function deposer(e: DragEvent) {
		e.preventDefault();
		setSurvol(false);
		ajouter(e.dataTransfer.files);
	}

	async function enregistrerNom(e: FormEvent) {
		e.preventDefault();
		try {
			await api.renommerProjet(id, nom);
			setRenommer(false);
			void charger();
		} catch (err) {
			setErreur((err as Error).message);
		}
	}

	async function supprimerProjet() {
		try {
			await api.supprimerProjet(id);
			aller('/');
		} catch (err) {
			setErreur((err as Error).message);
			setSupprimer(false);
		}
	}

	async function action(f: () => Promise<unknown>) {
		try {
			await f();
		} catch (err) {
			setErreur((err as Error).message);
		}
		void charger();
	}

	const enCoursEnvoi = new Set([
		...envois.filter((e) => e.etat !== 'fini' && e.etat !== 'erreur').map((e) => e.rushId),
		...preps.filter((p) => !['fini', 'erreur', 'illisible'].includes(p.etat)).map((p) => p.rushId)
	]);
	const prets = rushes.filter((r) => r.statut === 'pret');
	const videosPretes = prets.filter((r) => !estPhotoRush(r));
	const nbPhotos = prets.length - videosPretes.length;
	const dureeTotale = videosPretes.reduce((s, r) => s + (r.metadonnees?.duree ?? 0), 0);

	return (
		<main
			className="bas-sur mx-auto max-w-5xl px-4 pb-24 sm:px-6"
			onDragOver={(e) => {
				e.preventDefault();
				setSurvol(true);
			}}
			onDragLeave={() => setSurvol(false)}
			onDrop={deposer}
		>
			<header className="haut-sur flex items-center gap-3 pb-5">
				<button className="bouton-icone shrink-0" onClick={() => aller('/')} aria-label="Retour aux projets">
					<Retour />
				</button>
				<button
					className="min-w-0 flex-1 text-left"
					onClick={() => {
						setNom(projet?.nom ?? '');
						setRenommer(true);
					}}
				>
					<h1 className="flex items-center gap-2 truncate text-2xl font-bold">
						<span className="truncate">{projet?.nom ?? '…'}</span>
						<Crayon className="size-4 shrink-0 text-doux" />
					</h1>
					<p className="text-sm text-doux">
						{prets.length ? [videosPretes.length && `${videosPretes.length} vidéo${videosPretes.length > 1 ? 's' : ''} (${duree(dureeTotale)})`, nbPhotos && `${nbPhotos} photo${nbPhotos > 1 ? 's' : ''}`].filter(Boolean).join(' · ') : 'Commence par ajouter tes vidéos'}
					</p>
				</button>
				<button className="bouton-icone shrink-0" onClick={() => setSupprimer(true)} aria-label="Supprimer le projet">
					<Poubelle />
				</button>
			</header>

			{erreur && (
				<button className="mb-4 w-full rounded-2xl bg-erreur/10 px-4 py-3 text-left text-erreur" onClick={() => setErreur(null)}>
					{erreur}
				</button>
			)}

			{prets.length > 0 && (
				<button className="mb-4 flex w-full items-center gap-4 rounded-3xl bg-gradient-to-br from-accent to-[#ff8a5c] p-5 text-left text-white shadow-lg shadow-accent/20 transition active:scale-[0.99]" onClick={() => aller(`/projet/${id}/montage`)}>
					<span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/20">
						<svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3 1.8 4.7L18.5 9l-4.7 1.8L12 15.5l-1.8-4.7L5.5 9l4.7-1.3z" /><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" /></svg>
					</span>
					<span className="min-w-0 flex-1">
						<span className="block text-xl font-bold">Montage</span>
						<span className="text-sm text-white/85">Décris ta vidéo, l’IA la monte, tu retouches, tu exportes</span>
					</span>
					<span className="text-3xl">›</span>
				</button>
			)}

			<TriVideos projetId={id} rushes={rushes} onChange={() => void charger()} />

			{/* Zone d'ajout */}
			<section className={`mb-6 rounded-3xl border p-4 transition ${survol ? 'border-accent bg-accent/5' : 'border-ligne bg-surface'}`}>
				<input
					ref={choix}
					type="file"
					accept="video/*,.mov,.mp4,.m4v,image/*,.jpg,.jpeg,.png,.webp,.heic,.heif"
					multiple
					className="hidden"
					onChange={(e) => {
						ajouter(e.target.files);
						e.target.value = '';
					}}
				/>
				<div className="flex flex-wrap items-center gap-2">
					<button className={`${prets.length ? 'bouton-secondaire' : 'bouton-principal'} flex-1 whitespace-nowrap`} onClick={() => choix.current?.click()}>
						<Envoyer /> Importer vidéos / photos
					</button>
					{dossierPossible && (
						<button className="bouton-secondaire flex-1 whitespace-nowrap" onClick={ouvrirDossier}>
							Carte SD / dossier
						</button>
					)}
				</div>
				<details className="mt-3 text-sm text-doux">
					<summary className="cursor-pointer list-none">Import rapide : tes vidéos restent sur ton appareil · <span className="underline">comment ?</span></summary>
					<div className="mt-2 space-y-1">
						<p>L’app lit seulement le son et quelques images de chaque vidéo : l’import prend quelques secondes. Une copie de chaque vidéo est gardée dans l’app, sur ton appareil : tu n’as plus à la rechoisir.</p>
						<p>Carte SD (appareil photo, GoPro) : choisis les vidéos dans Fichiers. iPhone : dans Photos (si iOS propose « Options », prends « Actuel »).</p>
					</div>
				</details>
			</section>

			{/* Préparations sur l'appareil */}
			<EtatVideos rushes={rushes} />

			{preps.length > 0 && (
				<section className="mb-6 space-y-2">
					<div className="flex items-center justify-between">
						<h2 className="text-lg font-semibold">Préparation sur ton appareil</h2>
						{preps.some((p) => p.etat === 'fini') && (
							<button className="text-sm text-doux underline" onClick={masquerTerminees}>
								Masquer les terminées
							</button>
						)}
					</div>
					{preps.length > 3 && <ResumeImport preps={preps} />}
					{(preps.length > 3 ? preps.filter((p) => p.etat === 'erreur' || p.etat === 'illisible') : preps).map((p) => (
						<LignePreparation key={p.idLocal} p={p} />
					))}
				</section>
			)}

			{/* Envois en cours */}
			{envois.length > 0 && (
				<section className="mb-6 space-y-2">
					<div className="flex items-center justify-between">
						<h2 className="text-lg font-semibold">Envois</h2>
						{envois.some((e) => e.etat === 'fini') && (
							<button className="text-sm text-doux underline" onClick={retirerTermines}>
								Masquer les terminés
							</button>
						)}
					</div>
					{envois.map((e) => (
						<LigneEnvoi key={e.idLocal} e={e} />
					))}
				</section>
			)}

			{/* Rushes */}
			{rushes.length === 0 && envois.length === 0 && preps.length === 0 && projet && (
				<div className="flex flex-col items-center gap-2 py-16 text-center text-doux">
					<Film className="size-12" />
					<p>Ajoute tes vidéos et tes photos : tu peux aussi les glisser ici.</p>
				</div>
			)}
			<div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
				{rushes.map((r) => (
					<CarteRush
						key={r.id}
						r={r}
						envoiActif={enCoursEnvoi.has(r.id)}
						onOuvrir={() => setOuvert(r)}
						onReprendre={() => choix.current?.click()}
						onRelancer={() => action(() => api.relancerRush(r.id))}
						onSupprimer={() => action(() => api.supprimerRush(r.id))}
					/>
				))}
			</div>


			{ouvert && (
				<Lecteur
					rush={ouvert}
					onFermer={() => setOuvert(null)}
					onSupprimer={async () => {
						setOuvert(null);
						await action(() => api.supprimerRush(ouvert.id));
					}}
				/>
			)}

			<Dialogue ouvert={renommer} titre="Renommer le projet" onFermer={() => setRenommer(false)}>
				<form onSubmit={enregistrerNom} className="space-y-4">
					<input className="champ" autoFocus value={nom} maxLength={120} onChange={(e) => setNom(e.target.value)} />
					<div className="flex gap-3">
						<button type="button" className="bouton-secondaire flex-1" onClick={() => setRenommer(false)}>
							Annuler
						</button>
						<button className="bouton-principal flex-1" disabled={!nom.trim()}>
							Enregistrer
						</button>
					</div>
				</form>
			</Dialogue>

			<Dialogue ouvert={supprimer} titre="Supprimer ce projet ?" onFermer={() => setSupprimer(false)}>
				<p className="mb-5 text-doux">Son montage et les copies en ligne seront effacés définitivement. Tes vidéos d’origine, sur ton appareil, ne sont pas touchées.</p>
				<div className="flex gap-3">
					<button className="bouton-secondaire flex-1" onClick={() => setSupprimer(false)}>
						Annuler
					</button>
					<button className="bouton flex-1 bg-erreur text-white" onClick={supprimerProjet}>
						Supprimer
					</button>
				</div>
			</Dialogue>
		</main>
	);
}

function Barre({ valeur, couleur = 'bg-accent' }: { valeur: number; couleur?: string }) {
	return (
		<div className="h-2 overflow-hidden rounded-full bg-surface-2">
			<div className={`h-full rounded-full transition-[width] duration-300 ${couleur}`} style={{ width: `${Math.round(valeur * 100)}%` }} />
		</div>
	);
}

const ETATS_PREP: Record<string, string> = {
	attente: 'En attente',
	lecture: 'Lecture de la vidéo…',
	conversion: 'Petite copie',
	images: 'Miniatures',
	envoi: 'Envoi de la copie',
	fini: 'Prête ✓',
	erreur: 'Échec',
	illisible: 'Illisible ici'
};

/** Beaucoup de fichiers (carte SD d'un voyage) : une seule carte, et seulement les échecs en détail. */
function ResumeImport({ preps }: { preps: Preparation[] }) {
	const finis = preps.filter((p) => p.etat === 'fini').length;
	const rates = preps.filter((p) => p.etat === 'erreur' || p.etat === 'illisible').length;
	const actif = preps.find((p) => !['fini', 'erreur', 'illisible', 'attente'].includes(p.etat));
	const reste = preps.length - finis - rates;
	return (
		<div className="rounded-2xl bg-surface p-4">
			<div className="mb-2 flex items-center justify-between gap-3">
				<p className="font-medium">
					{finis} sur {preps.length} prêts{reste === 0 && !rates ? ' ✓' : ''}
				</p>
				{rates > 0 && <span className="text-sm text-erreur">{rates} à revoir</span>}
			</div>
			<Barre valeur={(finis + rates + (actif?.progression ?? 0)) / preps.length} couleur={reste ? 'bg-accent' : 'bg-ok'} />
			<p className="mt-2 truncate text-sm text-doux">{actif ? `En cours : ${actif.nom}. Garde l’app ouverte.` : reste ? 'Démarrage…' : rates ? 'Les fichiers à revoir sont juste en dessous.' : 'Tout est prêt : tu peux créer le montage.'}</p>
		</div>
	);
}

function LignePreparation({ p }: { p: Preparation }) {
	const couleur = p.etat === 'erreur' || p.etat === 'illisible' ? 'bg-erreur' : p.etat === 'fini' ? 'bg-ok' : 'bg-accent';
	const actif = ['conversion', 'images', 'envoi'].includes(p.etat);
	return (
		<div className="rounded-2xl bg-surface p-4">
			<div className="mb-2 flex items-center justify-between gap-3">
				<p className="min-w-0 truncate font-medium">{p.nom}</p>
				<span className="shrink-0 text-sm text-doux">
					{ETATS_PREP[p.etat]}
					{actif && ` · ${Math.floor(p.progression * 100)} %`}
				</span>
			</div>
			<Barre valeur={p.etat === 'fini' ? 1 : p.progression} couleur={couleur} />
			<div className="mt-2 flex items-center justify-between gap-3 text-sm text-doux">
				<span>{taille(p.taille)} sur ton appareil</span>
				{(p.etat === 'erreur' || p.etat === 'illisible') && (
					<span className="flex gap-3">
						{p.etat === 'erreur' && (
							<button className="font-semibold text-accent" onClick={() => reessayerPreparation(p.idLocal)}>
								Réessayer
							</button>
						)}
						{p.etat === 'illisible' && (
							<button className="font-semibold text-accent" onClick={() => void envoyerComplet(p.idLocal)}>
								Envoyer en entier
							</button>
						)}
						<button className="underline" onClick={() => retirerPreparation(p.idLocal)}>
							Retirer
						</button>
					</span>
				)}
			</div>
			{p.message && <p className={`mt-1 text-sm ${p.etat === 'erreur' || p.etat === 'illisible' ? 'text-erreur' : 'text-doux'}`}>{p.message}</p>}
		</div>
	);
}

function LigneEnvoi({ e }: { e: Envoi }) {
	const part = e.taille ? e.envoye / e.taille : 0;
	const reste = e.vitesse > 0 ? (e.taille - e.envoye) / e.vitesse : NaN;
	return (
		<div className="rounded-2xl bg-surface p-4">
			<div className="mb-2 flex items-center justify-between gap-3">
				<p className="min-w-0 truncate font-medium">{e.nom}</p>
				<span className="shrink-0 text-sm text-doux">
					{e.etat === 'fini' ? 'Envoyé ✓' : e.etat === 'attente' ? 'En attente' : `${Math.floor(part * 100)} %`}
				</span>
			</div>
			<Barre valeur={part} couleur={e.etat === 'erreur' ? 'bg-erreur' : e.etat === 'fini' ? 'bg-ok' : e.etat === 'pause_reseau' ? 'bg-alerte' : 'bg-accent'} />
			<div className="mt-2 flex items-center justify-between gap-3 text-sm text-doux">
				<span>
					{taille(e.envoye)} / {taille(e.taille)}
					{e.etat === 'envoi' && e.vitesse > 0 && ` · ${taille(e.vitesse)}/s · ${tempsRestant(reste)}`}
				</span>
				{e.etat === 'erreur' && (
					<span className="flex gap-2">
						<button className="font-semibold text-accent" onClick={() => reessayer(e.idLocal)}>
							Réessayer
						</button>
						<button className="underline" onClick={() => retirer(e.idLocal)}>
							Retirer
						</button>
					</span>
				)}
			</div>
			{e.message && <p className={`mt-1 text-sm ${e.etat === 'erreur' ? 'text-erreur' : 'text-alerte'}`}>{e.message}</p>}
		</div>
	);
}

function CarteRush({
	r,
	envoiActif,
	onOuvrir,
	onReprendre,
	onRelancer,
	onSupprimer
}: {
	r: Rush;
	envoiActif: boolean;
	onOuvrir: () => void;
	onReprendre: () => void;
	onRelancer: () => void;
	onSupprimer: () => void;
}) {
	const m = r.metadonnees;
	const pret = r.statut === 'pret';
	const photo = estPhotoRush(r);
	const partEnvoyee = r.nb_parts ? r.parts_faites.length / r.nb_parts : 0;
	return (
		<div className="overflow-hidden rounded-2xl bg-surface">
			<button className="relative block aspect-video w-full bg-surface-2" onClick={pret ? onOuvrir : undefined} disabled={!pret}>
				{r.miniature ? (
					<img src={r.miniature} alt="" className="size-full object-cover" loading="lazy" />
				) : (
					<div className="grid size-full place-items-center text-doux">
						<Film className="size-8" />
					</div>
				)}
				{pret && (
					<>
						{!photo && (
							<span className="absolute inset-0 grid place-items-center opacity-0 transition hover:opacity-100">
								<span className="grid size-12 place-items-center rounded-full bg-black/60">
									<Lecture className="size-6" />
								</span>
							</span>
						)}
						{photo ? (
							<span className="absolute right-2 bottom-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-semibold">Photo</span>
						) : (
							m && <span className="absolute right-2 bottom-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-semibold">{duree(m.duree)}</span>
						)}
						<span className="absolute top-2 left-2 flex gap-1">
							{m?.hdr && <span className="rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold tracking-wide">HDR</span>}
							{r.source === 'local' && <span className="rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold">Sur ton appareil</span>}
						</span>
					</>
				)}
			</button>
			<div className="space-y-2 p-3">
				<p className="truncate text-sm font-medium" title={r.nom_fichier}>
					{r.nom_fichier}
				</p>
				{r.statut === 'preparation_locale' && (
					<>
						<p className="text-xs text-doux">
							{envoiActif ? 'Préparation sur ton appareil…' : 'Préparation interrompue : choisis à nouveau cette vidéo pour la terminer.'}
						</p>
						{!envoiActif && (
							<div className="flex gap-2">
								<button className="bouton-secondaire min-h-10 flex-1 px-3 text-sm" onClick={onReprendre}>
									Choisir la vidéo
								</button>
								<button className="bouton-icone size-10" onClick={onSupprimer} aria-label="Supprimer">
									<Poubelle className="size-5" />
								</button>
							</div>
						)}
					</>
				)}
				{r.statut === 'envoi' && (
					<>
						<Barre valeur={partEnvoyee} couleur="bg-alerte" />
						<p className="text-xs text-doux">{envoiActif ? 'Envoi en cours…' : `Envoi interrompu à ${Math.floor(partEnvoyee * 100)} %`}</p>
						{!envoiActif && (
							<div className="flex gap-2">
								<button className="bouton-secondaire min-h-10 flex-1 px-3 text-sm" onClick={onReprendre}>
									Reprendre
								</button>
								<button className="bouton-icone size-10" onClick={onSupprimer} aria-label="Supprimer">
									<Poubelle className="size-5" />
								</button>
							</div>
						)}
					</>
				)}
				{(r.statut === 'en_attente' || r.statut === 'traitement') && (
					<>
						<Barre valeur={r.etape === 'conversion' ? r.progression : r.etape === 'envoi' ? 0.9 + r.progression * 0.1 : r.progression} />
						<p className="text-xs text-doux">
							{ETAPES[r.etape ?? 'file'] ?? 'Préparation…'}
							{r.etape === 'conversion' && ` · ${Math.floor(r.progression * 100)} %`}
						</p>
					</>
				)}
				{r.statut === 'erreur' && (
					<>
						<p className="flex items-start gap-1.5 text-xs text-erreur">
							<Attention className="mt-px size-4 shrink-0" /> {r.message_erreur ?? 'La préparation a échoué.'}
						</p>
						<div className="flex gap-2">
							<button className="bouton-secondaire min-h-10 flex-1 px-3 text-sm" onClick={onRelancer}>
								<Relancer className="size-4" /> Relancer
							</button>
							<button className="bouton-icone size-10" onClick={onSupprimer} aria-label="Supprimer">
								<Poubelle className="size-5" />
							</button>
						</div>
					</>
				)}
				{pret && m && (
					<p className="text-xs text-doux">
						{m.largeur}×{m.hauteur} · {photo ? '' : `${Math.round(m.fps)} i/s · `}{taille(r.taille)}
					</p>
				)}
			</div>
		</div>
	);
}
