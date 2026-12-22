// Timeline façon CapCut : la tête de lecture reste au centre, on fait défiler les pistes avec le
// doigt (ou la souris), on pince pour zoomer. Toucher un bloc le sélectionne ; poignées pour rogner.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as PE, type ReactNode } from 'react';
import type { Rush } from '../../api';
import { modifier, selectionner, useEditeur, type Selection } from '../../editeur/etat';
import { dureeClip, placer } from '../../montage/plan';
import type { Montage } from '../../montage/schema';

const H_VIDEO = 52;
const H_PISTE = 28;

interface Props {
	montage: Montage;
	rushes: Record<string, Rush>;
	nomsMusiques: Record<string, string>;
	temps: number;
	onScrub: (t: number) => void;
	onAjouter?: (panneau: string) => void;
	enLecture: boolean;
}

function libelleTemps(s: number) {
	const m = Math.floor(s / 60);
	const r = Math.floor(s % 60);
	return `${m}:${String(r).padStart(2, '0')}`;
}

export default function Timeline({ montage, rushes, nomsMusiques, temps, onScrub, enLecture, onAjouter }: Props) {
	const boite = useRef<HTMLDivElement>(null);
	const [px, setPx] = useState(60); // pixels par seconde
	const [largeur, setLargeur] = useState(800);
	const programme = useRef(false);
	const selection = useEditeur((e) => e.selection);
	const places = placer(montage.clips);
	const fin = Math.max(
		1,
		places.length ? places[places.length - 1].debut + places[places.length - 1].duree : 0,
		...montage.textes.map((t) => t.debut + t.duree),
		...montage.musiques.map((m) => m.debut + m.duree),
		...montage.superpositions.map((s) => s.debut + (s.sortie - s.entree) / s.vitesse),
		...montage.sons.map((v) => v.debut + v.duree)
	);
	const demi = largeur / 2;
	// Un film d'une heure a des milliers de blocs : on ne dessine que ceux autour de la tête de lecture
	// (un écran de marge de chaque côté), et toujours celui qui est sélectionné.
	const marge = (largeur * 1.5) / px;
	const visible = (debut: number, duree: number, id = '') => (debut < temps + marge && debut + duree > temps - marge) || selection?.id === id;

	useLayoutEffect(() => {
		const el = boite.current;
		if (!el) return;
		const ro = new ResizeObserver(() => setLargeur(el.clientWidth));
		ro.observe(el);
		setLargeur(el.clientWidth);
		return () => ro.disconnect();
	}, []);

	// La tête de lecture suit l'aperçu
	useEffect(() => {
		const el = boite.current;
		if (!el) return;
		const cible = temps * px;
		if (Math.abs(el.scrollLeft - cible) > 1) {
			programme.current = true;
			el.scrollLeft = cible;
		}
	}, [temps, px]);

	const surDefilement = useCallback(() => {
		const el = boite.current;
		if (!el) return;
		if (programme.current) {
			programme.current = false;
			return;
		}
		if (!enLecture) onScrub(Math.max(0, Math.min(fin, el.scrollLeft / px)));
	}, [px, fin, onScrub, enLecture]);

	// Zoom : pincer (tactile), Ctrl + molette, ou boutons
	const pince = useRef<{ d: number; px: number } | null>(null);
	const zoomer = (nouveau: number) => setPx(Math.max(Math.min(6, (largeur * 0.45) / fin), Math.min(400, nouveau)));
	useEffect(() => {
		const el = boite.current;
		if (!el) return;
		const debut = (e: TouchEvent) => {
			if (e.touches.length === 2) pince.current = { d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), px };
		};
		const bouge = (e: TouchEvent) => {
			if (e.touches.length === 2 && pince.current) {
				e.preventDefault();
				const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
				zoomer(pince.current.px * (d / pince.current.d));
			}
		};
		const finPince = () => (pince.current = null);
		const molette = (e: WheelEvent) => {
			if (e.ctrlKey || e.metaKey) {
				e.preventDefault();
				zoomer(px * (e.deltaY < 0 ? 1.15 : 0.87));
			}
		};
		el.addEventListener('touchstart', debut, { passive: true });
		el.addEventListener('touchmove', bouge, { passive: false });
		el.addEventListener('touchend', finPince);
		el.addEventListener('wheel', molette, { passive: false });
		return () => {
			el.removeEventListener('touchstart', debut);
			el.removeEventListener('touchmove', bouge);
			el.removeEventListener('touchend', finPince);
			el.removeEventListener('wheel', molette);
		};
	}, [px, largeur, fin]);

	// Glisser une poignée ou un bloc
	const glisse = useRef<{ x: number; action: (dt: number) => void } | null>(null);
	const commencer = (e: PE, action: (dt: number) => void) => {
		e.stopPropagation();
		(e.target as HTMLElement).setPointerCapture(e.pointerId);
		glisse.current = { x: e.clientX, action };
	};
	const bouger = (e: PE) => {
		if (!glisse.current) return;
		const dt = (e.clientX - glisse.current.x) / px;
		glisse.current.action(dt);
	};
	const lacher = () => (glisse.current = null);

	const estSel = (type: Selection['type'], id: string) => selection?.type === type && selection.id === id;
	const choisir = (type: Selection['type'], id: string) => (e: React.MouseEvent) => {
		e.stopPropagation();
		selectionner(estSel(type, id) ? null : { type, id });
	};

	// Fonction (et non composant) : les poignées ne doivent pas être recréées pendant un glisser.
	function poignees({ gauche, droite, cle }: { gauche: (dt: number) => void; droite: (dt: number) => void; cle: string }) {
		return (
			<>
				<span
					className="absolute top-0 left-0 z-10 flex h-full w-4 cursor-ew-resize touch-none items-center justify-center rounded-l-md bg-texte"
					onPointerDown={(e) => commencer(e, (dt) => gauche(dt))}
					onPointerMove={bouger}
					onPointerUp={lacher}
					data-cle={cle}
				>
					<span className="h-1/2 w-0.5 rounded bg-fond" />
				</span>
				<span
					className="absolute top-0 right-0 z-10 flex h-full w-4 cursor-ew-resize touch-none items-center justify-center rounded-r-md bg-texte"
					onPointerDown={(e) => commencer(e, (dt) => droite(dt))}
					onPointerMove={bouger}
					onPointerUp={lacher}
				>
					<span className="h-1/2 w-0.5 rounded bg-fond" />
				</span>
			</>
		);
	}

	// ---- Rognage des plans principaux (les suivants se décalent tout seuls)
	const rognerClip = (id: string, cote: 'g' | 'd') => {
		const c0 = montage.clips.find((c) => c.id === id)!;
		const duree = rushes[c0.rush_id]?.metadonnees?.duree ?? c0.sortie;
		return (dt: number) =>
			modifier(
				(m) => {
					const c = m.clips.find((x) => x.id === id)!;
					const d = dt * c0.vitesse;
					if (cote === 'g') c.entree = Math.max(0, Math.min(c0.sortie - 0.25, c0.entree + d));
					else c.sortie = Math.min(duree, Math.max(c0.entree + 0.25, c0.sortie + d));
					return m;
				},
				{ plans: true, fusion: `rogne-${id}-${cote}-${glisse.current?.x}` }
			);
	};

	const regle: ReactNode[] = [];
	const pasRegle = px > 120 ? 1 : px > 40 ? 2 : ([5, 10, 30, 60, 300, 600].find((x) => x * px > 60) ?? 1800);
	for (let s = Math.max(0, Math.floor((temps - marge) / pasRegle) * pasRegle); s <= Math.min(fin + pasRegle, temps + marge); s += pasRegle)
		regle.push(
			<span key={s} className="absolute top-0 text-[10px] text-doux" style={{ left: demi + s * px }}>
				<span className="block h-1.5 w-px bg-doux/60" />
				{libelleTemps(s)}
			</span>
		);

	const blocBase = 'absolute top-1 bottom-1 overflow-hidden rounded-md text-left text-[11px] font-medium leading-tight';
	const lignesSt = montage.sous_titres.pistes[montage.sous_titres.langue] ?? montage.sous_titres.pistes[montage.sous_titres.langue_origine] ?? [];

	return (
		<div className="relative select-none">
			<div
				ref={boite}
				className="relative overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
				onScroll={surDefilement}
				onClick={() => selectionner(null)}
			>
				<div className="relative pb-1" style={{ width: fin * px + largeur, height: 18 + H_VIDEO + H_PISTE * (2 + (montage.superpositions.length ? 1 : 0) + (lignesSt.length ? 1 : 0) + (montage.sons.length ? 1 : 0)) + 6 }}>
					<div className="relative h-[18px]">{regle}</div>

					{/* Superpositions (B-roll) : la piste n'apparaît que si elle sert */}
					<div className="relative" style={{ height: montage.superpositions.length ? H_PISTE : 0 }}>
						{montage.superpositions.filter((s) => visible(s.debut, (s.sortie - s.entree) / s.vitesse, s.id)).map((s) => {
							const d = (s.sortie - s.entree) / s.vitesse;
							const sel = estSel('superposition', s.id);
							const r = rushes[s.rush_id];
							return (
								<button
									key={s.id}
									className={`${blocBase} bg-sky-700/80 ${sel ? 'ring-2 ring-texte' : ''}`}
									style={{ left: demi + s.debut * px, width: Math.max(8, d * px), backgroundImage: r?.vignettes ? `url(${r.vignettes})` : undefined, backgroundSize: 'auto 100%' }}
									onClick={choisir('superposition', s.id)}
									onPointerDown={sel ? (e) => commencer(e, (dt) => modifier((m) => { const x = m.superpositions.find((y) => y.id === s.id)!; x.debut = Math.max(0, s.debut + dt); return m; }, { fusion: `dep-${s.id}-${glisse.current?.x}` })) : undefined}
									onPointerMove={bouger}
									onPointerUp={lacher}
								>
									<span className="m-1 inline-block rounded bg-black/60 px-1">{r?.metadonnees?.photo ? 'Photo' : 'Par-dessus'}</span>
								</button>
							);
						})}
					</div>

					{/* Piste principale */}
					<div className="relative" style={{ height: H_VIDEO }}>
						{places.filter((p) => visible(p.debut, p.duree, p.clip.id)).map((p) => {
							const c = p.clip;
							const r = rushes[c.rush_id];
							const dureeRush = r?.metadonnees?.duree ?? c.sortie;
							const sel = estSel('clip', c.id);
							return (
								<div
									key={c.id}
									role="button"
									tabIndex={0}
									className={`${blocBase} cursor-pointer border border-black/40 bg-surface-2 ${sel ? 'z-20 ring-2 ring-texte' : ''}`}
									style={{
										left: demi + p.debut * px,
										width: Math.max(6, p.duree * px),
										backgroundImage: r?.vignettes ? `url(${r.vignettes})` : r?.miniature ? `url(${r.miniature})` : undefined,
										backgroundSize: r?.vignettes ? `${(dureeRush / c.vitesse) * px}px 100%` : 'auto 100%',
										backgroundPosition: r?.vignettes ? `${-(c.entree / c.vitesse) * px}px 0` : 'left center',
										backgroundRepeat: r?.vignettes ? 'no-repeat' : 'repeat-x'
									}}
									onClick={choisir('clip', c.id)}
								>
									<span className="pointer-events-none absolute bottom-0.5 left-1 rounded bg-black/60 px-1 text-[10px]">
										{dureeClip(c).toFixed(1)} s{c.vitesse !== 1 ? ` · ${c.vitesse}×` : ''}
										{c.effets.length ? ' · ✦' : ''}
									</span>
									{c.transition && c.transition.type !== 'coupe' && <span className="pointer-events-none absolute top-0.5 left-1 rounded bg-accent px-1 text-[9px] font-bold">⇄</span>}
									{sel && poignees({ cle: c.id, gauche: rognerClip(c.id, 'g'), droite: rognerClip(c.id, 'd') })}
								</div>
							);
						})}
					</div>

					{/* Textes */}
					<div className="relative" style={{ height: H_PISTE }}>
						{!montage.textes.length && onAjouter && (
							<button className="absolute top-1 bottom-1 rounded-md border border-dashed border-ligne px-2 text-[11px] text-doux" style={{ left: demi + temps * px + 4 }} onClick={(e) => { e.stopPropagation(); onAjouter('texte'); }}>
								+ Texte
							</button>
						)}
						{montage.textes.filter((t) => visible(t.debut, t.duree, t.id)).map((t) => {
							const sel = estSel('texte', t.id);
							return (
								<div
									key={t.id}
									role="button"
									tabIndex={0}
									className={`${blocBase} cursor-pointer touch-none bg-amber-500/85 px-1.5 py-1 text-black ${sel ? 'z-20 ring-2 ring-texte' : ''}`}
									style={{ left: demi + t.debut * px, width: Math.max(10, t.duree * px) }}
									onClick={choisir('texte', t.id)}
									onPointerDown={sel ? (e) => commencer(e, (dt) => modifier((m) => { const x = m.textes.find((y) => y.id === t.id)!; x.debut = Math.max(0, t.debut + dt); return m; }, { fusion: `dep-${t.id}-${glisse.current?.x}` })) : undefined}
									onPointerMove={bouger}
									onPointerUp={lacher}
								>
									<span className="pointer-events-none truncate">T · {t.texte}</span>
									{sel && (
										poignees({ cle: t.id, gauche: (dt) => modifier((m) => { const x = m.textes.find((y) => y.id === t.id)!; const nd = Math.max(0, Math.min(t.debut + t.duree - 0.3, t.debut + dt)); x.duree = t.duree - (nd - t.debut); x.debut = nd; return m; }, { fusion: `rt-${t.id}-g-${glisse.current?.x}` }), droite: (dt) => modifier((m) => { const x = m.textes.find((y) => y.id === t.id)!; x.duree = Math.max(0.3, t.duree + dt); return m; }, { fusion: `rt-${t.id}-d-${glisse.current?.x}` }) })
									)}
								</div>
							);
						})}
					</div>

					{/* Sous-titres */}
					<div className={`relative ${montage.sous_titres.actif ? '' : 'opacity-40'}`} style={{ height: lignesSt.length ? H_PISTE : 0 }}>
						{lignesSt.filter((l) => visible(l.debut, l.fin - l.debut, l.id)).map((l) => {
							const sel = estSel('sous_titre', l.id);
							return (
								<button
									key={l.id}
									className={`${blocBase} bg-violet-500/80 px-1 ${sel ? 'z-20 ring-2 ring-texte' : ''}`}
									style={{ left: demi + l.debut * px, width: Math.max(4, (l.fin - l.debut) * px - 1) }}
									onClick={choisir('sous_titre', l.id)}
								>
									<span className="pointer-events-none truncate">{l.texte}</span>
								</button>
							);
						})}
					</div>

					{/* Voix off */}
					<div className="relative" style={{ height: montage.sons.length ? H_PISTE : 0 }}>
						{montage.sons.map((v) => {
							const sel = estSel('son', v.id);
							return (
								<div
									key={v.id}
									role="button"
									tabIndex={0}
									className={`${blocBase} cursor-pointer touch-none bg-pink-500/85 px-1.5 py-1 ${sel ? 'z-20 ring-2 ring-texte' : ''}`}
									style={{ left: demi + v.debut * px, width: Math.max(10, v.duree * px) }}
									onClick={choisir('son', v.id)}
									onPointerDown={sel ? (e) => commencer(e, (dt) => modifier((m) => { const x = m.sons.find((y) => y.id === v.id)!; x.debut = Math.max(0, v.debut + dt); return m; }, { fusion: `dep-${v.id}-${glisse.current?.x}` })) : undefined}
									onPointerMove={bouger}
									onPointerUp={lacher}
								>
									<span className="pointer-events-none truncate">🎙 {v.nom}</span>
								</div>
							);
						})}
					</div>

					{/* Musique */}
					<div className="relative" style={{ height: H_PISTE }}>
						{!montage.musiques.length && onAjouter && (
							<button className="absolute top-1 bottom-1 rounded-md border border-dashed border-ligne px-2 text-[11px] text-doux" style={{ left: demi + temps * px + 4 }} onClick={(e) => { e.stopPropagation(); onAjouter('audio'); }}>
								+ Musique
							</button>
						)}
						{montage.musiques.map((mu) => {
							const sel = estSel('musique', mu.id);
							return (
								<div
									key={mu.id}
									role="button"
									tabIndex={0}
									className={`${blocBase} cursor-pointer touch-none bg-emerald-600/85 px-1.5 py-1 ${sel ? 'z-20 ring-2 ring-texte' : ''}`}
									style={{ left: demi + mu.debut * px, width: Math.max(10, mu.duree * px) }}
									onClick={choisir('musique', mu.id)}
									onPointerDown={sel ? (e) => commencer(e, (dt) => modifier((m) => { const x = m.musiques.find((y) => y.id === mu.id)!; x.debut = Math.max(0, mu.debut + dt); return m; }, { fusion: `dep-${mu.id}-${glisse.current?.x}` })) : undefined}
									onPointerMove={bouger}
									onPointerUp={lacher}
								>
									<span className="pointer-events-none truncate">♪ {nomsMusiques[mu.musique_id] ?? 'Musique'}</span>
									{sel && (
										poignees({ cle: mu.id, gauche: (dt) => modifier((m) => { const x = m.musiques.find((y) => y.id === mu.id)!; const d = Math.max(-mu.entree, Math.min(mu.duree - 0.5, dt)); x.debut = Math.max(0, mu.debut + d); x.entree = mu.entree + d; x.duree = mu.duree - d; return m; }, { fusion: `rm-${mu.id}-g-${glisse.current?.x}` }), droite: (dt) => modifier((m) => { const x = m.musiques.find((y) => y.id === mu.id)!; x.duree = Math.max(0.5, mu.duree + dt); return m; }, { fusion: `rm-${mu.id}-d-${glisse.current?.x}` }) })
									)}
								</div>
							);
						})}
					</div>
				</div>
			</div>
			{/* Tête de lecture fixe au centre */}
			<div className="pointer-events-none absolute top-0 bottom-0 left-1/2 w-0.5 -translate-x-1/2 bg-texte shadow-[0_0_6px_rgba(0,0,0,0.8)]">
				<span className="absolute -top-1 left-1/2 size-2.5 -translate-x-1/2 rounded-full bg-texte" />
			</div>
			<div className="absolute top-0 right-1 flex gap-1">
				<button className="grid size-7 place-items-center rounded-md bg-surface-2 text-sm" onClick={() => zoomer(px * 0.7)} aria-label="Dézoomer">−</button>
				<button className="grid h-7 place-items-center rounded-md bg-surface-2 px-2 text-xs" onClick={() => zoomer((largeur * 0.45) / fin)}>Tout voir</button>
				<button className="grid size-7 place-items-center rounded-md bg-surface-2 text-sm" onClick={() => zoomer(px * 1.4)} aria-label="Zoomer">+</button>
			</div>
		</div>
	);
}
