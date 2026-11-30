// Bibliothèque de musiques libres de droits : ajout, analyse automatique (tempo, énergie, ambiance), écoute.
import { useCallback, useEffect, useRef, useState } from 'react';
import { appel } from '../api';
import { jetonActuel } from '../auth';
import { Puces } from '../composants/montage/ui';
import { Poubelle, Retour } from '../composants/Icones';
import Logos from '../composants/Logos';
import { duree as fDuree, taille } from '../format';
import { analyserFichier } from '../musique/rythme';
import { aller } from '../navigation';

interface Musique {
	id: string;
	nom: string;
	duree: number | null;
	bpm: number | null;
	energie: number | null;
	ambiances: string[];
	taille: number;
	url: string;
}

const AMBIANCES = ['douce', 'joyeuse', 'epique', 'emouvante', 'energique', 'pro', 'chill'];
const NOMS: Record<string, string> = { douce: 'Douce', joyeuse: 'Joyeuse', epique: 'Épique', emouvante: 'Émouvante', energique: 'Énergique', pro: 'Pro', chill: 'Chill' };

export default function Musiques() {
	const [liste, setListe] = useState<Musique[] | null>(null);
	const [erreur, setErreur] = useState<string | null>(null);
	const [envois, setEnvois] = useState<{ nom: string; etat: string }[]>([]);
	const [ecoute, setEcoute] = useState<string | null>(null);
	const choix = useRef<HTMLInputElement>(null);
	const audio = useRef<HTMLAudioElement>(null);

	const charger = useCallback(async () => {
		try {
			setListe((await appel<{ musiques: Musique[] }>('/musiques')).musiques);
		} catch (e) {
			setErreur((e as Error).message);
		}
	}, []);
	useEffect(() => {
		void charger();
	}, [charger]);

	async function ajouter(fichiers: FileList | null) {
		if (!fichiers?.length) return;
		const l = Array.from(fichiers).filter((f) => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(f.name));
		setEnvois(l.map((f) => ({ nom: f.name, etat: 'En attente' })));
		for (const [i, f] of l.entries()) {
			const maj = (etat: string) => setEnvois((x) => x.map((e, j) => (j === i ? { ...e, etat } : e)));
			try {
				if (f.size > 95 * 1024 * 1024) throw new Error('Trop lourd (95 Mo maximum).');
				maj('Analyse du rythme…');
				const a = await analyserFichier(f).catch(() => null);
				maj('Envoi…');
				const { id } = await appel<{ id: string }>('/musiques', {
					method: 'POST',
					body: JSON.stringify({ nom: f.name, taille: f.size, type: f.type || 'audio/mpeg', duree: a?.duree ?? null, bpm: a?.bpm ?? null, energie: a?.energie ?? null, ambiances: a?.ambiances ?? [], beats: a?.beats ?? [] })
				});
				const jeton = await jetonActuel();
				const rep = await fetch(`/api/musiques/${id}/fichier`, { method: 'PUT', body: f, headers: { 'content-type': f.type || 'audio/mpeg', ...(jeton ? { authorization: `Bearer ${jeton}` } : {}) } });
				if (!rep.ok) throw new Error('Envoi impossible.');
				maj('Ajoutée ✓');
			} catch (e) {
				maj(e instanceof Error && e.message.length < 80 ? e.message : 'Échec');
			}
		}
		await charger();
	}

	async function changerAmbiances(m: Musique, a: string) {
		const ambiances = m.ambiances.includes(a) ? m.ambiances.filter((x) => x !== a) : [...m.ambiances, a];
		setListe((l) => l?.map((x) => (x.id === m.id ? { ...x, ambiances } : x)) ?? null);
		await appel(`/musiques/${m.id}`, { method: 'PATCH', body: JSON.stringify({ ambiances }) }).catch(() => undefined);
	}

	async function supprimer(m: Musique) {
		if (!confirm(`Supprimer « ${m.nom} » ?`)) return;
		await appel(`/musiques/${m.id}`, { method: 'DELETE' }).catch((e) => setErreur((e as Error).message));
		await charger();
	}

	return (
		<main className="mx-auto max-w-3xl px-4 pb-16 sm:px-6">
			<header className="haut-sur flex items-center gap-3 pb-5">
				<button className="bouton-icone shrink-0" onClick={() => aller('/')} aria-label="Retour">
					<Retour />
				</button>
				<div className="min-w-0 flex-1">
					<h1 className="text-2xl font-bold">Musiques et logos</h1>
					<p className="text-sm text-doux">Tes morceaux libres de droits. L’IA y choisit la musique de chaque montage.</p>
				</div>
			</header>
			{erreur && <p className="mb-4 rounded-2xl bg-erreur/10 px-4 py-3 text-erreur">{erreur}</p>}
			<section className="mb-6 rounded-3xl border-2 border-dashed border-ligne p-5 text-center">
				<input ref={choix} type="file" accept="audio/*,.mp3,.m4a,.wav,.aac" multiple className="hidden" onChange={(e) => { void ajouter(e.target.files); e.target.value = ''; }} />
				<button className="bouton-principal" onClick={() => choix.current?.click()}>
					Ajouter des musiques
				</button>
				<p className="mt-2 text-sm text-doux">MP3, M4A ou WAV. Tempo, énergie et ambiance sont détectés tout seuls (modifiables). N’ajoute que des musiques libres de droits.</p>
			</section>
			{envois.length > 0 && (
				<div className="mb-6 space-y-1">
					{envois.map((e, i) => (
						<p key={i} className="flex justify-between gap-3 rounded-xl bg-surface px-4 py-2 text-sm">
							<span className="truncate">{e.nom}</span>
							<span className="shrink-0 text-doux">{e.etat}</span>
						</p>
					))}
				</div>
			)}
			<audio ref={audio} onEnded={() => setEcoute(null)} />
			<div className="space-y-3">
				{liste?.length === 0 && <p className="py-10 text-center text-doux">Aucune musique pour l’instant.</p>}
				{liste?.map((m) => (
					<div key={m.id} className="rounded-2xl bg-surface p-4">
						<div className="flex items-center gap-3">
							<button
								className="grid size-12 shrink-0 place-items-center rounded-full bg-accent text-white"
								aria-label={ecoute === m.id ? 'Pause' : 'Écouter'}
								onClick={() => {
									if (!audio.current) return;
									if (ecoute === m.id) {
										audio.current.pause();
										setEcoute(null);
									} else {
										audio.current.src = m.url;
										void audio.current.play();
										setEcoute(m.id);
									}
								}}
							>
								{ecoute === m.id ? '❚❚' : '▶'}
							</button>
							<div className="min-w-0 flex-1">
								<p className="truncate font-semibold">{m.nom}</p>
								<p className="text-sm text-doux">
									{m.duree ? fDuree(m.duree) : '—'} · {m.bpm ? `${Math.round(m.bpm)} BPM` : 'tempo ?'} · énergie {m.energie !== null ? `${Math.round(m.energie * 10)}/10` : '?'} · {taille(m.taille)}
								</p>
							</div>
							<button className="bouton-icone shrink-0" onClick={() => void supprimer(m)} aria-label="Supprimer">
								<Poubelle />
							</button>
						</div>
						<div className="mt-3 [&_button]:min-h-8 [&_button]:text-xs">
							<Puces valeurs={AMBIANCES} valeur={null} noms={Object.fromEntries(AMBIANCES.map((a) => [a, `${m.ambiances.includes(a) ? '✓ ' : ''}${NOMS[a]}`]))} onChange={(a) => void changerAmbiances(m, a)} />
						</div>
					</div>
				))}
			</div>
			<Logos />
		</main>
	);
}
