// Aperçu du montage (Remotion Player). Il prend toute la place disponible (comme CapCut),
// avec une barre de lecture fine en dessous.
import { Player, type PlayerRef } from '@remotion/player';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { Montage } from '../../montage/schema';
import { MontageVideo, type Media } from '../../montage/rendu/Composition';
import { dimensions, dureeImages } from '../../montage/rendu/dimensions';

export interface ApercuRef {
	lire: () => void;
	pause: () => void;
	basculer: () => void;
	aller: (secondes: number) => void;
	temps: () => number;
	enLecture: () => boolean;
}

function horloge(s: number) {
	const m = Math.floor(s / 60);
	const r = s - m * 60;
	return `${m}:${r.toFixed(1).padStart(4, '0')}`;
}

const Apercu = forwardRef<ApercuRef, { montage: Montage; medias: Record<string, Media>; audios: Record<string, string>; onTemps?: (s: number) => void }>(function Apercu(
	{ montage, medias, audios, onTemps },
	ref
) {
	const joueur = useRef<PlayerRef>(null);
	const [lecture, setLecture] = useState(false);
	const [t, setT] = useState(0);
	const { width, height } = dimensions(montage.format, '720p');
	const duree = dureeImages(montage);
	const fps = montage.fps;
	const props = useMemo(() => ({ montage, medias, audios, apercu: true }), [montage, medias, audios]);

	useImperativeHandle(ref, () => ({
		lire: () => joueur.current?.play(),
		pause: () => joueur.current?.pause(),
		basculer: () => joueur.current?.toggle(),
		aller: (s: number) => joueur.current?.seekTo(Math.max(0, Math.min(duree - 1, Math.round(s * fps)))),
		temps: () => (joueur.current?.getCurrentFrame() ?? 0) / fps,
		enLecture: () => joueur.current?.isPlaying() ?? false
	}));

	useEffect(() => {
		const j = joueur.current;
		if (!j) return;
		// Au plus ~12 mises à jour par seconde : la timeline reste fluide sur iPad.
		let dernier = 0;
		const surImage = (e: { detail: { frame: number } }) => {
			const maintenant = performance.now();
			if (maintenant - dernier < 80 && j.isPlaying()) return;
			dernier = maintenant;
			setT(e.detail.frame / fps);
			onTemps?.(e.detail.frame / fps);
		};
		const surLecture = () => setLecture(true);
		const surPause = () => setLecture(false);
		j.addEventListener('frameupdate', surImage);
		j.addEventListener('play', surLecture);
		j.addEventListener('pause', surPause);
		j.addEventListener('ended', surPause);
		return () => {
			j.removeEventListener('frameupdate', surImage);
			j.removeEventListener('play', surLecture);
			j.removeEventListener('pause', surPause);
			j.removeEventListener('ended', surPause);
		};
	}, [fps, onTemps]);

	return (
		<div className="flex h-full min-h-0 flex-col">
			{/* La zone mesure sa taille (container query) : la vidéo y tient toujours entière. */}
			<div className="grid min-h-0 flex-1 place-items-center" style={{ containerType: 'size' }}>
				<div
					className="overflow-hidden rounded-lg bg-black shadow-2xl"
					style={{ width: `min(100cqw, calc(100cqh * ${width / height}))`, aspectRatio: `${width} / ${height}` }}
				>
					<Player
						ref={joueur}
						component={MontageVideo}
						inputProps={props}
						durationInFrames={duree}
						fps={fps}
						compositionWidth={width}
						compositionHeight={height}
						style={{ width: '100%', height: '100%' }}
						acknowledgeRemotionLicense
						clickToPlay
						doubleClickToFullscreen
						spaceKeyToPlayOrPause
						bufferStateDelayInMilliseconds={300}
						// Pistes audio débloquées au premier toucher (Safari) : le son de chaque plan passe par elles.
						numberOfSharedAudioTags={24}
						renderLoading={() => <div className="grid size-full place-items-center text-sm text-doux">Chargement…</div>}
						errorFallback={() => <div className="grid size-full place-items-center p-4 text-center text-sm text-doux">L’aperçu n’a pas pu se charger. Recharge la page.</div>}
					/>
				</div>
			</div>
			<div className="flex shrink-0 items-center justify-between gap-3 px-1 pt-1.5 text-xs tabular-nums">
				<span className="text-doux">
					<span className="text-texte">{horloge(t)}</span> / {horloge(duree / fps)}
				</span>
				<button className="grid size-10 place-items-center rounded-full bg-texte text-fond active:scale-95" onClick={() => joueur.current?.toggle()} aria-label={lecture ? 'Pause' : 'Lecture'}>
					{lecture ? (
						<svg viewBox="0 0 24 24" className="size-5" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
					) : (
						<svg viewBox="0 0 24 24" className="ml-0.5 size-5" fill="currentColor"><path d="M7 4v16l13-8z" /></svg>
					)}
				</button>
				<button className="text-doux" onClick={() => joueur.current?.requestFullscreen()} aria-label="Plein écran">
					<svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
				</button>
			</div>
		</div>
	);
});

export default Apercu;
