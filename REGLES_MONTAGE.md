# Règles de montage suivies par l'IA

Le texte complet donné à Claude est dans `traitement/regles.ts` (`MANUEL_MONTEUR`). En résumé :

1. **Priorités** (Walter Murch) : émotion, puis histoire, puis rythme, avant la technique.
2. **Accroche** : 1 à 3 s pour une vidéo courte ; teaser de 5 à 15 s pour un vlog YouTube, puis titre.
3. **Structure** : plan d'ensemble à chaque nouveau lieu, puis on se rapproche ; une vraie fin.
4. **Parole** : jamais de coupe au milieu d'un mot (vérifié par le code), phrases entières, sans « euh »,
   faux départs ni prises ratées ; plans de coupe (B-roll) par-dessus la voix au-delà de 6 à 10 s (effet L-cut).
5. **Rythme** : durées variées, couper dans le mouvement, alterner les grosseurs de plan, éviter deux plans semblables.
6. **Anti « montage IA »** : 90 % de coupes franches, peu d'effets, textes rares et sobres, musique qui respire,
   moments de son d'ambiance, raconter au lieu de lister.
7. **Vidéo pro** : accroche par le client ou le bénéfice, un message, produit montré tôt, sous-titres, appel à l'action.

## Dérushage automatique (`src/montage/derushage.ts`)
Avant que l'IA choisisse, chaque vidéo est découpée en passages numérotés, et les problèmes sont signalés :
- **Prises multiples** : la même phrase dite dans plusieurs vidéos → une seule « meilleure prise » (complète, sans problème, la plus récente) ; les autres sont écartées, même si l'IA les choisit.
- **Hors texte** : « on recommence », « c'est bon ? », « attends »… jamais montés ; la phrase ratée juste avant non plus.
- **Mise en place** : ce qui précède la première phrase d'une prise, ou ce que l'analyse des images repère (personne pas prête).
- **Voix au micro** : détectée d'après le volume du son ; une phrase est prolongée tant que la voix continue, et aucun plan ne coupe quelqu'un qui parle, même si la transcription n'a rien compris.

## Garde-fous dans le code (`src/montage/affiner.ts`)
- Chaque coupe est recalée hors des mots (petite respiration avant et après).
- Un passage parlé coupé en pleine phrase est prolongé jusqu'à la pause la plus proche.
- Passages trop courts retirés, temps ramenés dans la durée du rush.
- Plans de coupe (B-roll) gardés à l'intérieur de leur passage.

## Sources consultées (novembre 2026)
- Règle des 30°, jump cuts, continuité : Wikipedia, No Film School, Videomaker, Adobe.
- Vlogs : No Film School (techniques de montage voyage), Vimeo (J-cut / L-cut), guides de rythme de vlog (Splice).
- Vidéos courtes et LinkedIn : Descript, Contently, DashSocial, guides d'accroche.

## Style de référence de Nicolas (30 novembre 2026)
Vidéo « face caméra » façon réseaux : la voix ne s'arrête jamais (chaque prise parlée est gardée en entier,
du premier au dernier mot), coupes franches et serrées entre les prises, plans d'illustration posés
par-dessus la voix, sous-titres de 2-3 mots au milieu-bas de l'image avec un mot-clé en jaune de temps en temps.
Une seule bonne prise par partie du texte ; tout ce qui entoure la parole dans une prise (mise en place,
temps morts, fin) n'est jamais monté ; un même moment d'une vidéo n'apparaît jamais deux fois.

## Nouvelle méthode (30 novembre 2026) : écouter, regarder, trier, puis monter
1. **Écoute** (`traitement/voix.py`, gratuit) : un détecteur de VOIX humaine (Silero) remplace le volume du son
   (une machine ou le vent ne passent plus pour de la parole) ; MediaPipe regarde si la bouche de la personne filmée bouge.
2. **Fiche de dérushage** : Claude regarde les images ET lit ce que l'on entend, puis classe chaque rush
   (parole / ambiance / ratée / inutilisable), dit qui parle, la partie utile et une note.
3. **Tri des vidéos** (page du projet) : Nicolas voit le classement et corrige d'un toucher ; son choix passe avant tout.
4. **Montage** : les prises « parole » forment la colonne (son toujours gardé, prise entière) ; les rushes « ambiance »
   passent son coupé avec une musique de fond, en plans de coupe (plein écran ou en carte) ou en respirations.
Les règles de réflexion sont des **skills** dans `.claude/skills/` (derushage-monteur, monteur-video,
sous-titres-pro, animations-montage), lues par Claude à chaque analyse et à chaque montage.

## Chaîne de montage en étapes (30 novembre 2026, méthode de Nicolas)
1. **Choix des prises** (`traitement/prises.ts`, `src/montage/prises.ts`) : Claude regarde la « bande-film » sous-titrée de
   chaque vidéo (une image par seconde, avec les mots dits à cet instant) et compare TOUTES les vidéos ensemble :
   scènes refaites, prise complète et la meilleure, prise arrêtée au milieu d'une phrase (signal : la voix continue jusqu'à la fin du fichier).
2. **Découpe au mot près** : du premier vrai mot (sans « 1, 2, 3 ») au dernier, sans couper la voix ; ambiance 2 à 6 s.
3. **Assemblage** : Claude ne reçoit QUE les prises gardées (impossible de remettre une ratée ou un doublon).
4. **Sous-titres** en bas, discrets (une ligne de 5 mots au plus), posés sur le montage fini.
5. **Musique** sous l'ambiance, baissée sous la voix.
6. **Animations** : zooms d'accent, logos de la bibliothèque (page Musiques et logos) quand on en parle.
Le travail de Claude n'est jamais jeté pour un détail (valeur inconnue = retirée), et le secours sans IA n'utilise
lui aussi que les prises gardées.

## Référence complète (2 décembre 2026)
Toutes les règles (Murch, raccords, rythme, son, sous-titres, incrustations et visages, couleurs, formats,
check-list) sont dans la skill `.claude/skills/regles-montage/SKILL.md`, donnée à Claude à chaque montage.
Appliquées dans le code : découpage des sous-titres (`src/montage/decoupage.ts`), « mise en avant » floutée
pour les captures et plans montrés (`Composition.tsx`), logos dans le coin opposé au visage
(`src/montage/habillage.ts`), titre hors du visage, musique ≈ -20 dB sous la voix, volume final -14 LUFS (export).
