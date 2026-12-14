# Jarvis Board V2 (frontend)

Éditeur spatial multimédia du Studio. Code source ici ; le build est écrit dans `lib/jarvis/studio_v2/` et servi par
`lib/jarvis/studio_api.py` sous `/v2/` (aucun serveur Node en usage normal).

Pour les vérifications qui écrivent des données, utiliser une copie isolée du dépôt avec ses propres
dossiers HOME, état, configuration et données ; les validations du graphe ont tourné dans Bubblewrap,
avec le réseau limité au loopback. Le mode démo sert aux vérifications visuelles.

```bash
cd studio/board-v2
npm ci                      # dépendances verrouillées, une fois
npm run build               # vérification des types puis build vers lib/jarvis/studio_v2
npm test                    # tests unitaires du Studio (Vitest)
bash scripts/preparer-demo.sh   # régénère les fichiers du mode démo (ffmpeg requis)
npx playwright test         # parcours fonctionnels/visuels et mesures de fluidité (serveur isolé, port 7721 ;
                            # JARVIS_E2E_PORT et JARVIS_E2E_JETON pour un autre port / fichier de jeton)
npx playwright test runtime.spec.ts  # contrôleur outillé et interfaces de connexion
node scripts/compare.mjs <capture.png> <dossier>   # comparaison avec la maquette de référence
```

## Mes projets dans Roseline

La commande `jarvis mission studio` ouvre l’accueil de Roseline dans la session locale. Le logo ramène à cette liste depuis le Board. Les liens directs vers une carte et l’ancien accueil (`?vue=accueil`) restent utilisables.

- **Session locale** — `/v2/?vue=projets`. L’API authentifiée `POST /api/v2/espaces` reçoit uniquement `nom` et `brief`. Le serveur crée le Board et sa première note dans une transaction, ou renvoie 409 en cas de doublon. La création et l’édition de ce brief ne déclenchent aucune analyse. Le bouton d’analyse reste disponible sur la carte.
- **Durée de vie** — Un espace créé ici existe dans la liste tant qu’il contient une carte visible. Les projets configurés localement restent accessibles même vides. Cette action ne crée ni dépôt, ni dossier, ni compte.
- **Démo** — `/v2/?demo=1&vue=projets`. Les projets restent en mémoire pendant la navigation. Recharger la page efface les modifications. Le site statique combiné se construit dans [studio/roseline](../roseline/README.md).
- **Vérification** — Après le build, `npx playwright test projets.spec.ts` exerce la démo, le guide, le cadrage mobile et la reprise après une erreur d’écriture dans une session de test isolée.

## Navigation dans Roseline

**Board**, **Missions**, **Conversations** et **Fichiers** sont accessibles depuis la même barre. Le menu « Autres sections » ouvre aussi l’accueil, les agents, les références, le journal des sessions, l’activité et la configuration. La signature Roseline ramène à « Mes projets ».

