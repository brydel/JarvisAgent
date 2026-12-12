import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight, ArrowUpRight, BookOpen, ChevronRight, CirclePlay, FileText, Folder,
  LayoutGrid, List, Monitor, Moon, Palette, Plus, RefreshCw, Rocket, Search, Sun, X,
} from "lucide-react";
import type { Source } from "../api";
import type { EspaceBoard } from "../types";
import { resoudreTheme, ui, useUi } from "../etat/ui";
import { listerProjets } from "./projets";
import { useStudioNavigation } from "./routing";
import { Signature } from "./Signature";
import { NouveauProjet, type BrouillonProjet } from "./NouveauProjet";
import "@fontsource-variable/newsreader/wght-italic.css";
import "./projets.css";

const modeles = [
  {
    titre: "Direction artistique", nom: "Revue Hiver", icone: Palette,
    brief: "Créer la couverture du prochain numéro de la revue Hiver. Mettre en valeur la lumière sur les sommets et laisser le ciel libre pour le titre.",
    livrable: "Deux propositions de couverture à comparer sur le Board.",
    contraintes: "Garder le titre lisible sur mobile et conserver la photo originale.",
  },
  {
    titre: "Lancement de produit", nom: "Lancement de Dune", icone: Rocket,
    brief: "Préparer le lancement de Dune, une collection de carnets de voyage. Faire découvrir le premier carnet aux voyageurs qui aiment dessiner.",
    livrable: "Un calendrier de lancement, une page de présentation et trois publications.",
    contraintes: "Répartir les publications sur deux semaines. Faire valider chaque texte avant diffusion.",
  },
  {
    titre: "Étude de marché", nom: "Étude Rivage", icone: BookOpen,
    brief: "Comprendre les habitudes d’écoute du public de Rivage, un podcast sur les métiers de la mer. Comparer les formats et les sujets des émissions proches.",
    livrable: "Un tableau comparatif et trois sujets à tester pour le premier épisode.",
    contraintes: "Dater les sources et distinguer les faits des hypothèses.",
  },
];

const guide = [
  {
    titre: "Posez la première carte",
    texte: "Créez un projet pour placer son brief sur le Board. Vous pouvez déplacer la carte par son en-tête et modifier son contenu.",
    cartes: ["Brief du projet"],
  },
  {
    titre: "Reliez vos idées",
    texte: "Ajoutez une note ou une image. Sélectionnez une première carte, choisissez « Relier à… » puis la carte de destination.",
    cartes: ["Brief du projet", "Références"],
  },
  {
    titre: "Cadrez une mission",
    texte: "Utilisez « Lancer une mission » pour préparer la demande. Vérifiez son objectif avant de confirmer. Retrouvez ensuite son avancement dans Missions.",
    cartes: ["Brief du projet", "Mission"],
  },
];

