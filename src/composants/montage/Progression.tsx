// Écran d'attente pendant que l'IA travaille (analyse, choix des passages, construction).
export interface Generation {
	id: string;
	type: string;
	statut: 'attente' | 'en_cours' | 'fini' | 'erreur';
	etape: string | null;
	progression: number;
	message: string | null;
	cree_le: string;
	maj_le: string;
}

const ETAPES_MONTAGE = [
	{ cle: 'file', nom: 'Démarrage' },
	{ cle: 'ecoute', nom: 'Écoute de tout ce qui est dit' },
	{ cle: 'regard', nom: 'L’IA regarde tes vidéos' },
	{ cle: 'choix', nom: 'Choix des meilleurs moments' },
	{ cle: 'construction', nom: 'Montage, sous-titres et musique' }
];

export function indexEtape(etape: string | null): number {
	const e = (etape ?? '').toLowerCase();
	if (e.includes('construction') || e.includes('logos')) return 4;
	if (/choi|compare|monte les|modifie|traduction/.test(e)) return 3;
	if (e.includes('regarde')) return 2;
	if (/écoute|qui parle|relit|vidéos/.test(e)) return 1;
	return 0;
}

export default function Progression({ g, onFermer }: { g: Generation; onFermer?: () => void }) {
	const actuelle = indexEtape(g.etape);
	const depuis = Math.round((Date.now() - Date.parse(g.cree_le)) / 1000);
	const titre = g.type === 'chat' ? 'L’IA modifie ton montage' : g.type === 'traduction' ? 'Traduction en cours' : 'Ton montage se prépare';
	const etapes = g.type === 'montage' ? ETAPES_MONTAGE : [ETAPES_MONTAGE[0], { cle: 'ia', nom: g.type === 'chat' ? 'L’IA applique ta demande' : 'Traduction des sous-titres et des textes' }];
	const indexAffiche = g.type === 'montage' ? actuelle : actuelle >= 3 ? 1 : 0;
	return (
		<div className="mx-auto max-w-md space-y-6 py-8">
			<div className="text-center">
				<div className="mx-auto mb-4 size-14 animate-spin rounded-full border-4 border-surface-2 border-t-accent" />
				<h2 className="text-2xl font-bold">{titre}</h2>
				<p className="mt-2 text-doux">
					{g.statut === 'attente' ? 'Démarrage (environ 1 minute)…' : g.etape ? `${g.etape.charAt(0).toUpperCase()}${g.etape.slice(1)}…` : 'En cours…'}
				</p>
			</div>
			<div className="h-2 overflow-hidden rounded-full bg-surface-2">
				<div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(4, g.progression * 100)}%` }} />
			</div>
			<ol className="space-y-3">
				{etapes.map((e, i) => (
					<li key={e.cle} className={`flex items-center gap-3 ${i > indexAffiche ? 'text-doux' : ''}`}>
						<span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold ${i < indexAffiche ? 'bg-ok text-black' : i === indexAffiche ? 'bg-accent text-white' : 'bg-surface-2'}`}>
							{i < indexAffiche ? '✓' : i + 1}
						</span>
						{e.nom}
					</li>
				))}
			</ol>
			<p className="text-center text-sm text-doux">
				Tu peux fermer l’app et revenir plus tard : le travail continue tout seul. L’analyse d’une vidéo n’est faite qu’une fois. {depuis > 60 ? `(${Math.floor(depuis / 60)} min écoulée${depuis >= 120 ? 's' : ''})` : ''}
			</p>
			{onFermer && (
				<button className="bouton-secondaire w-full" onClick={onFermer}>
					Retour
				</button>
			)}
		</div>
	);
}
