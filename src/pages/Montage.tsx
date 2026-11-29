// Page « Montage » d'un projet : brief → génération par l'IA → éditeur façon CapCut → export.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, appel, type Projet, type Rush } from '../api';
import Apercu, { type ApercuRef } from '../composants/montage/Apercu';
import FormulaireBrief from '../composants/montage/FormulaireBrief';
import { PanneauAudio, PanneauEffets, PanneauFiltres, PanneauFormat, PanneauMontage, PanneauSousTitres, PanneauTexte, PanneauTransitions, type Contexte, type MusiqueBiblio } from '../composants/montage/Panneaux';
import { PanneauBibliotheque, PanneauExport, PanneauIA, PanneauTraduire, PanneauVersions, type VersionResume } from '../composants/montage/Panneaux2';
import Progression, { type Generation } from '../composants/montage/Progression';
import Timeline from '../composants/montage/Timeline';
import { Ic } from '../composants/montage/ui';
import { Retour } from '../composants/Icones';
import { annuler, definirAnalyses, fermer, modifier, ouvrir, retablir, sauvegarderMaintenant, selectionner, useEditeur } from '../editeur/etat';
import { supprimerClip } from '../editeur/actions';
import { AnalyseRush } from '../montage/analyse';
import type { Brief } from '../montage/brief';
import { couperA } from '../montage/plan';
import type { Media } from '../montage/rendu/Composition';
import { Montage as SchemaMontage, type Montage } from '../montage/schema';
import { aller } from '../navigation';
import { abonnerPreparations, associerOriginaux, lienOriginal, listePreparations, originaux } from '../local/file';
import { useSyncExternalStore } from 'react';

interface Reponse {
	versions: VersionResume[];
	courant: (VersionResume & { montage: Montage; brief: Partial<Brief> | null; alternatives: { id: string; nom: string }[] }) | null;
	brief: Partial<Brief> | null;
	generation: Generation | null;
}

const ONGLETS: { cle: string; nom: string; icone: keyof typeof Ic }[] = [
	{ cle: 'montage', nom: 'Montage', icone: 'montage' },
	{ cle: 'audio', nom: 'Audio', icone: 'musique' },
	{ cle: 'texte', nom: 'Texte', icone: 'texte' },
	{ cle: 'sous_titres', nom: 'Sous-titres', icone: 'sousTitres' },
	{ cle: 'effets', nom: 'Effets', icone: 'effets' },
	{ cle: 'filtres', nom: 'Filtres', icone: 'filtre' },
	{ cle: 'transitions', nom: 'Transitions', icone: 'transition' },
	{ cle: 'format', nom: 'Format', icone: 'format' },
	{ cle: 'traduire', nom: 'Traduire', icone: 'traduire' },
	{ cle: 'ia', nom: 'IA', icone: 'ia' },
	{ cle: 'exporter', nom: 'Exporter', icone: 'exporter' },
	{ cle: 'plus', nom: 'Plus', icone: 'plusOptions' }
];

const TITRES: Record<string, string> = {
	montage: 'Montage',
	audio: 'Audio et musique',
	texte: 'Texte',
	sous_titres: 'Sous-titres',
	effets: 'Effets',
	filtres: 'Filtres et couleurs',
	transitions: 'Transitions',
	format: 'Format',
	traduire: 'Traduire',
	ia: 'Modifier en parlant à l’IA',
	exporter: 'Exporter',
	plus: 'Versions',
	bibliotheque: 'Mes vidéos',
	superposition: 'Superposition'
};

