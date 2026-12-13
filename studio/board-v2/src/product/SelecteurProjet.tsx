import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Folder, LayoutGrid, Plus, RefreshCw, Search } from "lucide-react";
import type { Source } from "../api";
import type { EspaceBoard } from "../types";
import { erreurNomProjet, listerProjets, normaliserNomProjet, trouverProjet } from "./projets";
import { useStudioNavigation } from "./routing";
import "./selecteur-projet.css";

type Props = { source: Source; espaces?: EspaceBoard[] };

const libelle = (nom: string) => nom === "accueil" ? "Accueil" : nom;
const chercher = (texte: string) => texte.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function SelecteurProjet({ source, espaces }: Props) {
  const { aller, vue } = useStudioNavigation();
  const id = useId();
  const bouton = useRef<HTMLButtonElement>(null);
  const panneau = useRef<HTMLDialogElement>(null);
  const champ = useRef<HTMLInputElement>(null);
  const [ouvert, ouvrir] = useState(false);
  const [recherche, filtrer] = useState("");
  const [nouveau, saisir] = useState<string | null>(null);
  const [projets, charger] = useState<EspaceBoard[] | null>(null);
  const [erreur, signaler] = useState(false);
  const [essai, reessayer] = useState(0);

  // En démo, espaces ne contient que le Board courant. La liste complète ne lit aucune carte.
  const fournis = !source.demo && espaces?.length ? espaces : null;
  useEffect(() => {
    if (!ouvert || fournis) return;
    let actif = true;
    signaler(false);
    listerProjets(source).then(liste => {
      if (actif) charger(liste);
    }).catch(() => { if (actif) signaler(true); });
    return () => { actif = false; };
  }, [ouvert, fournis, source, essai]);

  // Le dialogue natif passe au-dessus du canevas, même si la barre est animée.
  useLayoutEffect(() => {
    if (!ouvert) return;
    const dialogue = panneau.current!;
    const ancre = bouton.current!;
    const barre = ancre.closest("header") ?? ancre;
    function placer() {
      const haut = barre.getBoundingClientRect().bottom + 6;
      dialogue.style.top = haut + "px";
      dialogue.style.maxHeight = `calc(100dvh - ${haut + 10}px)`;
      dialogue.style.left = window.innerWidth <= 640 ? "10px" :
        Math.max(10, Math.min(ancre.getBoundingClientRect().left, window.innerWidth - dialogue.offsetWidth - 10)) + "px";
    }
    dialogue.showModal();
    placer();
    const taille = new ResizeObserver(placer);
    taille.observe(barre);
    window.addEventListener("resize", placer);
    return () => {
      taille.disconnect();
      window.removeEventListener("resize", placer);
      dialogue.close();
    };
  }, [ouvert]);

  useLayoutEffect(() => {
    if (ouvert) champ.current?.focus({ preventScroll: true });
  }, [ouvert, nouveau !== null]);

  function fermer() {
    panneau.current?.close();
    bouton.current?.focus({ preventScroll: true });
    ouvrir(false);
    saisir(null);
    filtrer("");
    charger(null);
    signaler(false);
  }

  function ouvrirBoard(nom: string) {
    fermer();
    if (vue !== "board" || nom !== source.espace) aller("board", { espace: nom });
  }

  const liste = ouvert ? fournis ?? projets : null;
  // Un Board encore vide n'est pas forcément inscrit dans le registre.
  const choix = liste && !liste.some(p => p.nom === source.espace)
    ? [{ nom: source.espace, objets: 0, projet: false, description: "" }, ...liste] : liste;
  const filtre = chercher(recherche.trim());
  const visibles = choix?.filter(p => chercher(libelle(p.nom)).includes(filtre));
  const invalide = nouveau === null ? "" : erreurNomProjet(nouveau) ||
    (trouverProjet(choix ?? [], nouveau) ? "Ce nom de projet existe déjà." : "");

  function clavier(e: KeyboardEvent<HTMLDialogElement>) {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      fermer();
      return;
    }
    if (nouveau !== null || e.nativeEvent.isComposing) return;
    if (e.target === champ.current && e.key === "Enter" && visibles?.length) {
      e.preventDefault();
      ouvrirBoard(visibles[0]!.nom);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const elements = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[role^=menuitem]:enabled"));
    if (!elements.length) return;
    const index = elements.indexOf(e.target as HTMLButtonElement);
    let cible: number;
    if (e.key === "ArrowDown") cible = (index + 1) % elements.length;
    else if (e.key === "ArrowUp") cible = index <= 0 ? elements.length - 1 : index - 1;
    else if (index >= 0 && e.key === "Home") cible = 0;
    else if (index >= 0 && e.key === "End") cible = elements.length - 1;
    else return;
    e.preventDefault();
    elements[cible]?.focus();
  }

  const projet = libelle(source.espace);
  return <div className="rl-selecteur">
    <button type="button" className="rl-selecteur-bouton" ref={bouton}
      aria-haspopup="dialog" aria-expanded={ouvert} aria-controls={ouvert ? id : undefined}
      aria-label={`Board : ${projet}. Changer de projet`} title={projet}
      onClick={() => ouvrir(true)}
      onKeyDown={e => { if (e.key === "ArrowDown") { e.preventDefault(); ouvrir(true); } }}>
      <span>{projet}</span><ChevronDown aria-hidden/>
    </button>
    {ouvert && <dialog ref={panneau} id={id} className="rl-choix" aria-label={nouveau === null ? "Changer de projet" : "Nouveau Board"}
      onClick={e => { if (e.target === e.currentTarget) fermer(); }}
      onCancel={e => { e.preventDefault(); fermer(); }}
      onKeyDown={clavier} onPaste={e => e.stopPropagation()}>
      {nouveau === null ? <div className="rl-choix-liste">
        <label className="rl-choix-champ">
          <Search aria-hidden/>
          <input ref={champ} type="search" aria-label="Rechercher un projet" placeholder="Rechercher un projet"
            autoComplete="off" value={recherche} onChange={e => filtrer(e.target.value)}/>
        </label>
        {erreur && !liste && <p role="alert">Impossible de charger les projets.
          <button type="button" onClick={() => { champ.current?.focus(); reessayer(n => n + 1); }}><RefreshCw/>Réessayer</button>
        </p>}
        {!erreur && !liste && <p role="status">Chargement des projets…</p>}
        {visibles?.length === 0 && <p role="status">Aucun projet trouvé.</p>}
        <div role="menu" aria-label="Projets">
          {visibles && visibles.length > 0 && <div className="rl-choix-projets" role="group" aria-label="Ouvrir un Board">
            {visibles.map(({ nom, objets }) => <button type="button" role="menuitemradio" key={nom}
              aria-checked={source.espace === nom} title={libelle(nom)} onClick={() => ouvrirBoard(nom)}>
              {source.espace === nom ? <Check aria-hidden/> : <Folder aria-hidden/>}
              <span>{libelle(nom)}</span>
              <small>{objets}<span className="sr-only">{objets > 1 ? " cartes" : " carte"}</span></small>
            </button>)}
          </div>}
          <button type="button" role="menuitem" disabled={!liste} onClick={() => saisir("")}><Plus/>Nouveau Board</button>
          <button type="button" role="menuitem" onClick={() => { fermer(); aller("projets"); }}><LayoutGrid/>Mes projets</button>
        </div>
        <p>Choisir un projet ouvre son Board. La vue Fichiers regroupe tous les projets.</p>
      </div> : <form onSubmit={e => {
        e.preventDefault();
        if (!invalide) ouvrirBoard(normaliserNomProjet(nouveau));
      }}>
        <label htmlFor={id + "-nom"}>Nom du nouveau Board</label>
        <input className="rl-choix-champ" id={id + "-nom"} ref={champ} autoComplete="off" required
          value={nouveau} onChange={e => saisir(e.target.value)} aria-invalid={Boolean(nouveau && invalide)}
          aria-describedby={id + "-aide"} placeholder="Nom du projet"/>
        <p id={id + "-aide"} aria-live="polite">{nouveau && invalide ? <span role="alert">{invalide}</span>
          : source.demo ? "Ce Board vide reste dans la démo jusqu’au rechargement."
          : "Le Board vide sera enregistré dès le dépôt de la première carte."}</p>
        <div>
          <button type="button" onClick={() => saisir(null)}>Annuler</button>
          <button type="submit" disabled={Boolean(invalide)}>Créer</button>
        </div>
      </form>}
    </dialog>}
  </div>;
}
