// Le canevas : React Flow (MIT) et tout ce qui s'y passe — nœuds dérivés du store, glisser, relations, outils de
// tableau blanc, édition de texte en surcouche, guides, barre flottante, menu contextuel, modes d'affichage.
// Le composant ne lit jamais « tous les nœuds » du store de React Flow : il possède son tableau (mode contrôlé) et
// les surcouches s'abonnent au strict nécessaire (transformation, un booléen, un entier).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Background, BackgroundVariant, ConnectionMode, MarkerType, MiniMap, ReactFlow, useReactFlow,
  type Connection, type Edge, type EdgeChange, type Node, type Viewport,
} from "@xyflow/react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type { Source } from "../api";
import { BarreFlottante } from "../commandes/BarreFlottante";
import { MARGE_DIAPOSITIVE, diapositives } from "../commandes/catalogue/affichage";
import type { ServicesBoard } from "../commandes/contexte";
import { MenuContextuel } from "../commandes/MenuContextuel";
import { BoutonCommande } from "../commandes/react";
import { BarreAjout, type Filtre } from "../components/Coque";
import type { Instantane } from "../donnees/store";
import { RelationEdge, couleurBranche, couleurRelation, type BrancheLien, type DonneesLien } from "../edges/RelationEdge";
import { LIBELLES_CRITERES, lireRegle, testerCritere } from "../relations/aiguillage";
import { EFFETS, lireFleche } from "../relations/effets";
import { ui, useUi } from "../etat/ui";
import { PlanNode, TacheNode } from "../nodes/CartesTravail";
import { AudioNode, VideoNode } from "../nodes/CartesMedia";
import { DossierNode, ImageNode, LienNode, PdfNode } from "../nodes/CartesVisuelles";
import { AgentsNode, MissionNode, NoteNode } from "../nodes/CartesVivantes";
import { FlecheNode } from "../nodes/Fleche";
import { AdhesifNode, CadreNode, FormeNode, TexteLibreNode, TraitNode } from "../nodes/Tableau";
import { BarreModes } from "../outils/BarreModes";
import { CoucheOutils } from "../outils/CoucheOutils";
import { EditeurTexte } from "../outils/EditeurTexte";
import { TYPES_TABLEAU, contenuDuCadre, indexDe } from "../outils/espace";
import type { Point } from "../outils/geometrie";
import { CaptureRapide } from "./CaptureRapide";
import "../styles/canevas-roseline.css";
import { Guides } from "../outils/Guides";
import type { DonneesNoeud, ObjetBoard } from "../types";
import { ContexteDetail, MARGE_VUE, ZONE_LIBRE, ZOOM_MAX, ZOOM_MIN, useNiveauCalcule } from "./detail";
import { estVisible, versNoeud } from "./noeuds";
import { degagementDe, publierDegagements, type Degagement } from "./degagement";
import { useGlisser } from "./useGlisser";

const TYPES_NOEUDS = {
  image: ImageNode, capture: ImageNode, lien: LienNode, pdf: PdfNode, document: PdfNode, note: NoteNode, texte: NoteNode,
  mission: MissionNode, agents: AgentsNode, audio: AudioNode, video: VideoNode, dossier: DossierNode, plan: PlanNode, tache: TacheNode,
  adhesif: AdhesifNode, texte_libre: TexteLibreNode, forme: FormeNode, trait: TraitNode, cadre: CadreNode, fleche: FlecheNode,
};
const TYPES_LIENS = { relation: RelationEdge };
// la mini-carte reste neutre : seule la mission (l'article de une) et les notes adhésives (leur vraie couleur) ressortent
const COULEUR_MINICARTE: Record<string, string> = {
  mission: "var(--encre)", adhesif: "var(--adhesif-jaune)", cadre: "transparent", fleche: "transparent",
  trait: "var(--text-secondary)", texte_libre: "var(--text-secondary)",
};
const OUTILS_DIRECTS = new Set(["selection", "main"]);
/** sous 12 % de zoom, les relations ne sont plus tracées (illisibles, et les blocs n'ont plus de poignée) */
const SANS_RELATION: Edge<DonneesLien>[] = [];
type Noeud = Node<DonneesNoeud>;

