// Panneaux d'outils de l'éditeur (montage, audio, texte, sous-titres, effets, filtres, transitions, format).
import { useEffect, useRef, useState } from 'react';
import { appel, type Rush } from '../../api';
import { jetonActuel } from '../../auth';
import { ajouterTexte, calerSurBeats, changerFormat, deplacerClip, dupliquerClip, effetsSurBeats, recadrageAuto, supprimerClip } from '../../editeur/actions';
import { modifier, nid, selectionner, useEditeur } from '../../editeur/etat';
import { rafraichirParole } from '../../montage/auto';
import { couperA, placer } from '../../montage/plan';
import { NOMS_LOOKS } from '../../montage/rendu/looks';
import {
	ANIMATIONS_TEXTE,
	EFFETS,
	FORMATS,
	LOOKS,
	MODELES_SOUS_TITRES,
	POLICES,
	POSITIONS,
	STYLES_TEXTE,
	TRANSITIONS,
	type Clip,
	type Format,
	type Montage
} from '../../montage/schema';
import { versSrt } from '../../montage/srt';
import { LANGUES } from './FormulaireBrief';
import { Couleurs, Curseur, Ic, Interrupteur, Outil, Puces, Titre } from './ui';

export interface MusiqueBiblio {
	id: string;
	nom: string;
	duree: number | null;
	bpm: number | null;
	energie: number | null;
	ambiances: string[];
	url: string;
}

export interface Contexte {
	montage: Montage;
	temps: number;
	rushes: Record<string, Rush>;
	musiques: MusiqueBiblio[];
	alternatives: { id: string; nom: string }[];
	ouvrir: (panneau: string) => void;
	aller: (t: number) => void;
	lire: () => void;
	pause: () => void;
	message: (m: string) => void;
	projetId: string;
	sons: { id: string; nom: string; duree: number | null; url: string }[];
	rechargerSons: () => Promise<void>;
}

export const NOMS_TRANSITIONS: Record<string, string> = { coupe: 'Coupe franche', fondu: 'Fondu', fondu_noir: 'Fondu au noir', glissement: 'Glissement', zoom: 'Zoom', whip: 'Whip pan', flash: 'Flash', flou: 'Flou' };
export const NOMS_EFFETS: Record<string, string> = { zoom_avant: 'Zoom avant', zoom_arriere: 'Zoom arrière', ken_burns: 'Ken Burns', secousse: 'Secousse', glitch: 'Glitch', flash: 'Flash', punch_in: 'Punch-in' };
const NOMS_STYLES: Record<string, string> = { titre: 'Titre', lieu: 'Lieu', date: 'Date', legende: 'Légende', gros: 'Gros texte', chapitre: 'Chapitre' };
const NOMS_ANIM: Record<string, string> = { aucune: 'Aucune', fondu: 'Fondu', glisse: 'Glisse', pop: 'Pop', machine: 'Machine à écrire', zoom: 'Zoom' };
const NOMS_POS: Record<string, string> = { haut: 'Haut', centre: 'Centre', bas: 'Bas' };
const NOMS_ST: Record<string, string> = { classique: 'Classique', karaoke: 'Mot par mot (TikTok)', gros_centre: 'Gros centré', encadre: 'Encadré', reels: 'Réseaux (2-3 mots)' };
const NOMS_FORMATS: Record<Format, string> = { '16:9': '16:9', '9:16': '9:16', '1:1': '1:1', '4:5': '4:5' };

const pct = (v: number) => `${Math.round(v * 100)} %`;

function majClip(id: string, champs: Partial<Clip>, fusion?: string, plans = false) {
	modifier((m) => ({ ...m, clips: m.clips.map((c) => (c.id === id ? { ...c, ...champs } : c)) }), { fusion, plans });
}

// ------------------------------------------------------------------ Montage (plans)

