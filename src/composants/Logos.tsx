// Bibliothèque de logos et d'images (ex. le logo d'une marque, d'un produit) : le monteur les pose
// à l'écran quand on en parle, avec retenue. Le nom sert à l'IA pour savoir quand les montrer.
import { useCallback, useEffect, useRef, useState } from 'react';
import { appel } from '../api';
import { jetonActuel } from '../auth';
import { Poubelle } from './Icones';

export interface ImageBiblio {
	id: string;
	nom: string;
	url: string;
	type_mime?: string | null;
}

export default function Logos() {
	const [liste, setListe] = useState<ImageBiblio[] | null>(null);
	const [etat, setEtat] = useState<string | null>(null);
	const choix = useRef<HTMLInputElement>(null);

	const charger = useCallback(async () => {
		try {
			setListe((await appel<{ images: ImageBiblio[] }>('/images')).images);
		} catch (e) {
			setEtat((e as Error).message);
		}
	}, []);
	useEffect(() => {
		void charger();
	}, [charger]);

	async function ajouter(fichiers: FileList | null) {
		for (const f of Array.from(fichiers ?? [])) {
			try {
				setEtat(`Envoi de ${f.name}…`);
				const { id } = await appel<{ id: string }>('/images', { method: 'POST', body: JSON.stringify({ nom: f.name, taille: f.size, type: f.type }) });
				const jeton = await jetonActuel();
				const rep = await fetch(`/api/images/${id}/fichier`, { method: 'PUT', body: f, headers: { 'content-type': f.type || 'image/png', ...(jeton ? { authorization: `Bearer ${jeton}` } : {}) } });
				if (!rep.ok) throw new Error('Envoi impossible.');
				setEtat(null);
			} catch (e) {
				setEtat((e as Error).message);
			}
		}
		await charger();
	}

	async function renommer(im: ImageBiblio, nom: string) {
		if (!nom.trim() || nom === im.nom) return;
		await appel(`/images/${im.id}`, { method: 'PATCH', body: JSON.stringify({ nom: nom.trim() }) }).catch(() => undefined);
		await charger();
	}

	async function supprimer(im: ImageBiblio) {
		if (!confirm(`Supprimer « ${im.nom} » ?`)) return;
		await appel(`/images/${im.id}`, { method: 'DELETE' }).catch((e) => setEtat((e as Error).message));
		await charger();
	}

	return (
		<section className="mt-10">
			<h2 className="text-xl font-bold">Logos et images</h2>
			<p className="mb-3 text-sm text-doux">
				Les éléments marqués « (auto) » ont été trouvés et fabriqués par le monteur lui-même (logos officiels, sites filmés, images d’apps). Tu peux aussi ajouter les tiens : ajoute les logos que tu veux voir apparaître (par exemple « Proximus+ »). Donne-leur le nom de la marque : quand tu en parles dans la vidéo, le monteur peut le montrer quelques secondes, sans en faire trop. PNG transparent conseillé.
			</p>
			<input ref={choix} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" multiple className="hidden" onChange={(e) => { void ajouter(e.target.files); e.target.value = ''; }} />
			<button className="bouton-secondaire mb-3" onClick={() => choix.current?.click()}>
				Ajouter un logo ou une image
			</button>
			{etat && <p className="mb-3 rounded-xl bg-surface px-4 py-2 text-sm">{etat}</p>}
			<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
				{liste?.map((im) => (
					<div key={im.id} className="rounded-2xl bg-surface p-3">
						<div className="mb-2 grid aspect-video place-items-center rounded-xl bg-[repeating-conic-gradient(#2a2a35_0_25%,#1f1f28_0_50%)] bg-[length:16px_16px] p-2">
							{im.type_mime?.startsWith('video/') ? <video src={im.url} muted loop playsInline autoPlay className="max-h-full max-w-full object-contain" /> : <img src={im.url} alt="" className="max-h-full max-w-full object-contain" />}
						</div>
						<div className="flex items-center gap-2">
							<input className="champ min-h-9 flex-1 px-2 text-sm" defaultValue={im.nom} onBlur={(e) => void renommer(im, e.target.value)} aria-label="Nom du logo" />
							<button className="bouton-icone size-9 shrink-0" onClick={() => void supprimer(im)} aria-label="Supprimer">
								<Poubelle className="size-4" />
							</button>
						</div>
					</div>
				))}
			</div>
		</section>
	);
}