function titreBranche(o: ObjetBoard) {
  return (o.meta.titre || o.mission?.objectif || o.asset?.nom || o.contenu.slice(0, 80).trim() || o.type).slice(0, 80);
}

function decrireBranche(regle: string, source: ObjetBoard, cible: ObjetBoard, ouvrir: BrancheLien["ouvrir"]): BrancheLien | undefined {
  const lecture = lireRegle(regle);
  if (!lecture) return;
  const { branche, critere } = lecture;
  const reponse = testerCritere(source, critere);
  const etat = reponse === null ? "indeterminee" : reponse === (branche === "oui") ? "active" : "inactive";
  const statut = etat === "indeterminee" ? "indéterminée" : etat;
  const aide = `${branche === "oui" ? "Oui" : "Non"} — branche ${statut}. ${LIBELLES_CRITERES[critere]} sur « ${titreBranche(source)} » vers « ${titreBranche(cible)} ». Modifier l’aiguillage.`;
  return { branche, etat, aide, ouvrir };
}

interface Props {
  source: Source;
  etat: Instantane | null;
  b: ServicesBoard;
  filtre: Filtre;
  priorite: string;
  recherche: string;
  selection: ObjetBoard[];
  setSelection(f: (avant: string[]) => string[]): void;
  /** carte à sélectionner dès qu'elle existe (créée côté serveur, pas encore dans les nœuds) */
  aSelectionner: { current: Set<string> };
  deposer(transfert: DataTransfer, ou: { x: number; y: number }): void;
  children?: ReactNode;
}