export default function PageMontage({ id }: { id: string }) {
	const [projet, setProjet] = useState<Projet | null>(null);
	const [rushes, setRushes] = useState<Rush[]>([]);
	const [donnees, setDonnees] = useState<Reponse | null>(null);
	const [musiques, setMusiques] = useState<MusiqueBiblio[]>([]);
	const [erreur, setErreur] = useState<string | null>(null);
	const [ecranBrief, setEcranBrief] = useState(false);
	const [attente, setAttente] = useState(false);
	const [generation, setGeneration] = useState<Generation | null>(null);
	const [panneau, setPanneau] = useState<string | null>('montage');
	const [temps, setTemps] = useState(0);
	const [lecture, setLecture] = useState(false);
	const [toast, setToast] = useState<string | null>(null);
	const [resumeVisible, setResumeVisible] = useState(true);
	const apercu = useRef<ApercuRef>(null);

	const montage = useEditeur((e) => e.montage);
	const montageId = useEditeur((e) => e.montageId);
	const sauvegarde = useEditeur((e) => e.sauvegarde);
	const peutAnnuler = useEditeur((e) => e.passe.length > 0);
	const peutRetablir = useEditeur((e) => e.futur.length > 0);
	const selection = useEditeur((e) => e.selection);

	const message = useCallback((m: string) => {
		setToast(m);
		setTimeout(() => setToast((t) => (t === m ? null : t)), 3000);
	}, []);

	const charger = useCallback(
		async (ouvrirId?: string) => {
			try {
				const [p, m, mu] = await Promise.all([api.projet(id), appel<Reponse>(`/projets/${id}/montages`), appel<{ musiques: MusiqueBiblio[] }>('/musiques')]);
				setProjet(p.projet);
				setRushes(p.rushes);
				setDonnees(m);
				setMusiques(mu.musiques);
				const g = m.generation;
				const recent = g && Date.now() - Date.parse(g.maj_le) < 45 * 60 * 1000;
				setGeneration(g && recent && (g.statut === 'attente' || g.statut === 'en_cours') ? g : null);
				const cible = ouvrirId ?? m.courant?.id;
				if (cible && cible !== m.courant?.id) {
					const v = await appel<VersionResume & { montage: Montage }>(`/montages/${cible}`);
					ouvrir(v.id, SchemaMontage.parse(v.montage));
				} else if (m.courant) ouvrir(m.courant.id, SchemaMontage.parse(m.courant.montage));
				setErreur(null);
			} catch (e) {
				setErreur((e as Error).message);
			}
		},
		[id]
	);

	useEffect(() => {
		void charger();
		return () => fermer();
	}, [charger]);

	// Analyses des rushes (pour refaire parole et sous-titres après une retouche)
	useEffect(() => {
		const avec = rushes.filter((r) => r.analyse);
		if (!avec.length) return;
		let annule = false;
		Promise.all(
			avec.map(async (r) => {
				try {
					const rep = await fetch(r.analyse!);
					return [r.id, AnalyseRush.parse(await rep.json())] as const;
				} catch {
					return null;
				}
			})
		).then((l) => !annule && definirAnalyses(Object.fromEntries(l.filter(Boolean) as [string, AnalyseRush][])));
		return () => {
			annule = true;
		};
	}, [rushes]);

	// Suivi d'une génération en cours
	useEffect(() => {
		if (!generation) return;
		const t = setInterval(async () => {
			try {
				const { generation: g } = await appel<{ generation: Generation & { montage_id?: string } }>(`/generations/${generation.id}`);
				if (g.statut === 'fini') {
					setGeneration(null);
					setResumeVisible(true);
					await charger(g.montage_id);
					message(g.type === 'traduction' ? 'Traduction ajoutée.' : g.type === 'chat' ? 'Modification faite (nouvelle version).' : 'Ton montage est prêt !');
				} else if (g.statut === 'erreur') {
					setGeneration(null);
					setErreur(g.message ?? 'Le travail de l’IA a échoué.');
				} else setGeneration(g);
			} catch {
				/* réseau : on réessaie */
			}
		}, 3000);
		return () => clearInterval(t);
	}, [generation, charger, message]);

	async function lancer(corps: Record<string, unknown>) {
		setAttente(true);
		setErreur(null);
		try {
			await sauvegarderMaintenant();
			const { generation: g } = await appel<{ generation: Generation }>(`/projets/${id}/generations`, { method: 'POST', body: JSON.stringify({ ...corps, montage_id: montageId }) });
			if (g.statut === 'erreur') setErreur(g.message ?? 'Lancement impossible.');
			else {
				setGeneration(g);
				setEcranBrief(false);
			}
		} catch (e) {
			setErreur((e as Error).message);
		} finally {
			setAttente(false);
		}
	}

	async function restaurer(versionId: string) {
		try {
			const v = await appel<{ montage: Montage }>(`/montages/${versionId}`);
			const { id: nouveau } = await appel<{ id: string }>(`/projets/${id}/montages`, { method: 'POST', body: JSON.stringify({ montage: v.montage, source: 'restauration', resume: 'Version restaurée' }) });
			await charger(nouveau);
			message('Version restaurée.');
		} catch (e) {
			setErreur((e as Error).message);
		}
	}

	async function retirerRushes() {
		if (!confirm('Retirer toutes les vidéos de ce projet ? Le montage et les exports sont gardés, mais tu ne pourras plus le modifier ni le réexporter.')) return;
		try {
			await appel(`/projets/${id}/rushes`, { method: 'DELETE' });
			message('Rushes retirés du projet.');
			await charger();
		} catch (e) {
			setErreur((e as Error).message);
		}
	}

	// Raccourcis clavier (ordinateur)
	useEffect(() => {
		const touche = (e: KeyboardEvent) => {
			const cible = e.target as HTMLElement;
			if (cible.tagName === 'INPUT' || cible.tagName === 'TEXTAREA') return;
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
				e.preventDefault();
				if (e.shiftKey) retablir();
				else annuler();
			} else if (e.key === 's' && montage) {
				const r = couperA(montage.clips, apercu.current?.temps() ?? temps, () => `c${Date.now().toString(36)}`);
				if (r) modifier((m) => ({ ...m, clips: r }), { plans: true });
			} else if ((e.key === 'Delete' || e.key === 'Backspace') && selection?.type === 'clip') {
				modifier((m) => supprimerClip(m, selection.id), { plans: true });
				selectionner(null);
			}
		};
		window.addEventListener('keydown', touche);
		return () => window.removeEventListener('keydown', touche);
	}, [montage, selection, temps]);

	// Le bon panneau s'ouvre quand on touche un bloc
	useEffect(() => {
		if (!selection) return;
		const p = { clip: null, texte: 'texte', musique: 'audio', sous_titre: 'sous_titres', superposition: 'superposition' }[selection.type];
		if (selection.type === 'clip') {
			if (!['montage', 'effets', 'filtres', 'transitions', 'bibliotheque'].includes(panneau ?? '')) setPanneau('montage');
		} else if (p) setPanneau(p);
	}, [selection]);

	const parId = useMemo(() => Object.fromEntries(rushes.map((r) => [r.id, r])), [rushes]);
	// Aperçu : la vidéo d'origine si elle est sur cet appareil (rien à attendre), sinon l'aperçu web.
	const versionOriginaux = useSyncExternalStore(abonnerPreparations, listePreparations);
	const medias = useMemo(() => {
		const m: Record<string, Media> = {};
		for (const r of rushes) {
			const url = lienOriginal(r.id) ?? r.proxy ?? null;
			if (url) m[r.id] = { url };
		}
		return m;
	}, [rushes, versionOriginaux]);
	const absents = montage ? [...new Set(montage.clips.map((c) => c.rush_id))].filter((id) => !medias[id]).map((id) => parId[id]).filter(Boolean) : [];
	const choixOriginaux = useRef<HTMLInputElement>(null);
	const audios = useMemo(() => Object.fromEntries(musiques.map((m) => [m.id, m.url])), [musiques]);
	const nomsMusiques = useMemo(() => Object.fromEntries(musiques.map((m) => [m.id, m.nom])), [musiques]);
	const prets = rushes.filter((r) => r.statut === 'pret');

	const surTemps = useCallback((t: number) => setTemps(t), []);
	useEffect(() => {
		const t = setInterval(() => setLecture(apercu.current?.enLecture() ?? false), 300);
		return () => clearInterval(t);
	}, []);

	// ------------------------------------------------------------ écrans
	const entete = (titre: string, droite?: React.ReactNode) => (
		<header className="flex items-center gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
			<button
				className="bouton-icone size-11 shrink-0"
				aria-label="Retour au projet"
				onClick={async () => {
					await sauvegarderMaintenant();
					aller(`/projet/${id}`);
				}}
			>
				<Retour />
			</button>
			<h1 className="min-w-0 flex-1 truncate text-lg font-bold">{titre}</h1>
			{droite}
		</header>
	);

	if (!donnees || !projet)
		return (
			<main className="grid min-h-dvh place-items-center text-doux">
				{erreur ? (
					<div className="space-y-3 px-6 text-center">
						<p className="text-erreur">{erreur}</p>
						<button className="bouton-secondaire" onClick={() => aller(`/projet/${id}`)}>Retour au projet</button>
					</div>
				) : (
					'Chargement…'
				)}
			</main>
		);

	if (generation && (!montage || generation.type === 'montage'))
		return (
			<main className="min-h-dvh">
				{entete(projet.nom)}
				<div className="px-4">
					<Progression g={generation} onFermer={montage ? () => setGeneration(null) : undefined} />
				</div>
			</main>
		);

	if (!montage || ecranBrief)
		return (
			<main className="mx-auto min-h-dvh max-w-2xl">
				{entete(montage ? 'Nouveau montage' : 'Créer le montage')}
				<div className="space-y-4 px-4 pb-8">
					{erreur && <p className="rounded-2xl bg-erreur/10 px-4 py-3 text-erreur">{erreur}</p>}
					{prets.length === 0 ? (
						<div className="space-y-3 py-10 text-center">
							<p className="text-doux">Ajoute d’abord des vidéos dans le projet, et attends qu’elles soient prêtes.</p>
							<button className="bouton-principal" onClick={() => aller(`/projet/${id}`)}>Ajouter des vidéos</button>
						</div>
					) : (
						<FormulaireBrief
							initial={donnees.brief}
							titreProjet={projet.nom}
							nbMusiques={musiques.length}
							attente={attente}
							onAnnuler={montage ? () => setEcranBrief(false) : undefined}
							onGenerer={(brief) => void lancer({ type: 'montage', brief })}
						/>
					)}
				</div>
			</main>
		);

	const ctx: Contexte = {
		montage,
		temps,
		rushes: parId,
		musiques,
		alternatives: donnees.courant?.id === montageId ? (donnees.courant?.alternatives ?? []) : [],
		ouvrir: setPanneau,
		aller: (t) => apercu.current?.aller(t),
		message
	};
	const versionCourante = donnees.versions.find((v) => v.id === montageId);
	const superpositionSel = selection?.type === 'superposition' ? montage.superpositions.find((s) => s.id === selection.id) : undefined;

	return (
		<main className="flex h-dvh flex-col overflow-hidden">
			{entete(
				montage.titre || projet.nom,
				<div className="flex shrink-0 items-center gap-1">
					<span className="hidden text-xs text-doux sm:inline">{sauvegarde === 'ok' ? 'Enregistré' : sauvegarde === 'erreur' ? 'Hors ligne…' : 'Enregistrement…'}</span>
					<button className="bouton-icone size-11" disabled={!peutAnnuler} onClick={annuler} aria-label="Annuler" title="Annuler">
						<svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></svg>
					</button>
					<button className="bouton-icone size-11" disabled={!peutRetablir} onClick={retablir} aria-label="Rétablir" title="Rétablir">
						<svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m15 14 5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></svg>
					</button>
					<button className="bouton-principal min-h-11 px-4" onClick={() => setPanneau('exporter')}>
						Exporter
					</button>
				</div>
			)}

			{erreur && (
				<button className="mx-3 mb-2 rounded-xl bg-erreur/10 px-3 py-2 text-left text-sm text-erreur" onClick={() => setErreur(null)}>
					{erreur}
				</button>
			)}
			{generation && (
				<div className="mx-3 mb-2 flex items-center gap-3 rounded-xl bg-accent/15 px-3 py-2 text-sm">
					<span className="size-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
					<span className="min-w-0 flex-1 truncate">{generation.type === 'chat' ? 'L’IA modifie le montage' : 'Traduction'} — {generation.etape ?? 'démarrage'}…</span>
				</div>
			)}
			{resumeVisible && versionCourante?.resume && !generation && (
				<button className="mx-3 mb-2 rounded-xl bg-surface px-3 py-2 text-left text-sm" onClick={() => setResumeVisible(false)}>
					<span className="font-semibold">Version {versionCourante.numero} · </span>
					<span className="text-doux">{versionCourante.resume}</span>
					<span className="ml-1 text-xs text-doux underline">masquer</span>
				</button>
			)}

			<div className="shrink-0 px-3">
				<Apercu ref={apercu} montage={montage} medias={medias} audios={audios} onTemps={surTemps} hauteurMax={panneau ? '34dvh' : '50dvh'} />
			</div>

			<div className="mt-2 shrink-0 border-t border-ligne pt-1">
				<Timeline
					montage={montage}
					rushes={parId}
					nomsMusiques={nomsMusiques}
					temps={temps}
					enLecture={lecture}
					onScrub={(t) => {
						apercu.current?.aller(t);
						setTemps(t);
					}}
				/>
			</div>

			{panneau && (
				<section className="min-h-0 flex-1 overflow-y-auto border-t border-ligne bg-surface px-4 pt-3 pb-4">
					<div className="mb-3 flex items-center justify-between">
						<h2 className="font-semibold">{TITRES[panneau] ?? ''}</h2>
						<button className="text-sm text-doux underline" onClick={() => { setPanneau(null); selectionner(null); }}>
							Fermer
						</button>
					</div>
					{panneau === 'montage' && <PanneauMontage ctx={ctx} />}
					{panneau === 'audio' && <PanneauAudio ctx={ctx} />}
					{panneau === 'texte' && <PanneauTexte ctx={ctx} />}
					{panneau === 'sous_titres' && <PanneauSousTitres ctx={ctx} />}
					{panneau === 'effets' && <PanneauEffets ctx={ctx} />}
					{panneau === 'filtres' && <PanneauFiltres ctx={ctx} />}
					{panneau === 'transitions' && <PanneauTransitions ctx={ctx} />}
					{panneau === 'format' && <PanneauFormat ctx={ctx} />}
					{panneau === 'bibliotheque' && <PanneauBibliotheque ctx={ctx} />}
					{panneau === 'superposition' &&
						(superpositionSel ? (
							<div className="space-y-3">
								<p className="text-sm text-doux">Ce plan s’affiche par-dessus la vidéo principale (le son principal continue). Glisse-le dans la timeline pour le déplacer.</p>
								<label className="block space-y-1">
									<span className="text-sm text-doux">Volume de son propre son : {Math.round(superpositionSel.volume * 100)} %</span>
									<input type="range" min={0} max={1.5} step={0.05} value={superpositionSel.volume} className="w-full accent-[var(--color-accent)]" onChange={(e) => modifier((m) => ({ ...m, superpositions: m.superpositions.map((s) => (s.id === superpositionSel.id ? { ...s, volume: Number(e.target.value) } : s)) }), { fusion: `sv-${superpositionSel.id}` })} />
								</label>
								<button className="bouton w-full bg-erreur/15 text-erreur" onClick={() => { modifier((m) => ({ ...m, superpositions: m.superpositions.filter((s) => s.id !== superpositionSel.id) })); selectionner(null); }}>
									Supprimer la superposition
								</button>
							</div>
						) : (
							<p className="text-sm text-doux">Touche une superposition (piste bleue).</p>
						))}
					{panneau === 'traduire' && <PanneauTraduire montage={montage} attente={attente || Boolean(generation)} onTraduire={(langues) => void lancer({ type: 'traduction', langues })} />}
					{panneau === 'ia' && (
						<PanneauIA
							attente={attente || Boolean(generation)}
							dernier={versionCourante ? { resume: versionCourante.resume, source: versionCourante.source } : null}
							onAnnulerDernier={() => {
								const i = donnees.versions.findIndex((v) => v.id === montageId);
								const precedente = donnees.versions[i + 1];
								if (precedente) void restaurer(precedente.id);
							}}
							onEnvoyer={(texte) => void lancer({ type: 'chat', demande: texte })}
						/>
					)}
					{panneau === 'exporter' && montageId && <PanneauExport projetId={id} montageId={montageId} montage={montage} rushes={parId} onSauver={sauvegarderMaintenant} onRetirerRushes={() => void retirerRushes()} />}
					{panneau === 'plus' && (
						<PanneauVersions
							versions={donnees.versions}
							courante={montageId}
							onOuvrir={(v) => void sauvegarderMaintenant().then(() => charger(v))}
							onRestaurer={(v) => void restaurer(v)}
							onNouveau={() => setEcranBrief(true)}
						/>
					)}
				</section>
			)}

			<nav className="shrink-0 border-t border-ligne bg-fond pb-[env(safe-area-inset-bottom)]">
				<div className="flex overflow-x-auto px-1 [scrollbar-width:none]">
					{ONGLETS.map((o) => (
						<button
							key={o.cle}
							className={`flex min-w-[4.5rem] flex-col items-center gap-0.5 px-2 py-2 text-[11px] font-medium ${panneau === o.cle ? 'text-accent' : 'text-texte'}`}
							onClick={() => setPanneau(panneau === o.cle ? null : o.cle)}
						>
							{Ic[o.icone]}
							{o.nom}
						</button>
					))}
				</div>
			</nav>

			{toast && <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 mx-auto w-fit max-w-[90%] rounded-full bg-texte px-4 py-2 text-sm font-medium text-fond shadow-lg">{toast}</div>}
		</main>
	);
}
