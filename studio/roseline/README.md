# Roseline

La page de présentation et sa démo interactive se trouvent dans `public/`. Elle fonctionne seule ou avec l’accueil des projets du Board V2. Les deux versions sont statiques et fonctionnent sans compte.

## Essayer la page

Depuis `studio/roseline`, lancer la commande suivante et ouvrir [la page locale](http://127.0.0.1:4174/).

```sh
python3 -m http.server 4174 --bind 127.0.0.1 --directory public
```

Le site fonctionne sans compilation, sans serveur d’application et sans clés d’accès. Les polices, les illustrations et le film sont servis localement. Le lecteur ne demande le film qu’après activation du lien. Les deux licences SIL OFL figurent dans `public/assets/`.

## Essayer la version avec création de projet

Depuis `studio/roseline`, avec Node.js 22 ou 24, lancer les commandes suivantes.

```sh
npm run build
python3 -m http.server 4174 --bind 127.0.0.1 --directory dist
```

Ouvrir [Roseline](http://127.0.0.1:4174/) et choisir **Créer un projet** dans la barre supérieure. Le lien mène à [Mes projets](http://127.0.0.1:4174/v2/?demo=1&vue=projets) en mode démo. Sélectionner **Nouveau projet** ou choisir un modèle. Les projets créés dans cette démo disparaissent au rechargement. La démo intégrée à la page de présentation garde sa commande d’agrandissement.

La commande régénère `dist/` avec les modules standard de Node.js. Elle copie les ressources de `public/` et celles du Board déjà compilé dans `../../lib/jarvis/studio_v2/`. Après une modification des sources du Board, actualiser sa compilation avant de relancer cette commande. Les deux répertoires sources restent intacts. La page autonome conserve le bouton **Ouvrir la démo**.

Seule la copie dans `dist/v2/` force le mode démo et retire le fragment de l’URL avant le chargement de l’application. Sa politique de sécurité limite les connexions à l’origine du site pour permettre la lecture des exemples audio et PDF. Aucune API ni aucun relais vers le serveur privé ne sont nécessaires.

## Fonctionnement de la démo

- Le premier projet est tiré au sort. Le bouton de mélange exclut le projet affiché. Le sélecteur permet de retrouver un exemple précis.
- Chaque exemple garde sa version affichée et sa décision en mémoire jusqu’au rechargement. Les vues Board, Missions et Fichiers partagent cet état avec le mode agrandi.
- Alma suit un scénario fictif. La démo ne contacte aucun agent, ne lit aucun fichier du poste et ne collecte aucune adresse. Le changement de thème est limité à la page ouverte.
- Le thème nuit s’affiche au départ. La réduction des animations suit le système. Sans JavaScript, les explications et le film restent accessibles.

## Tests

Node.js 22 ou 24 et Python 3 permettent de lancer la suite dans un serveur local isolé. Le projet utilise Playwright et axe uniquement pour les tests.

```sh
npm ci
npx playwright install chromium
npm test
```

Avec Chromium déjà installé, omettre l’installation du navigateur et lancer `JARVIS_TEST_BROWSER_EXECUTABLE="$(command -v chromium)" npm test`. La variable `ROSELINE_TEST_PORT` permet de changer le port de test, fixé par défaut à 4175.

Les tests couvrent notamment les trois scénarios, le clavier, les deux thèmes, les écrans de 320 à 1 920 pixels, le film, les requêtes et le budget de 750 ko hors vidéo. Les contrôles automatisés d’accessibilité sont à compléter par une revue au lecteur d’écran et des essais sur appareils réels.

Pour tester aussi la version combinée, lancer `npm run test:build`. Cette commande reconstruit `dist/` et vérifie le parcours de création jusqu’à l’affichage de la carte de brief à 320 et 1 440 pixels, les requêtes et l’accès direct au Board en mode démo.

## Hébergement

Servir uniquement le contenu de `public/` pour la page autonome ou de `dist/` pour la version combinée sur une origine HTTPS dédiée. La version combinée doit être hébergée **à la racine du domaine**, car le Board compilé charge ses ressources sous `/v2/`. Conserver la structure des répertoires et servir leur `index.html` par défaut. Configurer les types MIME des fichiers JS, MJS, WOFF2, SVG, WebP et MP4 et les requêtes partielles pour la vidéo. Prévoir une revalidation par ETag pour les fichiers aux noms stables.

L’hébergeur peut ajouter les en-têtes suivants en complément de la politique intégrée dans la page.

```http
Content-Security-Policy: frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

Ne pas exposer le serveur local du Studio ni relayer les routes privées sur l’origine de la démo. La mise en ligne, le domaine et l’ouverture de comptes sont des opérations distinctes.
