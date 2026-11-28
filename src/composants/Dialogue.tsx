import { useEffect, type ReactNode } from 'react';

export default function Dialogue({
	ouvert,
	titre,
	children,
	onFermer
}: {
	ouvert: boolean;
	titre: string;
	children: ReactNode;
	onFermer: () => void;
}) {
	useEffect(() => {
		if (!ouvert) return;
		const touche = (e: KeyboardEvent) => e.key === 'Escape' && onFermer();
		window.addEventListener('keydown', touche);
		return () => window.removeEventListener('keydown', touche);
	}, [ouvert, onFermer]);
	if (!ouvert) return null;
	return (
		<div className="fixed inset-0 z-50 grid place-items-end bg-black/70 backdrop-blur-sm sm:place-items-center" onClick={onFermer}>
			<div
				role="dialog"
				aria-modal="true"
				aria-label={titre}
				className="w-full rounded-t-3xl bg-surface p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:rounded-3xl"
				onClick={(e) => e.stopPropagation()}
			>
				<h2 className="mb-4 text-xl font-bold">{titre}</h2>
				{children}
			</div>
		</div>
	);
}
