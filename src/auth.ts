import { createClient, type Session } from '@supabase/supabase-js';
import { MODE_DEV, SUPABASE_CLE_PUBLIQUE, SUPABASE_URL } from './config';

export const supabase = createClient(SUPABASE_URL, SUPABASE_CLE_PUBLIQUE, {
	auth: { persistSession: true, autoRefreshToken: true, storageKey: 'rushcut-session' }
});

export async function jetonActuel(): Promise<string | null> {
	if (MODE_DEV) return 'dev';
	const { data } = await supabase.auth.getSession();
	return data.session?.access_token ?? null;
}

export async function seConnecter(email: string, motDePasse: string): Promise<string | null> {
	const { error } = await supabase.auth.signInWithPassword({ email, password: motDePasse });
	if (!error) return null;
	if (/invalid/i.test(error.message)) return 'E-mail ou mot de passe incorrect.';
	if (/network|fetch/i.test(error.message)) return "Pas de connexion internet. Vérifie ton réseau.";
	return 'Connexion impossible pour le moment. Réessaie dans un instant.';
}

export function seDeconnecter() {
	return supabase.auth.signOut();
}

export function suivreSession(rappel: (s: Session | null) => void) {
	supabase.auth.getSession().then(({ data }) => rappel(data.session));
	const { data } = supabase.auth.onAuthStateChange((_e, s) => rappel(s));
	return () => data.subscription.unsubscribe();
}
