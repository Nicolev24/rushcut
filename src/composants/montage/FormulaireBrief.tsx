// Le brief : ce que Nicolas veut, avec des modèles prêts à l'emploi et des réglages simples.
import { useEffect, useState } from 'react';
import { appel } from '../../api';
import { AMBIANCES, Brief, MODELES, RYTHMES, appliquerModele, type ModeleBrief } from '../../montage/brief';
import { FORMATS, LOOKS, type Format } from '../../montage/schema';
import { NOMS_LOOKS } from '../../montage/rendu/looks';

const NOMS_RYTHMES: Record<string, string> = { calme: 'Calme', equilibre: 'Équilibré', dynamique: 'Dynamique' };
const NOMS_AMBIANCES: Record<string, string> = { douce: 'Douce', joyeuse: 'Joyeuse', epique: 'Épique', emouvante: 'Émouvante', energique: 'Énergique', pro: 'Pro', chill: 'Chill' };
const NOMS_FORMATS: Record<Format, string> = { '16:9': '16:9 YouTube', '9:16': '9:16 Reel / TikTok', '1:1': '1:1 Carré', '4:5': '4:5 Instagram' };
export const LANGUES: Record<string, string> = { fr: 'Français', en: 'Anglais', nl: 'Néerlandais', es: 'Espagnol', de: 'Allemand', it: 'Italien' };

function Puces<T extends string>({ valeurs, valeur, noms, onChange }: { valeurs: readonly T[]; valeur: T; noms: Record<string, string>; onChange: (v: T) => void }) {
	return (
		<div className="flex flex-wrap gap-2">
			{valeurs.map((v) => (
				<button
					key={v}
					type="button"
					onClick={() => onChange(v)}
					className={`min-h-10 rounded-full px-4 text-sm font-medium transition ${v === valeur ? 'bg-accent text-white' : 'bg-surface-2 text-texte hover:bg-ligne'}`}
				>
					{noms[v] ?? v}
				</button>
			))}
		</div>
	);
}