export function PanneauMontage({ ctx }: { ctx: Contexte }) {
	const sel = useEditeur((e) => e.selection);
	const clip = sel?.type === 'clip' ? ctx.montage.clips.find((c) => c.id === sel.id) : undefined;
	const couper = () => {
		const r = couperA(ctx.montage.clips, ctx.temps, () => nid('c'));
		if (!r) return ctx.message('Place la tête de lecture à l’intérieur d’un plan (pas trop près d’un bord).');
		modifier((m) => ({ ...m, clips: r }), { plans: true });
	};
	if (!clip)
		return (
			<div className="space-y-3">
				<div className="flex gap-1 overflow-x-auto">
					<Outil icone={Ic.ciseaux} libelle="Couper" onClick={couper} />
					<Outil icone={Ic.plus} libelle="Ajouter" onClick={() => ctx.ouvrir('bibliotheque')} />
					<Outil icone={Ic.texte} libelle="Texte" onClick={() => ctx.ouvrir('texte')} />
					<Outil icone={Ic.musique} libelle="Musique" onClick={() => ctx.ouvrir('audio')} />
				</div>
				<p className="text-sm text-doux">Touche un plan de la timeline pour le modifier. Fais glisser la timeline pour te déplacer, pince pour zoomer.</p>
			</div>
		);
	const rush = ctx.rushes[clip.rush_id];
	const dureeRush = rush?.metadonnees?.duree ?? clip.sortie;
	return (
		<div className="space-y-4">
			<Curseur libelle="Vitesse" valeur={clip.vitesse} min={0.25} max={4} pas={0.05} format={(v) => `${v.toFixed(2).replace(/\.?0+$/, '')}×`} onChange={(v) => majClip(clip.id, { vitesse: v }, `vit-${clip.id}`, true)} />
			<div className="flex flex-wrap gap-2">
				{[0.25, 0.5, 1, 1.5, 2, 4].map((v) => (
					<button key={v} className={`min-h-9 rounded-full px-3 text-sm ${clip.vitesse === v ? 'bg-accent' : 'bg-surface-2'}`} onClick={() => majClip(clip.id, { vitesse: v }, undefined, true)}>
						{v}×
					</button>
				))}
			</div>
			<Curseur libelle="Volume du son" valeur={clip.volume} min={0} max={2} pas={0.05} format={pct} onChange={(v) => majClip(clip.id, { volume: v }, `vol-${clip.id}`, true)} />
			<div className="grid grid-cols-2 gap-3">
				<Curseur libelle="Début dans la vidéo" valeur={clip.entree} min={0} max={Math.max(0, clip.sortie - 0.25)} pas={0.05} format={(v) => `${v.toFixed(1)} s`} onChange={(v) => majClip(clip.id, { entree: v }, `ent-${clip.id}`, true)} />
				<Curseur libelle="Fin dans la vidéo" valeur={clip.sortie} min={clip.entree + 0.25} max={dureeRush} pas={0.05} format={(v) => `${v.toFixed(1)} s`} onChange={(v) => majClip(clip.id, { sortie: v }, `sor-${clip.id}`, true)} />
			</div>
			{clip.note && <p className="text-sm text-doux">💡 Choix de l’IA : {clip.note}</p>}
		</div>
	);
}

// ------------------------------------------------------------------ Cadrage et fond

export function PanneauCadrage({ ctx }: { ctx: Contexte }) {
	const sel = useEditeur((e) => e.selection);
	const analyses = useEditeur((e) => e.analyses);
	const clip = sel?.type === 'clip' ? ctx.montage.clips.find((c) => c.id === sel.id) : undefined;
	if (!clip)
		return (
			<div className="space-y-3">
				<p className="text-sm text-doux">Touche un plan pour régler son cadrage.</p>
				<button className="bouton-secondaire w-full" onClick={() => { modifier((m) => recadrageAuto(m, analyses)); ctx.message('Tous les plans sont recadrés sur leur sujet.'); }}>
					Recadrer tous les plans sur leur sujet
				</button>
			</div>
		);
	return (
		<div className="space-y-4">
			<div>
				<Titre>Remplissage de l’image</Titre>
				<Puces
					valeurs={['remplir', 'flou', 'noir'] as const}
					valeur={clip.fond}
					noms={{ remplir: 'Remplir (recadrer)', flou: 'Entière sur fond flou', noir: 'Entière, bandes noires' }}
					onChange={(fond) => majClip(clip.id, { fond })}
				/>
				<p className="mt-2 text-xs text-doux">« Fond flou » est idéal pour une vidéo verticale dans un montage horizontal.</p>
			</div>
			<Curseur libelle="Zoom" valeur={clip.cadrage.zoom} min={1} max={3} pas={0.05} format={(v) => `${v.toFixed(2)}×`} onChange={(v) => majClip(clip.id, { cadrage: { ...clip.cadrage, zoom: v } }, `zc-${clip.id}`)} />
			<Curseur libelle="Gauche ↔ droite" valeur={clip.cadrage.x} min={0} max={1} format={pct} onChange={(v) => majClip(clip.id, { cadrage: { ...clip.cadrage, x: v } }, `xc-${clip.id}`)} />
			<Curseur libelle="Haut ↕ bas" valeur={clip.cadrage.y} min={0} max={1} format={pct} onChange={(v) => majClip(clip.id, { cadrage: { ...clip.cadrage, y: v } }, `yc-${clip.id}`)} />
			<button className="bouton-secondaire w-full" onClick={() => majClip(clip.id, { cadrage: { x: 0.5, y: 0.5, zoom: 1 }, fond: 'remplir' })}>
				Réinitialiser
			</button>
		</div>
	);
}

// ------------------------------------------------------------------ Voix off

