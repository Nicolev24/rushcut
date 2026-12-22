// Dit clairement si les vidéos du projet sont gardées dans l'app sur cet appareil.
import { useSyncExternalStore } from 'react';
import type { Rush } from '../api';
import { abonnerCoffre, copieEnCours, etatCoffre, versionCoffre } from '../local/coffre';

export default function EtatVideos({ rushes }: { rushes: Rush[] }) {
	useSyncExternalStore(abonnerCoffre, versionCoffre);
	const locales = rushes.filter((r) => r.source === 'local');
	if (!locales.length) return null;
	const compte = (e: string | null) => locales.filter((r) => etatCoffre(r.id) === e).length;
	const c = copieEnCours();
	const gardees = compte('garde');
	const pleines = compte('plein');
	const total = locales.length;
	if (c)
		return (
			<div className="mb-4 rounded-2xl bg-surface px-4 py-3 text-sm" role="status">
				<p>Enregistrement dans l’app : {gardees} sur {total}. Garde l’app ouverte encore un instant.</p>
				<div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
					<div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${Math.round(((gardees + c.progres) / total) * 100)}%` }} />
				</div>
			</div>
		);
	if (gardees === total) return <p className="mb-4 px-1 text-sm text-ok">✓ {total > 1 ? 'Tes fichiers sont gardés' : 'Ton fichier est gardé'} dans l’app, sur cet appareil : rien à réimporter.</p>;
	const manque = total - gardees;
	return (
		<p className="mb-4 rounded-2xl bg-alerte/10 px-4 py-3 text-sm text-alerte" role="status">
			{pleines > 0
				? `Pas assez de place sur cet appareil pour garder ${pleines} fichier${pleines > 1 ? 's' : ''}. Libère de l’espace ou supprime un ancien projet, sinon il faudra ${pleines > 1 ? 'les' : 'le'} rechoisir à l’export.`
				: `${manque} fichier${manque > 1 ? 's ne sont pas gardés' : ' n’est pas gardé'} sur cet appareil. Importe-${manque > 1 ? 'les' : 'le'} une dernière fois ici : ensuite l’app ${manque > 1 ? 'les' : 'le'} retrouvera seule.`}
		</p>
	);
}
