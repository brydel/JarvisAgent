import { copyFileSync, cpSync, lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

process.chdir(import.meta.dirname);
const studio = '../../lib/jarvis/studio_v2';
const landing = readFileSync('public/index.html', 'utf8');
const app = readFileSync(join(studio, 'index.html'), 'utf8');

const projectLink = `<div class="nav-project">
        <a class="btn primary nav-cta" href="v2/?demo=1&amp;vue=projets" aria-describedby="project-mode">Créer un projet <svg aria-hidden="true" viewBox="0 0 24 24"><use href="#arr"/></svg></a>
        <small id="project-mode">Démo sans compte</small>
      </div>`;

// Les styles de positionnement du Board sont dynamiques. Les requêtes de lecture
// des fichiers audio et PDF de la démo restent limitées à l’origine statique.
const policy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; " +
  "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; " +
  "base-uri 'none'; form-action 'none'";
const demoHead = `
    <meta http-equiv="Content-Security-Policy" content="${policy}">
    <meta name="referrer" content="no-referrer">
    <script src="demo.js"></script>`;

const home = landing.replace(/<!-- action-principale -->.*?<!-- \/action-principale -->/s, projectLink);
const demo = app.replace(/<meta charset="utf-8"\s*\/?>/, '$&' + demoHead);
if (home === landing || demo === app) throw new Error('Point d’insertion introuvable dans la page ou dans le Board V2.');

// Ne publier que les ressources statiques attendues, sans liens symboliques ni fichiers locaux.
function copySite(source, target, files) {
  cpSync(source, target, {
    recursive: true,
    filter(path) {
      const name = relative(source, path).replaceAll(sep, '/');
      const entry = lstatSync(path);
      if (entry.isDirectory()) return ['', 'assets', 'demo'].includes(name);
      return entry.isFile() && files.some(pattern => pattern.test(name));
    }
  });
}

rmSync('dist', { recursive: true, force: true });
copySite('public', 'dist', [
  /^(?:site\.js|(?:board|site)\.css)$/,
  /^assets\/[\w-]+(?:\.(?:svg|webp|mp4|woff2)|-OFL\.txt)$/
]);
copySite(studio, 'dist/v2', [
  /^[\w-]+(?:\.svg|-LICENSE\.txt)$/,
  /^assets\/[\w-][\w.-]*\.(?:js|mjs|css|woff2?|svg|png|webp|jpg)$/,
  /^demo\/[\w-]+\.(?:jpg|pdf|mp3|mp4|webm)$/
]);
copyFileSync('demo.js', 'dist/v2/demo.js');
writeFileSync('dist/index.html', home);
writeFileSync('dist/v2/index.html', demo);
console.log('Démo statique prête dans dist/ pour un hébergement à la racine du domaine.');
