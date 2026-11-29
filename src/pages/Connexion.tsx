import { useState, type FormEvent } from 'react';
import { seConnecter } from '../auth';
import { Film } from '../composants/Icones';

export default function Connexion() {
	const [email, setEmail] = useState('');
	const [mdp, setMdp] = useState('');
	const [erreur, setErreur] = useState<string | null>(null);
	const [attente, setAttente] = useState(false);

	async function envoyer(e: FormEvent) {
		e.preventDefault();
		setAttente(true);
		setErreur(await seConnecter(email.trim(), mdp));
		setAttente(false);
	}

	return (
		<main className="haut-sur bas-sur grid min-h-dvh place-items-center px-6">
			<form onSubmit={envoyer} className="w-full max-w-sm space-y-4">
				<div className="mb-8 flex flex-col items-center gap-3 text-center">
					<div className="grid size-16 place-items-center rounded-3xl bg-accent text-white">
						<Film className="size-8" />
					</div>
					<h1 className="text-3xl font-bold">RushCut</h1>
					<p className="text-doux">Ton monteur vidéo automatique</p>
				</div>
				<input className="champ" type="email" autoComplete="email" placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} required />
				<input className="champ" type="password" autoComplete="current-password" placeholder="Mot de passe" value={mdp} onChange={(e) => setMdp(e.target.value)} required />
				{erreur && <p className="rounded-2xl bg-erreur/10 px-4 py-3 text-erreur">{erreur}</p>}
				<button className="bouton-principal w-full" disabled={attente}>
					{attente ? 'Connexion…' : 'Se connecter'}
				</button>
				<p className="text-center text-sm text-doux">Même compte que ton tableau de bord.</p>
			</form>
		</main>
	);
}