- Le nom du projet ouvre un sélecteur avec recherche, navigation par flèches et création d’un Board vide. La première carte l’inscrit dans la liste des projets locaux.
- Les changements de section conservent en mémoire la sélection et les filtres du Board ainsi que les cibles ouvertes dans Missions, Conversations et Fichiers. Changer de projet réinitialise ces raccourcis. Les boutons Précédent et Suivant du navigateur relisent l’adresse.
- Fichiers relie plusieurs projets. La destination de l’import est indiquée près du bouton d’ajout. Le journal est aussi accessible directement avec `?vue=fichiers&journal=1`.
- La cloche et l’aperçu du Board montrent les demandes reliées aux cartes mission du projet actif. Cliquer sur une demande ouvre sa carte. Seuls les boutons du panneau de détails envoient la décision. Le serveur reste responsable des autorisations.
- Sur le Board, `/` ou `Ctrl/Cmd + F` active la recherche et `Ctrl/Cmd + K` ouvre la palette. Dans les autres sections équipées d’une recherche, `Ctrl/Cmd + K` active le champ. Échap ferme les menus et rend le focus au bouton.
- L’effet de proximité des icônes s’inspire du [Dock de React Bits](https://reactbits.dev/components/dock). Le menu reprend Spotlight Card. Les effets suivent la souris au rythme du rendu du navigateur et respectent la réduction des animations. La [licence](public/react-bits-LICENSE.txt) est livrée avec le produit.

Après compilation, `npx playwright test navigation.spec.ts decisions-projet.spec.ts` vérifie notamment la navigation sans rechargement, le retour au Board, la séparation des demandes et les écrans étroits. Exécuter `npx playwright test references.spec.ts` dans une session de test neuve, car son premier parcours vérifie que la bibliothèque est vide.

## Du canevas à la mission

1. **Poser une idée.** Double-clique sur le fond libre avec l’outil de sélection ou choisis **Saisie** dans la barre d’ajout. Choisis Note, Pense-bête ou Texte libre. **Poser** ou `Ctrl/Cmd + Entrée` crée une carte sans analyse automatique. Échap abandonne la saisie. Une création peut être annulée.
2. **Organiser le travail.** Utilise le lasso ou le clic avec `Ctrl/Cmd` pour sélectionner plusieurs cartes. Le groupe et le contenu mobile des cadres se déplacent ensemble. Maintiens Alt pour écarter temporairement les guides magnétiques. Un geste compte pour une seule opération dans l’historique.
3. **Préparer le brief.** Choisis **Mission** dans les actions de la sélection. Tu peux aussi ouvrir **Lancer une mission** et rechercher une carte avec **Ajouter une source**, y compris sur téléphone. Le dialogue permet de réunir jusqu’à 12 cartes du même projet. Le crayon permet de corriger le titre et l’extrait transmis sans modifier l’original. Retirer une source du brief conserve la carte sur le Board.
4. **Vérifier et lancer.** Rédige l’objectif ou pars d’une synthèse, d’un plan d’action ou d’une relecture. **Réglages** donne accès au fournisseur et à la priorité. **Voir le contexte transmis** montre le texte qui accompagnera l’objectif. Vérifie les noms, les extraits et les données sensibles. Les pièces jointes restent sur le Board. Pour une image, le nom et une éventuelle description peuvent figurer dans le contexte.
5. **Retrouver les sources.** Depuis la carte créée, ouvre **Détails** puis **Sources du brief**. Ces liens de provenance sont modifiables. Ils permettent de revenir aux cartes sans réinjecter leur contenu dans une autre analyse. Renommer, supprimer ou changer le type du lien le retire de cette liste.

Sur `/v2/?demo=1&vue=board`, la simulation dépose une note et ses liens en mémoire. Elle ne contacte aucun fournisseur et disparaît au rechargement. En session authentifiée, confirmer envoie l’objectif et le contexte à une mission d’analyse L1 sans outils. Le fournisseur peut recevoir ces textes. Les limites sont de 500 caractères pour l’objectif, 100 pour chaque titre, 1 200 par extrait et 20 000 pour le contexte complet.

`POST /api/v2/missions` contrôle l’organisation, le projet et la version des sources, puis crée la mission, sa carte et ses liens dans la même transaction. Si une carte a changé, retire-la et ajoute-la à nouveau pour la relire. En cas de réponse perdue, réessaie dans le même dialogue sans modifier la demande. Le serveur reconnaît la clé d’opération et retourne le premier résultat. Fermer le dialogue ou changer la demande permet un nouveau lancement.

Après compilation, `npx playwright test capture-rapide.spec.ts brief-selection.spec.ts canevas.spec.ts` vérifie les gestes, le dialogue et la persistance dans un serveur de test isolé. Pour mesurer la fluidité sur la scène de démonstration, exécuter `npx playwright test /perf.spec.ts` séparément.

## Cartes adaptatives

Dans la [démo du Board](/v2/?demo=1&vue=board), sélectionne une photo pour lire ses dimensions ou agrandis la carte d’une mission pour voir ses étapes. La taille de la carte détermine les détails visibles. Le zoom du canevas conserve la disposition. Les nouveaux formats s’appliquent à la création, les cartes enregistrées gardent leurs dimensions.

- Dans **Actions de la carte**, choisis **Vignette compacte** (240 × 96) puis **Taille normale** pour retrouver exactement la taille précédente, même après rechargement d’un projet enregistré.
- Pour un groupe, ouvre le menu de la sélection et choisis **Réduire en vignettes**. Si certaines cartes étaient déjà réduites, elles conservent leur taille de départ. **Restaurer les tailles des cartes** agit sur une sélection de vignettes. Les cartes verrouillées et le mode lecture empêchent le changement de format.
- Survole une connexion ou utilise la touche Tab pour lire son libellé. Les blocages restent visibles. Sur la mission, la prochaine action et la progression restent lisibles sans ouvrir la fiche.

Après compilation, `npx playwright test cartes-adaptatives.spec.ts` contrôle les formats, la restauration, les verrouillages et le cadrage mobile.

## Connexions conditionnelles

Dans la [démo interactive](/v2/?demo=1&vue=board&connexions=1), la **Note de cadrage** est classée P1. Elle alimente la mission de refonte. Passe sa priorité à P2 depuis le menu de la note et le contexte ira au plan produit lors de la prochaine analyse. La flèche pleine avec une coche indique le chemin actif. Les pointillés indiquent le chemin inactif.

1. Ouvre **Connexions** dans le Board, depuis une carte ou en activant le bouton **Oui** ou **Non** d’une flèche. Le sélecteur regroupe les cartes avec et sans règle.
2. Choisis comme source une note, un texte, un lien, une tâche ou une mission. Une source accepte une règle. Les priorités P1, P2 et P3 se testent par égalité. **Travail terminé** exige une mission réussie ou une tâche terminée sans demande de corrections.
3. Choisis une carte pour **Si oui**, puis éventuellement une autre pour **Sinon**. Une branche sans destination ne transmet rien. Les destinations doivent être distinctes, déverrouillées et dans le même projet. Les relations simples et « Alimente » sont convertibles. Les autres types conservent leur effet.
4. **Tester la règle** permet de simuler les deux chemins localement. La simulation ne modifie ni la carte ni les données enregistrées. **Enregistrer** valide ensemble les deux branches. Les autres utilisateurs voient la règle évoluer. En cas de conflit, le brouillon reste visible jusqu’à ce que tu actualises la règle ou fermes la fenêtre.
5. **Retirer la règle** demande confirmation et conserve les connexions sous forme de liens simples. Une destination écartée redevient aussi un lien simple. La suppression d’une des cartes désactive tout le groupe. Restaurer la carte ne réactive aucune branche.

### Effets et limites

Le serveur évalue la condition à partir de la carte source lorsqu’il prépare le travail de la destination. Il emploie les mêmes limites de longueur, de provenance et de nombre de sources que « Alimente ». Une mission sans livrable accepté ne transmet pas encore de texte. L’analyse automatique de chacune des deux destinations écarte la mémoire collective du projet et retire la source des suggestions de voisinage pour éviter qu’un résumé réintroduise indirectement une source inactive. Les autres liens actifs restent utilisables.

Enregistrer une règle ne lance aucune mission, ne valide rien et ne modifie aucun travail déjà préparé. Une règle concerne le flux de contexte. Les autorisations d’accès aux cartes restent celles du projet.

### Déploiement et validation

SQLite ajoute automatiquement la colonne `board_liens.regle`. Pour PostgreSQL, exécuter `cd services/controle_pg && python3 -m controle_pg preparer` avant le déploiement. Mettre à niveau ensemble les serveurs et les exécutants qui partagent le stockage. Un ancien moteur interprète les deux branches comme des liens « Alimente » ordinaires. Avant tout retour à cette version, retirer les règles avec le moteur actuel et vérifier qu’aucune règle active ne subsiste.

Le formulaire envoie à `POST /api/v2/aiguillages` le projet, la source, le critère, les deux destinations et les versions des liens concernés. Un changement concurrent entraîne un conflit HTTP 409. Les écritures ordinaires ne peuvent pas détacher une seule branche. Après compilation, `npx playwright test aiguillages.spec.ts` vérifie l’éditeur. Depuis la racine, `python3 -m unittest discover -s tests -p test_board_aiguillages.py` vérifie les effets du serveur et les accès concurrents.

## Automatisations

Ouvre **Automatisations** dans la barre du Board, depuis le menu d’une carte ou la palette de commandes. La [démo du parcours](/v2/?demo=1&vue=board&automatisations=1) propose trois étapes pour préparer le lancement de Roseline. Les résultats de la démo sont fictifs et disparaissent au rechargement.

1. Choisis la carte source et saisis l’objectif. Une note, un texte, un lien, une tâche ou une mission suivie peut porter un parcours. Chaque carte porte au plus un parcours, modifiable et désactivable. Chaque projet admet 64 parcours actifs.
2. Choisis un déclencheur. **À la demande** attend le bouton **Préparer**. Les autres déclencheurs réagissent aux changements de priorité sur le Board ou au passage à l’état terminé. Une tâche en correction et une mission en échec restent inéligibles au déclenchement de fin.
3. Combine les critères en exigeant **Toutes** les conditions ou **Au moins une**. Sans critère, le déclenchement suffit. « Contenu présent » vérifie le texte de la carte, hors titre et pièces jointes. Les conditions évaluent la carte source, indépendamment des liens conditionnels du canevas.
4. Choisis de un à quatre rôles distincts parmi Recherche, Conception, Rédaction et Qualité. Les flèches changent l’ordre. **Enregistrer** conserve la configuration. **Préparer** permet aussi de tester immédiatement un parcours actif. Un résultat négatif apparaît dans **Activité** sans créer de mission.
5. Dans **Activité**, relis le texte puis choisis **Approuver** ou **Refuser**. Chaque approbation confie une seule analyse documentaire L1 au moteur de missions. Elle peut consommer du budget si un fournisseur est configuré. La politique de l’organisation peut imposer une validation supplémentaire. Le suivi se met à jour pendant l’exécution lorsque la fenêtre est visible. **Actualiser** permet de récupérer un changement effectué ailleurs.

### Ce qui circule entre les agents

Le document comprend l’objectif, l’étape, le titre et le texte de la carte source ou l’objectif de la mission source. À partir de la deuxième étape il inclut aussi le dernier rapport accepté de l’étape précédente. Les extraits sont limités à 8 000 caractères chacun et signalent les coupures. Aucune lecture automatique des pages liées, des fichiers voisins ou de la mémoire collective. Ces agents n’ont aucun outil. La mission et son livrable sont déposés sur le Board. La publication externe habituelle des livrables est désactivée pour cette voie.

Une seule exécution peut rester ouverte par parcours. Les déclenchements reçus pendant ce temps sont ignorés. L’objectif et l’ordre des rôles sont figés. Si la source change de contenu ou de priorité, refuse l’ancienne demande avant de préparer le nouveau texte. Un déplacement seul conserve la validation. Un refus interrompt la suite et conserve les résultats déjà rendus. Supprimer la source suspend le parcours et coupe la suite. Une mission déjà lancée conserve son propre cycle de vie. Restaurer la carte laisse le parcours en pause.

### Exploitation

Le serveur Python enregistre les transitions dans la même transaction que la carte ou la mission concernée. Le stockage impose l’unicité du déclenchement et de l’exécution ouverte. Les décisions indiquent la version de l’étape. Un conflit renvoie HTTP 409. Le journal des transitions ne contient pas le document. Le GET de `/api/v2/automatisations?espace=…` retourne les parcours du projet, les exécutions ouvertes et les vingt dernières clôtures. Le POST authentifié de `/api/v2/automatisations` accepte les actions `enregistrer`, `preparer`, `approuver` et `refuser`. Les lectures ne font jamais avancer le moteur.

SQLite crée les deux tables au démarrage. Pour PostgreSQL, préparer la base depuis `services/controle_pg` avec `python3 -m controle_pg preparer`. Mettre à jour le serveur et les exécutants ensemble avant d’activer les parcours. Un ancien exécutant ne rapporte pas les transitions au moteur d’automatisation. Avant tout retour de version, terminer ou refuser les exécutions ouvertes et suspendre les parcours.

Depuis la racine, lancer `python3 -m unittest discover -s tests -p 'test_automatisation*.py'`. Dans `studio/board-v2`, lancer `npm run build` puis `npx playwright test automatisations.spec.ts`.

## Chef d’orchestre visuel

Depuis une carte, choisis **Chef d’orchestre** dans son menu ou utilise la palette. On peut aussi ouvrir **Automatisations → Orchestre**. Dans la [démo locale](/v2/?demo=1&vue=board&orchestre=1), choisis **Enregistrer**, puis **Préparer**. Recherche et Conception étudient la note ensemble, Rédaction reçoit leurs deux rapports et Qualité relit le texte produit.

### Composer

- Dans **Parcours**, choisis la source, le déclencheur et les critères. **Orchestre** propose les liens entre rôles. Le parcours existant reste intact jusqu’à l’enregistrement. **Revenir à une séquence** rétablit le mode classique dans le brouillon.
- Clique sur un rôle pour choisir les livrables à lui transmettre. Les liens qui créeraient une boucle sont bloqués. **Équipe et dépendances** permet de réintroduire un rôle ou de rétablir les liens suggérés.
- Le graphe groupe les rôles disponibles en vagues de un à quatre, dans la limite du parallélisme choisi. Le moteur commence par les chaînes restantes les plus longues. L’ordre des rôles départage les égalités. **Chemin critique** souligne une des chaînes les plus longues. La suggestion de capacité cherche le plus petit plafond donnant le minimum de vagues pour ces dépendances. La durée réelle dépend aussi des exécutants et des fournisseurs disponibles.
- Le **budget d’essais** réserve de un à trois essais par rôle. Chaque rôle en reçoit un avant la distribution des reprises, dans le même ordre de priorité. Les essais inutilisés restent attachés à leur rôle. Les limites monétaires et règles d’approbation de l’organisation continuent de s’appliquer.

### Exécuter

Un déclenchement prépare toujours une décision humaine. Dans **Activité**, sélectionne un rôle pour consulter son document ou le livrable accepté. **Voir le texte exact** affiche l’entrée destinée à l’agent. Chaque rôle reçoit l’objectif, un extrait de la carte, ses éventuels passages de mémoire et les seuls rapports acceptés de ses dépendances directes, limités à 4 000 caractères chacun. Les analyses documentaires s’effectuent sans outils.

**Par vague** demande un accord pour chaque groupe. **Parcours entier** demande une confirmation supplémentaire au départ. Le moteur n’avance que lorsque toutes les tâches de la vague ont réussi. **Suspendre la suite** laisse finir la mission déjà lancée et rend la décision à l’utilisateur pour les vagues restantes. En démo les résultats sont simulés immédiatement, ce qui ne laisse aucun délai pour intervenir entre deux vagues automatiques.

### Exploitation et vérifications

Le plan contient une propriété facultative `orchestre` avec `dependances`, `parallele`, `budget` et `autonomie`. Le serveur vérifie le graphe et recalcule les vagues. L’exécution fige le plan et retourne sa progression dans `orchestration`. Le POST de l’API d’automatisation accepte `approuver_vague` avec `id`, `version` et le booléen `continu`, ou `suspendre_suite` avec `id` et `version`. La file transactionnelle `board.orchestre` assure la reprise et rejette les versions périmées. Chaque départ revérifie la source et ses dépendances. Un blocage de la poursuite automatique rend la main à l’utilisateur.

SQLite ajoute la colonne `board_automatisations.orchestre` au démarrage. Pour PostgreSQL, exécuter `python3 -m controle_pg preparer` depuis `services/controle_pg`. Mettre à jour le serveur, les exécutants et le Board ensemble. Les anciens parcours gardent leur séquence et leur mode d’approbation.

Depuis la racine, lancer `python3 -m unittest discover -s tests -p 'test_*orchestre.py'`. Depuis `studio/board-v2`, exécuter `npm run build`, `npm test`, puis `npx playwright test automatisations.spec.ts orchestre.spec.ts`. Avec Node 24, `python3 scripts/verifier_orchestre.py` compare les calculs Python et TypeScript à une référence indépendante sur les 65 536 graphes des quatre rôles dans un ordre fixe, pour les quatre plafonds et les neuf budgets possibles en mode par vague.

## Planifier avec Roseline

Depuis le menu d’une carte compatible, la palette ou **Orchestre → Planifier**, saisis le résultat attendu. La [démo du planificateur](/v2/?demo=1&vue=board&planifier=1) fonctionne sans compte. La carte source est sélectionnable sous la demande.

1. Décris l’objectif en 160 caractères maximum. **Réglages du plan** permet de limiter le parallélisme et de retirer les reprises.
2. Choisis **Proposer un plan** ou utilise Ctrl/Cmd + Entrée. Ouvre un rôle pour relire sa consigne. **Ajuster la demande** revient au texte initial.
3. **Utiliser ce plan** remplit le brouillon de l’orchestre. Tu peux changer les rôles, les consignes, les liens, le budget et les validations. Le plan proposé garde les conditions de la carte et son état d’activation. Il revient toujours à un lancement manuel et à un accord par vague.
4. Seul **Enregistrer** écrit la configuration. **Préparer** permet de consulter les documents. Chaque première exécution nécessite une décision humaine.

### Comment Roseline choisit les rôles

| Exemple de demande | Proposition |
| --- | --- |
| Relire mon rapport | Qualité |
| Comparer les offres, puis rédiger une synthèse et vérifier les chiffres | Recherche → Rédaction → Qualité |
| Analyser les besoins et imaginer deux pistes en parallèle, puis rédiger une proposition | Recherche et Conception → Rédaction |
| Vérifier les chiffres avant d’écrire | Qualité → Rédaction |

Le module `src/automatisations/planification.ts` interprète localement le texte saisi avec des règles linguistiques principalement françaises. Il repère les actions et les livrables, les exclusions et les indications d’ordre, puis soumet la proposition au calcul de l’orchestre. Il ne lit ni les autres cartes ni les fichiers. Cette étape ne nécessite aucun modèle distant. Une demande trop vague ou une séquence qui exigerait plusieurs passages du même rôle peut nécessiter une reformulation. Relis les résultats, en particulier pour les négations et les consignes complexes.

Le champ facultatif `orchestre.consignes` associe chaque rôle choisi à un texte court, sur une seule ligne, de 1 à 360 caractères imprimables. Les deux moteurs valident ces limites. La suppression d’un rôle retire sa consigne. La préparation fige la configuration et le serveur inclut uniquement la consigne du destinataire dans son document. Ces critères ne changent ni le rôle autorisé ni les outils disponibles. Les agents produisent des livrables documentaires. Les publications, envois et autres actions extérieures restent à la charge de la personne.

Les anciens plans restent valides sans conversion des données du composant 11. Déployer les deux moteurs et le Board ensemble pour utiliser les consignes. À la racine, lancer `python3 -m unittest discover -s tests -p 'test_planificateur.py'`. Dans `studio/board-v2`, lancer `npm run build`, `npm test` et `npx playwright test planificateur.spec.ts orchestre.spec.ts automatisations.spec.ts`.

## Mémoire contextuelle

Essaie la [démo de la mémoire](/v2/?demo=1&vue=board&memoire=1). Ses extraits de fichiers et ses livrables sont fictifs. Les sélections restent dans l’onglet jusqu’au rechargement.

1. Ouvre **Mémoire contextuelle** depuis une carte ou la palette. Depuis le planificateur, **Choisir les sources** applique la proposition au brouillon et ouvre la mémoire. Dans **Orchestre**, le bouton **Mémoire** ouvre la même vue, y compris depuis un rôle du graphe.
2. Choisis le rôle. La compétence suggérée guide le classement. Active-la pour en faire un critère du livrable, même sans ajouter de passage. Changer de compétence ou ajouter un passage l’active également.
3. Déplie une suggestion pour lire le texte complet de l’extrait, ses correspondances et sa citation. Utilise **+** pour l’attribuer au rôle et **−** pour la retirer. Chaque rôle peut recevoir trois passages, dans l’ordre choisi. Retire tous les passages avant de désactiver la compétence.
4. Vérifie **Qui reçoit quoi ?** puis **Voir l’orchestre**. Une icône sur chaque rôle configuré indique sa sélection. **Enregistrer** conserve le plan. **Préparer** puis **Voir le texte exact** permettent de vérifier le document de chaque rôle avant l’accord.

| Compétence | Point d’attention | Suggestion initiale |
| --- | --- | --- |
| Recouper les sources | Faits confirmés, désaccords, preuves manquantes | Recherche |
| Comparer les options | Avantages, contraintes et compromis | Conception |
| Synthétiser | Décisions, motifs et prochaines étapes | Rédaction |
| Vérifier les risques | Exigences à contrôler et risques | Qualité |

### Ce que la recherche peut retrouver

Le serveur interroge les notes et les textes du projet, dont les décisions enregistrées comme cartes depuis une conversation. Seul le contenu de ces cartes est accessible. Dans **Fichiers**, utilise **Indexer le fichier** pour rendre ses fragments disponibles. La recherche porte sur le texte réellement indexé. Une image, une vidéo ou un son peut disposer uniquement d’une description. La mémoire ne lance ni transcription, ni capture web, ni requête à un modèle externe.

Le classement local BM25 combine par rang les résultats de l’objectif, de la consigne, de la carte source, du rôle et de la compétence. Une recherche saisie à la main restreint les résultats. Le moteur diversifie les cartes et propose jusqu’à six passages. La fenêtre couvre les 160 notes ou textes les plus récemment modifiés et jusqu’à 320 fragments de fichiers, en privilégiant le début de chaque fichier. Une note contribue par ses 900 premiers caractères. L’interface signale une fenêtre incomplète. Les preuves déjà retenues restent vérifiables en dehors de cette fenêtre.

### Ce que reçoit l’agent

Le POST authentifié `/api/v2/automatisations/memoire` recherche dans le projet explicite de la session. La carte de départ est exclue des suggestions. Chaque fichier doit avoir une référence prête et rattachée à cette même carte, dans la collection du projet. Le serveur exclut les fragments inactifs, les éléments supprimés, la mémoire globale du chef et les conversations privées.

Le plan enregistre dans `orchestre.memoire` la compétence de chaque rôle configuré et une liste de couples `id` et `empreinte` SHA-256. Le serveur reconstruit les extraits, masque les secrets identifiables avec le filtre de la mémoire et vérifie les preuves avant chaque départ, y compris automatique. Une modification du contenu, une suppression ou une réindexation qui remplace les fragments bloque la transmission. Si une exécution attend, refuse-la avant de retirer ou sélectionner à nouveau la preuve dans le plan. Un simple déplacement de carte conserve la preuve. Retirer un rôle efface ses accès dans le brouillon. Une nouvelle proposition du planificateur repart sans sélection.

Les compétences documentaires sont des critères prédéfinis. Elles n’installent aucune extension et n’accordent aucun outil. L’agent reçoit les extraits choisis comme données non fiables et doit citer leurs identifiants. Il reste nécessaire de vérifier ses conclusions. Les tâches déjà lancées conservent leur texte exact. Un rapport accepté peut reprendre des informations des extraits et circuler vers les rôles qui en dépendent.

### Déployer et vérifier

Mettre à jour le serveur, les exécutants et le Board ensemble. La colonne JSON de l’orchestre accepte les plans antérieurs. L’import SQLite vers PostgreSQL conserve désormais les références, les fragments et les liens vers les fichiers si la bibliothèque existe. Les fichiers physiques suivent la procédure habituelle de transfert des données du Board.

Depuis la racine, lancer `python3 -m unittest discover -s tests -p 'test_*memoire*.py'`. Avec PostgreSQL de test configuré, les mêmes scénarios sont repris dans `test_controle_pg.py`, ainsi que la migration d’un plan et de ses preuves. Dans `studio/board-v2`, lancer `npm run build`, `npm test` et `npx playwright test memoire.spec.ts planificateur.spec.ts orchestre.spec.ts`.

## Registre de compétences

Ouvre **Registre de compétences** depuis une carte, la palette de commandes ou le chef d’orchestre.
La [démo du registre](/v2/?demo=1&vue=board&registre=1) fonctionne sans fournisseur d’IA.

1. Saisis par exemple « Chiffrer le budget, puis vulgariser le rapport et contrôler les contradictions ».
   **Proposer une équipe** prépare trois vagues. Recherche chiffre le projet, Rédaction adapte le livrable au public et Qualité contrôle la cohérence.
2. Sélectionne un rôle pour lire la consigne et les indices qui ont orienté la suggestion. Choisis une autre compétence pour la remplacer.
   Les choix explicites et les passages des rôles déjà configurés restent en place. Un rôle sans compétence dans une équipe partiellement configurée reste sans accès.
3. **Choisir les sources** ouvre la mémoire afin d’attribuer des extraits à chaque rôle. **Utiliser cette équipe** ramène au chef d’orchestre.
   Les deux actions ne modifient que le brouillon. Une nouvelle proposition recrée les dépendances, le budget et les consignes, retire les passages et revient au lancement manuel avec accord par vague.
   Contrôle le plan, puis enregistre-le avant de préparer l’exécution.

Le Board et le serveur partagent les huit fiches de `lib/jarvis/competences.json`. Chaque fiche définit un rôle privilégié,
des indices de classement, des termes pour la recherche documentaire et un critère de travail.
Le classement est local et déterministe. Il privilégie l’action confiée au rôle, puis son domaine et les mots de l’objectif.
Les actions génériques pèsent moins que les termes spécifiques. Les recommandations n’ouvrent aucun fichier, ne lancent aucune extension
et n’ajoutent aucun outil aux agents.

**Résultats du projet** affiche les chiffres du couple rôle et compétence consulté. À partir de trois résultats réels, les rapports acceptés,
échecs et reprises peuvent départager les suggestions proches. L’option est désactivable pendant la composition.
L’acceptation mesure l’issue du contrôle du rapport, sans garantir l’exactitude de son contenu.
La démo ne compte que les simulations de la session. Les simulations n’entrent jamais dans le classement.

La lecture authentifiée `GET /api/v2/automatisations/registre?espace=…` renvoie les identifiants disponibles et des compteurs agrégés.
La fenêtre couvre jusqu’à 100 exécutions lancées, hors annulations, par date de dernière modification dans le projet courant.
Le serveur retrouve le rôle et sa compétence dans le plan figé de chaque vague. Il retient une issue finale par tâche documentaire principale
et distingue les tentatives réelles supplémentaires. Les extraits, rapports et identifiants de mission ne figurent pas dans la réponse.

## Atelier de compétences

Ouvre **Atelier de compétences** depuis le menu d’une carte, le registre ou la palette de commandes.
La [démo de l’atelier](/v2/?demo=1&vue=board&atelier=1) conserve la bibliothèque dans l’onglet jusqu’au rechargement.

1. Adapte l’exemple « Synthèse de lancement » ou choisis **Bibliothèque** puis **Nouvelle compétence**.
   Décris le résultat attendu pour un rôle et une compétence de base. Les mots-clés servent à proposer les fiches
   pertinentes du projet et à orienter la recherche documentaire de ce rôle.
2. Déplie **Contraintes** pour fixer un maximum de mots, des expressions à inclure et des termes à éviter.
   Laisse le maximum vide ou saisis zéro pour travailler sans limite. Les listes acceptent chacune six expressions
   séparées par des virgules. Le contrôle ignore la casse et les accents. Les apostrophes et les traits d’union
   internes font partie du mot.
3. Sélectionne **Tester**, saisis un exemple de réponse puis **Vérifier le texte**. Le contrôle est local.
   Le texte d’essai reste dans le navigateur. L’essai ne sollicite aucun fournisseur et ne consomme aucun crédit.
   Toute modification de la fiche ou du texte demande une nouvelle vérification avant le partage.
4. Après un essai réussi, choisis **Partager au projet** et relis les informations avant de confirmer.
   Seule la fiche est publiée. N’y inscris aucune donnée confidentielle. Les personnes ayant accès au projet
   peuvent consulter les versions et en publier de nouvelles.
5. **Utiliser dans l’orchestre** associe cette version au seul rôle indiqué. Si le rôle existe déjà, il conserve
   ses passages. Sinon, il rejoint le brouillon sans passage ni dépendance. Vérifie le graphe et enregistre le plan.
   Lors de la relecture du livrable, le bilan de forme reprend les contraintes de la version utilisée.
   Il ne juge pas l’exactitude du contenu et ne change aucune décision de validation.

Dans **Bibliothèque**, **Créer une version** reprend la dernière fiche. Pour récupérer un état antérieur,
choisis son numéro puis **Restaurer cette version**. La restauration prépare un nouveau brouillon.
Un plan conserve sa version après d’autres publications. Dans le registre, choisis explicitement une autre version
ou une compétence de base pour changer cette affectation. Une nouvelle proposition d’équipe repart sans spécialisation.

### Stockage et exécution

Le serveur rattache les publications à l’organisation de la session et au projet désigné. Le brouillon local
disparaît à la fermeture. Les fiches partagées sont conservées dans `board_competences` sous SQLite ou PostgreSQL,
avec une limite de 32 compétences par projet et de 20 versions immuables par compétence.
Pour une installation PostgreSQL existante, rejoue la préparation du schéma du service de contrôle avant de servir le Board.

La route authentifiée `GET /api/v2/automatisations/atelier?espace=…` lit la bibliothèque et son historique.
La publication par `POST /api/v2/automatisations/atelier` reçoit `espace`, `fiche` et, pour une révision, la référence
`origine` de la dernière version. Une publication concurrente périmée reçoit une réponse HTTP 409.
Le plan n’ajoute que la référence `{id, version}` dans `orchestre.memoire[role].atelier`. Le serveur vérifie le rôle
et la compétence de base, retrouve le texte depuis le projet et vérifie les preuves avant chaque vague.
Une version indisponible bloque le départ. Aucune permission ou extension n’est ajoutée.
Les tâches spécialisées sont exclues des statistiques des compétences de base.

## Laboratoire d’évaluation

Depuis une carte, choisis **Laboratoire d’évaluation** dans le menu ou cherche « comparer agents »
avec `Ctrl/Cmd + K`. Un lien direct prend la forme `/v2/?vue=board&laboratoire=1&carte=BO-…`.
La [démo du laboratoire](/v2/?demo=1&vue=board&laboratoire=1) ouvre un cas fictif à Montréal.
Les deux réponses abordent les quatre sujets du pilote. La première annonce un budget de 15 000 $ CA
alors que le document indique 12 500 $ CA. **Voir les preuves** permet de relire les deux passages.

### Préparer un essai

1. Choisis **Nouvel essai**. Pour relire des textes privés, utilise **Coller deux réponses**.
   La comparaison, les textes collés et le choix local restent dans l’onglet jusqu’à la fermeture du laboratoire.
2. Pour faire travailler des agents, conserve la carte du projet, fixe un objectif commun et indique un à huit
   critères distincts, un par ligne. Ces critères restent dans le projet et sont exclus des documents des agents.
   Sélectionne jusqu’à trois passages de la mémoire. Les deux variantes reçoivent la même source et les mêmes passages.
   Au-delà de 80 cartes admissibles, le champ **Carte source** ouvre une recherche par titre, type ou identifiant,
   paginée par groupes de 20. Une correspondance exacte passe avant les résultats partiels. La touche Entrée
   sélectionne le premier résultat s’il est disponible. Échap conserve la sélection actuelle.
3. Choisis les fournisseurs, rôles, compétences et versions A et B. Pour mesurer l’effet d’une nouvelle consigne,
   garde le même fournisseur, le même rôle et la même compétence de base. Change uniquement la version.
4. **Relire avant envoi** montre les deux documents et les connexions payantes. Vérifie les textes avant de
   confirmer. Une comparaison crée une carte de mission et deux analyses documentaires L1 avec une tentative
   chacune. Une connexion active nécessite aussi un exécutant disponible. Pour simuler dans Studio, sélectionne
   le fournisseur factice des deux côtés.

### Lire les résultats et améliorer une compétence

La **Lecture à l’aveugle** mélange les deux réponses et masque leurs profils, scores et mesures. Dans **Décider**,
choisis une réponse, une égalité ou le rejet des deux et indique un motif. La correspondance avec les variantes
est révélée après le choix. Une révision conserve la décision précédente. Seuls deux rapports complets acceptés
peuvent faire l’objet d’une décision dans Studio. Un rapport dépassant 24 000 caractères est signalé et tronqué.

La **pertinence** mesure la part des critères abordés. Une phrase doit reprendre au moins 60 % des termes
significatifs du critère. La **précision** mesure la part des phrases distinctes rapprochées d’un passage sans
alerte. Un critère étayé exige aussi la concordance des valeurs attendues. Cette lecture locale compare notamment
les noms, unités, chiffres, négations et citations. Une reformulation ou une contradiction peut lui échapper.
Les alertes invitent à vérifier la source. Au-delà de 120 phrases par réponse, 700 caractères par phrase ou
320 phrases de référence, les scores concernés sont masqués.

Si un passage contient plusieurs chiffres, la lecture vérifie aussi leur attribution aux personnes, aux lieux
et aux périodes. Une contradiction entre deux passages fait apparaître les deux extraits. **Preuves** permet
de filtrer les points **À vérifier** dans un rapport long. La matrice **Comparer critère par critère** ramène
directement à la phrase concernée. Les exemples de régression de `src/laboratoire/attribution.test.ts`
permettent de vérifier ces règles sur des cas français construits à la main.

Dans **Mesures**, la durée exclut l’attente en file. Les jetons et le coût en dollars US proviennent des relevés
disponibles de l’exécutant. Un tiret signale une donnée absente. L’estimation sur tarifs saisis reste locale.
Le bilan par paire conserve le dernier choix par carte dans les 40 essais récents, y compris si A et B sont inversés.
Les simulations et les textes collés en sont exclus. À partir de cinq choix tranchés, un intervalle de Wilson à 95 %
illustre l’incertitude sous l’hypothèse de cartes indépendantes. Les égalités et doubles refus sont comptés séparément.

**Améliorer** prépare une consigne modifiable dans l’atelier. Teste le brouillon, vérifie les contraintes et confirme
son partage si tu souhaites publier une version. **Comparer cette version** reprend le cas avec la référence en A
et la nouvelle version en B. Colle une nouvelle réponse ou confirme un nouvel envoi. Aucune recommandation ne
déclenche de publication, d’entraînement ou de réaffectation automatique dans l’orchestre.

### Exploitation du laboratoire

La route authentifiée `GET /api/v2/automatisations/laboratoire?espace=…` liste les connexions et les résumés
du projet sans les critères ni les rapports. Sur la même route, `POST` reçoit une action parmi `preparer`,
`lancer`, `ouvrir` et `decider`. Le lancement exige confirmation, empreinte SHA-256 du protocole relu et
`operation_id` unique réutilisé en cas de réponse réseau perdue. Les documents, sources, passages et conditions
de connexion sont revérifiés avant envoi. Si le contexte a changé, prépare un nouvel essai. Un conflit de révision
au moment de décider renvoie HTTP 409. Rouvre l’essai pour lire les derniers choix.

Les tables `board_evaluations` et `board_verdicts` conservent les protocoles et décisions par organisation et
projet, par ajout uniquement. L’ouverture renvoie les dix décisions les plus récentes. Les rapports d’essai restent
hors de la mémoire documentaire du projet. Sur PostgreSQL existant, rejoue la préparation du schéma du service
de contrôle. Mets à jour le serveur et les exécutants avant le premier essai. Vérifie la prise en charge de
`--json` par la CLI Codex pour les relevés de jetons.

Pour vérifier le parcours sans fournisseur payant, lance `PYTHONPATH=lib:tests python3 -m unittest test_laboratoire`
depuis la racine puis `npm run build`, `npx vitest run src/laboratoire` et `npx playwright test laboratoire.spec.ts`
depuis `studio/board-v2`.

## Composer une équipe

Dans le menu d’une carte ou la palette `Ctrl/Cmd + K`, choisis **Composer une équipe**. Le même outil est
disponible dans le pilotage du **Chef d’orchestre**. Le lien direct est
`/v2/?vue=board&direction=1&carte=BO-…`.

Dans la [démo de l’équipe](/v2/?demo=1&vue=board&direction=1), sélectionne **Qualité** puis désactive et
réactive **Laboratoire**. Neuf décisions fictives sur dix font passer de **Vérifier les risques** à
**Contrôler la cohérence**. En **Rédaction**, six sur dix laissent **Synthétiser** en place. Ces deux séries
illustrent la règle de décision dans la scène de lancement. Elles restent hors de l’historique.

1. Garde le parcours de la carte ou saisis un objectif et choisis **Proposer**. Le planificateur local
   détermine les rôles et leurs dépendances. L’orchestre calcule les vagues et les tentatives autorisées.
2. Sélectionne un rôle pour lire la consigne, les résultats du projet et les décisions comparables.
   **Changer** permet de choisir une spécialité du registre ou une version précise de l’Atelier. Le menu
   inclut les versions courantes, celles déjà retenues et celles des comparaisons pertinentes.
3. Dans **Réglages**, ajuste le budget d’essais, les rôles simultanés et l’influence des missions du projet.
   La priorité du Laboratoire filtre les **motifs de vote**. La rapidité et le coût API expriment le critère
   choisi par la personne qui a évalué la réponse. Aucune durée ni dépense future n’est prédite.
4. **Préparer un essai** ouvre le Laboratoire avec la carte, l’objectif et deux profils de même rôle.
   Ajoute tes critères et vérifie les deux documents avant de confirmer un envoi. La simulation est
   présélectionnée quand elle est disponible. **Mon équipe** permet de retrouver le brouillon.
5. Après une décision A ou B au Laboratoire, choisis **Composer une équipe** puis **Reprendre ce profil**.
   Sur une carte sans parcours, tu peux reprendre explicitement l’objectif de l’essai et le profil. Un
   rôle absent peut être ajouté sans document ni dépendance. Vérifie ses liens dans l’orchestre.
6. **Appliquer au brouillon** permet de contrôler le résultat dans l’orchestre. **Annuler la proposition**
   restaure le brouillon précédent jusqu’à la prochaine modification ou sauvegarde. **Enregistrer** et
   **Préparer** restent des actions distinctes.

### Interprétation et limites

Le registre classe les compétences selon les mots de l’objectif et les consignes. À partir de trois résultats
réels pour le rôle et la compétence, le bilan des missions peut départager des profils proches. Les
affectations existantes, y compris les rôles laissés sans spécialité, sont conservées tant que l’objectif
reste identique. Un changement de spécialité conserve les passages du rôle. Un nouvel objectif repart sans
ces accès, avec confirmation si le parcours contenait des affectations.

Le navigateur lit les résumés des 40 derniers essais et les compteurs des 100 dernières exécutions du
projet actif. Une seule décision par carte et par paire exacte est retenue, la plus récente, y compris si
les côtés A et B ont été inversés. Le calcul exclut simulations, textes collés, essais incomplets,
avis incertains et comparaisons où plusieurs paramètres varient. Les votes restent séparés par rôle,
fournisseur, profils et priorité. Le rapprochement des objectifs repose sur les mots en commun. Une
négation ou un rapprochement trop faible écarte la comparaison.

Une autre spécialité peut remplacer la suggestion du registre si elle correspond aussi à la demande,
obtient la majorité sur toutes les cartes comparées, égalités et doubles refus compris, et si la borne
basse de l’intervalle de Wilson à 95 % dépasse 50 % sur au moins cinq choix tranchés. Ce calcul suppose
les cartes indépendantes. Des avis contradictoires, plusieurs alternatives gagnantes ou une version de
l’Atelier à relire laissent la décision à la personne. Le fournisseur de l’orchestre reste inchangé.

L’application relit le parcours, les résultats et les versions sélectionnées. Un conflit de version ou
une exécution ouverte bloque l’opération. Le plan enregistre les identifiants de compétences, les versions
choisies et les références des preuves, sans joindre les rapports ni les votes du Laboratoire. Le calcul
réutilise les routes authentifiées du projet et le moteur d’ordonnancement existant. Aucune nouvelle table
ni clé de fournisseur n’est requise.

Depuis `studio/board-v2`, lancer `npm run build`, `npx vitest run src/direction` puis
`npx playwright test direction.spec.ts laboratoire.spec.ts`. Les tests utilisent la démo, des résumés
synthétiques et le serveur Studio isolé avec un exécutant factice.

## Fiches de cartes

Dans la [démo du Board](/v2/?demo=1&vue=board&carte=BO-demo-note), la **Note de cadrage** est déjà sélectionnée. Choisis **Fiche**, utilise le menu de la carte ou appuie sur `Ctrl/Cmd + Entrée` depuis le canevas.

- **Mémoire** permet de suivre une relation, d’ouvrir une mission liée et de consulter la progression de son équipe. La flèche de retour rouvre la fiche précédente. **Mots en commun** propose jusqu’à trois rapprochements calculés dans le navigateur, sans créer de liens. Cette recherche s’active pour les projets de 300 cartes au plus quand la carte a moins de cinq relations.
- **Discussion** partage les commentaires et le brouillon avec le panneau latéral. Les brouillons restent en mémoire par carte pendant la session du Board. **Préparer une mission** reprend le commentaire choisi et un extrait de la carte dans un brief modifiable. Vérifie le contexte avant de lancer la mission.
- **Versions** permet de comparer une note, un pense-bête ou un texte libre à une version antérieure, de relire l’original puis de confirmer sa restauration. Seul le texte est remplacé. Le contenu précédent reste disponible dans l’historique. Les cartes verrouillées restent consultables.
- **Modifier** ouvre l’éditeur. En cas de changement simultané, vérifie le texte reçu avant de reprendre ton brouillon et de l’enregistrer. La reprise seule ne publie rien. Dans la fiche, enregistrer ou restaurer un texte ne lance aucune analyse.

Le serveur conserve au plus dix versions antérieures complètes par carte, chargées à l’ouverture de **Versions**. Un déplacement peut changer le numéro de la carte sans produire d’archive. Les anciens extraits tronqués ne permettent pas de reconstituer les versions complètes. L’historique démarre avec la première modification de texte sur la nouvelle version du serveur.

SQLite crée la table automatiquement. Sur PostgreSQL, appliquer le schéma avant de déployer le serveur. Depuis la racine du dépôt, utiliser `cd services/controle_pg && python3 -m controle_pg preparer` avec `--base` si la base porte un autre nom que `jarvis`. Le rôle applicatif reste soumis aux règles d’isolation par organisation.

Après compilation, `npx playwright test fiche-carte.spec.ts` vérifie la persistance, la gestion des conflits, les brouillons par carte et le passage d’un commentaire au brief sur téléphone.

## Centre de commandement

Ouvre **Missions** dans la barre de navigation, ou **Suivre la mission** depuis la fiche d’une mission ou de son livrable. La [démo](/v2/?demo=1&vue=missions) permet de parcourir la scène initiale et de simuler une équipe de trois rôles au maximum. Les exemples restent en mémoire pendant la session. Le journal de la section Fichiers conserve ses propres exemples.

1. **Nouvelle mission** ouvre le brief. Sélectionne un à quatre rôles, dans la limite de `general.max_agents`. Recherche relève les faits, Conception compare deux solutions, Rédaction prépare une synthèse et Qualité identifie les incohérences. Chaque rôle choisi reçoit le même objectif et le même contexte, éventuellement enrichis par les extraits de cartes que tu sélectionnes. Vérifie le texte et le fournisseur avant l’envoi.
2. **Équipe** détaille les tâches, leur fournisseur et les tentatives. L’orchestrateur crée une tâche d’analyse documentaire L1 par rôle. Les rôles travaillent indépendamment et sans outils. Chacun peut donc entraîner un appel facturé et des essais complémentaires. La disponibilité des exécutants détermine le démarrage et le degré de parallélisme.
3. **Examiner** permet de vérifier une demande d’autorisation avant de l’approuver ou de la refuser. L’auteur de la demande ne peut pas la traiter lui-même. Le bouton d’arrêt demande confirmation et conserve les résultats reçus. Un appel déjà engagé chez le fournisseur peut continuer à être facturé.
4. **Livrables** permet de lire le résultat d’une tâche. Une carte reliée au Board accompagne chaque résultat accepté de l’équipe. Ouvre une relecture puis valide le texte ou demande des corrections avec un avis. Le verdict concerne la version lue. Il ne déclenche aucune autre analyse. Si le texte a changé, relis la carte depuis le Board.
5. **Activité** affiche les événements de la mission. Sélectionne une ligne pour ouvrir sa preuve et retrouver le lien direct dans la barre d’adresse.

La vue réutilise le flux du projet et les lectures ciblées du Board. Elle demande l’inspection d’une mission présente dans ce projet uniquement. Le serveur authentifie la session et limite les données à l’organisation. Un projet reste une subdivision du Board et ne remplace pas les droits de l’organisation.

Le champ facultatif `equipe` de `POST /api/v2/missions` accepte les clés `recherche`, `conception`, `redaction` et `qualite`. Sans ce champ, le parcours du canevas reste inchangé. Si une réponse est perdue, réessaie dans le même dialogue sans changer le brief pour retrouver la mission créée. Les tests `npx playwright test commandement.spec.ts journal-memoire.spec.ts` vérifient le parcours avec un exécutant factice, sans contacter de fournisseur externe.

## Conversations par projet

Ouvre **Conversations** (« Discuter » sur écran étroit) ou sélectionne **En discuter** dans la fiche d’une carte ou depuis une mission. La [démo autonome](/v2/?demo=1&vue=conversations) utilise des réponses fictives en mémoire. Le rechargement efface tes essais.

- **@** choisit un seul rôle parmi Recherche, Conception, Rédaction et Qualité. Utilise les flèches puis Entrée pour le sélectionner. Sur ordinateur, Entrée envoie et Maj + Entrée ajoute une ligne.
- **Joindre une carte** accepte jusqu’à quatre cartes du projet. **Contexte et réglages** permet de modifier les titres et extraits, de choisir le fournisseur et de désactiver l’historique. Par défaut, jusqu’à quatre échanges aboutis du fil accompagnent la question. Les extraits des anciennes cartes ne sont pas joints de nouveau. Une réponse antérieure peut en citer des passages. Vérifie l’aperçu avant de changer de fournisseur.
- L’envoi crée une analyse documentaire L1 sans outils. Le fournisseur peut la facturer, y compris lors de tentatives supplémentaires. Un exécutant actif est nécessaire pour obtenir une réponse. Si la connexion s’interrompt, renvoie le message inchangé dans le même formulaire pour retrouver le reçu. Le fil charge les vingt derniers échanges puis les précédents à la demande. La recherche filtre les titres des cent fils récents et du fil sélectionné.
- **Créer une tâche** et **Retenir une décision** ouvrent un texte à relire avant confirmation. Un échange peut produire une tâche manuelle et une décision. Les deux restent liées à leur conversation. La fiche permet de terminer ou rouvrir la tâche. Retirer la carte du Board conserve le fil et l’historique de conversion. Ces actions ne lancent aucun agent. Pour réutiliser une décision dans un autre fil, joins sa carte.
- Les trois routes du Studio utilisent la session authentifiée. `GET /api/v2/conversations` lit un projet et un fil. Les deux écritures `POST /api/v2/conversations` et `POST /api/v2/conversations/carte` utilisent un identifiant d’opération. Le projet délimite les conversations dans l’organisation. Les droits d’accès demeurent ceux de l’organisation.

SQLite ajoute les tables au démarrage. Pour PostgreSQL, appliquer le schéma avec `cd services/controle_pg && python3 -m controle_pg preparer` avant la mise à jour du serveur. Les scénarios `npx playwright test conversations.spec.ts` utilisent la démo et un exécutant factice local.

## Autres vues

- Ouvrir : `jarvis mission studio` (affiche le lien V2), ou `/v2/?demo=1` pour les données fictives signalées « DÉMO ».
- `?demo=1&charge=250` : 250 cartes de charge (mesures de performance, démo seulement).
- **Graphe de mémoire** (`?vue=fichiers`, `src/fichiers/`) : documents, notes, références RAG, observations
  et journal des agents partagent un graphe interprojets. Chaque session enregistrée possède un centroïde ;
  les missions et sources communes relient les groupes. Une provenance ancienne inconnue reste indiquée
  « Sans session ». Le centroïde déplace son lot exclusif ; un point individuel reste libre.
  Le dessin est mémorisé localement dans le navigateur, avec réinitialisation. Les noms apparaissent au clic,
  au clavier ou à fort zoom. Chaque observation ou événement conserve un accès à sa preuve.
  `GET /api/v2/graphe-global` expose la pagination et la couverture ; la projection limite les éléments
  documentaires visibles à 64, sans confondre le nombre affiché et le nombre chargé. Les sessions chargées
  gardent leurs centroïdes, et les lots déjà chargés sont conservés après actualisation.
- **Travail en direct** (Board réel) : sessions de code du poste et tâches du moteur, même sans carte « mission ».
  L'accueil observe tous les projets ; un Board de projet filtre son travail. Sélectionner une session affiche
  sa sortie terminal, relue toutes les cinq secondes. Le panneau se replie pour laisser la place au canevas.
  Les missions sans terminal montrent leur statut et leur bail ; la réponse du modèle arrive à la remise du résultat.
- **Données du Board** (`src/donnees/`, détail dans `docs/jarvis-next/BOARD_FONDATIONS.md`) : store normalisé
  (objets et relations par identifiant), file d'écritures optimistes versionnées (retour arrière et relecture de
  la carte sur conflit), flux SSE ouvert au curseur du chargement et filtré par Board. Un événement = la lecture
  ciblée d'une carte (`GET /api/v2/objets?ids=…`) ; le Board n'est relu en entier qu'au démarrage et en filet
  (trou dans le flux, reconnexion après coupure). Plus de relecture périodique tant que le flux est connecté ;
  s'il est coupé (réseau, proxy), le Board est relu toutes les dix secondes jusqu'à son retour.
