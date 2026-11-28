// Valeurs publiques (pas des secrets) : l'adresse Supabase et sa clé « publishable ».
export const SUPABASE_URL = 'https://tscxtmqnxffvpyzkepwt.supabase.co';
export const SUPABASE_CLE_PUBLIQUE = 'sb_publishable_IZGe8xk-XiW5f5nU7I64zQ_FgQl2Fn6';
/** En essai local (`npm run dev` + `wrangler dev`), on saute la connexion. */
export const MODE_DEV = import.meta.env.DEV && import.meta.env.VITE_SANS_CONNEXION === '1';
