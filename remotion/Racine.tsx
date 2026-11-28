// Point d'entrée Remotion pour l'export (rendu sur GitHub Actions).
import { Composition } from 'remotion';
import { MontageVideo, type ProprietesMontage } from '../src/montage/rendu/Composition';
import { dimensions, dureeImages, type Qualite } from '../src/montage/rendu/dimensions';
import { Montage } from '../src/montage/schema';

const defaut: ProprietesMontage & { qualite: Qualite } = { montage: Montage.parse({}), medias: {}, audios: {}, qualite: '1080p' };

export function Racine() {
	return (
		<Composition
			id="Montage"
			component={MontageVideo}
			defaultProps={defaut}
			durationInFrames={30}
			fps={30}
			width={1920}
			height={1080}
			calculateMetadata={({ props }) => {
				const m = Montage.parse(props.montage);
				const d = dimensions(m.format, (props as { qualite?: Qualite }).qualite ?? '1080p');
				return { durationInFrames: dureeImages(m), fps: m.fps, width: d.width, height: d.height, props: { ...props, montage: m } };
			}}
		/>
	);
}
