# Roseline

La page de présentation et la démonstration se trouvent dans `public/`. Ce répertoire contient l’intégralité du site statique. Le serveur du Board V2 et les services des agents restent indépendants.

## Essayer la page

Depuis `studio/roseline`, lancer la commande suivante et ouvrir [la page locale](http://127.0.0.1:4174/).

```sh
python3 -m http.server 4174 --bind 127.0.0.1 --directory public
```

Le site fonctionne sans compilation, sans serveur d’application et sans clés d’accès. Les polices, les illustrations et le film sont servis localement. Le lecteur ne demande le film qu’après activation du lien. Les deux licences SIL OFL figurent dans `public/assets/`.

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

## Hébergement

Servir uniquement le contenu de `public/` sur une origine HTTPS dédiée. Conserver les chemins relatifs. Configurer les types MIME des fichiers WOFF2, SVG, WebP et MP4 et les requêtes partielles pour la vidéo. Les noms de fichiers sont stables, prévoir une revalidation par ETag.

L’hébergeur peut ajouter les en-têtes suivants en complément de la politique intégrée dans la page.

```http
Content-Security-Policy: frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

Ne pas exposer le serveur local du Studio ni relayer les routes privées sur l’origine de la démo. La mise en ligne, le domaine et l’ouverture de comptes sont des opérations distinctes.
