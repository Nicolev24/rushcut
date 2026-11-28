import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { suivreSession } from './auth';
import { MODE_DEV } from './config';
import { useChemin } from './navigation';
import Connexion from './pages/Connexion';
import Projets from './pages/Projets';
import PageProjet from './pages/Projet';

export default function App() {
	const [session, setSession] = useState<Session | null | undefined>(MODE_DEV ? ({} as Session) : undefined);
	const chemin = useChemin();

	useEffect(() => {
		if (MODE_DEV) return;
		return suivreSession(setSession);
	}, []);

	if (session === undefined) return <div className="grid min-h-dvh place-items-center text-doux">Chargement…</div>;
	if (!session) return <Connexion />;

	const m = /^\/projet\/([a-z0-9]+)/.exec(chemin);
	if (m) return <PageProjet id={m[1]} />;
	return <Projets />;
}