export function PanneauVoix({ ctx }: { ctx: Contexte }) {
	const sel = useEditeur((e) => e.selection);
	const [enregistre, setEnregistre] = useState(false);
	const [secondes, setSecondes] = useState(0);
	const [envoi, setEnvoi] = useState(false);
	const [avecVideo, setAvecVideo] = useState(true);
	const rec = useRef<{ mr: MediaRecorder; morceaux: Blob[]; debut: number; t0: number; flux: MediaStream } | null>(null);
	const voix = sel?.type === 'son' ? ctx.montage.sons.find((v) => v.id === sel.id) : undefined;

	useEffect(() => {
		if (!enregistre) return;
		const i = setInterval(() => rec.current && setSecondes((Date.now() - rec.current.t0) / 1000), 200);
		return () => clearInterval(i);
	}, [enregistre]);

	async function demarrer() {
		try {
			const flux = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
			const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
			const mr = new MediaRecorder(flux, type ? { mimeType: type } : undefined);
			const morceaux: Blob[] = [];
			mr.ondataavailable = (e) => e.data.size && morceaux.push(e.data);
			rec.current = { mr, morceaux, debut: ctx.temps, t0: Date.now(), flux };
			mr.start(250);
			setSecondes(0);
			setEnregistre(true);
			if (avecVideo) ctx.lire();
		} catch {
			ctx.message('Micro inaccessible : autorise le micro pour RushCut dans les réglages de l’appareil.');
		}
	}

	async function arreter() {
		const r = rec.current;
		if (!r) return;
		ctx.pause();
		const fin = new Promise<void>((ok) => (r.mr.onstop = () => ok()));
		r.mr.stop();
		await fin;
		r.flux.getTracks().forEach((t) => t.stop());
		setEnregistre(false);
		const duree = (Date.now() - r.t0) / 1000;
		const blob = new Blob(r.morceaux, { type: r.mr.mimeType || 'audio/mp4' });
		if (duree < 0.5 || !blob.size) return;
		setEnvoi(true);
		try {
			const nom = `Voix off ${ctx.sons.length + 1}`;
			const { id } = await appel<{ id: string }>(`/projets/${ctx.projetId}/sons`, { method: 'POST', body: JSON.stringify({ nom, taille: blob.size, type: blob.type, duree }) });
			const jeton = await jetonActuel();
			const rep = await fetch(`/api/sons/${id}/fichier`, { method: 'PUT', body: blob, headers: { 'content-type': blob.type, ...(jeton ? { authorization: `Bearer ${jeton}` } : {}) } });
			if (!rep.ok) throw new Error();
			await ctx.rechargerSons();
			const sid = nid('v');
			modifier((m) => ({ ...m, sons: [...m.sons, { id: sid, son_id: id, debut: r.debut, entree: 0, duree, volume: 1, nom }] }));
			selectionner({ type: 'son', id: sid });
			ctx.message('Voix off ajoutée : la musique baisse automatiquement pendant qu’elle joue.');
		} catch {
			ctx.message('L’enregistrement n’a pas pu être envoyé. Réessaie.');
		} finally {
			setEnvoi(false);
		}
	}

	const majVoix = (champs: Partial<NonNullable<typeof voix>>, fusion?: string) => voix && modifier((m) => ({ ...m, sons: m.sons.map((v) => (v.id === voix.id ? { ...v, ...champs } : v)) }), { fusion });

	return (
		<div className="space-y-4">
			<p className="text-sm text-doux">Place la tête de lecture là où ta voix doit commencer, puis enregistre. Tu entends la vidéo pendant que tu parles (mets des écouteurs).</p>
			<Interrupteur libelle="Lire la vidéo pendant l’enregistrement" valeur={avecVideo} onChange={setAvecVideo} />
			{enregistre ? (
				<button className="bouton w-full bg-erreur text-white" onClick={() => void arreter()}>
					■ Arrêter ({secondes.toFixed(0)} s)
				</button>
			) : (
				<button className="bouton-principal w-full" disabled={envoi} onClick={() => void demarrer()}>
					{envoi ? 'Envoi…' : '● Enregistrer ma voix'}
				</button>
			)}
			{voix && (
				<div className="space-y-3 rounded-2xl bg-surface-2 p-3">
					<Titre>{voix.nom}</Titre>
					<Curseur libelle="Volume" valeur={voix.volume} min={0} max={2} pas={0.05} format={pct} onChange={(volume) => majVoix({ volume }, `vv-${voix.id}`)} />
					<button className="bouton-secondaire w-full" onClick={() => majVoix({ debut: Math.max(0, ctx.temps) })}>
						Placer à la tête de lecture
					</button>
				</div>
			)}
			{!voix && ctx.montage.sons.length > 0 && <p className="text-sm text-doux">Touche une voix off (piste rose) pour la régler.</p>}
		</div>
	);
}

// ------------------------------------------------------------------ Effets

export function PanneauEffets({ ctx }: { ctx: Contexte }) {
	const sel = useEditeur((e) => e.selection);
	const clip = sel?.type === 'clip' ? ctx.montage.clips.find((c) => c.id === sel.id) : undefined;
	if (!clip) return <p className="text-sm text-doux">Touche d’abord un plan de la timeline, puis choisis ses effets.</p>;
	const actifs = new Set(clip.effets.map((e) => e.type));
	return (
		<div className="space-y-4">
			<Titre>Effets du plan (2 maximum conseillés)</Titre>
			<div className="flex flex-wrap gap-2">
				{EFFETS.map((e) => (
					<button
						key={e}
						className={`min-h-10 rounded-full px-3.5 text-sm font-medium ${actifs.has(e) ? 'bg-accent text-white' : 'bg-surface-2'}`}
						onClick={() =>
							majClip(clip.id, {
								effets: actifs.has(e) ? clip.effets.filter((x) => x.type !== e) : [...clip.effets, { type: e, intensite: 0.5 }].slice(-4)
							})
						}
					>
						{NOMS_EFFETS[e]}
					</button>
				))}
			</div>
			{clip.effets.map((e, i) => (
				<Curseur
					key={e.type}
					libelle={`Intensité — ${NOMS_EFFETS[e.type]}`}
					valeur={e.intensite}
					min={0.1}
					max={1}
					format={pct}
					onChange={(v) => majClip(clip.id, { effets: clip.effets.map((x, j) => (j === i ? { ...x, intensite: v } : x)) }, `eff-${clip.id}-${e.type}`)}
				/>
			))}
		</div>
	);
}

