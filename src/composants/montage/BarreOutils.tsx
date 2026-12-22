// Barre d'outils du bas, comme dans CapCut / VN : les outils principaux, et quand on touche un
// élément de la timeline, ses outils à lui (avec une flèche pour revenir).
import type { ReactNode } from 'react';
import { arretSurImage, deplacerClip, dupliquerClip, incrusterPhoto, photoPleinEcran, supprimerClip } from '../../editeur/actions';
import { modifier, nid, selectionner, type Selection } from '../../editeur/etat';
import { couperA } from '../../montage/plan';
import type { Montage } from '../../montage/schema';
import { Ic } from './ui';

interface Bouton {
	cle: string;
	nom: string;
	icone: ReactNode;
	action?: () => void;
	danger?: boolean;
}

export default function BarreOutils({
	montage,
	selection,
	temps,
	panneau,
	ouvrir,
	message,
	estPhoto
}: {
	montage: Montage;
	selection: Selection | null;
	temps: number;
	panneau: string | null;
	ouvrir: (p: string | null) => void;
	message: (m: string) => void;
	estPhoto: (rushId: string) => boolean;
}) {
	const couper = () => {
		const r = couperA(montage.clips, temps, () => nid('c'));
		if (!r) return message('Place la tête de lecture à l’intérieur d’un plan.');
		modifier((m) => ({ ...m, clips: r }), { plans: true });
	};

	let titre: string | null = null;
	let boutons: Bouton[];
	if (selection?.type === 'clip') {
		const id = selection.id;
		const photo = estPhoto(montage.clips.find((c) => c.id === id)?.rush_id ?? '');
		titre = photo ? 'Photo' : 'Plan';
		const incruster = () => {
			const r = incrusterPhoto(montage, id, () => nid('s'));
			if (!r) return message('Il faut au moins une vidéo à côté pour poser la photo dessus.');
			modifier(() => r.montage, { plans: true });
			selectionner({ type: 'superposition', id: r.id });
			message('La photo s’affiche en petit, par-dessus la vidéo.');
		};
		boutons = [
			...(photo ? [{ cle: 'incruster', nom: 'Incruster', icone: Ic.cadrage, action: incruster }] : []),
			{ cle: 'couper', nom: 'Couper', icone: Ic.ciseaux, action: couper },
			{ cle: 'montage', nom: 'Réglages', icone: Ic.vitesse },
			{ cle: 'cadrage', nom: 'Cadrage', icone: Ic.cadrage },
			{ cle: 'effets', nom: 'Effets', icone: Ic.effets },
			{ cle: 'filtres', nom: 'Filtre', icone: Ic.filtre },
			{ cle: 'transitions', nom: 'Transition', icone: Ic.transition },
			...(photo ? [] : [{ cle: 'gel', nom: 'Figer', icone: Ic.gel, action: () => { modifier((m) => arretSurImage(m, temps, () => nid('c')), { plans: true }); message('Arrêt sur image de 2 s ajouté.'); } }]),
			{ cle: 'bibliotheque', nom: 'Remplacer', icone: Ic.remplacer },
			{ cle: 'avant', nom: 'Avant', icone: Ic.gauche, action: () => modifier((m) => deplacerClip(m, id, -1), { plans: true }) },
			{ cle: 'apres', nom: 'Après', icone: Ic.droite, action: () => modifier((m) => deplacerClip(m, id, 1), { plans: true }) },
			{ cle: 'dupliquer', nom: 'Dupliquer', icone: Ic.dupliquer, action: () => modifier((m) => dupliquerClip(m, id, () => nid('c')), { plans: true }) },
			{ cle: 'supprimer', nom: 'Supprimer', icone: Ic.poubelle, danger: true, action: () => { modifier((m) => supprimerClip(m, id), { plans: true }); selectionner(null); } }
		];
	} else if (selection?.type === 'texte') {
		titre = 'Texte';
		boutons = [
			{ cle: 'texte', nom: 'Modifier', icone: Ic.texte },
			{ cle: 'supprimer', nom: 'Supprimer', icone: Ic.poubelle, danger: true, action: () => { modifier((m) => ({ ...m, textes: m.textes.filter((t) => t.id !== selection.id) })); selectionner(null); } }
		];
	} else if (selection?.type === 'musique') {
		titre = 'Musique';
		boutons = [
			{ cle: 'audio', nom: 'Réglages', icone: Ic.musique },
			{ cle: 'supprimer', nom: 'Retirer', icone: Ic.poubelle, danger: true, action: () => { modifier((m) => ({ ...m, musiques: m.musiques.filter((x) => x.id !== selection.id) })); selectionner(null); } }
		];
	} else if (selection?.type === 'son') {
		titre = 'Voix off';
		boutons = [
			{ cle: 'voix', nom: 'Réglages', icone: Ic.micro },
			{ cle: 'supprimer', nom: 'Retirer', icone: Ic.poubelle, danger: true, action: () => { modifier((m) => ({ ...m, sons: m.sons.filter((x) => x.id !== selection.id) })); selectionner(null); } }
		];
	} else if (selection?.type === 'sous_titre') {
		titre = 'Sous-titre';
		boutons = [{ cle: 'sous_titres', nom: 'Modifier', icone: Ic.sousTitres }];
	} else if (selection?.type === 'superposition') {
		const photo = estPhoto(montage.superpositions.find((x) => x.id === selection.id)?.rush_id ?? '');
		titre = photo ? 'Photo' : 'Superposition';
		const pleinEcran = () => {
			const r = photoPleinEcran(montage, selection.id, () => nid('c'));
			if (!r) return;
			modifier(() => r.montage, { plans: true });
			selectionner({ type: 'clip', id: r.id });
			message('La photo est de nouveau en plein écran, dans la suite du film.');
		};
		boutons = [
			...(photo ? [{ cle: 'plein', nom: 'Plein écran', icone: Ic.format, action: pleinEcran }] : []),
			{ cle: 'superposition', nom: 'Réglages', icone: Ic.cadrage },
			{ cle: 'supprimer', nom: 'Supprimer', icone: Ic.poubelle, danger: true, action: () => { modifier((m) => ({ ...m, superpositions: m.superpositions.filter((x) => x.id !== selection.id) })); selectionner(null); } }
		];
	} else {
		boutons = [
			{ cle: 'couper', nom: 'Couper', icone: Ic.ciseaux, action: couper },
			{ cle: 'bibliotheque', nom: 'Ajouter', icone: Ic.plus },
			{ cle: 'audio', nom: 'Musique', icone: Ic.musique },
			{ cle: 'voix', nom: 'Voix off', icone: Ic.micro },
			{ cle: 'texte', nom: 'Texte', icone: Ic.texte },
			{ cle: 'sous_titres', nom: 'Sous-titres', icone: Ic.sousTitres },
			{ cle: 'filtres', nom: 'Filtres', icone: Ic.filtre },
			{ cle: 'transitions', nom: 'Transitions', icone: Ic.transition },
			{ cle: 'format', nom: 'Format', icone: Ic.format },
			{ cle: 'ia', nom: 'IA', icone: Ic.ia },
			{ cle: 'traduire', nom: 'Traduire', icone: Ic.traduire },
			{ cle: 'plus', nom: 'Versions', icone: Ic.plusOptions }
		];
	}

	return (
		<nav className="bas-sur shrink-0 border-t border-ligne bg-fond">
			<div className="flex items-stretch">
				{titre && (
					<button className="flex shrink-0 flex-col items-center justify-center gap-0.5 border-r border-ligne px-3 text-[11px] text-doux" onClick={() => { selectionner(null); ouvrir(null); }} aria-label="Retour aux outils">
						{Ic.gauche}
						{titre}
					</button>
				)}
				<div className="flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
					{boutons.map((b) => (
						<button
							key={b.cle}
							className={`flex min-w-[4.25rem] shrink-0 flex-col items-center gap-1 px-1.5 pt-2 pb-1 text-[11px] font-medium transition active:scale-95 ${b.danger ? 'text-erreur' : panneau === b.cle ? 'text-accent' : 'text-texte'}`}
							onClick={() => (b.action ? b.action() : ouvrir(panneau === b.cle ? null : b.cle))}
						>
							{b.icone}
							<span className="whitespace-nowrap">{b.nom}</span>
						</button>
					))}
				</div>
			</div>
		</nav>
	);
}
