// Aperçu du montage (Remotion Player) avec des contrôles tactiles simples.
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

const Apercu = forwardRef<ApercuRef, { montage: Montage; medias: Record<string, Media>; audios: Record<string, string>; onTemps?: (s: number) => void; hauteurMax?: string }>(
	function Apercu({ montage, medias, audios, onTemps, hauteurMax = '45dvh' }, ref) {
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
			<div className="flex flex-col items-center gap-2">
				<div className="relative w-full" style={{ maxHeight: hauteurMax }}>
					<div className="mx-auto overflow-hidden rounded-xl bg-black" style={{ aspectRatio: `${width}/${height}`, maxHeight: hauteurMax, maxWidth: '100%' }}>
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
							renderLoading={() => <div className="grid size-full place-items-center text-sm text-doux">Chargement…</div>}
							errorFallback={() => <div className="grid size-full place-items-center p-4 text-center text-sm text-doux">L’aperçu n’a pas pu se charger. Recharge la page.</div>}
						/>
					</div>
				</div>
				<div className="flex w-full items-center justify-center gap-4 text-sm tabular-nums">
					<span className="w-16 text-right text-doux">{horloge(t)}</span>
					<button
						className="grid size-12 place-items-center rounded-full bg-texte text-fond active:scale-95"
						onClick={() => joueur.current?.toggle()}
						aria-label={lecture ? 'Pause' : 'Lecture'}
					>
						{lecture ? (
							<svg viewBox="0 0 24 24" className="size-6" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
						) : (
							<svg viewBox="0 0 24 24" className="ml-0.5 size-6" fill="currentColor"><path d="M7 4v16l13-8z" /></svg>
						)}
					</button>
					<span className="w-16 text-doux">{horloge(duree / fps)}</span>
				</div>
			</div>
		);
	}
);

export default Apercu;
