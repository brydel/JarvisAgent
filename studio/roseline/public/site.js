'use strict';

const one = selector => document.querySelector(selector);
const all = selector => document.querySelectorAll(selector);
const workspace = one('.workspace');
const expanded = one('#expanded');
const embedded = one('#embedded');
const picker = one('.project-picker select');
const live = one('[role=status]');

// Seules les données fictives changent. Chaque exemple garde son propre état dans l’onglet.
const projects = {
  hiver: {
    title: 'Hiver',
    task: 'Choisir la couverture',
    brief: 'Laisser le ciel libre pour le titre.',
    photo: 'Lumière d’hiver',
    answer: 'J’ai dégagé le ciel pour que le titre reste lisible.',
    description: 'Sommet enneigé au coucher du soleil'
  },
  dune: {
    title: 'Dune',
    task: 'Choisir l’affiche',
    brief: 'Garder la crête au centre de l’affiche.',
    photo: 'Sable et lumière',
    answer: 'J’ai centré la crête sous le nom du festival.',
    description: 'Crête de sable aux reflets cuivrés'
  },
  rivage: {
    title: 'Rivage',
    task: 'Choisir la pochette',
    brief: 'Détacher le nom du podcast des falaises.',
    photo: 'Marée haute',
    answer: 'J’ai placé le titre au-dessus des falaises.',
    description: 'Falaises surplombant l’océan au soleil couchant'
  }
};
const states = Object.fromEntries(Object.keys(projects).map(key => [key, { version: 2, approved: null }]));
const approval = one('.decision .approve');

