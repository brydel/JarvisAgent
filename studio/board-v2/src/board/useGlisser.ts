// Glisser, redimensionner et déplacer au clavier. Seule la fin d'un geste écrit dans l'historique.
import { useCallback, useEffect, useRef, useState } from "react";
import { applyNodeChanges, type Edge, type Node, type NodeChange, type ReactFlowInstance } from "@xyflow/react";
import type { ServicesBoard } from "../commandes/contexte";
import type { DonneesLien } from "../edges/RelationEdge";
import { ui } from "../etat/ui";
import { boiteDe, contenuDuCadre, indexDe, type Guide } from "../outils/espace";
import { englobante, type Boite, type Point } from "../outils/geometrie";
import type { DonneesNoeud } from "../types";
import { memesGuides, positions, projection, type Translation } from "./glissement";

type Noeud = Node<DonneesNoeud>;
type Rf = ReactFlowInstance<Noeud, Edge<DonneesLien>>;
const VOISINES_MAX = 300;

interface Geste {
  departs: Map<string, Point>;
  origine: Boite;
  voisines: Boite[];
  brut: Point;
  alt: boolean;
  affiche?: Translation;
  image?: number;
}

export function useGlisser(rf: Rf, b: ServicesBoard, setNoeuds: (f: (ns: Noeud[]) => Noeud[]) => void) {
  const [guides, setGuides] = useState<Guide[]>([]);
  const [enCours, setEnCours] = useState(false);
  const geste = useRef<Geste | null>(null);
  const tailles = useRef(new Set<string>());
  const clavier = useRef(new Map<string, Point>());
  const minuterie = useRef<number | undefined>(undefined);

  const appliquer = useCallback((changements: NodeChange<Noeud>[]) => {
    if (changements.length) setNoeuds(ns => applyNodeChanges(changements, ns));
  }, [setNoeuds]);

  const enregistrerClavier = useCallback(() => {
    if (!clavier.current.size) return;
    window.clearTimeout(minuterie.current);
    const mods = Array.from(clavier.current, ([id, champs]) => ({ id, champs }));
    clavier.current.clear();
    void b.modifier(mods, "Déplacement");
  }, [b]);

  // Plusieurs mouvements du pointeur peuvent arriver entre deux images. Dans la zone d'accroche,
  // la position affichée peut aussi rester identique malgré le mouvement du pointeur.
  const programmer = useCallback((g: Geste) => {
    if (g.image !== undefined) return;
    g.image = requestAnimationFrame(() => {
      g.image = undefined;
      if (geste.current !== g) return;
      const avant = g.affiche;
      const delta = projection(g.origine, g.brut, g.voisines, rf.getZoom(), g.alt);
      if (!memesGuides(avant?.guides ?? [], delta.guides)) setGuides(delta.guides);
      if (avant?.x !== delta.x || avant.y !== delta.y) appliquer(positions(g.departs, delta, true));
      g.affiche = delta;
    });
  }, [appliquer, rf]);

  useEffect(() => {
    if (!enCours) return;
    function touche(e: KeyboardEvent) {
      const g = geste.current;
      if (!g || e.key !== "Alt" || g.alt === e.altKey || !g.voisines.length) return;
      g.alt = e.altKey;
      programmer(g);
    }
    window.addEventListener("keydown", touche);
    window.addEventListener("keyup", touche);
    return () => {
      window.removeEventListener("keydown", touche);
      window.removeEventListener("keyup", touche);
    };
  }, [enCours, programmer]);

  useEffect(() => () => {
    window.clearTimeout(minuterie.current);
    if (geste.current?.image !== undefined) cancelAnimationFrame(geste.current.image);
    geste.current = null;
  }, []);

  const onNodeDragStart = useCallback((e: MouseEvent | TouchEvent, _: Noeud, ns: Noeud[]) => {
    enregistrerClavier();
    const origine = englobante(ns.map(n => ({
      ...n.position, largeur: n.width ?? n.measured?.width ?? 0, hauteur: n.height ?? n.measured?.height ?? 0,
    })));
    if (!origine) return;
    const departs = new Map(ns.map(n => [n.id, n.position]));
    const index = indexDe(b.objets());
    for (const n of ns) {
      if (n.type !== "cadre") continue;
      for (const o of contenuDuCadre(index, n.data.objet)) {
        if (!o.verrouille && !departs.has(o.id)) departs.set(o.id, { x: o.x, y: o.y });
      }
    }
    const voisines: Boite[] = [];
    const { guides, grille } = ui.lire();
    const zone = guides && !grille && document.querySelector(".canevas")?.getBoundingClientRect();
    if (zone) {
      const hg = rf.screenToFlowPosition({ x: zone.left, y: zone.top });
      const bd = rf.screenToFlowPosition({ x: zone.right, y: zone.bottom });
      for (const o of index.dans({ ...hg, largeur: bd.x - hg.x, hauteur: bd.y - hg.y })) {
        if (departs.has(o.id) || o.type === "trait" || o.type === "fleche" || rf.getNode(o.id)?.hidden) continue;
        voisines.push(boiteDe(o));
        if (voisines.length === VOISINES_MAX) break;
      }
    }
    geste.current = { origine, departs, voisines, brut: { x: 0, y: 0 }, alt: e.altKey };
    setEnCours(true);
  }, [b, rf, enregistrerClavier]);

  const terminer = useCallback((g: Geste, annuler = false) => {
    if (g.image !== undefined) cancelAnimationFrame(g.image);
    geste.current = null;
    setGuides([]);
    setEnCours(false);
    // Le relâchement peut précéder l'image programmée. Toujours partir du dernier point brut.
    const delta = annuler ? { x: 0, y: 0 } : projection(g.origine, g.brut, g.voisines, rf.getZoom(), g.alt);
    const bouge = delta.x !== 0 || delta.y !== 0;
    const fin = positions(g.departs, delta, false);
    if (g.affiche || bouge) appliquer(fin);
    return bouge ? fin : [];
  }, [appliquer, rf]);

  const onNodesChange = useCallback((changes: NodeChange<Noeud>[]) => {
    const g = geste.current;
    const autres: NodeChange<Noeud>[] = [];
    let mouvement = false, relache = false, fleches = false;
    for (const c of changes) {
      if (c.type === "position" && c.position && c.dragging !== undefined) {
        const depart = g?.departs.get(c.id);
        if (g && depart) {
          if (!mouvement && !relache) {
            g.brut = { x: c.position.x - depart.x, y: c.position.y - depart.y };
            mouvement = c.dragging;
          }
          if (!c.dragging) relache = true;
          continue;
        }
        // React Flow 12 indique dragging=false pour les flèches hors glisser.
        // Les positions sans attribut dragging accompagnent le redimensionnement.
        if (!c.dragging) {
          clavier.current.set(c.id, c.position);
          fleches = true;
        }
      }
      if (c.type === "dimensions" && c.dimensions) {
        if (c.resizing && !tailles.current.has(c.id)) {
          enregistrerClavier();
          tailles.current.add(c.id);
        }
        if (c.resizing === false && tailles.current.delete(c.id)) {
          const n = rf.getNode(c.id);
          void b.modifier([{ id: c.id, champs: { largeur: Math.round(c.dimensions.width), hauteur: Math.round(c.dimensions.height),
            ...(n ? { x: Math.round(n.position.x), y: Math.round(n.position.y) } : {}) } }], "Redimensionnement");
        }
      }
      autres.push(c);
    }
    appliquer(autres);
    if (fleches) {
      window.clearTimeout(minuterie.current);
      minuterie.current = window.setTimeout(enregistrerClavier, 400);
    }
    if (g && mouvement) programmer(g);
    // En cas d'interruption (second doigt, suppression), React Flow émet dragging=false
    // sans appeler onNodeDragStop dans la foulée. Revenir alors au départ sans écriture.
    if (g && relache) queueMicrotask(() => { if (geste.current === g) terminer(g, true); });
  }, [appliquer, b, enregistrerClavier, programmer, rf, terminer]);

  const onNodeDragStop = useCallback(async (e: MouseEvent | TouchEvent, noeud: Noeud, ns: Noeud[]) => {
    const g = geste.current;
    if (!g) return;
    g.alt = e.altKey;
    const fin = terminer(g, e.type === "touchcancel");
    if (!fin.length) return;
    if (ns.length === 1 && noeud.type !== "dossier" && noeud.type !== "cadre") {
      // Tester la boîte affichée et non la position brute du pointeur.
      const rect = { ...fin[0]!.position, width: g.origine.largeur, height: g.origine.hauteur };
      const dossier = rf.getIntersectingNodes(rect).find(n => n.type === "dossier" && !n.hidden);
      if (dossier) {
        await b.modifier([{ id: noeud.id, champs: { parent_id: dossier.id } }], "Rangement dans le dossier");
        b.toast("Carte rangée dans le dossier", { action: { nom: "Annuler", faire: () => void b.annuler() } });
        return;
      }
    }
    await b.modifier(fin.map(({ id, position }) => ({ id, champs: position })), "Déplacement");
  }, [b, rf, terminer]);

  return { guides, enCours, onNodesChange, onNodeDragStart, onNodeDragStop };
}
