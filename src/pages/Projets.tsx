import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, type Projet } from '../api';
import { seDeconnecter } from '../auth';
import { MODE_DEV } from '../config';
import Dialogue from '../composants/Dialogue';
import { Film, Plus, Sortie } from '../composants/Icones';
import { dateHeure, taille } from '../format';
import { menageProjets } from '../local/coffre';
import { aller } from '../navigation';

export default function Projets() {
	const [projets, setProjets] = useState<Projet[] | null>(null);
	const [erreur, setErreur] = useState<string | null>(null);
	const [creation, setCreation] = useState(false);
	const [nom, setNom] = useState('');
	const [attente, setAttente] = useState(false);

	const charger = useCallback(async () => {
		try {
			const avant = Date.now();
			const { projets: l } = await api.projets();
			setProjets(l);
			void menageProjets(l.map((p) => p.id), avant);
			setErreur(null);
		} catch (e) {
			setErreur((e as Error).message);
		}
	}, []);
	useEffect(() => {
		void charger();
	}, [charger]);

	async function creer(e: FormEvent) {
		e.preventDefault();
		if (!nom.trim()) return;
		setAttente(true);
		try {
			const { projet } = await api.creerProjet(nom);
			aller(`/projet/${projet.id}`);
		} catch (err) {
			setErreur((err as Error).message);
			setAttente(false);
		}
	}

	return (
		<main className="bas-sur mx-auto max-w-5xl px-4 pb-16 sm:px-6">
			<header className="haut-sur flex items-center justify-between gap-3 pb-5">
				<div className="flex items-center gap-3">
					<div className="grid size-11 place-items-center rounded-2xl bg-accent text-white">
						<Film />
					</div>
					<h1 className="text-2xl font-bold whitespace-nowrap">Mes projets</h1>
				</div>
				<div className="flex gap-2">
					<button className="bouton-secondaire min-h-11 min-w-11 px-3 whitespace-nowrap" onClick={() => aller('/musiques')} aria-label="Musiques">
						♪<span className="hidden sm:inline">Musiques</span>
					</button>
					<button className="bouton-secondaire min-h-11 px-3 whitespace-nowrap" onClick={() => aller('/reglages')} aria-label="Réglages">
						<svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
						<span className="hidden sm:inline">Réglages</span>
					</button>
					{!MODE_DEV && (
						<button className="bouton-icone" onClick={() => seDeconnecter()} aria-label="Se déconnecter" title="Se déconnecter">
							<Sortie />
						</button>
					)}
				</div>
			</header>

			{erreur && <p className="mb-4 rounded-2xl bg-erreur/10 px-4 py-3 text-erreur">{erreur}</p>}

			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
				<button
					onClick={() => {
						setNom('');
						setCreation(true);
					}}
					className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-ligne text-doux transition hover:border-accent hover:text-texte active:scale-[0.98]"
				>
					<span className="grid size-14 place-items-center rounded-full bg-surface-2">
						<Plus className="size-7" />
					</span>
					<span className="text-lg font-semibold">Nouveau projet</span>
				</button>

				{projets === null && !erreur && <div className="grid min-h-48 place-items-center rounded-3xl bg-surface text-doux">Chargement…</div>}

				{projets?.map((p) => (
					<button
						key={p.id}
						onClick={() => aller(`/projet/${p.id}`)}
						className="group overflow-hidden rounded-3xl bg-surface text-left transition active:scale-[0.98]"
					>
						<div className="aspect-video bg-surface-2">
							{p.couverture ? (
								<img src={p.couverture} alt="" className="size-full object-cover transition group-hover:scale-[1.03]" loading="lazy" />
							) : (
								<div className="grid size-full place-items-center text-doux">
									<Film className="size-10" />
								</div>
							)}
						</div>
						<div className="p-4">
							<p className="truncate text-lg font-semibold">{p.nom}</p>
							<p className="text-sm text-doux">
								{p.nb_rushes ? `${p.nb_rushes} rush${p.nb_rushes > 1 ? 'es' : ''} · ${taille(p.taille_totale ?? 0)}` : 'Aucun rush'} · {dateHeure(p.maj_le)}
							</p>
						</div>
					</button>
				))}
			</div>

			<Dialogue ouvert={creation} titre="Nouveau projet" onFermer={() => setCreation(false)}>
				<form onSubmit={creer} className="space-y-4">
					<input
						className="champ"
						autoFocus
						placeholder="Ex. : Japon – Kyoto, octobre"
						value={nom}
						maxLength={120}
						onChange={(e) => setNom(e.target.value)}
					/>
					<div className="flex gap-3">
						<button type="button" className="bouton-secondaire flex-1" onClick={() => setCreation(false)}>
							Annuler
						</button>
						<button className="bouton-principal flex-1" disabled={!nom.trim() || attente}>
							Créer
						</button>
					</div>
				</form>
			</Dialogue>
		</main>
	);
}
