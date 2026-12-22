// Panneaux : bibliothèque de rushes, versions, IA (chat), traduction, export.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { appel, estPhotoRush, type Rush } from '../../api';
import { ajouterSuperposition, insererRush, remplacerRush } from '../../editeur/actions';
import { modifier, nid, selectionner, useEditeur } from '../../editeur/etat';
import { garderEcranAllume } from '../../ecran';
import { duree as fDuree, dateHeure, taille } from '../../format';
import { originaux, relierOriginal } from '../../local/file';
import { retrouverOriginaux } from '../../local/poignees';
import { associer, type SegmentDemande } from '../../local/segments';
import { abonnerPleineQualite, envoyerPleineQualite, etatsPleineQualite, pleineQualiteFaite } from '../../local/pleineQualite';
import { navigateurGereExport, utiliseHDR } from '../../local/exportLocal';
import { EXPORT_SERVEUR_MAX, MESSAGE_STOCKAGE, total } from '../../local/stockage';
import { exporterLocalAuto } from '../../local/exportLocalAuto';
import { DEBIT } from '../../local/exportTypes';
import { dureeMontage } from '../../montage/plan';
import type { Montage } from '../../montage/schema';
import { versSrt } from '../../montage/srt';
import { LANGUES } from './FormulaireBrief';
import type { Contexte } from './Panneaux';
import { Interrupteur, Puces, Titre } from './ui';

// ------------------------------------------------------------------ Bibliothèque des rushes