function Fenetre({ children, fermer, attente = false }: {
  children: ReactNode; fermer: () => void; attente?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Fermer le dialogue avant son retrait du DOM pour rendre le focus à son déclencheur.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("input")?.focus();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="rl-dialog" aria-labelledby="rl-titre"
    onCancel={event => { event.preventDefault(); if (!attente) fermer(); }}>
    <button className="rl-icon rl-close" type="button" aria-label="Fermer" onClick={fermer} disabled={attente}><X/></button>
    {children}
  </dialog>;
}

function Guide({ ouvrir }: { ouvrir: () => void }) {
  const [index, changer] = useState(0);
  const etape = guide[index]!;
  const fin = index === guide.length - 1;
  return <div className="rl-guide">
    <div className="rl-plan" aria-hidden="true" key={index}>
      {etape.cartes.map((titre, i) => <div key={titre}>
        {i === 0 ? <FileText/> : fin ? <Rocket/> : <BookOpen/>}
        <strong>{titre}</strong><i/><i/>
      </div>)}
    </div>
    <div aria-live="polite">
      <span className="rl-kicker">Le Board · {index + 1} / {guide.length}</span>
      <h2 id="rl-titre">{etape.titre}</h2>
      <p>{etape.texte}</p>
    </div>
    <div className="rl-actions">
      {index > 0 && <button className="rl-btn" onClick={() => changer(index - 1)}>Précédent</button>}
      <button className="rl-btn rl-primary" onClick={() => fin ? ouvrir() : changer(index + 1)}>
        {fin ? "Ouvrir le Board" : "Suivant"}<ArrowRight/>
      </button>
    </div>
  </div>;
}

function chercher(texte: string) {
  return texte.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function ListeProjets({ projets, erreur, recharger, ouvrir }: {
  projets: EspaceBoard[] | null; erreur: boolean; recharger: () => void; ouvrir: (nom: string) => void;
}) {
  const [recherche, saisir] = useState("");
  const [grille, choisirGrille] = useState(false);
  const [limite, afficher] = useState(12);
  const champ = useRef<HTMLInputElement>(null);
  const filtre = chercher(recherche.trim());
  const visibles = projets?.filter(p => !filtre || chercher(p.nom).includes(filtre));
  useEffect(() => {
    function raccourci(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        champ.current?.focus();
        champ.current?.select();
      }
    }
    window.addEventListener("keydown", raccourci);
    return () => window.removeEventListener("keydown", raccourci);
  }, []);
  return <section aria-labelledby="rl-mes-projets">
    <div className="rl-tools">
      <h2 id="rl-mes-projets">Mes projets</h2>
      <label className="rl-search"><Search/>
        <input ref={champ} type="search" aria-label="Rechercher un projet" placeholder="Rechercher un projet" autoComplete="off"
          value={recherche} onChange={event => { saisir(event.target.value); afficher(12); }}/>
        {!recherche && <kbd aria-hidden="true">{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>}
      </label>
      <div role="group" aria-label="Affichage des projets">
        <button className="rl-icon" aria-label="Vue liste" title="Vue liste" aria-pressed={!grille} onClick={() => choisirGrille(false)}><List/></button>
        <button className="rl-icon" aria-label="Vue grille" title="Vue grille" aria-pressed={grille} onClick={() => choisirGrille(true)}><LayoutGrid/></button>
      </div>
    </div>
    {erreur && <div className="rl-empty" role="alert">Impossible de lire vos projets.
      <button className="rl-btn" onClick={recharger}><RefreshCw/>Réessayer</button></div>}
    {!erreur && !visibles && <p className="rl-empty" role="status">Ouverture des projets…</p>}
    {visibles?.length === 0 && <div className="rl-empty" role="status">
      {filtre ? <>Aucun projet trouvé.<button className="rl-btn" onClick={() => { saisir(""); champ.current?.focus(); }}>Effacer la recherche</button></>
        : "Votre premier projet apparaîtra ici."}
    </div>}
    {visibles && visibles.length > 0 && <div className={grille ? "rl-list rl-grid" : "rl-list"}>
      {visibles.slice(0, limite).map(projet => <button key={projet.nom} onClick={() => ouvrir(projet.nom)} className="rl-row">
        <span className="rl-folder"><Folder/></span>
        <strong>{projet.nom === "accueil" ? "Accueil" : projet.nom}</strong>
        <span className="rl-count">{projet.objets} élément{projet.objets === 1 ? "" : "s"}</span>
        <ChevronRight/>
      </button>)}
    </div>}
    {visibles && visibles.length > limite && <button className="rl-btn rl-more" onClick={() => afficher(limite + 12)}>Afficher plus de projets</button>}
  </section>;
}

type FenetreActive = "guide" | "libre" | number;

export default function ProjetsAccueil({ source }: { source: Source }) {
  const { aller } = useStudioNavigation();
  const theme = useUi(e => e.theme);
  const jour = resoudreTheme(theme, matchMedia("(prefers-color-scheme: light)").matches) === "jour";
  const [fenetre, choisir] = useState<FenetreActive | null>(null);
  const [attente, patienter] = useState(false);
  const [projets, definir] = useState<EspaceBoard[] | null>(null);
  const [erreur, signaler] = useState(false);
  const [essai, recharger] = useState(0);
  // Une saisie interrompue se retrouve en rouvrant le même modèle, sans stockage du texte sur le poste.
  const brouillons = useRef(new Map<FenetreActive, BrouillonProjet>());
  useEffect(() => {
    let actif = true;
    signaler(false);
    listerProjets(source).then(liste => {
      if (actif) definir(liste.filter(p => p.nom !== "accueil" || p.objets > 0));
    }).catch(() => { if (actif) signaler(true); });
    return () => { actif = false; };
  }, [source, essai]);
  useEffect(() => {
    const titre = document.title;
    document.title = "Mes projets — Roseline";
    return () => { document.title = titre; };
  }, []);
  function ouvrir(espace: string, carte?: string) {
    // Sur petit écran, sélectionner la carte ouvrirait le panneau de détails par-dessus le brief.
    const selectionner = carte && !matchMedia("(max-width: 900px)").matches;
    aller("board", selectionner ? { espace, carte } : { espace });
  }
  const modele = typeof fenetre === "number" ? modeles[fenetre] : undefined;
  const changerTheme = jour ? "Passer au thème nuit" : "Passer au thème jour";

  return <div className="rl-home">
    <header className="rl-header">
      <span role="img" aria-label="Roseline"><Signature/></span>
      <span className="rl-mode"><Monitor/>{source.demo ? "Mode démo" : "Espace local"}</span>
      <button className="rl-icon" title={changerTheme} aria-label={changerTheme}
        onClick={() => ui.definir({ theme: jour ? "nuit" : "jour" })}>{jour ? <Moon/> : <Sun/>}</button>
    </header>
    <main>
      <section className="rl-intro">
        <h1>Bienvenue sur <em>Roseline.</em></h1>
        <p>Réunissez vos idées, vos fichiers<br/> et vos agents IA sur un même Board.</p>
        <div className="rl-actions">
          <button className="rl-btn rl-primary" onClick={() => choisir("libre")}><Plus/>Nouveau projet</button>
          <button className="rl-btn" onClick={() => choisir("guide")}><CirclePlay/>Découvrir le Board</button>
        </div>
      </section>

      <section aria-labelledby="rl-modeles">
        <h2 id="rl-modeles">Partir d’un modèle</h2>
        <div className="rl-templates">
          {modeles.map(({ titre, icone: Icone }, i) => <button key={titre} onClick={() => choisir(i)} className="rl-template">
            <span className="rl-tile"><Icone/></span><strong>{titre}</strong><ArrowUpRight/>
          </button>)}
        </div>
      </section>

      <ListeProjets projets={projets} erreur={erreur} recharger={() => recharger(n => n + 1)} ouvrir={ouvrir}/>
      <p className="rl-footnote">{source.demo
        ? "Démo sans compte. Vos projets disparaissent au rechargement de la page."
        : "Vos projets sont enregistrés dans votre espace local."}</p>
    </main>

    {fenetre !== null && <Fenetre fermer={() => choisir(null)} attente={attente}>
      {fenetre === "guide" ? <Guide ouvrir={() => ouvrir(source.espace)}/> :
        <NouveauProjet source={source} projets={projets ?? []} modele={modele?.titre}
          initial={brouillons.current.get(fenetre) ?? modele}
          garder={valeur => brouillons.current.set(fenetre, valeur)}
          fermer={() => choisir(null)} ouvrir={ouvrir} attente={attente} patienter={patienter}
          actualiser={() => recharger(n => n + 1)}/>}
    </Fenetre>}
  </div>;
}
