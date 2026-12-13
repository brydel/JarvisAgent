import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import {
  BarChart3, Bot, ChevronRight, Ellipsis, Folder, History, Home, Layers, LayoutGrid, Library,
  MessagesSquare, Moon, Search, Settings, Sun, X,
} from "lucide-react";
import type { Source } from "../api";
import type { EspaceBoard } from "../types";
import { dansChamp } from "../commandes/raccourcis";
import { resoudreTheme, ui, useUi } from "../etat/ui";
import { SpotlightCard } from "../ui/react-bits/SpotlightCard";
import { useLoupeOnglets } from "../ui/react-bits/useLoupeOnglets";
import { useStudioNavigation, type Vue } from "./routing";
import { Signature } from "./Signature";
import { SelecteurProjet } from "./SelecteurProjet";
import "./navigation.css";

const systeme = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : null;
function suivreSysteme(actualiser: () => void) {
  systeme?.addEventListener("change", actualiser);
  return () => systeme?.removeEventListener("change", actualiser);
}
const systemeClair = () => Boolean(systeme?.matches);

const principales = [
  ["board", "Board", LayoutGrid],
  ["missions", "Missions", Layers],
  ["conversations", "Conversations", MessagesSquare],
  ["fichiers", "Fichiers", Folder],
] as const;

const secondaires = [
  ["accueil", "Accueil", Home],
  ["agents", "Agents", Bot],
  ["references", "Références", Library],
  ["journal", "Journal des sessions", History],
  ["analytique", "Activité", BarChart3],
  ["configuration", "Configuration", Settings],
] as const;

type Props = {
  source: Source;
  espaces?: EspaceBoard[];
  recherche?: string;
  setRecherche?: (value: string) => void;
  chercherReference?: () => void;
  decisions?: ReactNode;
  journal?: boolean;
};

const position = (vue?: Vue) => principales.findIndex(([cle]) => cle === vue);

function Sections() {
  const { vue, precedente, ouvrirSection } = useStudioNavigation();
  const ref = useRef<HTMLElement>(null);
  useLoupeOnglets(ref);
  const index = position(vue);
  const origine = position(precedente);
  const style = { "--rw-depart": Math.max(0, origine), "--rw-arrivee": index } as CSSProperties;
  return <nav ref={ref} aria-label="Sections" className="rw-dock">
    {index >= 0 && <i key={vue} aria-hidden="true" style={style}
      className={origine >= 0 && origine !== index ? "rw-capsule rw-glisse" : "rw-capsule"}/>}
    {principales.map(([cle, nom, Icone]) =>
      <button key={cle} type="button" aria-label={nom} aria-current={vue === cle ? "page" : undefined}
        onClick={() => ouvrirSection(cle)}><Icone aria-hidden/><span>{nom}</span>{cle === "conversations" && <span className="rw-court">Discuter</span>}</button>)}
  </nav>;
}

function AutresSections({ journal }: { journal: boolean }) {
  const { vue, aller, ouvrirSection } = useStudioNavigation();
  const [ouvert, ouvrir] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const bouton = useRef<HTMLButtonElement>(null);
  const active = journal ? "journal" : vue === "connaissances" ? "references" : vue;
  const titre = secondaires.find(([cle]) => cle === active)?.[1];
  function fermer() {
    ref.current?.close();
    bouton.current?.focus({ preventScroll: true });
    ouvrir(false);
  }
  useLayoutEffect(() => {
    if (!ouvert) return;
    const dialogue = ref.current!;
    dialogue.showModal();
    const ancre = bouton.current!;
    function placer() {
      const bord = ancre.getBoundingClientRect();
      dialogue.style.right = Math.max(10, Math.min(innerWidth - dialogue.offsetWidth - 10, innerWidth - bord.right)) + "px";
      dialogue.style.top = (ancre.closest("header")!.getBoundingClientRect().bottom + 6) + "px";
    }
    placer();
    window.addEventListener("resize", placer);
    return () => { window.removeEventListener("resize", placer); dialogue.close(); };
  }, [ouvert]);
  return <>
    <button type="button" className="rw-icon rw-more" data-active={Boolean(titre)} ref={bouton}
      aria-expanded={ouvert} aria-haspopup="dialog" aria-label="Autres sections" title={titre ?? "Autres sections"}
      onClick={() => ouvrir(true)}>
      <Ellipsis aria-hidden/>{titre && <span>{titre}</span>}
    </button>
    {ouvert && <dialog className="rw-sections" ref={ref} aria-label="Autres sections"
      onClick={event => { if (event.target === event.currentTarget) fermer(); }}
      onPaste={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); fermer(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const boutons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
        const i = boutons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? boutons.length - 1 :
          (i + (event.key === "ArrowDown" ? 1 : -1) + boutons.length) % boutons.length;
        boutons[next]?.focus();
      }}>
      <div>
        {secondaires.map(([cle, nom, Icone]) => <SpotlightCard as="button" key={cle} type="button"
          aria-current={cle === active ? "page" : undefined} onClick={() => {
            fermer();
            if (cle === "journal") aller("fichiers", { journal: "1" });
            else ouvrirSection(cle);
          }}>
          <Icone aria-hidden/><span>{nom}</span><ChevronRight aria-hidden/>
        </SpotlightCard>)}
      </div>
    </dialog>}
  </>;
}