// ------------------------------------------------------------------ Filtres (looks)

export function PanneauFiltres({ ctx }: { ctx: Contexte }) {
	const sel = useEditeur((e) => e.selection);
	const clip = sel?.type === 'clip' ? ctx.montage.clips.find((c) => c.id === sel.id) : undefined;
	const look = clip?.look ?? ctx.montage.look;
	const changer = (l: Montage['look'], fusion?: string) => {
		if (clip) majClip(clip.id, { look: l }, fusion);
		else modifier((m) => ({ ...m, look: l }), { fusion });
	};
	return (
		<div className="space-y-4">
			<p className="text-sm text-doux">{clip ? 'Filtre de ce plan uniquement.' : 'Filtre de toute la vidéo. (Touche un plan pour lui donner son propre filtre.)'}</p>
			<Puces valeurs={LOOKS} valeur={look.preset} noms={NOMS_LOOKS} onChange={(preset) => changer({ ...look, preset })} />
			<Curseur libelle="Luminosité" valeur={look.reglages.luminosite} min={-1} max={1} format={pct} onChange={(v) => changer({ ...look, reglages: { ...look.reglages, luminosite: v } }, 'lum')} />
			<Curseur libelle="Contraste" valeur={look.reglages.contraste} min={-1} max={1} format={pct} onChange={(v) => changer({ ...look, reglages: { ...look.reglages, contraste: v } }, 'con')} />
			<Curseur libelle="Saturation" valeur={look.reglages.saturation} min={-1} max={1} format={pct} onChange={(v) => changer({ ...look, reglages: { ...look.reglages, saturation: v } }, 'sat')} />
			<Curseur libelle="Température (froid ↔ chaud)" valeur={look.reglages.temperature} min={-1} max={1} format={pct} onChange={(v) => changer({ ...look, reglages: { ...look.reglages, temperature: v } }, 'tem')} />
			{clip?.look && (
				<button className="bouton-secondaire w-full" onClick={() => majClip(clip.id, { look: undefined })}>
					Reprendre le filtre général
				</button>
			)}
		</div>
	);
}

// ------------------------------------------------------------------ Transitions

export function PanneauTransitions({ ctx }: { ctx: Contexte }) {
	const sel = useEditeur((e) => e.selection);
	const clip = sel?.type === 'clip' ? ctx.montage.clips.find((c) => c.id === sel.id) : undefined;
	const index = clip ? ctx.montage.clips.indexOf(clip) : -1;
	const tous = (type: string) =>
		modifier((m) => ({ ...m, clips: m.clips.map((c, i) => (i === 0 ? { ...c, transition: undefined } : { ...c, transition: type === 'coupe' ? undefined : { type: type as Clip['transition'] extends infer T ? T extends { type: infer U } ? U : never : never, duree: type === 'whip' || type === 'flash' ? 0.3 : 0.6 } })) }), { plans: true });
	return (
		<div className="space-y-4">
			{clip && index > 0 ? (
				<>
					<Titre>Transition avant ce plan</Titre>
					<Puces
						valeurs={TRANSITIONS}
						valeur={clip.transition?.type ?? 'coupe'}
						noms={NOMS_TRANSITIONS}
						onChange={(type) => majClip(clip.id, { transition: type === 'coupe' ? undefined : { type, duree: clip.transition?.duree ?? (type === 'whip' || type === 'flash' ? 0.3 : 0.6) } }, undefined, true)}
					/>
					{clip.transition && (
						<Curseur libelle="Durée" valeur={clip.transition.duree} min={0.1} max={2} pas={0.05} format={(v) => `${v.toFixed(2)} s`} onChange={(v) => majClip(clip.id, { transition: { ...clip.transition!, duree: v } }, `tr-${clip.id}`, true)} />
					)}
				</>
			) : (
				<p className="text-sm text-doux">{clip ? 'Le premier plan n’a pas de transition avant lui.' : 'Touche un plan pour choisir la transition qui le précède.'}</p>
			)}
			<div>
				<Titre>Pour tous les plans</Titre>
				<Puces valeurs={TRANSITIONS} valeur={null} noms={NOMS_TRANSITIONS} onChange={tous} />
			</div>
		</div>
	);
}

// ------------------------------------------------------------------ Texte

