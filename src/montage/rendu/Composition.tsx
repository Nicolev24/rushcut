// La vidéo elle-même, dessinée par Remotion à partir du fichier de montage.
// Même code pour l'aperçu dans l'app (Player) et pour l'export final (rendu sur GitHub).
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { AbsoluteFill, Audio, Freeze, Img, OffthreadVideo, Sequence, continueRender, delayRender, interpolate, random, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { placer, volumeMusique, enImages } from '../plan';
import type { Clip, Effet, Encart, ImageEcran, LigneSousTitre, Montage, Superposition, Texte, Transition } from '../schema';
import { renduLook } from './looks';
import { fondSansRecadrageAbusif } from './fond';
import { chargerPolices, famille } from './polices';

export interface Media {
	url: string;
	/** Le fichier commence à ce temps du rush d'origine (segments découpés pour l'export). */
	decalage?: number;
	/** Photo : image fixe (dessinée avec <Img>, sans son ni décodage vidéo). */
	photo?: boolean;
	/** Dimensions réelles (après rotation) : servent à ne jamais recadrer une source très verticale. */
	largeur?: number;
	hauteur?: number;
}

export interface ProprietesMontage {
	montage: Montage;
	/** Vidéos : par id de plan (export) ou par id de rush (aperçu). */
	medias: Record<string, Media>;
	/** Musiques : par id de morceau. */
	audios: Record<string, string>;
	/** Aperçu : décodage plus léger. */
	apercu?: boolean;
	[k: string]: unknown;
}

const mediaDe = (medias: Record<string, Media>, id: string, rush: string) => medias[id] ?? medias[rush];

// ------------------------------------------------------------------ plan vidéo

function styleEffets(effets: Effet[], frame: number, duree: number, fps: number): { transform: string; overlay: number; glitch: number } {
	let scale = 1;
	let tx = 0;
	let ty = 0;
	let overlay = 0;
	let glitch = 0;
	const p = duree > 0 ? Math.min(1, frame / duree) : 0;
	for (const e of effets) {
		const k = e.intensite;
		switch (e.type) {
			case 'zoom_avant':
				scale *= 1 + 0.2 * k * p;
				break;
			case 'zoom_arriere':
				scale *= 1 + 0.2 * k * (1 - p);
				break;
			case 'ken_burns':
				scale *= 1.05 + 0.12 * k * p;
				tx += -3 * k * p;
				ty += -2 * k * p;
				break;
			case 'punch_in':
				if (p > 0.45) scale *= 1 + 0.25 * k;
				break;
			case 'secousse': {
				const a = 1.2 * k;
				tx += (random(`x${frame}`) - 0.5) * a * 2;
				ty += (random(`y${frame}`) - 0.5) * a * 2;
				scale *= 1 + 0.03 * k;
				break;
			}
			case 'flash':
				overlay = Math.max(overlay, interpolate(frame, [0, 0.25 * fps], [0.9 * (0.5 + k / 2), 0], { extrapolateRight: 'clamp' }));
				break;
			case 'glitch':
				glitch = frame < 0.35 * fps && random(`g${Math.floor(frame / 2)}`) > 0.35 ? k : 0;
				break;
		}
	}
	return { transform: `translate(${tx}%, ${ty}%) scale(${scale})`, overlay, glitch };
}

function styleTransition(t: Transition | undefined, frame: number, dureeTr: number): { style: CSSProperties; noir: number; blanc: number } {
	if (!t || dureeTr <= 0 || frame >= dureeTr) return { style: {}, noir: 0, blanc: 0 };
	const p = Math.max(0, frame / dureeTr);
	switch (t.type) {
		case 'fondu':
			return { style: { opacity: p }, noir: 0, blanc: 0 };
		case 'fondu_noir':
			return { style: { opacity: p < 0.5 ? 0 : 1 }, noir: p < 0.5 ? p * 2 : (1 - p) * 2, blanc: 0 };
		case 'glissement':
			return { style: { transform: `translateX(${(1 - p) * 100}%)` }, noir: 0, blanc: 0 };
		case 'zoom':
			return { style: { opacity: Math.min(1, p * 1.5), transform: `scale(${1.35 - 0.35 * p})` }, noir: 0, blanc: 0 };
		case 'whip':
			return { style: { transform: `translateX(${(1 - p) * 110}%)`, filter: `blur(${(1 - p) * 18}px)` }, noir: 0, blanc: 0 };
		case 'flash':
			return { style: { opacity: p < 0.5 ? 0 : 1 }, noir: 0, blanc: p < 0.5 ? p * 2 : (1 - p) * 2 };
		case 'flou':
			return { style: { opacity: p, filter: `blur(${(1 - p) * 24}px)` }, noir: 0, blanc: 0 };
		default:
			return { style: {}, noir: 0, blanc: 0 };
	}
}

/** Adresse d'un média : lien complet, adresse locale (blob:) ou fichier du dossier public de l'export. */
const adresse = (u: string) => (/^(https?:|blob:|data:|\/)/.test(u) ? u : staticFile(u));

function Video({
	media,
	entree,
	vitesse,
	volume,
	cadrage,
	apercu,
	fond = 'remplir',
	gel = false
}: {
	media: Media | undefined;
	entree: number;
	vitesse: number;
	volume: number;
	cadrage: { x: number; y: number; zoom: number };
	apercu?: boolean;
	fond?: 'remplir' | 'flou' | 'noir';
	gel?: boolean;
}) {
	const { fps, width: cadreL, height: cadreH } = useVideoConfig();
	if (!media) return <AbsoluteFill style={{ background: '#111' }} />;
	// Ne jamais zoomer-couper une source très verticale (ou horizontale) dans un cadre de forme différente.
	fond = fondSansRecadrageAbusif(fond, media.largeur, media.hauteur, cadreL, cadreH);
	const debutFichier = Math.max(0, entree - (media.decalage ?? 0));
	const src = adresse(media.url);
	const position = `${cadrage.x * 100}% ${cadrage.y * 100}%`;
	const style: CSSProperties = {
		width: '100%',
		height: '100%',
		objectFit: fond === 'remplir' ? 'cover' : 'contain',
		objectPosition: fond === 'remplir' ? position : 'center',
		transform: cadrage.zoom > 1 ? `scale(${cadrage.zoom})` : undefined,
		transformOrigin: position
	};
	// Photo : image fixe, pas de son ni de décodage vidéo. Le reste du plan (look, effets, transitions,
	// sous-titres, cadrage) s'applique normalement, puisque c'est juste l'image source qui ne bouge pas.
	if (media.photo) {
		return (
			<>
				{fond === 'flou' && (
					<AbsoluteFill style={{ overflow: 'hidden' }}>
						<AbsoluteFill style={{ filter: 'blur(40px) brightness(0.65) saturate(1.2)', transform: 'scale(1.15)' }}>
							<Img src={src} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
						</AbsoluteFill>
					</AbsoluteFill>
				)}
				<AbsoluteFill>
					<Img src={src} style={style} />
				</AbsoluteFill>
			</>
		);
	}
	// Dans l'aperçu (iPad, iPhone), le son passe par une piste audio séparée : Safari coupe le son
	// d'une vidéo qui démarre après le premier toucher, mais pas celui des pistes audio partagées du
	// lecteur (débloquées une fois pour toutes au premier « lecture »).
	const sonSepare = apercu && !gel && volume > 0;
	const lecture = (volumeVideo: number, styleVideo: CSSProperties) => (
		<OffthreadVideo
			src={src}
			trimBefore={Math.round(debutFichier * fps)}
			playbackRate={gel ? 1 : vitesse}
			volume={gel || sonSepare ? 0 : volumeVideo}
			muted={gel || sonSepare || volumeVideo === 0}
			style={styleVideo}
			pauseWhenBuffering={!apercu}
			toneMapped
		/>
	);
	const contenu = (
		<>
			{fond === 'flou' && (
				<AbsoluteFill style={{ overflow: 'hidden' }}>
					<AbsoluteFill style={{ filter: 'blur(40px) brightness(0.65) saturate(1.2)', transform: 'scale(1.15)' }}>
						{lecture(0, { width: '100%', height: '100%', objectFit: 'cover' })}
					</AbsoluteFill>
				</AbsoluteFill>
			)}
			<AbsoluteFill>{lecture(volume, style)}</AbsoluteFill>
			{sonSepare && <Audio src={src} trimBefore={Math.round(debutFichier * fps)} playbackRate={vitesse} volume={volume} useWebAudioApi />}
		</>
	);
	return gel ? <Freeze frame={0}>{contenu}</Freeze> : contenu;
}

function PlanVideo({ clip, dureeImages, transitionImages, medias, lookGeneral, apercu }: {
	clip: Clip;
	dureeImages: number;
	transitionImages: number;
	medias: Record<string, Media>;
	lookGeneral: Montage['look'];
	apercu?: boolean;
}) {
	const frame = useCurrentFrame();
	const { fps } = useVideoConfig();
	const look = renduLook(clip.look ?? lookGeneral);
	const eff = styleEffets(clip.effets, frame, dureeImages, fps);
	const tr = styleTransition(clip.transition, frame, transitionImages);
	const media = mediaDe(medias, clip.id, clip.rush_id);
	const accent = zoomAccent(clip.accents ?? [], frame / fps / clip.vitesse);
	const transform = [eff.transform, accent > 1 ? `scale(${accent})` : ''].filter(Boolean).join(' ') || undefined;
	return (
		<AbsoluteFill style={{ overflow: 'hidden', ...tr.style }}>
			<AbsoluteFill style={{ transform, filter: look.filtre }}>
				<Video media={media} entree={clip.entree} vitesse={clip.vitesse} volume={clip.volume} cadrage={clip.cadrage} apercu={apercu} fond={clip.fond} gel={clip.gel} />
				{eff.glitch > 0 && (
					<AbsoluteFill style={{ mixBlendMode: 'screen', opacity: 0.55, transform: `translateX(${eff.glitch * 2.5}%)`, filter: 'hue-rotate(160deg) saturate(3)' }}>
						<Video media={media} entree={clip.entree} vitesse={clip.vitesse} volume={0} cadrage={clip.cadrage} apercu={apercu} fond={clip.fond} gel={clip.gel} />
					</AbsoluteFill>
				)}
			</AbsoluteFill>
			{look.calque && <AbsoluteFill style={{ background: look.calque.couleur, opacity: look.calque.opacite, mixBlendMode: 'soft-light' }} />}
			{eff.overlay > 0 && <AbsoluteFill style={{ background: '#fff', opacity: eff.overlay }} />}
			{tr.noir > 0 && <AbsoluteFill style={{ background: '#000', opacity: tr.noir }} />}
			{tr.blanc > 0 && <AbsoluteFill style={{ background: '#fff', opacity: tr.blanc }} />}
		</AbsoluteFill>
	);
}

/** Zoom d'accent (punch-in) : cadre resserré d'un coup, avec 2 images d'adoucissement. */
export function zoomAccent(accents: Clip['accents'], t: number): number {
	for (const a of accents) {
		if (t < a.t || t > a.t + a.duree) continue;
		const entree = Math.min(1, (t - a.t) / 0.06);
		return 1 + (a.zoom - 1) * entree;
	}
	return 1;
}

/**
 * « Mise en avant » (règle : jamais d'incrustation posée sur un visage) : l'image du dessous est floutée
 * et assombrie, et ce qu'on montre arrive en grand au centre. La voix continue ; le regard va droit dessus.
 */
function MiseEnAvant({ frame, fps, duree, children }: { frame: number; fps: number; duree: number; children: ReactNode }) {
	const entree = interpolate(frame, [0, 0.35 * fps], [0, 1], { extrapolateRight: 'clamp' });
	const sortie = interpolate(frame, [duree * fps - 0.3 * fps, duree * fps], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
	const pop = spring({ frame, fps, config: { damping: 16, stiffness: 170 } });
	const { height } = useVideoConfig();
	const flou = `blur(${(22 * entree * sortie).toFixed(1)}px) brightness(${1 - 0.42 * entree * sortie})`;
	return (
		<AbsoluteFill>
			<AbsoluteFill style={{ backdropFilter: flou, WebkitBackdropFilter: flou }} />
			{/* Un peu au-dessus du centre : la zone des sous-titres (en bas) reste libre */}
			<AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', paddingBottom: height * 0.14, paddingTop: height * 0.04, opacity: sortie, transform: `scale(${0.86 + 0.14 * pop})` }}>{children}</AbsoluteFill>
		</AbsoluteFill>
	);
}

function PlanSuperpose({ s, medias, look, apercu }: { s: Superposition; medias: Record<string, Media>; look: Montage['look']; apercu?: boolean }) {
	const frame = useCurrentFrame();
	const { fps, width, height } = useVideoConfig();
	const duree = (s.sortie - s.entree) / s.vitesse;
	const opacite = interpolate(frame, [0, 0.2 * fps, duree * fps - 0.2 * fps, duree * fps], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
	const l = renduLook(look);
	if (s.style === 'carte') {
		// Mise en avant : la personne qui parle est floutée derrière, le plan montré arrive en grand au centre.
		const portrait = height > width;
		const largeur = width * (portrait ? 0.86 : 0.7);
		const hauteur = portrait ? Math.min(height * 0.5, largeur * 1.25) : Math.min(height * 0.7, largeur * 0.5625);
		return (
			<MiseEnAvant frame={frame} fps={fps} duree={duree}>
				<div style={{ width: largeur, height: hauteur, borderRadius: Math.min(width, height) * 0.03, overflow: 'hidden', position: 'relative', boxShadow: '0 24px 70px rgba(0,0,0,0.55)', filter: l.filtre }}>
					<Video media={mediaDe(medias, s.id, s.rush_id)} entree={s.entree} vitesse={s.vitesse} volume={s.volume} cadrage={s.cadrage} apercu={apercu} />
				</div>
			</MiseEnAvant>
		);
	}
	return (
		<AbsoluteFill style={{ opacity: opacite, filter: l.filtre }}>
			<Video media={mediaDe(medias, s.id, s.rush_id)} entree={s.entree} vitesse={s.vitesse} volume={s.volume} cadrage={s.cadrage} apercu={apercu} />
		</AbsoluteFill>
	);
}

// ------------------------------------------------------------------ textes

const OMBRE = '0 2px 12px rgba(0,0,0,0.55), 0 1px 2px rgba(0,0,0,0.6)';

function animation(t: Texte, frame: number, fps: number, dureeImages: number): { style: CSSProperties; visible: string } {
	const entree = Math.min(0.5 * fps, dureeImages / 3);
	const sortie = interpolate(frame, [dureeImages - 0.35 * fps, dureeImages], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
	const p = interpolate(frame, [0, entree], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
	switch (t.animation) {
		case 'aucune':
			return { style: {}, visible: t.texte };
		case 'glisse':
			return { style: { opacity: p * sortie, transform: `translateY(${(1 - p) * 40}px)` }, visible: t.texte };
		case 'pop': {
			const s = spring({ frame, fps, config: { damping: 11, stiffness: 160 } });
			return { style: { opacity: Math.min(1, s * 2) * sortie, transform: `scale(${0.6 + 0.4 * s})` }, visible: t.texte };
		}
		case 'zoom':
			return { style: { opacity: p * sortie, transform: `scale(${1.25 - 0.25 * p})` }, visible: t.texte };
		case 'machine': {
			const n = Math.floor(interpolate(frame, [0, Math.max(1, Math.min(dureeImages * 0.6, t.texte.length * 0.05 * fps))], [0, t.texte.length], { extrapolateRight: 'clamp' }));
			return { style: { opacity: sortie }, visible: t.texte.slice(0, n) };
		}
		default:
			return { style: { opacity: p * sortie }, visible: t.texte };
	}
}

function BlocTexte({ t, langue, largeur }: { t: Texte; langue: string; largeur: number }) {
	const frame = useCurrentFrame();
	const { fps } = useVideoConfig();
	const texte = { ...t, texte: t.traductions[langue] || t.texte };
	const a = animation(texte, frame, fps, Math.round(t.duree * fps));
	const u = largeur / 1080; // unité relative à la largeur
	const tailles: Record<Texte['style'], number> = { titre: 92, lieu: 44, date: 34, legende: 42, gros: 130, chapitre: 64 };
	const police = famille(t.police ?? (t.style === 'titre' || t.style === 'gros' ? 'Montserrat' : t.style === 'chapitre' ? 'Playfair Display' : 'Inter'));
	const taille = tailles[t.style] * t.taille * u;
	const justif = t.position === 'haut' ? 'flex-start' : t.position === 'bas' ? 'flex-end' : 'center';
	let contenu: ReactNode = a.visible;
	const base: CSSProperties = { fontFamily: police, color: t.couleur, fontSize: taille, lineHeight: 1.1, textShadow: OMBRE, textAlign: 'center', maxWidth: '86%', whiteSpace: 'pre-wrap' };
	if (t.style === 'titre' || t.style === 'gros') base.fontWeight = 900;
	if (t.style === 'gros') base.textTransform = 'uppercase';
	if (t.style === 'date') Object.assign(base, { letterSpacing: '0.3em', textTransform: 'uppercase', fontWeight: 600 });
	if (t.style === 'lieu') {
		Object.assign(base, { fontWeight: 700, textAlign: 'left', background: 'rgba(0,0,0,0.38)', padding: `${0.3 * taille}px ${0.6 * taille}px`, borderRadius: 0.35 * taille, backdropFilter: 'blur(6px)' });
		contenu = (
			<span style={{ display: 'inline-flex', alignItems: 'center', gap: 0.35 * taille }}>
				<svg viewBox="0 0 24 24" width={taille * 0.9} height={taille * 0.9} fill={t.couleur}>
					<path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" />
				</svg>
				{a.visible}
			</span>
		);
	}
	if (t.style === 'legende') Object.assign(base, { fontWeight: 600, background: 'rgba(0,0,0,0.5)', padding: `${0.25 * taille}px ${0.5 * taille}px`, borderRadius: 0.25 * taille });
	if (t.style === 'chapitre') {
		Object.assign(base, { fontWeight: 700, fontStyle: 'italic' });
		contenu = (
			<span style={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 * taille }}>
				<span style={{ width: 1.2 * taille, height: Math.max(2, 0.04 * taille), background: t.couleur }} />
				{a.visible}
				<span style={{ width: 1.2 * taille, height: Math.max(2, 0.04 * taille), background: t.couleur }} />
			</span>
		);
	}
	return (
		<AbsoluteFill style={{ alignItems: t.style === 'lieu' ? 'flex-start' : 'center', justifyContent: justif, padding: `${8 * u * 10}px ${6 * u * 10}px` }}>
			<div style={{ ...base, ...a.style }}>{contenu}</div>
		</AbsoluteFill>
	);
}

// ------------------------------------------------------------------ sous-titres

function SousTitresVue({ montage, largeur }: { montage: Montage; largeur: number }) {
	const frame = useCurrentFrame();
	const { fps } = useVideoConfig();
	const st = montage.sous_titres;
	const lignes: LigneSousTitre[] = st.pistes[st.langue] ?? st.pistes[st.langue_origine] ?? [];
	const t = frame / fps;
	const ligne = lignes.find((l) => t >= l.debut && t < l.fin);
	if (!ligne) return null;
	const s = st.style;
	const u = largeur / 1080;
	if (s.modele === 'reels') return <SousTitreReels ligne={ligne} enValeur={lignes.some((l) => l.cle) ? ligne.cle : ligneEnValeur(ligne.texte, lignes.indexOf(ligne))} t={t} s={s} u={u} />;
	const police = famille(s.police);
	const base = (s.modele === 'gros_centre' ? 76 : s.modele === 'karaoke' ? 64 : 46) * s.taille * u;
	const contour = s.contour ? `${Math.max(2, base * 0.07)}px` : '0';
	const style: CSSProperties = {
		fontFamily: police,
		fontSize: base,
		fontWeight: s.modele === 'classique' ? 600 : 900,
		color: s.couleur,
		textAlign: 'center',
		lineHeight: 1.15,
		maxWidth: '88%',
		WebkitTextStroke: s.modele !== 'encadre' && s.contour ? `${contour} #000` : undefined,
		paintOrder: 'stroke fill',
		textShadow: s.modele === 'encadre' ? undefined : OMBRE,
		textTransform: s.modele === 'karaoke' || s.modele === 'gros_centre' ? 'uppercase' : undefined,
		background: s.modele === 'encadre' ? 'rgba(0,0,0,0.72)' : undefined,
		padding: s.modele === 'encadre' ? `${base * 0.2}px ${base * 0.45}px` : undefined,
		borderRadius: s.modele === 'encadre' ? base * 0.2 : undefined
	};
	let contenu: ReactNode = ligne.texte;
	if (s.modele === 'karaoke' && ligne.mots.length) {
		contenu = ligne.mots.map((m, i) => {
			const actif = t >= m.debut && t < (ligne.mots[i + 1]?.debut ?? ligne.fin);
			return (
				<span key={i} style={{ color: actif ? s.surlignage : s.couleur, display: 'inline-block', transform: actif ? 'scale(1.08)' : undefined, margin: `0 ${base * 0.12}px` }}>
					{m.texte}
				</span>
			);
		});
	}
	const justif = s.position === 'haut' ? 'flex-start' : s.position === 'centre' ? 'center' : 'flex-end';
	return (
		<AbsoluteFill style={{ alignItems: 'center', justifyContent: justif, padding: `${110 * u}px ${40 * u}px` }}>
			<div style={style}>{contenu}</div>
		</AbsoluteFill>
	);
}

/** Mot-clé à mettre en couleur : un mot long et parlant, environ une ligne sur trois. */
const VIDES = /^(parce|comme|alors|quand|toujours|vraiment|beaucoup|maintenant|aujourd|quelque|because|really|actually)/i;
export function ligneEnValeur(texte: string, index: number): boolean {
	if (index % 3 !== 1) return false;
	return texte.split(/\s+/).some((m) => m.replace(/[^\p{L}]/gu, '').length >= 7 && !VIDES.test(m));
}

/** Style « réseaux » (vidéo de référence) : 2-3 mots, gros, gras, au milieu-bas, petit « pop » d'apparition. */
function SousTitreReels({ ligne, enValeur, t, s, u }: { ligne: LigneSousTitre; enValeur: boolean; t: number; s: Montage['sous_titres']['style']; u: number }) {
	const { height, width } = useVideoConfig();
	// En bas (style par défaut) : discret, ne prend pas de place ; au centre : gros, façon réseaux.
	const bas = s.position === 'bas';
	const taille = Math.min(width, height) * (bas ? 0.052 : 0.085) * s.taille;
	const pop = interpolate(t - ligne.debut, [0, 0.12], [0.86, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
	const couleur = enValeur ? s.surlignage : s.couleur;
	const haut = s.position === 'haut' ? 0.16 : 0.58;
	// En vertical, on reste au-dessus des boutons des réseaux sociaux (bas de l'écran).
	const marge = bas ? height * (height > width ? 0.15 : 0.065) : 0;
	return (
		<AbsoluteFill style={{ alignItems: 'center', justifyContent: bas ? 'flex-end' : 'flex-start', paddingTop: bas ? 0 : height * haut, paddingBottom: marge, paddingLeft: 40 * u, paddingRight: 40 * u }}>
			<div
				style={{
					fontFamily: famille(s.police),
					fontSize: taille,
					fontWeight: bas ? 700 : 800,
					letterSpacing: '-0.01em',
					color: couleur,
					textAlign: 'center',
					lineHeight: 1.05,
					maxWidth: '92%',
					transform: `scale(${pop})`,
					WebkitTextStroke: s.contour ? `${Math.max(1.5, taille * 0.035)}px rgba(0,0,0,0.85)` : undefined,
					paintOrder: 'stroke fill',
					textShadow: '0 3px 14px rgba(0,0,0,0.6), 0 1px 3px rgba(0,0,0,0.7)'
				}}
			>
				{ligne.texte.replace(/[.,;:…]+$/, '')}
			</div>
		</AbsoluteFill>
	);
}

// ------------------------------------------------------------------ logos et images

/** Logo à l'écran : arrive avec un petit rebond, repart en fondu, ombre douce. */
function ImageVue({ im: brut, url }: { im: ImageEcran; url: string }) {
	// Une vidéo (ex. capture d'un site) ne doit jamais être lue comme une image fixe (le rendu échouait).
	const im = /\.(mp4|mov|webm)(\?|$)/i.test(url) && !brut.video ? { ...brut, video: true } : brut;
	const frame = useCurrentFrame();
	const { fps, width, height } = useVideoConfig();
	const fin = im.duree * fps;
	const arrivee = im.animation === 'fondu' ? interpolate(frame, [0, 0.3 * fps], [0, 1], { extrapolateRight: 'clamp' }) : spring({ frame, fps, config: { damping: 14, stiffness: 180 } });
	const depart = interpolate(frame, [fin - 0.3 * fps, fin], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
	const marge = Math.min(width, height) * 0.05;
	const p = im.position;
	const style: CSSProperties = {
		position: 'absolute',
		width: width * im.taille,
		top: p.startsWith('haut') ? marge : p === 'centre' ? '50%' : undefined,
		bottom: p.startsWith('bas') ? marge + height * 0.12 : undefined,
		left: p.endsWith('gauche') ? marge : p === 'centre' || p === 'haut' ? '50%' : undefined,
		right: p.endsWith('droite') ? marge : undefined,
		transform: `${p === 'centre' ? 'translate(-50%, -50%) ' : p === 'haut' ? 'translateX(-50%) ' : ''}${im.animation === 'glisse' ? `translateY(${(1 - arrivee) * 30}px)` : `scale(${0.6 + 0.4 * arrivee})`}`,
		opacity: Math.min(1, arrivee * 1.3) * depart,
		filter: 'drop-shadow(0 6px 18px rgba(0,0,0,0.45))'
	};
	if (im.cadre === 'carte') {
		// Capture (site, app) mise en avant : grande au centre, la personne qui parle floutée derrière.
		const portrait = height > width;
		const largeur = width * (portrait ? 0.88 : 0.72);
		const media: CSSProperties = { width: '100%', maxHeight: height * 0.7, objectFit: 'contain', display: 'block' };
		return (
			<MiseEnAvant frame={frame} fps={fps} duree={im.duree}>
				<div style={{ width: largeur, borderRadius: Math.min(width, height) * 0.025, overflow: 'hidden', background: '#fff', boxShadow: '0 24px 70px rgba(0,0,0,0.55)' }}>
					{im.video ? <OffthreadVideo src={url} muted style={media} /> : <Img src={url} style={media} />}
				</div>
			</MiseEnAvant>
		);
	}
	if (im.cadre === 'pastille') {
		const { width: _l, ...reste } = style;
		return (
			<AbsoluteFill>
				<div style={{ ...reste, width: width * im.taille, padding: width * im.taille * 0.12, background: 'rgba(255,255,255,0.96)', borderRadius: width * im.taille * 0.14, boxSizing: 'border-box', filter: 'drop-shadow(0 8px 22px rgba(0,0,0,0.35))' }}>
					<Img src={url} style={{ width: '100%', display: 'block' }} />
				</div>
			</AbsoluteFill>
		);
	}
	return (
		<AbsoluteFill>
			{im.video ? <OffthreadVideo src={url} muted style={style} /> : <Img src={url} style={style} />}
		</AbsoluteFill>
	);
}

/**
 * Encart « étapes » : un téléphone avec la capture de l'étape en cours, et les étapes numérotées
 * qui apparaissent une à une (la capture suit l'étape). Sobre : fond sombre translucide, accent orange.
 */
function EncartVue({ e, audios }: { e: Encart; audios: Record<string, string> }) {
	const frame = useCurrentFrame();
	const { fps, width, height } = useVideoConfig();
	const t = frame / fps;
	const portrait = height > width;
	const u = Math.min(width, height) / 1080;
	const n = Math.max(1, e.etapes.length);
	const parEtape = (e.duree - 0.6) / n;
	const active = Math.min(n - 1, Math.floor(Math.max(0, t - 0.4) / parEtape));
	const entree = spring({ frame, fps, config: { damping: 16, stiffness: 150 } });
	const sortie = interpolate(frame, [e.duree * fps - 0.35 * fps, e.duree * fps], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
	const captures = e.captures.filter((c) => audios[c]);
	const capture = captures.length ? captures[Math.min(captures.length - 1, active)] : null;
	const telephoneH = (portrait ? height * 0.36 : height * 0.62);
	const telephoneL = telephoneH * 0.48;
	return (
		<MiseEnAvant frame={frame} fps={fps} duree={e.duree}>
			<div
				style={{
					display: 'flex',
					flexDirection: portrait ? 'row' : 'row',
					alignItems: 'center',
					gap: 28 * u,
					padding: 26 * u,
					borderRadius: 34 * u,
					background: 'rgba(15,15,20,0.78)',
					backdropFilter: 'blur(14px)',
					boxShadow: '0 24px 60px rgba(0,0,0,0.45)',
					opacity: sortie,
					maxWidth: portrait ? width * 0.92 : width * 0.72
				}}
			>
				{capture && (
					<div style={{ width: telephoneL, height: telephoneH, borderRadius: telephoneL * 0.14, border: `${6 * u}px solid #111`, overflow: 'hidden', background: '#000', flexShrink: 0, boxShadow: '0 0 0 2px rgba(255,255,255,0.15)' }}>
						<Img src={adresse(audios[capture])} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />
					</div>
				)}
				<div style={{ fontFamily: famille('Inter'), color: '#fff', minWidth: 0 }}>
					{(e.titre || e.icone) && (
						<div style={{ display: 'flex', alignItems: 'center', gap: 14 * u, marginBottom: 18 * u }}>
							{e.icone && audios[e.icone] && <Img src={adresse(audios[e.icone])} style={{ width: 56 * u, height: 56 * u, borderRadius: 14 * u }} />}
							{e.titre && <div style={{ fontSize: 38 * u, fontWeight: 800, lineHeight: 1.1 }}>{e.titre}</div>}
						</div>
					)}
					{e.etapes.map((etape, i) => {
						const apparition = interpolate(t, [0.3 + i * parEtape, 0.6 + i * parEtape], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
						const enCours = i === active;
						return (
							<div key={i} style={{ display: 'flex', alignItems: 'center', gap: 14 * u, margin: `${10 * u}px 0`, opacity: apparition * (enCours ? 1 : 0.55), transform: `translateX(${(1 - apparition) * 24}px)` }}>
								<span style={{ width: 44 * u, height: 44 * u, borderRadius: 99, background: enCours ? '#ff5c35' : 'rgba(255,255,255,0.18)', display: 'grid', placeItems: 'center', fontSize: 24 * u, fontWeight: 800, flexShrink: 0 }}>{i + 1}</span>
								<span style={{ fontSize: 30 * u, fontWeight: enCours ? 700 : 500, lineHeight: 1.2 }}>{etape}</span>
							</div>
						);
					})}
				</div>
			</div>
		</MiseEnAvant>
	);
}

// ------------------------------------------------------------------ musique

function PisteMusique({ m, url, parole, fps, apercu }: { m: Montage['musiques'][number]; url: string; parole: [number, number][]; fps: number; apercu?: boolean }) {
	// useWebAudioApi : sur iPad / iPhone, Safari ignore le volume d'un lecteur audio (toujours 100 %) ;
	// en passant par la table de mixage du navigateur (Web Audio), le volume réglé est respecté.
	return (
		<Audio
			useWebAudioApi={apercu}
			src={url}
			trimBefore={Math.round(m.entree * fps)}
			volume={(f) => volumeMusique(m, parole, m.debut + f / fps)}
		/>
	);
}

// ------------------------------------------------------------------ composition

export function MontageVideo({ montage, medias, audios, apercu }: ProprietesMontage) {
	const { fps, width } = useVideoConfig();
	const [attente] = useState(() => delayRender('Chargement des polices'));
	useEffect(() => {
		void chargerPolices().finally(() => continueRender(attente));
	}, [attente]);
	const places = placer(montage.clips);
	// La musique baisse aussi pendant la voix off.
	const parole: [number, number][] = [...montage.parole, ...montage.sons.map((v) => [v.debut, v.debut + v.duree] as [number, number])];
	return (
		<AbsoluteFill style={{ background: '#000' }}>
			{places.map((p) => {
				const debut = enImages(p.debut, fps);
				const duree = Math.max(1, enImages(p.debut + p.duree, fps) - debut);
				return (
					<Sequence key={p.clip.id} from={debut} durationInFrames={duree} premountFor={apercu ? Math.round(fps * 1.5) : 0}>
						<PlanVideo clip={p.clip} dureeImages={duree} transitionImages={enImages(p.transition, fps)} medias={medias} lookGeneral={montage.look} apercu={apercu} />
					</Sequence>
				);
			})}
			{montage.superpositions.map((s) => (
				<Sequence key={s.id} from={enImages(s.debut, fps)} durationInFrames={Math.max(1, enImages((s.sortie - s.entree) / s.vitesse, fps))} premountFor={apercu ? fps : 0}>
					<PlanSuperpose s={s} medias={medias} look={montage.look} apercu={apercu} />
				</Sequence>
			))}
			{montage.textes.map((t) => (
				<Sequence key={t.id} from={enImages(t.debut, fps)} durationInFrames={Math.max(1, enImages(t.duree, fps))}>
					<BlocTexte t={t} langue={montage.sous_titres.langue} largeur={width} />
				</Sequence>
			))}
			{(montage.images ?? []).map((im) =>
				audios[im.image_id] ? (
					<Sequence key={im.id} from={enImages(im.debut, fps)} durationInFrames={Math.max(1, enImages(im.duree, fps))}>
						<ImageVue im={im} url={adresse(audios[im.image_id])} />
					</Sequence>
				) : null
			)}
			{(montage.encarts ?? []).map((e) => (
				<Sequence key={e.id} from={enImages(e.debut, fps)} durationInFrames={Math.max(1, enImages(e.duree, fps))}>
					<EncartVue e={e} audios={audios} />
				</Sequence>
			))}
			{montage.sous_titres.actif && <SousTitresVue montage={montage} largeur={width} />}
			{montage.sons.map((v) =>
				audios[v.son_id] ? (
					<Sequence key={v.id} from={enImages(v.debut, fps)} durationInFrames={Math.max(1, enImages(v.duree, fps))}>
						<Audio src={adresse(audios[v.son_id])} trimBefore={Math.round(v.entree * fps)} volume={v.volume} useWebAudioApi={apercu} />
					</Sequence>
				) : null
			)}
			{montage.musiques.map((m) =>
				audios[m.musique_id] ? (
					<Sequence key={m.id} from={enImages(m.debut, fps)} durationInFrames={Math.max(1, enImages(m.duree, fps))}>
						<PisteMusique m={m} url={adresse(audios[m.musique_id])} parole={parole} fps={fps} apercu={apercu} />
					</Sequence>
				) : null
			)}
		</AbsoluteFill>
	);
}
