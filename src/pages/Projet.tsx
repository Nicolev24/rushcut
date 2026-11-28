import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type FormEvent } from 'react';
import { api, type Projet, type Rush } from '../api';
import Dialogue from '../composants/Dialogue';
import { Attention, Crayon, Envoyer, Film, Lecture, Poubelle, Relancer, Retour } from '../composants/Icones';
import Lecteur from '../composants/Lecteur';
import { abonner, ajouterFichiers, listeEnvois, quandRushEnvoye, reessayer, retirer, retirerTermines, type Envoi } from '../envois';
import { ETAPES, duree, taille, tempsRestant } from '../format';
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

	const charger = useCallback(async () => {
		try {
			const r = await api.projet(id);
			setProjet(r.projet);
			setRushes(r.rushes);
			setErreur(null);
		} catch (e) {
			setErreur((e as Error).message);
		}
	}, [id]);

	useEffect(() => {
		void charger();
		return quandRushEnvoye((p) => p === id && void charger());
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
		const videos = Array.from(fichiers).filter((f) => f.type.startsWith('video/') || /\.(mov|mp4|m4v)$/i.test(f.name));
		if (videos.length < fichiers.length) setErreur('Certains fichiers ne sont pas des vidéos : ils ont été ignorés.');
		ajouterFichiers(id, videos);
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

	const enCoursEnvoi = new Set(envois.filter((e) => e.etat !== 'fini' && e.etat !== 'erreur').map((e) => e.rushId));
	const prets = rushes.filter((r) => r.statut === 'pret');
	const dureeTotale = prets.reduce((s, r) => s + (r.metadonnees?.duree ?? 0), 0);

	return (
		<main
			className="mx-auto max-w-5xl px-4 pb-24 sm:px-6"
			onDragOver={(e) => {
				e.preventDefault();
				setSurvol(true);
			}}
			onDragLeave={() => setSurvol(false)}
			onDrop={deposer}
		>
			<header className="flex items-center gap-3 py-5">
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
						{prets.length ? `${prets.length} rush${prets.length > 1 ? 'es' : ''} prêt${prets.length > 1 ? 's' : ''}` : 'Aucun rush prêt'}
						{dureeTotale > 0 && ` · ${duree(dureeTotale)} de vidéo`}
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

			{/* Zone d'ajout */}
			<section className={`mb-6 rounded-3xl border-2 border-dashed p-5 transition ${survol ? 'border-accent bg-accent/5' : 'border-ligne'}`}>
				<input
					ref={choix}
					type="file"
					accept="video/*,.mov,.mp4,.m4v"
					multiple
					className="hidden"
					onChange={(e) => {
						ajouter(e.target.files);
						e.target.value = '';
					}}
				/>
				<div className="flex flex-col items-center gap-3 text-center sm:flex-row sm:text-left">
					<button className="bouton-principal w-full shrink-0 whitespace-nowrap sm:w-auto" onClick={() => choix.current?.click()}>
						<Envoyer /> Ajouter des rushes
					</button>
					<p className="text-sm text-doux">
						Depuis Photos ou Fichiers (ou glisse-les ici sur ordinateur). Si iOS propose « Options » en haut du sélecteur, choisis
						« Actuel » pour garder la qualité d’origine. Garde l’app ouverte pendant l’envoi.
					</p>
				</div>
			</section>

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
			{rushes.length === 0 && envois.length === 0 && projet && (
				<div className="flex flex-col items-center gap-2 py-16 text-center text-doux">
					<Film className="size-12" />
					<p>Aucun rush pour l’instant.</p>
				</div>
			)}
			<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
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

			<p className="mt-8 text-center text-xs text-doux">
				Chaque rush est converti en 1080p (couleurs HDR corrigées), puis l’original est effacé du serveur.
			</p>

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
				<p className="mb-5 text-doux">Tous ses rushes et fichiers seront effacés définitivement.</p>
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
			<div className={`h-full rounded-full transition-[width] duration-500 ${couleur}`} style={{ width: `${Math.round(valeur * 100)}%` }} />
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
						<span className="absolute inset-0 grid place-items-center opacity-0 transition hover:opacity-100">
							<span className="grid size-12 place-items-center rounded-full bg-black/60">
								<Lecture className="size-6" />
							</span>
						</span>
						{m && <span className="absolute right-2 bottom-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-semibold">{duree(m.duree)}</span>}
						{m?.hdr && <span className="absolute top-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold tracking-wide">HDR</span>}
					</>
				)}
			</button>
			<div className="space-y-2 p-3">
				<p className="truncate text-sm font-medium" title={r.nom_fichier}>
					{r.nom_fichier}
				</p>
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
						{m.largeur}×{m.hauteur} · {Math.round(m.fps)} i/s · {taille(r.taille)}
					</p>
				)}
			</div>
		</div>
	);
}
