// Page « Montage » d'un projet : brief → génération par l'IA → éditeur façon CapCut → export.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, appel, estPhotoRush, type Projet, type Rush } from '../api';
import Apercu, { type ApercuRef } from '../composants/montage/Apercu';
import FormulaireBrief, { LANGUES } from '../composants/montage/FormulaireBrief';
import { PanneauAudio, PanneauCadrage, PanneauEffets, PanneauFiltres, PanneauFormat, PanneauMontage, PanneauSousTitres, PanneauTexte, PanneauTransitions, PanneauVoix, type Contexte, type MusiqueBiblio } from '../composants/montage/Panneaux';
import BarreOutils from '../composants/montage/BarreOutils';
import { PanneauBibliotheque, PanneauExport, PanneauIA, PanneauTraduire, PanneauVersions, type VersionResume } from '../composants/montage/Panneaux2';
import Progression, { type Generation } from '../composants/montage/Progression';
import Timeline from '../composants/montage/Timeline';
import { Retour } from '../composants/Icones';
import { annuler, definirAnalyses, fermer, modifier, ouvrir, retablir, sauvegarderMaintenant, selectionner, useEditeur } from '../editeur/etat';
import { supprimerClip } from '../editeur/actions';
import { AnalyseRush } from '../montage/analyse';
import type { Brief } from '../montage/brief';
import { couperA } from '../montage/plan';
import type { Media } from '../montage/rendu/Composition';
import { Montage as SchemaMontage, type Montage } from '../montage/schema';
import { aller } from '../navigation';
import { abonnerPreparations, associerOriginaux, lienOriginal, listePreparations, restaurerOriginaux } from '../local/file';
import { envoyerPleineQualite } from '../local/pleineQualite';
import { ENVOI_AUTO_MAX, total } from '../local/stockage';

interface Reponse {
	versions: VersionResume[];
	courant: (VersionResume & { montage: Montage; brief: Partial<Brief> | null; alternatives: { id: string; nom: string }[] }) | null;
	brief: Partial<Brief> | null;
	generation: Generation | null;
}

/** iPad tenu à l'horizontale ou ordinateur : réglages en colonne à gauche de l'aperçu. */
function usePaysage(): boolean {
	const requete = '(orientation: landscape) and (min-width: 900px) and (min-height: 560px)';
	const [v, setV] = useState(() => typeof window !== 'undefined' && window.matchMedia(requete).matches);
	useEffect(() => {
		const mq = window.matchMedia(requete);
		const f = () => setV(mq.matches);
		mq.addEventListener('change', f);
		return () => mq.removeEventListener('change', f);
	}, []);
	return v;
}


