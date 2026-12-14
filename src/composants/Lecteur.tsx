import { useEffect, useRef, useState } from 'react';
import { estPhotoRush, type Rush } from '../api';
import { date, duree, taille } from '../format';
import { Fermer, Poubelle } from './Icones';
import { lienOriginal } from '../local/file';

export default function Lecteur({ rush, onFermer, onSupprimer }: { rush: Rush; onFermer: () => void; onSupprimer: () => void }) {
	const video = useRef<HTMLVideoElement>(null);
	const [confirmer, setConfirmer] = useState(false);
	const [erreur, setErreur] = useState(false);
	const m = rush.metadonnees;
	const photo = estPhotoRush(rush);
	const source = lienOriginal(rush.id) ?? rush.proxy;
	const imagePhoto = lienOriginal(rush.id) ?? rush.miniature;

	useEffect(() => {
		const touche = (e: KeyboardEvent) => e.key === 'Escape' && onFermer();
		window.addEventListener('keydown', touche);
		document.body.style.overflow = 'hidden';
		return () => {
			window.removeEventListener('keydown', touche);
			document.body.style.overflow = '';
		};
	}, [onFermer]);

	const infos: [string, string][] = [];
	if (m && photo) {
		infos.push(['Type', 'Photo']);
		infos.push(['Taille', `${m.largeur}×${m.hauteur}`]);
		if (m.date_prise) infos.push(['Prise le', date(m.date_prise)]);
	} else if (m) {
		infos.push(['Durée', duree(m.duree)]);
		infos.push(['Original', `${m.largeur}×${m.hauteur} · ${Math.round(m.fps)} i/s`]);
		infos.push(['Couleurs', m.dolby_vision ? 'Dolby Vision (converti)' : m.hdr ? `HDR ${m.hdr} (converti)` : 'SDR']);
		if (m.date_prise) infos.push(['Filmé le', date(m.date_prise)]);
		if (m.appareil) infos.push(['Appareil', m.appareil]);
		infos.push(['Son', m.son ? 'Oui' : 'Pas de son']);
	}
	infos.push([rush.source === 'local' ? 'Fichier d’origine' : 'Taille envoyée', taille(rush.taille)]);

	return (
		<div className="fixed inset-0 z-40 flex flex-col bg-black/95 backdrop-blur" role="dialog" aria-modal="true" aria-label={rush.nom_fichier}>
			<div className="flex items-center gap-3 px-4 haut-sur pb-3">
				<p className="min-w-0 flex-1 truncate font-semibold">{rush.nom_fichier}</p>
				<button className="bouton-icone" onClick={() => setConfirmer(true)} aria-label="Supprimer ce rush">
					<Poubelle />
				</button>
				<button className="bouton-icone" onClick={onFermer} aria-label="Fermer">
					<Fermer />
				</button>
			</div>

			<div className="flex min-h-0 flex-1 items-center justify-center px-2">
				{photo ? (
					imagePhoto ? (
						<img src={imagePhoto} alt="" className="max-h-full max-w-full rounded-xl" />
					) : (
						<p className="text-doux">Cette photo est sur ton autre appareil. Rechoisis-la ici pour la voir.</p>
					)
				) : source && !erreur ? (
					<video
						ref={video}
						src={source}
						poster={rush.miniature ?? undefined}
						controls
						playsInline
						autoPlay
						className="max-h-full max-w-full rounded-xl"
						onError={() => setErreur(true)}
					/>
				) : (
					<div className="max-w-sm space-y-3 text-center">
						{rush.miniature && <img src={rush.miniature} alt="" className="mx-auto max-h-[40dvh] rounded-xl" />}
						<p className="text-doux">{erreur ? 'Lecture impossible pour le moment.' : 'Cette vidéo est sur ton autre appareil. Rechoisis-la ici (bouton « Ajouter des vidéos ») pour la voir, ou attends que son aperçu web soit prêt.'}</p>
					</div>
				)}
			</div>

			<div className="space-y-3 px-4 pt-3 bas-sur">
				{!photo && rush.vignettes && m?.intervalle_vignettes && (
					<div className="overflow-x-auto rounded-xl">
						<button
							className="block h-12"
							aria-label="Aller à un moment de la vidéo"
							onClick={(e) => {
								const r = e.currentTarget.getBoundingClientRect();
								const part = (e.clientX - r.left) / r.width;
								if (video.current && m) video.current.currentTime = part * m.duree;
							}}
						>
							<img src={rush.vignettes} alt="" className="h-12 max-w-none" />
						</button>
					</div>
				)}
				<dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
					{infos.map(([k, v]) => (
						<div key={k} className="flex gap-2">
							<dt className="text-doux">{k}</dt>
							<dd className="truncate">{v}</dd>
						</div>
					))}
				</dl>
			</div>

			{confirmer && (
				<div className="fixed inset-0 z-50 grid place-items-center bg-black/70 px-6" onClick={() => setConfirmer(false)}>
					<div className="w-full max-w-sm rounded-3xl bg-surface p-6" onClick={(e) => e.stopPropagation()}>
						<h2 className="mb-2 text-xl font-bold">Supprimer ce rush ?</h2>
						<p className="mb-5 text-doux">Il sera retiré du projet et effacé du serveur.</p>
						<div className="flex gap-3">
							<button className="bouton-secondaire flex-1" onClick={() => setConfirmer(false)}>
								Annuler
							</button>
							<button className="bouton flex-1 bg-erreur text-white" onClick={onSupprimer}>
								Supprimer
							</button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