export function PanneauBibliotheque({ ctx }: { ctx: Contexte }) {
	const sel = useEditeur((e) => e.selection);
	const clipSel = sel?.type === 'clip' ? ctx.montage.clips.find((c) => c.id === sel.id) : undefined;
	const prets = Object.values(ctx.rushes).filter((r) => r.statut === 'pret' && r.metadonnees);
	const utilises = new Set(ctx.montage.clips.map((c) => c.rush_id));
	if (!prets.length) return <p className="text-sm text-doux">Aucune vidéo prête dans ce projet.</p>;
	return (
		<div className="space-y-3">
			<p className="text-sm text-doux">
				{clipSel ? 'Touche une vidéo pour remplacer le plan sélectionné, ou l’ajouter.' : 'Touche une vidéo pour l’ajouter après le plan sous la tête de lecture.'}
			</p>
			<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
				{prets.map((r) => {
					const info = { id: r.id, duree: r.metadonnees!.duree };
					return (
						<div key={r.id} className="overflow-hidden rounded-xl bg-surface-2">
							<div className="relative aspect-video bg-black">
								{r.miniature && <img src={r.miniature} alt="" className="size-full object-cover" loading="lazy" />}
								<span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[10px]">{fDuree(info.duree)}</span>
								{utilises.has(r.id) && <span className="absolute top-1 left-1 rounded bg-accent px-1 text-[10px] font-semibold">Utilisée</span>}
							</div>
							<div className="flex flex-col gap-1 p-2">
								<p className="truncate text-xs">{r.nom_fichier}</p>
								{clipSel && (
									<button className="rounded-lg bg-accent px-2 py-1.5 text-xs font-semibold" onClick={() => { modifier((m) => remplacerRush(m, clipSel.id, info), { plans: true }); ctx.message('Plan remplacé.'); }}>
										Remplacer le plan
									</button>
								)}
								<button className="rounded-lg bg-ligne px-2 py-1.5 text-xs font-semibold" onClick={() => { modifier((m) => insererRush(m, info, ctx.temps, () => nid('c')), { plans: true }); ctx.message('Plan ajouté.'); }}>
									Ajouter ici
								</button>
								<button className="rounded-lg bg-ligne px-2 py-1.5 text-xs" onClick={() => { modifier((m) => ajouterSuperposition(m, info, ctx.temps, () => nid('s'))); ctx.message('Ajouté par-dessus la vidéo (piste bleue).'); }}>
									Par-dessus la vidéo
								</button>
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
}

// ------------------------------------------------------------------ Versions

export interface VersionResume {
	id: string;
	numero: number;
	source: string;
	resume: string | null;
	cree_le: string;
}

const NOMS_SOURCES: Record<string, string> = { ia: 'Montage IA', auto: 'Montage automatique', manuel: 'Copie', chat: 'Modifié par l’IA', restauration: 'Restauration', traduction: 'Traduction' };

export function PanneauVersions({ versions, courante, onOuvrir, onRestaurer, onNouveau }: { versions: VersionResume[]; courante: string | null; onOuvrir: (id: string) => void; onRestaurer: (id: string) => void; onNouveau: () => void }) {
	return (
		<div className="space-y-3">
			<button className="bouton-principal w-full" onClick={onNouveau}>
				Nouveau montage par l’IA (brief)
			</button>
			<p className="text-sm text-doux">Chaque génération crée une version. Tes retouches sont enregistrées dans la version ouverte.</p>
			<div className="space-y-2">
				{versions.map((v) => (
					<div key={v.id} className={`rounded-xl p-3 ${v.id === courante ? 'bg-accent/15 ring-1 ring-accent' : 'bg-surface-2'}`}>
						<div className="flex items-center justify-between gap-2">
							<p className="font-semibold">
								Version {v.numero} · <span className="font-normal text-doux">{NOMS_SOURCES[v.source] ?? v.source}</span>
							</p>
							<span className="text-xs text-doux">{dateHeure(v.cree_le)}</span>
						</div>
						{v.resume && <p className="mt-1 line-clamp-2 text-sm text-doux">{v.resume}</p>}
						{v.id !== courante && (
							<div className="mt-2 flex gap-2">
								<button className="rounded-lg bg-ligne px-3 py-1.5 text-sm" onClick={() => onOuvrir(v.id)}>
									Ouvrir
								</button>
								<button className="rounded-lg bg-ligne px-3 py-1.5 text-sm" onClick={() => onRestaurer(v.id)}>
									Repartir de cette version
								</button>
							</div>
						)}
					</div>
				))}
			</div>
		</div>
	);
}

// ------------------------------------------------------------------ IA : modifier en parlant

const SUGGESTIONS = [
	'Raccourcis l’intro',
	'Musique plus énergique',
	'Fais-en une version 30 s pour TikTok',
	'Enlève les passages un peu flous',
	'Ajoute un titre de lieu à chaque nouvel endroit',
	'Termine sur le plus beau plan'
];

export function PanneauIA({ onEnvoyer, attente, dernier, onAnnulerDernier }: { onEnvoyer: (texte: string) => void; attente: boolean; dernier: { resume: string | null; source: string } | null; onAnnulerDernier: () => void }) {
	const [texte, setTexte] = useState('');
	return (
		<div className="space-y-3">
			{dernier && dernier.source === 'chat' && (
				<div className="rounded-xl bg-surface-2 p-3 text-sm">
					<p className="font-semibold">Dernière modification de l’IA</p>
					<p className="mt-1 text-doux">{dernier.resume}</p>
					<button className="mt-2 rounded-lg bg-ligne px-3 py-1.5" onClick={onAnnulerDernier}>
						Annuler cette modification
					</button>
				</div>
			)}
			<textarea className="champ min-h-24 py-3" placeholder="Ex. : enlève le passage au resto et mets une musique plus calme" value={texte} maxLength={2000} onChange={(e) => setTexte(e.target.value)} />
			<div className="flex flex-wrap gap-2">
				{SUGGESTIONS.map((s) => (
					<button key={s} className="rounded-full bg-surface-2 px-3 py-1.5 text-sm hover:bg-ligne" onClick={() => setTexte(s)}>
						{s}
					</button>
				))}
			</div>
			<button className="bouton-principal w-full" disabled={!texte.trim() || attente} onClick={() => onEnvoyer(texte.trim())}>
				{attente ? 'Envoi…' : 'Demander à l’IA'}
			</button>
			<p className="text-xs text-doux">L’IA crée une nouvelle version : tu peux toujours revenir en arrière. Compte 1 à 3 minutes.</p>
		</div>
	);
}

// ------------------------------------------------------------------ Traduction

export function PanneauTraduire({ montage, onTraduire, attente, onVoir }: { montage: Montage; onTraduire: (langues: string[]) => void; attente: boolean; onVoir: (langue: string) => void }) {
	const existantes = Object.keys(montage.sous_titres.pistes);
	const [choix, setChoix] = useState<string[]>([]);
	const aucun = !(montage.sous_titres.pistes[montage.sous_titres.langue_origine]?.length) && !montage.textes.length;
	// Langue actuellement montrée dans l'aperçu (si les sous-titres sont affichés).
	const vue = montage.sous_titres.actif ? montage.sous_titres.langue : null;
	return (
		<div className="space-y-3">
			<p className="text-sm text-doux">Traduit tes sous-titres {LANGUES[montage.sous_titres.langue_origine] ?? montage.sous_titres.langue_origine} (le texte que tu vois, avec tes corrections) et les textes à l’écran — pas l’audio.</p>
			<p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-doux">Corrige d’abord tes sous-titres, puis traduis : la traduction suit ton texte. Si tu les corriges encore après, relance « Traduire » pour mettre à jour.</p>
			{existantes.length > 1 && (
				<div className="space-y-1">
					<p className="text-sm font-semibold">Voir dans l’aperçu :</p>
					<div className="flex flex-wrap gap-2">
						{existantes.map((l) => (
							<button key={l} className={`min-h-10 rounded-full px-4 text-sm ${vue === l ? 'bg-accent' : 'bg-surface-2'}`} onClick={() => onVoir(l)}>
								{LANGUES[l] ?? l}
								{l === montage.sous_titres.langue_origine ? ' (original)' : ''}
							</button>
						))}
					</div>
					<p className="text-xs text-doux">Touche une langue pour l’afficher tout de suite sur la vidéo.</p>
				</div>
			)}
			<p className="pt-1 text-sm font-semibold">Ajouter une traduction :</p>
			<div className="flex flex-wrap gap-2">
				{Object.entries(LANGUES)
					.filter(([k]) => k !== montage.sous_titres.langue_origine)
					.map(([k, v]) => (
						<button key={k} className={`min-h-10 rounded-full px-4 text-sm ${choix.includes(k) ? 'bg-accent' : 'bg-surface-2'}`} onClick={() => setChoix((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]))}>
							{v}
							{existantes.includes(k) ? ' ✓' : ''}
						</button>
					))}
			</div>
			{aucun && <p className="text-sm text-alerte">Rien à traduire : ce montage n’a ni sous-titres ni textes.</p>}
			<button className="bouton-principal w-full" disabled={!choix.length || attente || aucun} onClick={() => onTraduire(choix)}>
				{attente ? 'Envoi…' : 'Traduire'}
			</button>
			<p className="text-xs text-doux">À l’export, tu choisis la langue (une vidéo par langue).</p>
		</div>
	);
}

// ------------------------------------------------------------------ Export

interface ExportInfo {
	id: string;
	statut: 'segments' | 'attente' | 'rendu' | 'fini' | 'erreur';
	etape: string | null;
	progression: number;
	message: string | null;
	qualite: string;
	fps: number;
	langue: string | null;
	taille: number | null;
	url: string | null;
	cree_le: string;
}

const MESSAGE_LOURD = 'Ce film est trop lourd pour être fabriqué sur le serveur. Exporte-le depuis un ordinateur avec Chrome ou Edge, en laissant l’app ouverte.';

export function PanneauExport({ projetId, montageId, montage, rushes, audios, onSauver, onRetirerRushes }: { projetId: string; montageId: string; montage: Montage; rushes: Record<string, Rush>; audios: Record<string, string>; onSauver: () => Promise<void>; onRetirerRushes: () => void }) {
	const [qualite, setQualite] = useState<'720p' | '1080p' | '4k'>('4k');
	const envois = useSyncExternalStore(abonnerPleineQualite, etatsPleineQualite);
	const utilisesIds = [...new Set([...montage.clips, ...montage.superpositions].map((c) => c.rush_id))];
	const locaux = utilisesIds.map((id) => rushes[id]).filter((r) => r && r.source === 'local');
	const prets = locaux.filter((r) => pleineQualiteFaite(r)).length;
	const enEnvoi = locaux.map((r) => envois[r.id]).filter((e) => e && e.etat !== 'fini' && e.etat !== 'erreur');
	const progresEnvoi = enEnvoi.length ? enEnvoi.reduce((t, e) => t + e!.progres, 0) / enEnvoi.length : 0;
	const [fps, setFps] = useState(String(montage.fps));
	const [langue, setLangue] = useState(montage.sous_titres.langue);
	const [debruitage, setDebruitage] = useState(false);
	const [exports, setExports] = useState<ExportInfo[]>([]);
	const [etape, setEtape] = useState<string | null>(null);
	const [progres, setProgres] = useState(0);
	const [erreur, setErreur] = useState<string | null>(null);
	// Détail technique du dernier échec d'export (pour que Nicolas puisse me le montrer d'une capture).
	const [detailExport, setDetailExport] = useState<string | null>(null);
	const [manquants, setManquants] = useState<{ besoins: SegmentDemande[]; exportId: string } | null>(null);
	const [local] = useState(() => navigateurGereExport());
	const [finiLocal, setFiniLocal] = useState<string | null>(null);
	const choixLocal = useRef<HTMLInputElement>(null);
	const [manqueLocal, setManqueLocal] = useState<{ rush_id: string; nom_fichier: string; taille: number }[] | null>(null);
	const choix = useRef<HTMLInputElement>(null);
	const langues = Object.keys(montage.sous_titres.pistes);
	const avecLocales = montage.clips.some((c) => rushes[c.rush_id]?.source === 'local');

	const charger = async () => {
		try {
			setExports((await appel<{ exports: ExportInfo[] }>(`/projets/${projetId}/exports`)).exports);
		} catch {
			/* rien */
		}
	};
	useEffect(() => {
		void charger();
	}, [projetId]);
	// Dès l'ouverture, on retrouve en silence les vidéos d'origine dans le dossier retenu (sans
	// demander « Autoriser » : on attend un clic pour ça). Si ça marche, plus aucun re-choix à l'export.
	useEffect(() => {
		const liste = [...new Set([...montage.clips, ...montage.superpositions].map((c) => c.rush_id))].map((id) => rushes[id]).filter(Boolean) as Rush[];
		if (liste.some((r) => r.source === 'local' && !originaux.has(r.id))) void retrouverOriginaux(projetId, liste, false).catch(() => 0);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [projetId]);
	const enCours = exports.some((e) => e.statut === 'attente' || e.statut === 'rendu');
	useEffect(() => {
		if (!enCours) return;
		const t = setInterval(() => void charger(), 5000);
		return () => clearInterval(t);
	}, [enCours]);
	// Notification quand un export se termine
	const precedents = useRef<Record<string, string>>({});
	useEffect(() => {
		for (const e of exports) {
			const avant = precedents.current[e.id];
			if (avant && avant !== 'fini' && e.statut === 'fini') {
				try {
					if ('Notification' in window && Notification.permission === 'granted') new Notification('RushCut', { body: 'Ta vidéo est prête à être téléchargée.' });
				} catch {
					/* rien */
				}
				navigator.vibrate?.(200);
			}
			precedents.current[e.id] = e.statut;
		}
	}, [exports]);

	/** Les vidéos d'origine utilisées partent en pleine qualité (si ce n'est déjà fait), puis le rendu démarre. */
	async function envoyerPassages(exportId: string, segments: SegmentDemande[], _fichiers: Record<string, File>) {
		const liberer = garderEcranAllume();
		try {
			const aEnvoyer = [...new Set(segments.map((s) => s.rush_id))].map((id) => rushes[id]).filter(Boolean);
			setEtape('Envoi de tes vidéos en pleine qualité');
			const suivi = setInterval(() => {
				const e = etatsPleineQualite();
				const l = aEnvoyer.map((r) => e[r.id]?.progres ?? 0);
				setProgres(l.reduce((a, b) => a + b, 0) / Math.max(1, l.length));
			}, 500);
			try {
				await envoyerPleineQualite(aEnvoyer);
			} finally {
				clearInterval(suivi);
			}
			const e = etatsPleineQualite();
			if (aEnvoyer.some((r) => e[r.id]?.etat !== 'fini' && !r.original_envoye)) throw new Error(aEnvoyer.some((r) => e[r.id]?.message) ? MESSAGE_STOCKAGE : 'L’envoi d’une vidéo a échoué (connexion ?). Réessaie l’export.');
			setEtape('Lancement du rendu');
			await appel(`/exports/${exportId}/lancer`, { method: 'POST' });
			setEtape(null);
			await charger();
		} finally {
			liberer();
		}
	}

	const tropGrosPourServeur = () => total(utilisesIds.map((id) => rushes[id]).filter((r) => r && r.source === 'local' && !r.original_envoye && !estPhotoRush(r)).map((r) => r.taille)) > EXPORT_SERVEUR_MAX;

	async function exporter() {
		setErreur(null);
		try {
			if (tropGrosPourServeur()) throw new Error(MESSAGE_LOURD);
			if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission().catch(() => undefined);
			if (langue !== montage.sous_titres.langue) modifier((m) => ({ ...m, sous_titres: { ...m.sous_titres, langue } }));
			setEtape('Enregistrement du montage');
			await onSauver();
			const r = await appel<{ export: ExportInfo; segments: SegmentDemande[] }>(`/projets/${projetId}/exports`, {
				method: 'POST',
				body: JSON.stringify({ montage_id: montageId, qualite, fps: Number(fps), langue, debruitage })
			});
			if (!r.segments.length) {
				setEtape(null);
				await charger();
				return;
			}
			const fichiers: Record<string, File> = {};
			for (const s of r.segments) if (originaux.has(s.rush_id)) fichiers[s.rush_id] = originaux.get(s.rush_id)!;
			const manque = r.segments.filter((s) => !fichiers[s.rush_id]);
			if (manque.length) {
				setEtape(null);
				setManquants({ besoins: r.segments, exportId: r.export.id });
				return;
			}
			await envoyerPassages(r.export.id, r.segments, fichiers);
		} catch (e) {
			setEtape(null);
			setErreur(e instanceof Error ? e.message : 'L’export n’a pas pu démarrer.');
			setDetailExport(detailDe(e));
		}
	}

	async function fichiersChoisis(liste: FileList | null) {
		if (!liste || !manquants) return;
		const tous = Array.from(liste);
		const trouves = associer(tous, manquants.besoins);
		for (const [id, f] of Object.entries(trouves)) relierOriginal(projetId, id, f);
		const fichiers: Record<string, File> = {};
		for (const s of manquants.besoins) {
			const f = trouves[s.rush_id] ?? originaux.get(s.rush_id);
			if (f) fichiers[s.rush_id] = f;
		}
		const encore = [...new Set(manquants.besoins.filter((s) => !fichiers[s.rush_id]).map((s) => s.nom_fichier))];
		if (encore.length) {
			setErreur(`Il manque encore : ${encore.join(', ')}`);
			return;
		}
		const m = manquants;
		setManquants(null);
		try {
			await envoyerPassages(m.exportId, m.besoins, fichiers);
		} catch (e) {
			setEtape(null);
			setErreur(e instanceof Error ? e.message : 'L’envoi des passages a échoué.');
			setDetailExport(detailDe(e));
		}
	}

	// --- Export LOCAL (sur l'ordinateur, dans le navigateur) : rapide, rien n'est envoyé dans le cloud.
	async function exporterSurPC(): Promise<boolean> {
		const utilises = [...new Set([...montage.clips, ...montage.superpositions].map((c) => c.rush_id))];
		const rushUtiles = utilises.map((id) => rushes[id]).filter(Boolean) as Rush[];
		// On retrouve d'abord les vidéos toutes seules dans le dossier retenu à l'import (le clic
		// « Exporter » autorise la demande « Autoriser » du navigateur au besoin). Plus de re-choix.
		if (rushUtiles.some((r) => r.source === 'local' && !originaux.has(r.id))) {
			await retrouverOriginaux(projetId, rushUtiles, true).catch(() => 0);
		}
		const manquent = rushUtiles
			.filter((r) => r.source === 'local' && !originaux.has(r.id))
			.map((r) => ({ rush_id: r.id, nom_fichier: r.nom_fichier, taille: r.taille }));
		if (manquent.length) {
			setManqueLocal(manquent);
			return true; // on attend que Nicolas choisisse les vidéos d'origine
		}
		setErreur(null);
		setFiniLocal(null);
		// La langue choisie ici doit être celle de CETTE vidéo (l'éditeur, lui, se met à jour après coup).
		const aExporter: Montage = { ...montage, sous_titres: { ...montage.sous_titres, langue } };
		if (langue !== montage.sous_titres.langue) modifier((m) => ({ ...m, sous_titres: { ...m.sous_titres, langue } }));
		setEtape('Préparation de l’export');
		await onSauver();
		const acces = {
			fichierRush: (id: string) => originaux.get(id) ?? null,
			urlAudio: (id: string) => audios[id] ?? null,
			urlImage: (id: string) => audios[id] ?? null,
			estPhoto: (id: string) => (rushes[id] ? estPhotoRush(rushes[id]) : false)
		};
		// Vidéo HDR (iPhone 4K HDR) : l'export local délaverait/brûlerait les couleurs → on passe par le
		// serveur, qui convertit proprement le HDR en SDR. On prévient, puis le bouton enchaîne sur le cloud.
		// Les photos ne sont pas concernées (image fixe, pas de HDR vidéo).
		const idsLocaux = rushUtiles.filter((r) => r.source === 'local' && !estPhotoRush(r)).map((r) => r.id);
		const tropGros = tropGrosPourServeur();
		let note = '';
		if (await utiliseHDR(acces, idsLocaux).catch(() => false)) {
			if (tropGros) note = ' Tes vidéos sont en HDR et trop lourdes pour le serveur : les couleurs peuvent être un peu plus pâles que l’original.';
			else {
			setEtape(null);
			setFiniLocal('Vidéo HDR : je l’exporte via le serveur pour garder les bonnes couleurs (un peu plus long).');
			return false; // false = à faire via le cloud
			}
		}
		if (debruitage && tropGros) note += ' Le bruit de fond n’a pas été réduit : ce film est trop lourd pour le serveur.';
		else if (debruitage) {
			setEtape(null);
			setFiniLocal('Le bruit de fond se réduit sur le serveur : ta vidéo y est fabriquée (un peu plus long).');
			return false;
		}
		const nomFichier = `${(montage.titre || 'montage').replace(/[^\p{L}0-9 _-]/gu, '').trim() || 'montage'}.mp4`;
		// Écriture directe sur le disque quand le navigateur le permet (gros vlogs), sinon téléchargement.
		// Nicolas choisit l'emplacement (si son navigateur sait) ; le reste se fait en arrière-plan.
		let handle: FileSystemFileHandle | undefined;
		const saveApi = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
		if (saveApi) {
			try {
				handle = await saveApi({ suggestedName: nomFichier, types: [{ description: 'Vidéo MP4', accept: { 'video/mp4': ['.mp4'] } }] });
			} catch (e) {
				if ((e as Error).name === 'AbortError') {
					// Nicolas a fermé la fenêtre « Où enregistrer ? » : on s'arrête proprement, avec un mot.
					setEtape(null);
					setProgres(0);
					setFiniLocal('Export annulé (tu as fermé la fenêtre d’enregistrement). Reclique « Exporter » quand tu veux.');
					return true;
				}
			}
		}
		// On garde l'écran allumé le temps de la fabrication : sinon le téléphone/iPad se verrouille,
		// met l'app en pause et l'export s'interrompt (« il charge puis ça disparaît »).
		const libererEcran = garderEcranAllume();
		try {
			const blob = await exporterLocalAuto(aExporter, acces, { qualite, fps: Number(fps), handle, onProgress: (p, et) => { setProgres(p); setEtape(et === 'fini' ? 'Finalisation' : `Fabrication de la vidéo (${Math.round(p * 100)} %)`); } });
			if (handle && !blob) {
				setFiniLocal(`Vidéo enregistrée sur ton ordinateur. ✓${note}`);
			} else if (blob) {
				const a = document.createElement('a');
				a.href = URL.createObjectURL(blob);
				a.download = nomFichier;
				a.click();
				setTimeout(() => URL.revokeObjectURL(a.href), 60000);
				setFiniLocal(`Vidéo téléchargée. ✓${note}`);
			}
		} finally {
			libererEcran();
		}
		setEtape(null);
		setProgres(0);
		return true;
	}

	async function fichiersLocalChoisis(liste: FileList | null) {
		if (!liste || !manqueLocal) return;
		const trouves = associer(Array.from(liste), manqueLocal);
		for (const [id, f] of Object.entries(trouves)) relierOriginal(projetId, id, f);
		const encore = manqueLocal.filter((s) => !originaux.has(s.rush_id));
		if (encore.length) {
			setErreur(`Il manque encore : ${[...new Set(encore.map((s) => s.nom_fichier))].join(', ')}`);
			return;
		}
		setManqueLocal(null);
		try {
			if (!(await exporterSurPC())) await exporter(); // false = HDR → cloud
		} catch (e) {
			setEtape(null);
			setErreur(messageExport(e));
			setDetailExport(detailDe(e));
		}
	}

	function messageExport(e: unknown): string {
		const msg = e instanceof Error ? e.message : '';
		return msg && msg.length < 140 ? msg : 'L’export a échoué. Réessaie.';
	}

	// Détail technique court (nom + message de l'erreur) à afficher sous le message simple, pour le diagnostic.
	function detailDe(e: unknown): string {
		if (e instanceof Error) return `${e.name}: ${e.message}`.slice(0, 300);
		return String(e).slice(0, 300);
	}

	/** Bouton principal : on fabrique sur l'ordinateur si possible, sinon (ou en cas d'échec) via le cloud. */
	async function exporterMaintenant() {
		setErreur(null);
		setDetailExport(null);
		if (local) {
			try {
				if (await exporterSurPC()) return; // true = fait sur l'ordinateur (ou attente des vidéos)
				// false = vidéo HDR : on enchaîne sur le cloud (couleurs correctes)
			} catch (e) {
				// L'export sur l'ordinateur a échoué : on garde le détail et on tente le cloud.
				setEtape(null);
				setProgres(0);
				setErreur(tropGrosPourServeur() ? `${messageExport(e)} Relance l’export en laissant l’app ouverte : ce film est trop lourd pour le serveur.` : `${messageExport(e)} J’essaie maintenant via le serveur (un peu plus long).`);
				setDetailExport(detailDe(e));
				if (tropGrosPourServeur()) return;
			}
		}
		await exporter();
	}

	const telechargerSrt = () => {
		const lignes = montage.sous_titres.pistes[langue] ?? [];
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([versSrt(lignes)], { type: 'application/x-subrip' }));
		a.download = `${montage.titre || 'sous-titres'}-${langue}.srt`;
		a.click();
	};

	const nomsManquants = manquants ? [...new Set(manquants.besoins.filter((s) => !originaux.has(s.rush_id)).map((s) => s.nom_fichier))] : [];

	const preregler = (p: string) => {
		const r: Record<string, { q: '720p' | '1080p' | '4k'; f: string; format: Montage['format'] }> = {
			youtube: { q: '1080p', f: '30', format: '16:9' },
			youtube4k: { q: '4k', f: '30', format: '16:9' },
			reel: { q: '1080p', f: '30', format: '9:16' },
			linkedin: { q: '1080p', f: '30', format: montage.format === '16:9' ? '1:1' : montage.format }
		};
		const x = r[p];
		setQualite(x.q);
		setFps(x.f);
		if (x.format !== montage.format) {
			modifier((m) => ({ ...m, format: x.format }));
		}
	};

	return (
		<div className="space-y-4">
			<div>
				<Titre>Préréglage</Titre>
				<Puces
					valeurs={['youtube', 'youtube4k', 'reel', 'linkedin'] as const}
					valeur={null}
					noms={{ youtube: 'YouTube 1080p', youtube4k: 'YouTube 4K', reel: 'Reel / TikTok / Shorts', linkedin: 'LinkedIn' }}
					onChange={preregler}
				/>
			</div>
			<div>
				<Titre>Qualité</Titre>
				<Puces valeurs={['720p', '1080p', '4k'] as const} valeur={qualite} noms={{ '720p': '720p', '1080p': '1080p', '4k': '4K (qualité maximale)' }} onChange={setQualite} />
			</div>
			{langues.length > 1 && (
				<div>
					<Titre>Langue des sous-titres et textes</Titre>
					<Puces valeurs={langues} valeur={langue} noms={LANGUES} onChange={setLangue} />
				</div>
			)}
			<Interrupteur libelle="Sous-titres incrustés dans la vidéo" valeur={montage.sous_titres.actif} onChange={(actif) => modifier((m) => ({ ...m, sous_titres: { ...m.sous_titres, actif } }))} />
			{!local && avecLocales && (
				<div className="rounded-2xl bg-surface-2 p-3 text-sm">
					<p className="font-semibold">
						Vidéos en pleine qualité : {prets}/{locaux.length} prête{prets > 1 ? 's' : ''} {prets === locaux.length ? '✓' : ''}
					</p>
					{enEnvoi.length > 0 ? (
						<>
							<div className="mt-2 h-2 overflow-hidden rounded-full bg-surface">
								<div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.max(3, progresEnvoi * 100)}%` }} />
							</div>
							<p className="mt-1 text-doux">Envoi en arrière-plan de tes vidéos d’origine, sans perte de qualité. Garde l’app ouverte : l’export sera ensuite rapide.</p>
						</>
					) : prets < locaux.length ? (
						<p className="mt-1 text-doux">À l’export, l’app te demandera de choisir les vidéos d’origine qui manquent, puis les enverra telles quelles.</p>
					) : (
						<p className="mt-1 text-doux">Tout est prêt : l’export se fait directement sur la machine de rendu.</p>
					)}
				</div>
			)}
			{manqueLocal ? (
				<div className="space-y-2 rounded-2xl bg-alerte/10 p-4">
					<p className="font-semibold">Choisis tes vidéos d’origine (pour la pleine qualité) :</p>
					<ul className="list-inside list-disc text-sm">
						{[...new Set(manqueLocal.map((m) => m.nom_fichier))].map((n) => (
							<li key={n}>{n}</li>
						))}
					</ul>
					<p className="text-sm text-doux">Elles restent sur ton ordinateur, rien n’est envoyé. Tu peux toutes les sélectionner d’un coup.</p>
					<input ref={choixLocal} type="file" accept="video/*,.mov,.mp4,.m4v,image/*,.jpg,.jpeg,.png,.webp,.heic,.heif" multiple className="hidden" onChange={(e) => void fichiersLocalChoisis(e.target.files)} />
					<button className="bouton-principal w-full" onClick={() => choixLocal.current?.click()}>
						Choisir les vidéos
					</button>
				</div>
			) : manquants ? (
				<div className="space-y-2 rounded-2xl bg-alerte/10 p-4">
					<p className="font-semibold">Choisis à nouveau ces vidéos d’origine :</p>
					<ul className="list-inside list-disc text-sm">
						{nomsManquants.map((n) => (
							<li key={n}>{n}</li>
						))}
					</ul>
					<p className="text-sm text-doux">Depuis la carte SD (Fichiers) ou Photos. Tu peux toutes les sélectionner d’un coup : l’app reconnaît les bonnes.</p>
					<input ref={choix} type="file" accept="video/*,.mov,.mp4,.m4v" multiple className="hidden" onChange={(e) => void fichiersChoisis(e.target.files)} />
					<button className="bouton-principal w-full" onClick={() => choix.current?.click()}>
						Choisir les vidéos
					</button>
				</div>
			) : (
				<>
					<button className="bouton-principal w-full" disabled={Boolean(etape) || enCours} onClick={() => void exporterMaintenant()}>
						{etape ? 'Export en cours…' : enCours ? 'Rendu en cours…' : local ? 'Exporter la vidéo' : 'Exporter en MP4'}
					</button>
					{local && !etape && <p className="mt-1 text-center text-xs text-doux">Fabriqué sur ton appareil, rien n’est envoyé. {fDuree(dureeMontage(montage))} de film, environ {taille(((DEBIT[qualite] + 192_000) * dureeMontage(montage)) / 8)}.</p>}
				</>
			)}
			{finiLocal && <p className="rounded-xl bg-accent/10 p-3 text-sm font-semibold">{finiLocal}</p>}
			{etape && (
				<div className="space-y-1">
					<p className="text-sm">{etape}…</p>
					<div className="h-2 overflow-hidden rounded-full bg-surface-2">
						<div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round(progres * 100)}%` }} />
					</div>
					{local && <p className="text-xs text-doux">L’écran reste allumé. Laisse l’app ouverte (ne change pas d’application) le temps de la fabrication.</p>}
				</div>
			)}
			{erreur && <p className="rounded-xl bg-erreur/10 p-3 text-sm text-erreur">{erreur}</p>}
			{detailExport && (
				<p className="select-all break-words rounded-xl bg-surface-2 p-2 text-xs text-doux">
					Détail technique (à me montrer si ça recommence) : {detailExport}
				</p>
			)}

			<details className="rounded-2xl bg-surface-2 p-3">
				<summary className="cursor-pointer text-sm font-semibold text-doux">Plus d’options (bruit de fond, images par seconde, fichier de sous-titres)</summary>
				<div className="mt-3 space-y-4">
					<Interrupteur libelle="Réduire le bruit de fond et le vent (fabriqué sur le serveur, plus long)" valeur={debruitage} onChange={setDebruitage} />
					<div>
						<Titre>Images par seconde</Titre>
						<Puces valeurs={['24', '25', '30', '60'] as const} valeur={fps as '30'} onChange={setFps} />
					</div>
					{(montage.sous_titres.pistes[langue]?.length ?? 0) > 0 && (
						<button className="bouton-secondaire w-full" onClick={telechargerSrt}>
							Télécharger les sous-titres (.srt)
						</button>
					)}
				</div>
			</details>

			{exports.length > 0 && (
				<div className="space-y-2">
					<Titre>Mes exports</Titre>
					{exports.map((e) => (
						<div key={e.id} className="rounded-xl bg-surface-2 p-3 text-sm">
							<div className="flex items-center justify-between gap-2">
								<span className="font-semibold">
									{e.qualite} · {e.fps} i/s{e.langue ? ` · ${LANGUES[e.langue] ?? e.langue}` : ''}
								</span>
								<span className="text-xs text-doux">{dateHeure(e.cree_le)}</span>
							</div>
							{e.statut === 'fini' && e.url ? (
								<>
									<a href={e.url} className="bouton-principal mt-2 flex w-full" download>
										Télécharger ({e.taille ? taille(e.taille) : 'MP4'})
									</a>
									<p className="mt-1 text-xs text-doux">Sur iPhone/iPad : ouvre la vidéo, touche Partager puis « Enregistrer la vidéo » pour la mettre dans Photos.</p>
								</>
							) : e.statut === 'erreur' ? (
								<p className="mt-1 text-erreur">{e.message ?? 'Échec de l’export.'}</p>
							) : e.statut === 'segments' ? (
								<p className="mt-1 text-doux">En attente des passages de ton appareil.</p>
							) : (
								<div className="mt-2 space-y-1">
									<p className="text-doux">{e.statut === 'attente' ? 'La machine démarre…' : `${e.etape ?? 'Rendu'} — ${Math.round(e.progression * 100)} %`}</p>
									<div className="h-1.5 overflow-hidden rounded-full bg-ligne">
										<div className="h-full bg-accent transition-[width]" style={{ width: `${Math.max(3, e.progression * 100)}%` }} />
									</div>
								</div>
							)}
						</div>
					))}
					{exports.some((e) => e.statut === 'fini') && (
						<button className="bouton w-full bg-erreur/15 text-erreur" onClick={onRetirerRushes}>
							J’ai ma vidéo : retirer les rushes du projet
						</button>
					)}
				</div>
			)}
		</div>
	);
}
