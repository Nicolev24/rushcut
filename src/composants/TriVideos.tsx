// « Tri des vidéos » : ce que l'IA a compris de chaque rush (qui parle, parole ou ambiance,
// prise ratée), et un toucher pour corriger. Le montage suit ce tri.
import { useEffect, useState } from 'react';
import { api, appel, type Rush, estPhotoRush } from '../api';
import type { Generation } from './montage/Progression';

type Type = NonNullable<Rush['tri']>;

const CHOIX: { type: Type; nom: string; icone: string; couleur: string }[] = [
	{ type: 'parole', nom: 'Je parle', icone: '🎤', couleur: 'bg-accent text-white' },
	{ type: 'ambiance', nom: 'Ambiance', icone: '🎵', couleur: 'bg-sky-600 text-white' },
	{ type: 'ratee', nom: 'Ratée', icone: '✕', couleur: 'bg-erreur text-white' },
	{ type: 'exclu', nom: 'Pas utile', icone: '–', couleur: 'bg-surface-2 text-texte' }
];

export const typeDe = (r: Rush): Type | null => r.tri ?? r.fiche?.type ?? null;

export default function TriVideos({ projetId, rushes, onChange }: { projetId: string; rushes: Rush[]; onChange: () => void }) {
	const [gen, setGen] = useState<Generation | null>(null);
	const [erreur, setErreur] = useState<string | null>(null);
	const [local, setLocal] = useState<Record<string, Type | null>>({});
	const prets = rushes.filter((r) => r.statut === 'pret' && !estPhotoRush(r));
	const sansFiche = prets.filter((r) => !r.fiche).length;
	const enCours = gen && (gen.statut === 'attente' || gen.statut === 'en_cours');

	// Suivi du travail d'analyse lancé sur GitHub
	useEffect(() => {
		if (!gen || !enCours) return;
		const t = setInterval(async () => {
			try {
				const { generation } = await appel<{ generation: Generation }>(`/generations/${gen.id}`);
				setGen(generation);
				if (generation.statut === 'fini' || generation.statut === 'erreur') onChange();
			} catch {
				/* on réessaie au prochain tour */
			}
		}, 4000);
		return () => clearInterval(t);
	}, [gen, enCours, onChange]);

	async function analyser() {
		setErreur(null);
		try {
			const { generation } = await appel<{ generation: Generation }>(`/projets/${projetId}/generations`, { method: 'POST', body: JSON.stringify({ type: 'analyse' }) });
			setGen(generation);
		} catch (e) {
			setErreur((e as Error).message);
		}
	}

	async function choisir(r: Rush, t: Type) {
		const ia = r.fiche?.type ?? null;
		// Revenir au choix de l'IA… sauf si elle avait écarté cette prise : alors on la force.
		const nouveau = t === ia && r.fiche?.choisie !== false ? null : t;
		setLocal((l) => ({ ...l, [r.id]: nouveau ?? ia }));
		try {
			await api.trierRush(r.id, nouveau);
			onChange();
		} catch (e) {
			setErreur((e as Error).message);
		}
	}

	if (!prets.length) return null;
	const compte = (t: Type) => prets.filter((r) => (local[r.id] ?? typeDe(r)) === t).length;

	return (
		<section className="mb-6 rounded-3xl bg-surface p-4">
			<div className="flex flex-wrap items-center gap-3">
				<div className="min-w-0 flex-1">
					<h2 className="text-lg font-semibold">Tri des vidéos <span className="text-sm font-normal text-doux">(facultatif)</span></h2>
					<p className="text-sm text-doux">
						{prets.some((r) => r.fiche?.choisie === false) && 'Les prises refaites sont comparées : une seule est gardée par scène (« ✓ »). Touche « Je parle » sur une prise écartée pour la garder à la place. '}
						{sansFiche === prets.length
							? 'Vérifie avant le montage ce que l’IA garde : où tu parles, les plans d’ambiance, les prises ratées. Sinon, elle le fait toute seule au moment du montage.'
							: `🎤 ${compte('parole')} où tu parles · 🎵 ${compte('ambiance')} d’ambiance · ✕ ${compte('ratee') + compte('exclu')} écartée(s). Touche un choix pour corriger.`}
					</p>
				</div>
				{(sansFiche > 0 || enCours) && (
					<button className="bouton-secondaire whitespace-nowrap" onClick={analyser} disabled={!!enCours}>
						{enCours ? 'Analyse en cours…' : sansFiche === prets.length ? 'Analyser et trier' : `Analyser ${sansFiche} nouvelle${sansFiche > 1 ? 's' : ''} vidéo${sansFiche > 1 ? 's' : ''}`}
					</button>
				)}
			</div>
			{enCours && (
				<div className="mt-3">
					<div className="h-2 overflow-hidden rounded-full bg-surface-2">
						<div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.max(4, gen!.progression * 100)}%` }} />
					</div>
					<p className="mt-1 text-xs text-doux">{gen!.etape === 'file' ? 'Démarrage de la machine (environ 1 minute)…' : gen!.etape}</p>
				</div>
			)}
			{gen?.statut === 'fini' && gen.message && <p className="mt-3 rounded-2xl bg-accent/10 px-3 py-2 text-sm">{gen.message}</p>}
			{(erreur || gen?.statut === 'erreur') && <p className="mt-3 rounded-2xl bg-erreur/10 px-3 py-2 text-sm text-erreur">{erreur ?? gen?.message ?? 'L’analyse a échoué. Réessaie.'}</p>}

			{prets.some((r) => r.fiche) && (
				<details className="mt-4" open={prets.length <= 12}>
					<summary className="cursor-pointer text-sm font-semibold text-doux">Voir vidéo par vidéo ({prets.length})</summary>
				<ul className="mt-3 space-y-2">
					{prets.map((r) => {
						const actuel = local[r.id] ?? typeDe(r);
						const corrige = (local[r.id] !== undefined ? local[r.id] !== (r.fiche?.type ?? null) : !!r.tri) && actuel !== r.fiche?.type;
						return (
							<li key={r.id} className="flex gap-3 rounded-2xl bg-surface-2/60 p-2.5">
								<div className="aspect-video w-24 shrink-0 overflow-hidden rounded-xl bg-surface-2 sm:w-32">
									{r.miniature && <img src={r.miniature} alt="" className="size-full object-cover" loading="lazy" />}
								</div>
								<div className="min-w-0 flex-1">
									<p className="truncate text-sm font-medium">{r.nom_fichier}</p>
									{r.fiche && (actuel === 'parole' || actuel === 'ambiance') && (
										<p className={`text-xs font-semibold ${r.fiche.choisie === false && !r.tri ? 'text-erreur' : 'text-emerald-400'}`}>
											{r.fiche.choisie === false && !r.tri ? `✕ Pas gardée${r.fiche.probleme ? ` : ${r.fiche.probleme}` : ''}` : actuel === 'parole' ? '✓ Prise gardée' : '✓ Plan gardé'}
											{r.fiche.scene ? <span className="font-normal text-doux"> · scène {r.fiche.scene}</span> : null}
										</p>
									)}
									{r.fiche ? (
										<p className="line-clamp-2 text-xs text-doux">
											{r.fiche.qui_parle && actuel === 'parole' ? <b className="text-texte">{r.fiche.qui_parle} · </b> : null}
											{r.fiche.raison || r.fiche.resume}
										</p>
									) : (
										<p className="text-xs text-doux">Pas encore analysée.</p>
									)}
									<div className="mt-1.5 flex flex-wrap gap-1">
										{CHOIX.map((c) => (
											<button
												key={c.type}
												className={`min-h-8 rounded-full px-2.5 text-xs font-semibold transition ${actuel === c.type ? c.couleur : 'bg-surface text-doux'}`}
												onClick={() => choisir(r, c.type)}
											>
												{c.icone} {c.nom}
											</button>
										))}
										{corrige && <span className="self-center text-[11px] text-doux">corrigé par toi</span>}
									</div>
								</div>
							</li>
						);
					})}
				</ul>
				</details>
			)}
		</section>
	);
}