export function PanneauTexte({ ctx }: { ctx: Contexte }) {
	const sel = useEditeur((e) => e.selection);
	const t = sel?.type === 'texte' ? ctx.montage.textes.find((x) => x.id === sel.id) : undefined;
	const maj = (champs: Partial<typeof t>, fusion?: string) => t && modifier((m) => ({ ...m, textes: m.textes.map((x) => (x.id === t.id ? { ...x, ...champs } : x)) }), { fusion });
	const ajouter = (modele = {}) => {
		const r = ajouterTexte(ctx.montage, ctx.temps, () => nid('t'), modele);
		modifier(() => r.montage);
		selectionner({ type: 'texte', id: r.id });
	};
	if (!t)
		return (
			<div className="space-y-3">
				<Titre>Ajouter à la tête de lecture</Titre>
				<div className="grid grid-cols-2 gap-2">
					<button className="bouton-secondaire" onClick={() => ajouter()}>Titre</button>
					<button className="bouton-secondaire" onClick={() => ajouter({ style: 'lieu', position: 'bas', animation: 'glisse', texte: 'Kyoto, Japon' })}>Lieu</button>
					<button className="bouton-secondaire" onClick={() => ajouter({ style: 'date', position: 'haut', texte: new Date().toLocaleDateString('fr-BE', { day: 'numeric', month: 'long', year: 'numeric' }) })}>Date</button>
					<button className="bouton-secondaire" onClick={() => ajouter({ style: 'legende', position: 'bas', animation: 'glisse', texte: 'Légende' })}>Légende</button>
					<button className="bouton-secondaire" onClick={() => ajouter({ style: 'gros', animation: 'pop', texte: 'WOW' })}>Gros texte</button>
					<button className="bouton-secondaire" onClick={() => ajouter({ style: 'chapitre', texte: 'Jour 1' })}>Chapitre</button>
				</div>
				{ctx.montage.textes.length > 0 && <p className="text-sm text-doux">Touche un texte dans la timeline (piste jaune) pour le modifier.</p>}
				{(ctx.montage.encarts ?? []).length > 0 && (
					<div>
						<Titre>Animations d’étapes</Titre>
						<div className="space-y-1.5">
							{ctx.montage.encarts.map((e) => (
								<div key={e.id} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
									<span className="flex-1 truncate">
										« {e.titre || 'Étapes'} » à {e.debut.toFixed(1)} s
									</span>
									<button className="text-erreur underline" onClick={() => modifier((m) => ({ ...m, encarts: m.encarts.filter((x) => x.id !== e.id) }))}>
										Retirer
									</button>
								</div>
							))}
						</div>
					</div>
				)}
				{(ctx.montage.images ?? []).length > 0 && (
					<div>
						<Titre>Logos et captures à l’écran</Titre>
						<div className="space-y-1.5">
							{ctx.montage.images.map((im) => (
								<div key={im.id} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
									<span className="flex-1">
										{im.video ? 'Site filmé' : 'Logo'}{im.note ? ` (${im.note})` : ''} à {im.debut.toFixed(1)} s · {im.duree.toFixed(1)} s
									</span>
									<button className="text-erreur underline" onClick={() => modifier((m) => ({ ...m, images: m.images.filter((x) => x.id !== im.id) }))}>
										Retirer
									</button>
								</div>
							))}
						</div>
					</div>
				)}
			</div>
		);
	return (
		<div className="space-y-4">
			<textarea className="champ min-h-20 py-3" value={t.texte} maxLength={300} onChange={(e) => maj({ texte: e.target.value || ' ' }, `txt-${t.id}`)} />
			<div>
				<Titre>Style</Titre>
				<Puces valeurs={STYLES_TEXTE} valeur={t.style} noms={NOMS_STYLES} onChange={(style) => maj({ style })} />
			</div>
			<div>
				<Titre>Position</Titre>
				<Puces valeurs={POSITIONS} valeur={t.position} noms={NOMS_POS} onChange={(position) => maj({ position })} />
			</div>
			<div>
				<Titre>Animation</Titre>
				<Puces valeurs={ANIMATIONS_TEXTE} valeur={t.animation} noms={NOMS_ANIM} onChange={(animation) => maj({ animation })} />
			</div>
			<div>
				<Titre>Police</Titre>
				<div className="flex flex-wrap gap-2">
					{POLICES.map((p) => (
						<button key={p} className={`min-h-10 rounded-full px-3.5 text-sm ${t.police === p ? 'bg-accent' : 'bg-surface-2'}`} style={{ fontFamily: `'${p}'` }} onClick={() => maj({ police: p })}>
							{p}
						</button>
					))}
				</div>
			</div>
			<div>
				<Titre>Couleur</Titre>
				<Couleurs valeur={t.couleur} onChange={(couleur) => maj({ couleur })} />
			</div>
			<Curseur libelle="Taille" valeur={t.taille} min={0.3} max={3} pas={0.05} format={pct} onChange={(taille) => maj({ taille }, `tt-${t.id}`)} />
			<Curseur libelle="Durée" valeur={t.duree} min={0.3} max={20} pas={0.1} format={(v) => `${v.toFixed(1)} s`} onChange={(duree) => maj({ duree }, `td-${t.id}`)} />
			<div className="flex gap-2">
				<button className="bouton-secondaire flex-1" onClick={() => maj({ debut: Math.max(0, ctx.temps) })}>
					Placer à la tête
				</button>
				<button
					className="bouton-secondaire flex-1"
					onClick={() => {
						const id = nid('t');
						modifier((m) => ({ ...m, textes: [...m.textes, { ...t, id, debut: t.debut + t.duree }] }));
						selectionner({ type: 'texte', id });
					}}
				>
					Dupliquer
				</button>
				<button
					className="bouton flex-1 bg-erreur/15 text-erreur"
					onClick={() => {
						modifier((m) => ({ ...m, textes: m.textes.filter((x) => x.id !== t.id) }));
						selectionner(null);
					}}
				>
					Supprimer
				</button>
			</div>
		</div>
	);
}