function dureeTexte(s: number) {
	if (s < 60) return `${s} s`;
	const m = Math.floor(s / 60);
	if (m >= 60) return m % 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m / 60} h`;
	const r = s % 60;
	return r ? `${m} min ${String(r).padStart(2, '0')}` : `${m} min`;
}

const PAS_DUREE = [10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300, 420, 600, 900, 1200, 1800, 2700, 3600, 5400];

export default function FormulaireBrief({
	initial,
	titreProjet,
	nbMusiques,
	dureeRushes = 0,
	onGenerer,
	onAnnuler,
	attente
}: {
	initial: Partial<Brief> | null;
	titreProjet: string;
	nbMusiques: number;
	/** Durée totale des vidéos prêtes (secondes). */
	dureeRushes?: number;
	onGenerer: (b: Brief) => void;
	onAnnuler?: () => void;
	attente?: boolean;
}) {
	const [brief, setBrief] = useState<Brief>(() => Brief.parse({ titre: titreProjet, ...(initial ?? {}) }));
	const [modeles, setModeles] = useState<ModeleBrief[]>(MODELES);
	const [modele, setModele] = useState<string | null>(null);
	const [plus, setPlus] = useState(false);
	const [nomModele, setNomModele] = useState('');
	const maj = (c: Partial<Brief>) => setBrief((b) => Brief.parse({ ...b, ...c }));

	useEffect(() => {
		appel<{ modeles: ModeleBrief[] }>('/modeles')
			.then((r) => setModeles([...MODELES, ...r.modeles]))
			.catch(() => undefined);
	}, []);

	async function enregistrerModele() {
		if (!nomModele.trim()) return;
		const { id } = await appel<{ id: string }>('/modeles', { method: 'POST', body: JSON.stringify({ nom: nomModele, brief: { ...brief, texte: undefined, titre: undefined } }) });
		setModeles((l) => [...l, { id, nom: nomModele, description: 'Mon modèle', brief, perso: true }]);
		setNomModele('');
	}

	const indexDuree = PAS_DUREE.reduce((best, v, i) => (Math.abs(v - brief.duree_cible) < Math.abs(PAS_DUREE[best] - brief.duree_cible) ? i : best), 0);

	return (
		<div className="space-y-6">
			<section>
				<h3 className="mb-3 text-sm font-semibold text-doux uppercase">Quel genre de vidéo ?</h3>
				<div className="flex gap-3 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible">
					{modeles.map((m) => (
						<button
							key={m.id}
							type="button"
							onClick={() => {
								setModele(m.id);
								setBrief((b) => appliquerModele(b, m));
							}}
							className={`w-56 shrink-0 rounded-2xl p-4 text-left sm:w-auto transition ${modele === m.id ? 'bg-accent/15 ring-2 ring-accent' : 'bg-surface-2 hover:bg-ligne'}`}
						>
							<p className="font-semibold">{m.nom}</p>
							<p className="mt-1 text-xs text-doux">{m.description}</p>
						</button>
					))}
				</div>
			</section>

			<section className="space-y-2">
				<h3 className="text-sm font-semibold text-doux uppercase">Ta vidéo, en quelques mots</h3>
				<textarea
					className="champ min-h-28 py-3"
					placeholder="Ex. : Vlog de notre semaine à Kyoto, ambiance douce, commence par le lever de soleil sur le temple, garde le passage où je parle au resto, termine sur le coucher de soleil."
					value={brief.texte}
					maxLength={4000}
					onChange={(e) => maj({ texte: e.target.value })}
				/>
				<input className="champ" placeholder="Titre affiché au début (facultatif)" value={brief.titre} maxLength={120} onChange={(e) => maj({ titre: e.target.value })} />
			</section>

			<section className="space-y-2">
				<div className="flex items-center justify-between">
					<h3 className="text-sm font-semibold text-doux uppercase">Durée visée</h3>
					<span className="font-semibold">{dureeTexte(brief.duree_cible)}</span>
				</div>
				<input
					type="range"
					min={0}
					max={PAS_DUREE.length - 1}
					value={indexDuree}
					onChange={(e) => maj({ duree_cible: PAS_DUREE[Number(e.target.value)] })}
					className="w-full accent-[var(--color-accent)]"
					aria-label="Durée visée"
				/>
				{dureeRushes > 0 && dureeRushes < brief.duree_cible && (
					<p className="text-sm text-alerte">Tes vidéos durent {dureeTexte(Math.round(dureeRushes))} en tout : le montage sera plus court que la durée visée.</p>
				)}
			</section>

			<section className="space-y-2">
				<h3 className="text-sm font-semibold text-doux uppercase">Format</h3>
				<Puces valeurs={Object.keys(FORMATS) as Format[]} valeur={brief.format} noms={NOMS_FORMATS} onChange={(format) => maj({ format })} />
			</section>

			<section className="space-y-2">
				<h3 className="text-sm font-semibold text-doux uppercase">Rythme</h3>
				<Puces valeurs={RYTHMES} valeur={brief.rythme} noms={NOMS_RYTHMES} onChange={(rythme) => maj({ rythme })} />
			</section>

			<section className="space-y-3 rounded-2xl bg-surface-2 p-4">
				<label className="flex items-center justify-between gap-3">
					<span className="font-medium">Musique</span>
					<input type="checkbox" className="size-6 accent-[var(--color-accent)]" checked={brief.musique} onChange={(e) => maj({ musique: e.target.checked })} />
				</label>
				{brief.musique && (
					<>
						<input className="champ" placeholder="Style souhaité (facultatif) : piano, électro, acoustique…" value={brief.musique_style} onChange={(e) => maj({ musique_style: e.target.value })} />
						{nbMusiques === 0 && <p className="text-sm text-alerte">Ta bibliothèque « Musiques » est vide : ajoute des morceaux libres de droits pour que l’IA puisse en choisir un.</p>}
					</>
				)}
				<label className="flex items-center justify-between gap-3">
					<span className="font-medium">Sous-titres</span>
					<input type="checkbox" className="size-6 accent-[var(--color-accent)]" checked={brief.sous_titres} onChange={(e) => maj({ sous_titres: e.target.checked })} />
				</label>
			</section>

			<button type="button" className="text-sm font-semibold text-doux underline" onClick={() => setPlus((x) => !x)}>
				{plus ? 'Moins de réglages' : 'Plus de réglages (ambiance, ordre, couleurs…)'}
			</button>
			{plus && (
				<section className="space-y-4">
					<section className="space-y-2">
						<h3 className="text-sm font-semibold text-doux uppercase">Ambiance</h3>
						<Puces valeurs={AMBIANCES} valeur={brief.ambiance} noms={NOMS_AMBIANCES} onChange={(ambiance) => maj({ ambiance })} />
					</section>
					<div className="space-y-2">
						<h3 className="text-sm font-semibold text-doux uppercase">Look (couleurs)</h3>
						<Puces valeurs={LOOKS} valeur={brief.look} noms={NOMS_LOOKS} onChange={(look) => maj({ look })} />
					</div>
					<div className="space-y-2">
						<h3 className="text-sm font-semibold text-doux uppercase">Images par seconde</h3>
						<Puces valeurs={['24', '25', '30', '60'] as const} valeur={String(brief.fps) as '30'} noms={{}} onChange={(v) => maj({ fps: Number(v) as 30 })} />
					</div>
					<div className="space-y-3 rounded-2xl bg-surface-2 p-4">
				<label className="flex items-center justify-between gap-3">
					<span className="font-medium">Titres de lieux</span>
					<input type="checkbox" className="size-6 accent-[var(--color-accent)]" checked={brief.titres_lieux} onChange={(e) => maj({ titres_lieux: e.target.checked })} />
				</label>
				<label className="flex items-center justify-between gap-3">
					<span className="font-medium">Ordre chronologique</span>
					<input type="checkbox" className="size-6 accent-[var(--color-accent)]" checked={brief.chronologique} onChange={(e) => maj({ chronologique: e.target.checked })} />
				</label>
					</div>
					<label className="flex items-center justify-between gap-3 rounded-2xl bg-surface-2 p-4">
						<span className="font-medium">Garder les passages où je parle</span>
						<input type="checkbox" className="size-6 accent-[var(--color-accent)]" checked={brief.garder_parole} onChange={(e) => maj({ garder_parole: e.target.checked })} />
					</label>
					<div className="space-y-2">
						<h3 className="text-sm font-semibold text-doux uppercase">Plateforme</h3>
						<Puces
							valeurs={['youtube', 'instagram', 'tiktok', 'linkedin', 'facebook', 'autre'] as const}
							valeur={brief.plateforme}
							noms={{ youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok', linkedin: 'LinkedIn', facebook: 'Facebook', autre: 'Autre' }}
							onChange={(plateforme) => maj({ plateforme })}
						/>
					</div>
					<div className="flex gap-2">
						<input className="champ" placeholder="Enregistrer ces réglages comme modèle…" value={nomModele} onChange={(e) => setNomModele(e.target.value)} />
						<button type="button" className="bouton-secondaire shrink-0" disabled={!nomModele.trim()} onClick={() => void enregistrerModele()}>
							Enregistrer
						</button>
					</div>
				</section>
			)}

			<p className="text-center text-xs text-doux">Coût : 0 € — l’IA utilise ton abonnement Claude. L’analyse de chaque vidéo n’est faite qu’une fois.</p>
			{/* Bouton toujours visible en bas de l'écran */}
			<div className="h-28" aria-hidden />
			<div className="bas-sur cotes-sur fixed inset-x-0 bottom-0 z-30 mx-auto flex max-w-2xl gap-3 bg-gradient-to-t from-fond via-fond/95 to-transparent pt-6">
				{onAnnuler && (
					<button type="button" className="bouton-secondaire flex-1" onClick={onAnnuler}>
						Annuler
					</button>
				)}
				<button type="button" className="bouton-principal flex-[2]" disabled={attente} onClick={() => onGenerer(brief)}>
					{attente ? 'Lancement…' : 'Générer le montage'}
				</button>
			</div>
		</div>
	);
}