function reveal(element) {
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    element.animate([{ opacity: .65, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
      { duration: 180, easing: 'ease-out' });
  }
}

function showView(view) {
  all('[data-view]').forEach(button => button.setAttribute('aria-pressed', button.dataset.view === view));
  all('[data-panel]').forEach(panel => {
    const wasHidden = panel.hidden;
    panel.hidden = panel.dataset.panel !== view;
    if (wasHidden && !panel.hidden) reveal(panel);
  });
}

function updateVersion() {
  const { version, approved } = states[picker.value];
  const project = projects[picker.value];
  const original = version === 1;
  const decision = approved === 1 ? 'Original conservé' : 'Version 2 validée';
  workspace.classList.toggle('original', original);
  workspace.classList.toggle('accepted', !!approved);
  one('.poster').setAttribute('aria-label', project.description + (original ? ', original' : ', version 2 avec le titre ' + project.title));
  all('.versions button').forEach(button => button.setAttribute('aria-pressed', Number(button.dataset.version) === version));
  one('.status').textContent = approved ? decision : 'À valider';
  one('.response').textContent = original ? 'Voici la photo de départ, avant le recadrage et l’ajout du titre.' : project.answer;
  approval.querySelector('span').textContent = approved ? 'Annuler mon choix' : original ? 'Garder l’original' : 'Valider la version 2';
  approval.querySelector('use').setAttribute('href', approved ? '#back' : '#check');
  one('.mission-state').textContent = approved ? decision : 'En attente de votre avis';
  one('.mission-detail').textContent = approved ? 'La décision reste réversible sur le Board.' : 'Comparez les versions sur le Board pour choisir.';
}

function chooseProject(key) {
  const changed = workspace.dataset.scene !== key;
  picker.value = key;
  workspace.dataset.scene = key;
  const values = { ...projects[key], studio: picker.selectedOptions[0].textContent };
  all('[data-text]').forEach(element => { element.textContent = values[element.dataset.text]; });
  updateVersion();
  if (changed) reveal(one('[data-panel]:not([hidden])'));
  live.textContent = values.studio + ' · ' + values.task;
}

function randomProject(except) {
  const choices = Object.keys(projects).filter(key => key !== except);
  return choices[Math.floor(Math.random() * choices.length)];
}

chooseProject(randomProject());
picker.addEventListener('change', () => chooseProject(picker.value));
one('#random').addEventListener('click', () => chooseProject(randomProject(picker.value)));

all('[data-view]').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
all('[data-version]').forEach(button => button.addEventListener('click', () => {
  states[picker.value].version = Number(button.dataset.version);
  updateVersion();
  showView('board');
  live.textContent = one('.poster').getAttribute('aria-label');
  if (!button.closest('.versions')) one('.versions [aria-pressed=true]').focus();
}));
approval.addEventListener('click', () => {
  const state = states[picker.value];
  state.approved = state.approved ? null : state.version;
  updateVersion();
  reveal(one('.status'));
  live.textContent = state.approved ? one('.status').textContent + '. Rien ne sera publié.' : 'Choix annulé.';
});

all('[data-open], .collection a').forEach(link => link.addEventListener('click', () => {
  const scene = link.dataset.scene;
  if (scene) chooseProject(scene);
  showView(link.dataset.open || { hiver: 'board', dune: 'missions', rivage: 'fichiers' }[scene]);
  if (link.tagName === 'A') workspace.focus({ preventScroll: true });
  else one('[data-view][aria-pressed=true]').focus();
}));

// Le même Board passe en grand format, sans perdre le choix ou la vue en cours.
function setSize(open) {
  const size = one('#size');
  size.title = open ? 'Fermer la démo' : 'Agrandir la démo';
  size.setAttribute('aria-label', size.title);
  size.querySelector('use').setAttribute('href', open ? '#cross' : '#full');
}
let expandTrigger;
all('[data-expand]').forEach(button => button.addEventListener('click', () => {
  if (expanded.open) return expanded.close();
  expandTrigger = button;
  embedded.style.height = embedded.getBoundingClientRect().height + 'px';
  expanded.append(workspace);
  setSize(true);
  expanded.showModal();
  expanded.scrollTop = 0;
  one('#size').focus({ preventScroll: true });
}));
expanded.addEventListener('close', () => {
  embedded.append(workspace);
  embedded.style.removeProperty('height');
  setSize(false);
  expandTrigger.focus({ preventScroll: true });
});

const film = one('#film');
const video = film.querySelector('video');
one('.film-link').addEventListener('click', event => {
  event.preventDefault();
  film.showModal();
  if (!video.hasAttribute('src')) video.src = event.currentTarget.href;
  video.play().catch(() => { /* Les commandes natives restent utilisables. */ });
});
film.querySelector('button').addEventListener('click', () => film.close());
film.addEventListener('close', () => {
  video.pause();
  video.currentTime = 0;
});
all('dialog').forEach(dialog => dialog.addEventListener('click', event => {
  if (event.target === dialog) dialog.close();
}));

const theme = one('#theme');
theme.addEventListener('click', () => {
  const day = document.documentElement.dataset.theme !== 'jour';
  const mode = day ? 'jour' : 'nuit';
  document.documentElement.dataset.theme = mode;
  one('meta[name="theme-color"]').content = day ? '#f5f6f8' : '#070e1b';
  all('.brand img, .project img').forEach(logo => { logo.src = 'assets/Roseline-' + mode + '.svg'; });
  theme.title = day ? 'Activer le thème sombre' : 'Activer le thème clair';
  theme.setAttribute('aria-label', theme.title);
  theme.querySelector('use').setAttribute('href', day ? '#moon' : '#sun');
});

const product = one('#product-toggle');
const links = one('#product-links');
const menu = one('#menu');
const nav = one('#navigation');
function toggleProduct(open) {
  product.setAttribute('aria-expanded', open);
  links.hidden = !open;
}
function toggleMenu(open) {
  toggleProduct(false);
  menu.setAttribute('aria-expanded', open);
  menu.querySelector('use').setAttribute('href', open ? '#cross' : '#bars');
  nav.classList.toggle('visible', open);
}
menu.addEventListener('click', () => {
  toggleMenu(!nav.classList.contains('visible'));
  if (nav.classList.contains('visible')) product.focus();
});
product.addEventListener('click', () => toggleProduct(links.hidden));
document.addEventListener('click', event => {
  if (!event.target.closest('.product')) toggleProduct(false);
  if (!event.target.closest('nav, #menu') || event.target.closest('a')) toggleMenu(false);
});
document.addEventListener('focusin', event => {
  if (!event.target.closest('.product')) toggleProduct(false);
  if (!event.target.closest('nav, #menu')) toggleMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (!links.hidden) {
    toggleProduct(false);
    product.focus();
  } else if (nav.classList.contains('visible')) {
    toggleMenu(false);
    menu.focus();
  }
});