// ------------------------------------------------------------------ Audio

/** Écoute d'un morceau avant de le choisir (un seul à la fois, arrêté en quittant le panneau). */
let lecteurEcoute: HTMLAudioElement | null = null;
function arreterEcoute() {
	lecteurEcoute?.pause();
	lecteurEcoute = null;
}

export function PanneauAudio({ ctx }: { ctx: Contexte }) {
	const sel = useEditeur((e) => e.selection);
	const [ecoute, setEcoute] = useState<string | null>(null);
	useEffect(() => () => arreterEcoute(), []);
	const ecouter = (m: { id: string; url: string }) => {
		if (ecoute === m.id) {
			arreterEcoute();
			setEcoute(null);
			return;
		}
		arreterEcoute();
		const a = new Audio(m.url);
		a.volume = 0.8;
		a.onended = () => setEcoute((x) => (x === m.id ? null : x));
		void a.play().catch(() => setEcoute(null));
		lecteurEcoute = a;
		setEcoute(m.id);
	};
	const mu = (sel?.type === 'musique' ? ctx.montage.musiques.find((x) => x.id === sel.id) : undefined) ?? ctx.montage.musiques[0];
	const nom = (id: string) => ctx.musiques.find((m) => m.id === id)?.nom ?? 'Musique';
	const changerMorceau = (musiqueId: string) => {
		const choix = ctx.musiques.find((m) => m.id === musiqueId);
		const fin = placer(ctx.montage.clips).reduce((s, p) => Math.max(s, p.debut + p.duree), 0);
		modifier((m) => {
			const autres = mu ? m.musiques.filter((x) => x.id !== mu.id) : m.musiques;
			// Musique de fond : discrète, et encore plus basse quand on parle (≈ -20 dB sous la voix).
			const base = mu ?? { id: nid('m'), debut: 0, entree: 0, volume: m.parole.length ? 0.4 : 0.7, fondu_entree: 0.8, fondu_sortie: 2, ducking: true, niveau_ducking: 0.25 };
			return { ...m, musiques: [...autres, { ...base, musique_id: musiqueId, entree: 0, duree: Math.max(1, Math.min(fin || 30, choix?.duree ?? fin)) }] };
		});
	};
	const maj = (champs: Partial<NonNullable<typeof mu>>, fusion?: string) => mu && modifier((m) => ({ ...m, musiques: m.musiques.map((x) => (x.id === mu.id ? { ...x, ...champs } : x)) }), { fusion });
	const proposees = [...ctx.alternatives.filter((a) => ctx.musiques.some((m) => m.id === a.id)), ...ctx.musiques.filter((m) => !ctx.alternatives.some((a) => a.id === m.id))].filter((m) => m.id !== mu?.musique_id);
	return (
		<div className="space-y-4">
			{mu ? (
				<>
					<p className="font-semibold">♪ {nom(mu.musique_id)}</p>
					<Curseur libelle="Volume" valeur={mu.volume} min={0} max={1.5} pas={0.05} format={pct} onChange={(volume) => maj({ volume }, `mv-${mu.id}`)} />
					<div className="grid grid-cols-2 gap-3">
						<Curseur libelle="Fondu au début" valeur={mu.fondu_entree} min={0} max={8} pas={0.1} format={(v) => `${v.toFixed(1)} s`} onChange={(fondu_entree) => maj({ fondu_entree }, `mfe-${mu.id}`)} />
						<Curseur libelle="Fondu à la fin" valeur={mu.fondu_sortie} min={0} max={8} pas={0.1} format={(v) => `${v.toFixed(1)} s`} onChange={(fondu_sortie) => maj({ fondu_sortie }, `mfs-${mu.id}`)} />
					</div>
					<Interrupteur libelle="Baisser la musique quand je parle" valeur={mu.ducking} onChange={(ducking) => maj({ ducking })} />
					{mu.ducking && <Curseur libelle="Volume pendant la parole" valeur={mu.niveau_ducking} min={0} max={1} format={pct} onChange={(niveau_ducking) => maj({ niveau_ducking }, `mnd-${mu.id}`)} />}
					<Curseur libelle="Commencer le morceau à" valeur={mu.entree} min={0} max={Math.max(0, (ctx.musiques.find((m) => m.id === mu.musique_id)?.duree ?? 60) - 1)} pas={0.5} format={(v) => `${v.toFixed(1)} s`} onChange={(entree) => maj({ entree }, `me-${mu.id}`)} />
					<div className="grid grid-cols-2 gap-2">
						<button className="bouton-secondaire" disabled={ctx.montage.beats.length < 2} onClick={() => { modifier((m) => calerSurBeats(m), { plans: true }); ctx.message('Coupes calées sur le rythme de la musique.'); }}>
							Caler les coupes sur le rythme
						</button>
						<button className="bouton-secondaire" disabled={ctx.montage.beats.length < 2} onClick={() => { modifier((m) => effetsSurBeats(m)); ctx.message('Effets ajoutés sur les temps forts.'); }}>
							Effets sur les temps forts
						</button>
						<button className="bouton col-span-2 bg-erreur/15 text-erreur" onClick={() => { modifier((m) => ({ ...m, musiques: m.musiques.filter((x) => x.id !== mu.id) })); selectionner(null); }}>
							Retirer la musique
						</button>
					</div>
				</>
			) : (
				<p className="text-sm text-doux">Pas encore de musique. Choisis un morceau ci-dessous.</p>
			)}
			<div>
				<Titre>{mu ? 'Changer de morceau' : 'Ajouter un morceau'}</Titre>
				<p className="mb-2 text-xs text-doux">Touche ▶ pour écouter, puis « {mu ? 'Utiliser' : 'Ajouter'} » pour le mettre dans le montage.</p>
				{ctx.musiques.length === 0 && <p className="text-sm text-doux">Ta bibliothèque est vide : ajoute tes musiques libres de droits dans « Musiques » (menu des projets).</p>}
				<div className="space-y-2">
					{proposees.slice(0, 12).map((m) => {
						const biblio = ctx.musiques.find((x) => x.id === m.id);
						return (
							<div key={m.id} className="flex w-full items-center gap-3 rounded-xl bg-surface-2 py-2 pr-2 pl-2">
								<button
									className={`grid size-11 shrink-0 place-items-center rounded-full ${ecoute === m.id ? 'bg-accent text-white' : 'bg-surface text-texte'}`}
									onClick={() => biblio && ecouter(biblio)}
									aria-label={ecoute === m.id ? 'Arrêter l’écoute' : `Écouter ${m.nom}`}
								>
									{ecoute === m.id ? '❚❚' : '▶'}
								</button>
								<span className="min-w-0 flex-1">
									<span className="block truncate">{m.nom}</span>
									<span className="block text-xs text-doux">
										{ctx.alternatives.some((a) => a.id === m.id) ? 'Proposée · ' : ''}
										{biblio?.ambiances?.slice(0, 2).join(', ')}
									</span>
								</span>
								<button
									className="min-h-11 shrink-0 rounded-full bg-accent px-4 text-sm font-semibold text-white"
									onClick={() => {
										arreterEcoute();
										setEcoute(null);
										changerMorceau(m.id);
										ctx.message(mu ? 'Musique changée.' : 'Musique ajoutée au montage.');
									}}
								>
									{mu ? 'Utiliser' : 'Ajouter'}
								</button>
							</div>
						);
					})}
				</div>
			</div>
		</div>
	);
}