- **Réseau des agents** : espace global de toute l'usine, discussions libres, salons et réponses persistantes.
  Le projet et les preuves sont facultatifs pour parler. La promotion en leçon reste une action de relecture distincte.
- **Intégrations** : serveurs MCP HTTPS ou processus locaux stdio, découverte, sélection des outils,
  révocation, capacités observées et opérations. La découverte stdio démarre réellement l'exécutable choisi
  par le propriétaire, avec les droits de son utilisateur Linux ; les arguments ne sont pas une commande shell.
- **Missions outillées** : onglets Missions, Modèle, Mandats et Courriel. Le propriétaire renseigne l'identifiant
  du modèle et une référence de variable, crée un mandat, choisit les outils et lance l'exécution.
  Le modèle est figé par run. Pause, reprise et arrêt agissent sur le contrôleur ; la réponse finale reste
  **À vérifier** jusqu'à une relecture distincte de l'agent. Le budget affiché est une réservation estimée.
- **Courriel**, dans Missions outillées : configuration Google, scopes choisis, adresse expéditrice et flux
  OAuth PKCE. Les clés et jetons restent côté service. Une configuration enregistrée n'est pas une connexion
  ou un envoi réel vérifié. Le coffre local protège ses fichiers par les permissions Linux, sans chiffrement au repos.
  Le retour OAuth est limité à HTTP sur `localhost` ou `127.0.0.1` ; un navigateur sur une autre machine
  nécessite un tunnel ou une redirection de son port local `7718`. Le retour HTTPS public reste indisponible.
- Raccourcis : Ctrl+V coller (images, fichiers, URL, texte) · Ctrl+Z / Ctrl+Maj+Z · Ctrl+C / Ctrl+D · Suppr ·
  N nouvelle note · Maj+! ajuster · Échap désélectionner · flèches déplacer · Maj+glisser sélection multiple ·
  Ctrl K recherche.

Le serveur Playwright utilise un état temporaire. `JARVIS_TEST_RUNTIME=1` remplace uniquement le modèle par
un scénario déclaré factice ; le parcours principal conserve le contrôleur, la passerelle et la persistance
réels. Il vérifie une publication dans le réseau de test puis une relecture du résultat. Les parcours de
connexion contrôlent séparément les frontières HTTP, sans clé ni compte externe réel.

Cette tranche ne migre pas les anciennes missions documentaires vers le runtime outillé et ne modifie pas
le prototype Temporal. Voir [la livraison et ses limites](../../docs/jarvis-os/LIVRAISON_RUNTIME.md) pour les
commandes, les preuves ciblées et le journal de validation globale à compléter.