export function Canevas({ source, etat, b, filtre, priorite, recherche, selection, setSelection, aSelectionner, deposer, children }: Props) {
  const rf = useReactFlow<Noeud, Edge<DonneesLien>>();
  const cadrage = useRef<{ espace: string; vide: boolean; cadrer: boolean } | null>(null);
  const [noeuds, setNoeuds] = useState<Noeud[]>([]);
  const [depot, setDepot] = useState(false);
  const [capture, setCapture] = useState<{ point: Point; ancre: Point } | null>(null);
  const outil = useUi((e) => e.outil);
  const edition = useUi((e) => e.edition);
  const menu = useUi((e) => e.menu);
  const focus = useUi((e) => e.focus);
  const presentation = useUi((e) => e.presentation);
  const minicarte = useUi((e) => e.minicarte);
  const grille = useUi((e) => e.grille);
  const liaison = useUi((e) => e.liaison);
  const niveau = useNiveauCalcule();
  const { guides, enCours, onNodesChange, onNodeDragStart, onNodeDragStop } = useGlisser(rf, b, setNoeuds);

  /* ---------------------------------------------------------------- nœuds et relations dérivés du store ---- */
  const { sources, ciblesOui } = useMemo(() => {
    const m = new Map<string, number>();
    const ciblesOui = new Map<string, string>();
    for (const l of etat?.liens ?? []) {
      m.set(l.cible_id, (m.get(l.cible_id) ?? 0) + 1);
      if (!l.cotes && l.style === "alimente" && l.regle && lireRegle(l.regle)?.branche === "oui") {
        ciblesOui.set(l.source_id, l.cible_id);
      }
    }
    return { sources: m, ciblesOui };
  }, [etat?.liens]);
  // mode concentration (et présentation) : seul le cadre visé et son contenu restent nets
  const nets = useMemo(() => {
    const cadre = focus && etat ? etat.objets.find((o) => o.id === focus) : undefined;
    return cadre && etat ? new Set([cadre.id, ...contenuDuCadre(indexDe(etat.objets), cadre).map((o) => o.id)]) : null;
  }, [focus, etat]);

  useEffect(() => {
    if (!etat) return;
    setNoeuds((prec) => {
      const parId = new Map(prec.map((n) => [n.id, n]));
      return etat.objets.map((o) => {
        let n = versNoeud(o, source.demo, sources.get(o.id) ?? 0, Boolean(nets && !nets.has(o.id)), parId.get(o.id));
        if (aSelectionner.current.delete(o.id)) {
          if (!n.selected) n = { ...n, selected: true };
        }
        const cache = !estVisible(o, filtre, priorite, recherche);
        return Boolean(n.hidden) === cache ? n : { ...n, hidden: cache };
      });
    });
  }, [etat, source.demo, sources, nets, filtre, priorite, recherche, aSelectionner]);

  // place libre autour des cartes qui écrivent quelque chose hors de leur cadre (effets de relations, états, crédit) :
  // ces lignes ne recouvrent jamais une carte voisine (board/degagement.ts)
  useEffect(() => {
    const valeurs = new Map<string, Degagement>();
    if (etat) {
      const index = indexDe(etat.objets);
      const visible = (o: ObjetBoard) => estVisible(o, filtre, priorite, recherche);
      const nombreux = etat.objets.length > 500;
      for (const o of etat.objets) {
        if (o.parent_id || TYPES_TABLEAU.has(o.type)) continue;
        // Board très chargé : seulement les cartes qui ont quelque chose à écrire dehors
        if (nombreux && !o.relations && !o.mission && !o.relecture && !o.meta.propositions && !sources.has(o.id) && o.version <= 1
          && !o.meta.source && !o.artefacts?.length) continue;
        valeurs.set(o.id, degagementDe(o, index, visible));
      }
    }
    publierDegagements(valeurs);
  }, [etat, sources, filtre, priorite, recherche]);

  const renommer = useCallback((id: string, libelle: string) => void b.modifierLien(id, { libelle }), [b]);
  const aretes = useMemo<Edge<DonneesLien>[]>(() => {
    const parId = new Map((etat?.objets ?? []).map((o) => [o.id, o]));
    return (etat?.liens ?? []).map((l) => {
      const depart = parId.get(l.source_id), cible = parId.get(l.cible_id);
      const estompe = Boolean(nets && !(nets.has(l.source_id) && nets.has(l.cible_id)));
      const aiguillage = l.style === "alimente" && l.regle && depart && cible
        ? decrireBranche(l.regle, depart, cible, b.ouvrirAiguillage) : undefined;
      if (!l.cotes && aiguillage?.branche === "non") aiguillage.cibleOui = ciblesOui.get(l.source_id);
      // Seul le bouton d'aiguillage édite une branche. Les autres liens gardent leur libellé modifiable.
      const lecture = aiguillage ? undefined : lireFleche(l, depart, cible);
      const couleur = aiguillage ? couleurBranche(aiguillage.etat) : couleurRelation(l.style, lecture?.etat);
      return {
        id: l.id, source: l.source_id, target: l.cible_id, type: "relation",
        data: { libelle: l.libelle, style: l.style, renommer, cotes: l.cotes, auteur: l.auteur, lecture, estompe, aiguillage },
        className: estompe ? "estompe" : undefined, deletable: !aiguillage,
        ariaLabel: aiguillage?.aide ?? `Relation « ${EFFETS[l.style]?.nom ?? l.style} » : ${lecture?.detail}${l.libelle ? " — " + l.libelle : ""}`,
        markerEnd: { type: MarkerType.ArrowClosed, color: couleur, width: 16, height: 16 },
      };
    });
  }, [etat?.liens, etat?.objets, renommer, b, ciblesOui, nets]);

  /* ---------------------------------------------------------------- sélection, relations ------------------- */
  // mémoïsé (exigé par React Flow) et sans nouvelle valeur si la sélection n'a pas changé : sinon boucle de rendu
  const surSelection = useCallback(({ nodes }: { nodes: Node[] }) => {
    setSelection((avant) => {
      const ids = nodes.map((n) => n.id);
      return ids.length === avant.length && ids.every((id, i) => id === avant[i]) ? avant : ids;
    });
  }, [setSelection]);

  const onEdgesChange = useCallback((changes: EdgeChange<Edge<DonneesLien>>[]) => {
    for (const c of changes) if (c.type === "remove") void b.supprimerLien(c.id);
  }, [b]);

  const derniereConnexion = useRef({ cle: "", t: 0 });
  const onConnect = useCallback(async (c: Connection) => {
    if (!c.source || !c.target || c.source === c.target) return;
    // React Flow peut signaler deux fois le même relâchement sur une poignée (mode de connexion libre) : un seul ajout
    const cle = `${c.source}>${c.target}`;
    if (derniereConnexion.current.cle === cle && performance.now() - derniereConnexion.current.t < 800) return;
    derniereConnexion.current = { cle, t: performance.now() };
    if (await b.lier(c.source, c.target)) b.toast("Relation créée, sans effet pour l'instant — clic droit sur la flèche : « Dépend de » bloque, « Alimente » joint le livrable");
  }, [b]);

  const onNodeClick = useCallback((_: unknown, n: Node) => {
    const depuis = ui.lire().liaison;
    if (!depuis || depuis === n.id) return;
    ui.definir({ liaison: null });
    void b.lier(depuis, n.id).then((id) => id && b.toast("Relation créée, sans effet pour l'instant — clic droit sur la flèche : « Dépend de » bloque, « Alimente » joint le livrable"));
  }, [b]);

  const ouvrirMenu = useCallback((e: { clientX: number; clientY: number; preventDefault(): void }, cible?: string, lien?: string) => {
    e.preventDefault();
    if (ui.lire().presentation !== null) return;
    if (cible && !rf.getNode(cible)?.selected) b.selectionner([cible]);
    ui.definir({ menu: { x: e.clientX, y: e.clientY, cible, lien, point: rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }) } });
  }, [rf, b]);
  const fermerMenu = useCallback(() => ui.definir({ menu: null }), []);
  // la cible du menu : une relation, la carte visée, la sélection en cours, ou le canevas (sélection vide)
  const extraMenu = useMemo(() => {
    if (!menu) return {};
    if (menu.lien) return { selection: [], lien: etat?.liens.find((l) => l.id === menu.lien), point: menu.point };
    if (!menu.cible) return { selection: [], point: menu.point };
    const visee = etat?.objets.find((o) => o.id === menu.cible);
    return { selection: selection.some((o) => o.id === menu.cible) ? selection : visee ? [visee] : [], point: menu.point };
  }, [menu, etat, selection]);

  /* ---------------------------------------------------------------- rendu ---------------------------------- */
  // la scène de démonstration ouvre sur une vue fixe (contrat visuel), décalée sous la barre d'outils ; un vrai Board est cadré dans
  // la zone libre du canevas (fitView + MARGE_VUE) : dans les deux cas aucune carte n'est sous une barre à l'ouverture
  // un vrai Board est cadré dans la zone libre dès qu'il a un objet (à l'ouverture, ou quand le premier arrive), sauf si ce
  // premier objet est tracé à la main : la vue ne bouge pas sous un trait qu'on vient de dessiner
  if (etat) {
    const c = cadrage.current, vide = etat.objets.length === 0;
    // Un projet créé dans la démo doit aussi cadrer sa première carte, en particulier sur téléphone.
    const cadrer = !vide && (!source.demo || etat.objets.length === 1);
    if (!c || c.espace !== source.espace) cadrage.current = { espace: source.espace, vide, cadrer };
    else if (c.vide !== vide) {
      c.vide = vide;
      // L'outil revient à « sélection » avant la réponse du serveur : ce sont les objets reçus
      // qui disent si le premier ajout est un dessin, jamais l'outil courant à cet instant.
      c.cadrer = cadrer && OUTILS_DIRECTS.has(outil) && etat.objets.some((o) => !TYPES_TABLEAU.has(o.type));
    }
  }
  // Sous 900 px, la barre d’ajout vient au bas du canevas et libère le bord gauche.
  const margeInitiale = matchMedia("(max-width: 900px)").matches
    ? { top: "80px", right: "16px", bottom: "80px", left: "16px" } as const : MARGE_VUE;
  const vueInitiale: Viewport = source.demo ? { x: 0, y: ZONE_LIBRE.top - 12, zoom: 0.8 } : { x: ZONE_LIBRE.left, y: ZONE_LIBRE.top, zoom: 0.8 };
  const section = useRef<HTMLElement>(null);
  // La démo s’ouvre sur la colonne photo, mission, vidéo sur petit écran.
  // Adapter uniquement le cadrage initial pour ne pas interrompre une édition.
  const entree = useRef(false);
  useEffect(() => {
    if (entree.current || !source.demo || !etat || !rf.viewportInitialized) return;
    entree.current = true;
    if (etat.objets.length <= 1 || etat.objets.length > 100 || selection.length) return;
    const photo = etat.objets.find(o => o.id === "BO-demo-image");
    if (!photo || !estVisible(photo, filtre, priorite, recherche)) return;
    // Seule la scène d’accueil est cadrée. La géométrie reste celle des nœuds,
    // y compris après un déplacement ou un redimensionnement manuel.
    if (innerWidth > 540) {
      const scene = section.current;
      if (!scene) return;
      const marge = innerWidth > 900 ? 104 : 20;
      const largeur = scene.clientWidth - marge - 24;
      const hauteur = scene.clientHeight - 86 - (minicarte && innerWidth > 900 ? 110 : 24);
      const zoom = Math.max(0.67, Math.min(0.80, largeur / 1211, hauteur / 726));
      const x = marge + Math.max(0, (largeur - 1211 * zoom) / 2) - 144 * zoom;
      void rf.setViewport({ x, y: 80 - 36 * zoom, zoom });
      return;
    }
    const mission = etat.objets.find(o => o.id === "BO-demo-mission");
    const zoom = Math.min(0.8, (innerWidth - 32) / Math.max(photo.largeur, mission?.largeur ?? 0));
    void rf.setViewport({ x: innerWidth / 2 - (photo.x + photo.largeur / 2) * zoom, y: 78 - photo.y * zoom, zoom });
  }, [etat, source.demo, rf, filtre, priorite, recherche, selection, minicarte]);
  const direct = OUTILS_DIRECTS.has(outil);
  const enPresentation = presentation !== null;
  const manipulable = outil === "selection" && !enPresentation;
  const enEdition = edition ? etat?.objets.find((o) => o.id === edition) : undefined;
  const cadres = useMemo(() => (enPresentation && etat ? diapositives(etat.objets) : []), [enPresentation, etat]);
  // présentation : la diapositive est recadrée quand le canevas change de taille (barres masquées, plein écran,
  // fenêtre redimensionnée) — sinon elle resterait cadrée pour l'ancienne mise en page
  const diapo = presentation !== null ? cadres[presentation] : undefined;
  const zen = useUi((e) => e.zen);
  const saisir = useCallback(() => {
    const rect = section.current!.getBoundingClientRect();
    const ancre = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    setCapture({ ancre, point: rf.screenToFlowPosition(ancre) });
  }, [rf]);
  useEffect(() => {
    if (!diapo || !section.current) return;
    const zone = { x: diapo.x, y: diapo.y, largeur: diapo.largeur, hauteur: diapo.hauteur };
    let image = 0;
    const observateur = new ResizeObserver(() => {
      cancelAnimationFrame(image);
      image = requestAnimationFrame(() => b.cadrer(zone, MARGE_DIAPOSITIVE));
    });
    observateur.observe(section.current);
    return () => {
      observateur.disconnect();
      cancelAnimationFrame(image);
    };
  }, [diapo, b]);

  return (
    <section ref={section} className={`canevas outil-${outil}${liaison ? " en-liaison" : ""}${enPresentation ? " en-presentation" : ""}${focus ? " en-concentration" : ""}`}
      aria-label="Canevas du Board"
      onDoubleClick={e => {
        if (!manipulable || zen || edition || liaison || !(e.target instanceof Element) || !e.target.classList.contains("react-flow__pane")) return;
        const ancre = { x: e.clientX, y: e.clientY };
        setCapture({ ancre, point: rf.screenToFlowPosition(ancre) });
      }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files") || e.dataTransfer.types.includes("text/uri-list")) { e.preventDefault(); setDepot(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDepot(false); }}
      onDrop={(e) => {
        e.preventDefault();
        setDepot(false);
        deposer(e.dataTransfer, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      }}>
      <ContexteDetail.Provider value={niveau}>
      <ReactFlow
        nodes={noeuds} edges={niveau === 2 ? SANS_RELATION : aretes} nodeTypes={TYPES_NOEUDS} edgeTypes={TYPES_LIENS}
        onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect}
        onNodeDragStart={onNodeDragStart} onNodeDragStop={onNodeDragStop} onNodeClick={onNodeClick}
        onSelectionChange={surSelection}
        onNodeContextMenu={(e, n) => ouvrirMenu(e, n.id)} onPaneContextMenu={(e) => ouvrirMenu(e)}
        onEdgeContextMenu={(e, l) => ouvrirMenu(e, undefined, l.id)} onSelectionContextMenu={(e) => ouvrirMenu(e, selection[0]?.id)}
        defaultViewport={vueInitiale} minZoom={ZOOM_MIN} maxZoom={ZOOM_MAX} connectionMode={ConnectionMode.Loose}
        snapToGrid={grille} snapGrid={[20, 20]} deleteKeyCode={null} multiSelectionKeyCode={["Shift", "Meta", "Control"]}
        selectionKeyCode="Shift" panOnScroll={false} zoomOnDoubleClick={false} onlyRenderVisibleElements={noeuds.length > 80}
        nodesDraggable={manipulable} nodesConnectable={manipulable} elementsSelectable={manipulable}
        elevateNodesOnSelect={false} proOptions={{ hideAttribution: false }} fitView={cadrage.current?.cadrer ?? false}
        fitViewOptions={{ padding: margeInitiale, maxZoom: 0.9 }}>
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.6} color="var(--grid-dot)" />
        {minicarte && !enPresentation && (
          <MiniMap pannable zoomable ariaLabel="Mini-carte du Board" nodeBorderRadius={8} nodeStrokeWidth={0} maskColor="var(--minimap-mask)"
            nodeColor={(n) => COULEUR_MINICARTE[n.type ?? ""] ?? "var(--minimap-node)"} style={{ width: 124, height: 92 }} />
        )}
      </ReactFlow>
      </ContexteDetail.Provider>
      {!direct && !enPresentation && <CoucheOutils outil={outil} b={b} />}
      <Guides guides={guides} />
      {enEdition && <EditeurTexte key={enEdition.id} objet={enEdition} b={b} fermer={() => ui.definir({ edition: null })} />}
      {!enPresentation && <BarreModes />}
      {!enPresentation && !zen && <BarreAjout saisir={saisir} />}
      {capture && <CaptureRapide {...capture} b={b} fermer={() => setCapture(null)} />}
      {selection.length > 0 && manipulable && !enCours && !edition && <BarreFlottante selection={selection} />}
      {menu && <MenuContextuel menu={menu} extra={extraMenu} fermer={fermerMenu} />}
      {focus && !enPresentation && (
        <div className="bandeau-mode" role="status">
          Concentration sur « {etat?.objets.find((o) => o.id === focus)?.meta.titre || "Cadre"} »
          <BoutonCommande id="affichage.concentration.quitter" texte><X size={16} aria-hidden /></BoutonCommande>
        </div>
      )}
      {enPresentation && (
        <div className="barre-presentation" role="toolbar" aria-label="Présentation">
          <BoutonCommande id="presentation.precedente"><ChevronLeft size={16} aria-hidden /></BoutonCommande>
          <output className="tab-num" aria-live="polite">{presentation + 1} / {cadres.length}</output>
          <span className="titre-diapo">{cadres[presentation]?.meta.titre || "Cadre"}</span>
          <BoutonCommande id="presentation.suivante"><ChevronRight size={16} aria-hidden /></BoutonCommande>
          <BoutonCommande id="presentation.quitter" texte><X size={16} aria-hidden /></BoutonCommande>
        </div>
      )}
      {depot && <div className="depot">Dépose pour ajouter au Board</div>}
      {children}
    </section>
  );
}
