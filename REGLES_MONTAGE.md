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

## Garde-fous dans le code (`src/montage/affiner.ts`)
- Chaque coupe est recalée hors des mots (petite respiration avant et après).
- Un passage parlé coupé en pleine phrase est prolongé jusqu'à la pause la plus proche.
- Passages trop courts retirés, temps ramenés dans la durée du rush.
- Plans de coupe (B-roll) gardés à l'intérieur de leur passage.

## Sources consultées (novembre 2026)
- Règle des 30°, jump cuts, continuité : Wikipedia, No Film School, Videomaker, Adobe.
- Vlogs : No Film School (techniques de montage voyage), Vimeo (J-cut / L-cut), guides de rythme de vlog (Splice).
- Vidéos courtes et LinkedIn : Descript, Contently, DashSocial, guides d'accroche.
