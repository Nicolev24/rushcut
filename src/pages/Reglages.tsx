// Réglages : brancher l'IA (abonnement Claude), aide, à propos.
import { useEffect, useState } from 'react';
import { Retour } from '../composants/Icones';
import { taille } from '../format';
import { poidsCoffre } from '../local/coffre';
import { aller } from '../navigation';

export default function Reglages() {
	const [poids, setPoids] = useState<number | null>(null);
	useEffect(() => {
		poidsCoffre().then(setPoids, () => setPoids(null));
	}, []);
	return (
		<main className="mx-auto max-w-2xl px-4 pb-16 sm:px-6">
			<header className="haut-sur flex items-center gap-3 pb-5">
				<button className="bouton-icone shrink-0" onClick={() => aller('/')} aria-label="Retour">
					<Retour />
				</button>
				<h1 className="text-2xl font-bold">Réglages</h1>
			</header>

			<section className="space-y-3 rounded-3xl bg-surface p-5">
				<h2 className="text-lg font-bold">Brancher l’IA (ton abonnement Claude)</h2>
				<p className="text-doux">
					Sans ce branchement, RushCut monte quand même tes vidéos, avec des règles automatiques (transcription, qualité, rythme). Avec ton abonnement Claude, l’IA regarde tes images, choisit
					les meilleurs passages, comprend ton brief, et tu peux modifier le montage en lui parlant et traduire les sous-titres. Coût : 0 € en plus de ton abonnement.
				</p>
				<ol className="list-inside list-decimal space-y-2">
					<li>
						Sur ton PC, ouvre l’application <strong>Claude</strong>, onglet <strong>Code</strong>, et demande : « crée-moi un jeton d’abonnement avec claude setup-token ». Suis ce qu’il te dit et
						<strong> copie le jeton</strong> obtenu (il commence par <code>sk-ant-oat</code>).
					</li>
					<li>
						Ouvre <strong>github.com/Nicolev24/rushcut/settings/secrets/actions</strong>, touche <strong>New repository secret</strong>.
					</li>
					<li>
						Name : <code>CLAUDE_CODE_OAUTH_TOKEN</code> — Secret : colle le jeton — <strong>Add secret</strong>.
					</li>
				</ol>
				<p className="text-sm text-doux">
					Si ta mini-entreprise utilise déjà ce jeton, tu peux recoller le même (s’il est encore dans ton gestionnaire de mots de passe). Le jeton ne passe jamais par l’app : il reste dans GitHub.
				</p>
			</section>

			<section className="mt-4 space-y-2 rounded-3xl bg-surface p-5">
				<h2 className="text-lg font-bold">Comment ça marche</h2>
				<ul className="list-inside list-disc space-y-1 text-doux">
					<li>L’app garde une copie de tes vidéos sur cet appareil{poids ? ` (${taille(poids)} en ce moment)` : ''} : tu n’as pas à les réimporter. Supprimer un projet libère sa place ; tes vidéos dans Photos ne sont jamais touchées.</li>
					<li>Sur iPhone et iPad, ouvre RushCut depuis son icône sur l’écran d’accueil : Safari efface parfois les fichiers d’un site peu visité.</li>
					<li>L’analyse (parole, images, qualité) n’est faite qu’une fois par vidéo, sur les machines gratuites de GitHub.</li>
					<li>À l’export, l’app relit seulement les passages utilisés, en pleine qualité (jusqu’en 4K).</li>
					<li>Une fois ta vidéo téléchargée, tu peux retirer les rushes du projet (bouton dans « Exporter »).</li>
				</ul>
			</section>
		</main>
	);
}