const TITRES: Record<string, string> = {
	montage: 'Réglages du plan',
	cadrage: 'Cadrage',
	voix: 'Voix off',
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
	const [images, setImages] = useState<{ id: string; url: string }[]>([]);
	const [erreur, setErreur] = useState<string | null>(null);
	const [ecranBrief, setEcranBrief] = useState(false);
	const [attente, setAttente] = useState(false);
	const [generation, setGeneration] = useState<Generation | null>(null);
	const [panneau, setPanneau] = useState<string | null>(null);
	const [sons, setSons] = useState<{ id: string; nom: string; duree: number | null; url: string }[]>([]);
	const paysage = usePaysage();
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
				await restaurerOriginaux(id, p.rushes); // les vidéos gardées dans l'app, avant d'afficher quoi que ce soit
				setProjet(p.projet);
				setRushes(p.rushes);
				setDonnees(m);
				setMusiques(mu.musiques);
				appel<{ images: { id: string; url: string }[] }>('/images')
					.then((x) => setImages(x.images))
					.catch(() => undefined);
				const g = m.generation;
				const recent = g && Date.now() - Date.parse(g.maj_le) < 90 * 60 * 1000;
				setGeneration(g && recent && g.type !== 'analyse' && (g.statut === 'attente' || g.statut === 'en_cours') ? g : null);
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

	const chargerSons = useCallback(async () => {
		try {
			setSons((await appel<{ sons: typeof sons }>(`/projets/${id}/sons`)).sons);
		} catch {
			/* rien */
		}
	}, [id]);

	useEffect(() => {
		void charger();
		void chargerSons();
		return () => fermer();
	}, [charger, chargerSons]);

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
		// Comme CapCut : toucher un bloc change la barre d'outils ; le panneau ne s'ouvre que pour le texte.
		if (selection.type === 'clip') {
			if (panneau && !['montage', 'cadrage', 'effets', 'filtres', 'transitions', 'bibliotheque'].includes(panneau)) setPanneau(null);
		} else if (selection.type === 'texte') setPanneau('texte');
		else if (panneau) setPanneau({ musique: 'audio', sous_titre: 'sous_titres', superposition: 'superposition', son: 'voix' }[selection.type] ?? null);
	}, [selection]);

	const parId = useMemo(() => Object.fromEntries(rushes.map((r) => [r.id, r])), [rushes]);
	// Aperçu : la vidéo d'origine si elle est sur cet appareil (rien à attendre), sinon l'aperçu web.
	const versionOriginaux = useSyncExternalStore(abonnerPreparations, listePreparations);
	const medias = useMemo(() => {
		const m: Record<string, Media> = {};
		for (const r of rushes) {
			const photo = estPhotoRush(r);
			// Photo : l'image d'origine sur l'appareil (pleine qualité), sinon la version réduite envoyée.
			const url = lienOriginal(r.id) ?? (photo ? r.miniature : r.proxy) ?? null;
			if (url) m[r.id] = { url, photo, largeur: r.metadonnees?.largeur, hauteur: r.metadonnees?.hauteur };
		}
		return m;
	}, [rushes, versionOriginaux]);
	const absents = montage ? [...new Set(montage.clips.map((c) => c.rush_id))].filter((id) => !medias[id]).map((id) => parId[id]).filter(Boolean) : [];
	// Export rapide : dès qu'un montage est là, les vidéos d'origine utilisées partent en arrière-plan,
	// en pleine qualité (sans recompression), pendant que tu regardes et retouches.
	const utilises = montage ? [...new Set([...montage.clips, ...montage.superpositions].map((c) => c.rush_id))].sort().join(',') : '';
	useEffect(() => {
		if (!utilises) return;
		// Seulement pour les petites vidéos : un vlog en 4K remplirait le stockage gratuit pour rien, puisqu'il
		// se fabrique sur l'appareil.
		const liste = utilises.split(',').map((id) => parId[id]).filter(Boolean);
		if (total(liste.map((r) => r.taille)) <= ENVOI_AUTO_MAX) void envoyerPleineQualite(liste);
	}, [utilises, parId, versionOriginaux]);
	const choixOriginaux = useRef<HTMLInputElement>(null);
	const audios = useMemo(() => Object.fromEntries([...musiques.map((m) => [m.id, m.url]), ...sons.map((v) => [v.id, v.url]), ...images.map((i) => [i.id, i.url])]), [musiques, sons, images]);
	const nomsMusiques = useMemo(() => Object.fromEntries(musiques.map((m) => [m.id, m.nom])), [musiques]);
	const prets = rushes.filter((r) => r.statut === 'pret');

	const surTemps = useCallback((t: number) => setTemps(t), []);
	useEffect(() => {
		const t = setInterval(() => setLecture(apercu.current?.enLecture() ?? false), 300);
		return () => clearInterval(t);
	}, []);

	// ------------------------------------------------------------ écrans
	const entete = (titre: string, droite?: React.ReactNode) => (
		<header className="haut-sur flex items-center gap-2 px-3 pb-2">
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
							dureeRushes={prets.reduce((t, r) => t + (r.metadonnees?.duree ?? 0), 0)}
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
		lire: () => apercu.current?.lire(),
		pause: () => apercu.current?.pause(),
		message,
		projetId: id,
		sons,
		rechargerSons: chargerSons
	};
	const versionCourante = donnees.versions.find((v) => v.id === montageId);
	const superpositionSel = selection?.type === 'superposition' ? montage.superpositions.find((s) => s.id === selection.id) : undefined;

	const photoSel = Boolean(superpositionSel && parId[superpositionSel.rush_id] && estPhotoRush(parId[superpositionSel.rush_id]));

	// Contenu du panneau ouvert (affiché en feuille sur téléphone / iPad vertical, en colonne sur iPad horizontal).
	const contenuPanneau = panneau && (
		<>
			{panneau === 'montage' && <PanneauMontage ctx={ctx} />}
			{panneau === 'cadrage' && <PanneauCadrage ctx={ctx} />}
			{panneau === 'voix' && <PanneauVoix ctx={ctx} />}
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
						<p className="text-sm text-doux">Ce plan s’affiche par-dessus la vidéo principale (la voix continue). Glisse-le dans la timeline pour le déplacer.</p>
						<div className="flex gap-2">
							{(['carte', 'plein'] as const).map((style) => (
								<button key={style} className={`min-h-11 flex-1 rounded-xl px-3 text-sm font-semibold ${superpositionSel.style === style ? 'bg-accent text-white' : 'bg-surface-2'}`} onClick={() => modifier((m) => ({ ...m, superpositions: m.superpositions.map((s) => (s.id === superpositionSel.id ? { ...s, style } : s)) }))}>
									{style === 'carte' ? 'En petit (carte)' : 'Tout l’écran'}
								</button>
							))}
						</div>
						{photoSel ? (
							<label className="block space-y-1">
								<span className="text-sm text-doux">Durée à l’écran : {(superpositionSel.sortie - superpositionSel.entree).toFixed(1)} s</span>
								<input type="range" min={1} max={20} step={0.5} value={superpositionSel.sortie - superpositionSel.entree} className="w-full accent-[var(--color-accent)]" onChange={(e) => modifier((m) => ({ ...m, superpositions: m.superpositions.map((s) => (s.id === superpositionSel.id ? { ...s, sortie: s.entree + Number(e.target.value) } : s)) }), { fusion: `sd-${superpositionSel.id}` })} />
							</label>
						) : (
						<label className="block space-y-1">
							<span className="text-sm text-doux">Volume de son propre son : {Math.round(superpositionSel.volume * 100)} %</span>
							<input type="range" min={0} max={1.5} step={0.05} value={superpositionSel.volume} className="w-full accent-[var(--color-accent)]" onChange={(e) => modifier((m) => ({ ...m, superpositions: m.superpositions.map((s) => (s.id === superpositionSel.id ? { ...s, volume: Number(e.target.value) } : s)) }), { fusion: `sv-${superpositionSel.id}` })} />
						</label>
						)}
					</div>
				) : (
					<p className="text-sm text-doux">Touche une superposition (piste bleue).</p>
				))}
			{panneau === 'traduire' && (
				<PanneauTraduire
					montage={montage}
					attente={attente || Boolean(generation)}
					onTraduire={(langues) => void lancer({ type: 'traduction', langues })}
					onVoir={(l) => {
						modifier((m) => ({ ...m, sous_titres: { ...m.sous_titres, langue: l, actif: true } }));
						message(`Aperçu des sous-titres en ${LANGUES[l] ?? l}.`);
					}}
				/>
			)}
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
			{panneau === 'exporter' && montageId && <PanneauExport projetId={id} montageId={montageId} montage={montage} rushes={parId} audios={audios} onSauver={sauvegarderMaintenant} onRetirerRushes={() => void retirerRushes()} />}
			{panneau === 'plus' && (
				<PanneauVersions
					versions={donnees.versions}
					courante={montageId}
					onOuvrir={(v) => void sauvegarderMaintenant().then(() => charger(v))}
					onRestaurer={(v) => void restaurer(v)}
					onNouveau={() => setEcranBrief(true)}
				/>
			)}
		</>
	);
	const fermerPanneau = () => setPanneau(null);
	const enTete = (
		<div className="mb-3 flex items-center justify-between gap-3">
			<h2 className="text-base font-semibold">{TITRES[panneau ?? ''] ?? ''}</h2>
			<button className="grid size-9 place-items-center rounded-full bg-surface-2 text-accent" onClick={fermerPanneau} aria-label="Terminer">
				<svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5 9-10" /></svg>
			</button>
		</div>
	);

	return (
		<main className="relative flex h-dvh flex-col overflow-hidden bg-fond">
			{/* Barre du haut */}
			<header className="haut-sur cotes-sur flex shrink-0 items-center gap-1.5 pb-1.5">
				<button
					className="grid size-10 shrink-0 place-items-center rounded-full text-texte hover:bg-surface-2"
					aria-label="Retour au projet"
					onClick={async () => {
						await sauvegarderMaintenant();
						aller(`/projet/${id}`);
					}}
				>
					<Retour />
				</button>
				<div className="min-w-0 flex-1">
					<p className="truncate text-sm font-semibold">{montage.titre || projet.nom}</p>
					<p className="text-[11px] text-doux">{sauvegarde === 'ok' ? 'Enregistré' : sauvegarde === 'erreur' ? 'Hors ligne — réessai…' : 'Enregistrement…'} · v{versionCourante?.numero ?? '?'}</p>
				</div>
				<button className="grid size-10 place-items-center rounded-full disabled:opacity-30 hover:bg-surface-2" disabled={!peutAnnuler} onClick={annuler} aria-label="Annuler" title="Annuler">
					<svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></svg>
				</button>
				<button className="grid size-10 place-items-center rounded-full disabled:opacity-30 hover:bg-surface-2" disabled={!peutRetablir} onClick={retablir} aria-label="Rétablir" title="Rétablir">
					<svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m15 14 5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></svg>
				</button>
				<button className="ml-1 min-h-9 rounded-full bg-accent px-4 text-sm font-semibold text-white active:scale-95" onClick={() => { selectionner(null); setPanneau('exporter'); }}>
					Exporter
				</button>
			</header>

			{/* Bandeaux d'information (une ligne chacun) */}
			<div className="cotes-sur shrink-0 space-y-1.5 empty:hidden">
				{erreur && (
					<button className="w-full truncate rounded-xl bg-erreur/10 px-3 py-2 text-left text-sm text-erreur" onClick={() => setErreur(null)}>
						{erreur}
					</button>
				)}
				{generation && (
					<div className="flex items-center gap-2 rounded-xl bg-accent/15 px-3 py-2 text-sm">
						<span className="size-4 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" />
						<span className="min-w-0 flex-1 truncate">{generation.type === 'chat' ? 'L’IA modifie le montage' : 'Traduction'} — {generation.etape ?? 'démarrage'}…</span>
					</div>
				)}
				{absents.length > 0 && (
					<>
						<input ref={choixOriginaux} type="file" accept="video/*,.mov,.mp4,.m4v,image/*,.jpg,.jpeg,.png,.webp,.heic,.heif" multiple className="hidden" onChange={(e) => { const n = associerOriginaux(id, Array.from(e.target.files ?? []), rushes); message(n ? `${n} fichier${n > 1 ? 's' : ''} retrouvé${n > 1 ? 's' : ''}.` : 'Aucun fichier de ce projet dans ta sélection.'); e.target.value = ''; }} />
						<button className="w-full truncate rounded-xl bg-alerte/10 px-3 py-2 text-left text-sm text-alerte" onClick={() => choixOriginaux.current?.click()}>
							{absents.length} fichier{absents.length > 1 ? 's' : ''} à retrouver sur cet appareil : touche ici pour le{absents.length > 1 ? 's' : ''} rechoisir
						</button>
					</>
				)}
				{resumeVisible && versionCourante?.resume && !generation && (
					<button className="flex w-full items-center gap-2 rounded-xl bg-surface px-3 py-2 text-left text-sm" onClick={() => setResumeVisible(false)}>
						<span className="min-w-0 flex-1 truncate text-doux">{versionCourante.resume}</span>
						<span className="shrink-0 text-xs text-doux">✕</span>
					</button>
				)}
			</div>

			{/* Aperçu (+ colonne de réglages sur iPad à l'horizontale) */}
			<div className="flex min-h-0 flex-1 gap-3 px-2 pt-2 pb-1">
				{paysage && panneau && (
					<aside className="flex w-[22rem] shrink-0 flex-col overflow-hidden rounded-2xl bg-surface">
						<div className="min-h-0 flex-1 overflow-y-auto p-4">
							{enTete}
							{contenuPanneau}
						</div>
					</aside>
				)}
				{/* L'aperçu reste touchable (lecture, plein écran) même quand un panneau est ouvert par-dessus */}
				<div className="relative z-[25] min-h-0 min-w-0 flex-1">
					<Apercu ref={apercu} montage={montage} medias={medias} audios={audios} onTemps={surTemps} />
				</div>
			</div>

			{/* Timeline */}
			<div className="shrink-0 border-t border-ligne pt-1">
				<Timeline
					montage={montage}
					rushes={parId}
					nomsMusiques={nomsMusiques}
					temps={temps}
					enLecture={lecture}
					onAjouter={setPanneau}
					onScrub={(t) => {
						apercu.current?.aller(t);
						setTemps(t);
					}}
				/>
			</div>

			<BarreOutils montage={montage} selection={selection} temps={temps} panneau={panneau} ouvrir={setPanneau} message={message} estPhoto={(r) => Boolean(parId[r] && estPhotoRush(parId[r]))} />

			{/* Feuille de réglages (téléphone, iPad vertical) : par-dessus la timeline, l'aperçu reste visible */}
			{!paysage && panneau && (
				<>
					<div className="absolute inset-0 z-20" onClick={fermerPanneau} aria-hidden />
					<section className="bas-sur cotes-sur absolute inset-x-0 bottom-0 z-30 flex max-h-[58dvh] flex-col rounded-t-3xl border-t border-ligne bg-surface pt-2 shadow-[0_-12px_40px_rgba(0,0,0,0.6)]">
						<div className="mx-auto mb-2 h-1.5 w-10 shrink-0 rounded-full bg-ligne" />
						<div className="min-h-0 flex-1 overflow-y-auto pb-2">
							{enTete}
							{contenuPanneau}
						</div>
					</section>
				</>
			)}

			{toast && <div className="pointer-events-none fixed inset-x-0 bottom-28 z-50 mx-auto w-fit max-w-[90%] rounded-full bg-texte px-4 py-2 text-sm font-medium text-fond shadow-lg">{toast}</div>}
		</main>
	);
}