function Recherche({ recherche = "", setRecherche, journal, chercherReference }: Omit<Props, "source">) {
  const { vue } = useStudioNavigation();
  const champ = useRef<HTMLInputElement>(null);
  const board = vue === "board";
  const titre = board ? "Rechercher dans le Board" : journal ? "Rechercher dans le journal" : "Rechercher dans cet espace";
  useEffect(() => {
    if (board || (!setRecherche && !chercherReference)) return;
    function clavier(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey || dansChamp(e.target)
        || document.querySelector("dialog[open], [aria-modal='true']")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (chercherReference) chercherReference();
        else { champ.current?.focus(); champ.current?.select(); }
      }
    }
    window.addEventListener("keydown", clavier);
    return () => window.removeEventListener("keydown", clavier);
  }, [board, setRecherche, chercherReference]);

  if (chercherReference) return <button type="button" className="rw-icon" title="Rechercher dans les références"
    aria-label="Rechercher dans les références" onClick={chercherReference}><Search/></button>;
  if (!setRecherche) return null;
  return <div className="rw-search" data-filtre={Boolean(recherche)}>
    <label title={titre}><Search aria-hidden/>
      <input ref={champ} value={recherche} type="search" placeholder="Rechercher" autoComplete="off"
        aria-label={titre} onChange={e => setRecherche(e.target.value)}
        onKeyDown={e => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          if (recherche) setRecherche("");
          else e.currentTarget.blur();
        }}/>
      {!recherche && <kbd aria-hidden>{board ? "/" : navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>}
    </label>
    {recherche && <button type="button" className="rw-clear" aria-label="Effacer la recherche"
      onClick={() => { setRecherche(""); champ.current?.focus(); }}><X/></button>}
  </div>;
}

export const ProductNav = memo(function ProductNav({ source, espaces, recherche, setRecherche,
  chercherReference, decisions, journal = false }: Props) {
  const { vue, aller } = useStudioNavigation();
  const theme = useUi(e => e.theme);
  const jour = resoudreTheme(theme, useSyncExternalStore(suivreSysteme, systemeClair)) === "jour";
  const changerTheme = jour ? "Passer au thème nuit" : "Passer au thème jour";
  useEffect(() => {
    const cle = vue === "connaissances" ? "references" : journal ? "journal" : vue;
    const section = [...principales, ...secondaires].find(([nom]) => nom === cle);
    const titre = document.title;
    document.title = (section?.[1] ?? "Projet") + " — Roseline";
    return () => { document.title = titre; };
  }, [vue, journal]);
  return <header className="topbar product-nav">
    <div className="rw-left">
      <button type="button" className="product-brand" onClick={() => aller("projets")}
        aria-label="Roseline, mes projets" title="Mes projets"><Signature/></button>
      <SelecteurProjet source={source} espaces={espaces}/>
    </div>
    <Sections/>
    <div className="rw-actions">
      {source.demo && <span className="rw-demo" title="Données fictives. Modifications effacées au rechargement.">Démo</span>}
      {decisions}
      <AutresSections journal={journal}/>
      <Recherche recherche={recherche} setRecherche={setRecherche} journal={journal} chercherReference={chercherReference}/>
      <button type="button" className="rw-icon rw-theme" aria-label={changerTheme} title={changerTheme}
        onClick={() => ui.definir({theme: jour ? "nuit" : "jour"})}>{jour ? <Moon/> : <Sun/>}</button>
    </div>
  </header>;
});
