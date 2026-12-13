import { createContext, useCallback, useContext, useEffect, useState, useRef, type ReactNode } from "react";
import { MODES_AUTOMATISATIONS } from "../commandes/contexte";

export const VUES = ["projets", "accueil", "board", "agents", "missions", "conversations", "connaissances", "references", "fichiers", "analytique", "configuration"] as const;
export type Vue = typeof VUES[number];
function lireVue(): Vue {
  const v = new URLSearchParams(location.search).get("vue");
  return VUES.includes(v as Vue) ? v as Vue : "board";
}
type Brouillon = { texte: string; pourquoi: string; base: string };
type Destination = Record<string, string>;
type NavigationStudio = {
  vue: Vue;
  precedente?: Vue;
  parametres: URLSearchParams;
  aller: (vue: Vue, extras?: Destination) => void;
  ouvrirSection: (vue: Vue) => void;
  lireBrouillon: (id: string) => Brouillon | undefined;
  garderBrouillon: (id: string, d: Brouillon) => void;
  retirerBrouillon: (id: string) => void;
};
const Navigation = createContext<NavigationStudio>({
  vue: "board", parametres: new URLSearchParams(), aller: () => undefined, ouvrirSection: () => undefined,
  lireBrouillon: () => undefined, garderBrouillon: () => undefined, retirerBrouillon: () => undefined,
});

// Seules les cibles utiles à la reprise sont gardées en mémoire. Ni jeton, ni URL complète, ni stockage persistant.
const reprise: Partial<Record<Vue, string[]>> = {
  board: ["carte", "filtre", "priorite", "q"],
  fichiers: ["fichier", "session", "journal", "ref", "observation", "sources"],
  conversations: ["fil", "carte", "tour"],
  missions: ["mission", "tentative", "etape", "evenement"],
};
function cible(vue: Vue, recherche: string): Destination {
  const p = new URLSearchParams(recherche);
  return Object.fromEntries((reprise[vue] ?? []).filter(cle => p.has(cle)).map(cle => [cle, p.get(cle)!]));
}

export function StudioNavigation({ children }: { children: ReactNode }) {
  const brouillons = useRef(new Map<string, Brouillon>());
  const lireBrouillon = useCallback((id: string) => brouillons.current.get(id), []);
  const garderBrouillon = useCallback((id: string, d: Brouillon) => { brouillons.current.set(id, d); }, []);
  const retirerBrouillon = useCallback((id: string) => { brouillons.current.delete(id); }, []);
  useEffect(() => {
    const protect = (e: BeforeUnloadEvent) => { if (brouillons.current.size) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, []);
  // Une navigation dans la même vue peut changer de projet ou de sélection.
  const [navigation, setNavigation] = useState<{vue: Vue; precedente?: Vue; parametres: URLSearchParams}>(() => ({
    vue: lireVue(), parametres: new URLSearchParams(location.search),
  }));
  const positions = useRef(new Map<Vue, Destination>());
  const afficher = useCallback((vue: Vue, recherche: string) => {
    // Une même adresse peut être rouverte après un replaceState interne à la vue.
    const parametres = new URLSearchParams(recherche);
    const projet = (p: URLSearchParams) => p.get("espace") || "accueil";
    setNavigation(avant => ({
      vue, parametres, precedente: projet(avant.parametres) === projet(parametres) ? avant.vue : undefined,
    }));
  }, []);
  useEffect(() => {
    const retour = () => {
      positions.current.clear();
      afficher(lireVue(), location.search);
    };
    window.addEventListener("popstate", retour);
    return () => window.removeEventListener("popstate", retour);
  }, [afficher]);
  const aller = useCallback((next: Vue, extras: Destination = {}) => {
    const u = urlStudio(next, extras);
    const courante = lireVue();
    if (next === "projets" || extras.espace !== undefined) positions.current.clear();
    else if (courante !== next && reprise[courante]) positions.current.set(courante, cible(courante, location.search));
    if (u.search === location.search) return;
    history.pushState(null, "", u);
    afficher(next, u.search);
  }, [afficher]);
  const ouvrirSection = useCallback((next: Vue) => {
    if (lireVue() !== next) aller(next, positions.current.get(next));
  }, [aller]);
  return <Navigation.Provider value={{ ...navigation, aller, ouvrirSection, lireBrouillon, garderBrouillon, retirerBrouillon }}>{children}</Navigation.Provider>;
}
export const useStudioNavigation = () => useContext(Navigation);


/** Adresse partageable d'une vue, sans conserver la sélection de la précédente. */
export function urlStudio(vue: Vue, extras: Record<string, string> = {}): URL {
  const u = new URL(location.href);
  u.searchParams.set("vue", vue);
  for (const key of ["carte", "connexions", ...MODES_AUTOMATISATIONS, "fil", "tour", "filtre", "q", "priorite", "agent", "ref", "fragment", "observation", "fichier", "sources", "journal", "session", "mission", "tentative", "etape", "evenement"]) {
    u.searchParams.delete(key);
  }
  for (const [key, value] of Object.entries(extras)) u.searchParams.set(key, value);
  if (extras.espace === "accueil") u.searchParams.delete("espace");
  return u;
}