// ------------------------------------------------------------------ Sous-titres

export function PanneauSousTitres({ ctx }: { ctx: Contexte }) {
	const sel = useEditeur((e) => e.selection);
	const analyses = useEditeur((e) => e.analyses);
	const st = ctx.montage.sous_titres;
	const langue = st.pistes[st.langue] ? st.langue : st.langue_origine;
	const lignes = st.pistes[langue] ?? [];
	const ligne = sel?.type === 'sous_titre' ? lignes.find((l) => l.id === sel.id) : undefined;
	const majSt = (champs: Partial<typeof st>, fusion?: string) => modifier((m) => ({ ...m, sous_titres: { ...m.sous_titres, ...champs } }), { fusion });
	const majStyle = (champs: Partial<typeof st.style>, fusion?: string) => majSt({ style: { ...st.style, ...champs } }, fusion);
	// Dès qu'on corrige une ligne à la main, on marque les sous-titres « pris en main » : ils ne seront
	// plus régénérés depuis la transcription (sinon la correction serait effacée à la coupe suivante).
	const majLigne = (champs: Partial<(typeof lignes)[number]>, fusion?: string) =>
		ligne && modifier((m) => ({ ...m, sous_titres: { ...m.sous_titres, manuel: true, pistes: { ...m.sous_titres.pistes, [langue]: lignes.map((l) => (l.id === ligne.id ? { ...l, ...champs, ...(champs.texte !== undefined ? { mots: [] } : {}) } : l)) } } }), { fusion });
	const telechargerSrt = () => {
		const blob = new Blob([versSrt(lignes)], { type: 'application/x-subrip' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `${ctx.montage.titre || 'sous-titres'}-${langue}.srt`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 5000);
	};
	return (
		<div className="space-y-4">
			<Interrupteur libelle="Afficher les sous-titres sur la vidéo" valeur={st.actif} onChange={(actif) => majSt({ actif })} />
			{lignes.length === 0 && (
				<p className="text-sm text-doux">
					Aucun sous-titre : il faut de la parole dans les plans. {Object.keys(analyses).length ? '' : 'Les sous-titres sont créés lors de la génération du montage par l’IA.'}
				</p>
			)}
			{Object.keys(st.pistes).length > 1 && (
				<div>
					<Titre>Langue affichée</Titre>
					<Puces valeurs={Object.keys(st.pistes)} valeur={langue} noms={LANGUES} onChange={(l) => majSt({ langue: l })} />
				</div>
			)}
			{ligne ? (
				<div className="space-y-3 rounded-2xl bg-surface-2 p-3">
					<Titre>Ligne sélectionnée</Titre>
					<textarea className="champ min-h-16 py-2" value={ligne.texte} onChange={(e) => majLigne({ texte: e.target.value }, `stl-${ligne.id}`)} />
					<div className="grid grid-cols-2 gap-3">
						<Curseur libelle="Début" valeur={ligne.debut} min={Math.max(0, ligne.debut - 3)} max={ligne.fin - 0.2} pas={0.05} format={(v) => `${v.toFixed(2)} s`} onChange={(debut) => majLigne({ debut }, `std-${ligne.id}`)} />
						<Curseur libelle="Fin" valeur={ligne.fin} min={ligne.debut + 0.2} max={ligne.fin + 3} pas={0.05} format={(v) => `${v.toFixed(2)} s`} onChange={(fin) => majLigne({ fin }, `stf-${ligne.id}`)} />
					</div>
					<button className="bouton flex w-full bg-erreur/15 text-erreur" onClick={() => { modifier((m) => ({ ...m, sous_titres: { ...m.sous_titres, manuel: true, pistes: { ...m.sous_titres.pistes, [langue]: lignes.filter((l) => l.id !== ligne.id) } } })); selectionner(null); }}>
						Supprimer cette ligne
					</button>
				</div>
			) : (
				lignes.length > 0 && <p className="text-sm text-doux">Touche une ligne (piste violette) pour corriger son texte ou son timing.</p>
			)}
			<div>
				<Titre>Style</Titre>
				<Puces valeurs={MODELES_SOUS_TITRES} valeur={st.style.modele} noms={NOMS_ST} onChange={(modele) => majStyle({ modele })} />
			</div>
			<div>
				<Titre>Police</Titre>
				<div className="flex flex-wrap gap-2">
					{POLICES.map((p) => (
						<button key={p} className={`min-h-10 rounded-full px-3.5 text-sm ${st.style.police === p ? 'bg-accent' : 'bg-surface-2'}`} style={{ fontFamily: `'${p}'` }} onClick={() => majStyle({ police: p })}>
							{p}
						</button>
					))}
				</div>
			</div>
			<div className="grid gap-4 sm:grid-cols-2">
				<div>
					<Titre>Couleur</Titre>
					<Couleurs valeur={st.style.couleur} onChange={(couleur) => majStyle({ couleur })} />
				</div>
				{st.style.modele === 'karaoke' && (
					<div>
						<Titre>Mot surligné</Titre>
						<Couleurs valeur={st.style.surlignage} onChange={(surlignage) => majStyle({ surlignage })} />
					</div>
				)}
			</div>
			<Interrupteur libelle="Contour noir" valeur={st.style.contour} onChange={(contour) => majStyle({ contour })} />
			<Curseur libelle="Taille" valeur={st.style.taille} min={0.5} max={2.5} pas={0.05} format={pct} onChange={(taille) => majStyle({ taille }, 'sttaille')} />
			<div>
				<Titre>Position</Titre>
				<Puces valeurs={POSITIONS} valeur={st.style.position} noms={NOMS_POS} onChange={(position) => majStyle({ position })} />
			</div>
			<div className="flex gap-2">
				<button className="bouton-secondaire flex-1" disabled={!Object.keys(analyses).length} onClick={() => { modifier((m) => rafraichirParole({ ...m, sous_titres: { ...m.sous_titres, manuel: false } }, analyses, true)); ctx.message('Sous-titres refaits à partir de la parole.'); }}>
					Refaire depuis la parole
				</button>
				<button className="bouton-secondaire flex-1" disabled={!lignes.length} onClick={telechargerSrt}>
					Fichier .srt
				</button>
			</div>
			<button className="bouton-secondaire w-full" onClick={() => ctx.ouvrir('traduire')}>
				Traduire…
			</button>
		</div>
	);
}

// ------------------------------------------------------------------ Format

export function PanneauFormat({ ctx }: { ctx: Contexte }) {
	const analyses = useEditeur((e) => e.analyses);
	return (
		<div className="space-y-4">
			<Titre>Format de la vidéo</Titre>
			<Puces valeurs={Object.keys(FORMATS) as Format[]} valeur={ctx.montage.format} noms={NOMS_FORMATS} onChange={(f) => { modifier((m) => changerFormat(m, f, analyses)); ctx.message('Format changé : chaque plan est recadré sur son sujet.'); }} />
			<button className="bouton-secondaire w-full" onClick={() => { modifier((m) => recadrageAuto(m, analyses)); ctx.message('Recadrage automatique appliqué.'); }}>
				Recadrage automatique sur le sujet
			</button>
			<p className="text-sm text-doux">Le recadrage utilise la position du sujet repérée par l’IA. Tu peux ajuster chaque plan (outil « Montage » → Cadrage).</p>
			<Titre>Images par seconde</Titre>
			<Puces valeurs={['24', '25', '30', '60'] as const} valeur={String(ctx.montage.fps) as '30'} onChange={(v) => modifier((m) => ({ ...m, fps: Number(v) as 30 }))} />
			<label className="block space-y-1">
				<span className="text-sm text-doux">Titre du montage</span>
				<input className="champ" value={ctx.montage.titre} maxLength={120} onChange={(e) => modifier((m) => ({ ...m, titre: e.target.value }), { fusion: 'titre' })} />
			</label>
		</div>
	);
}
