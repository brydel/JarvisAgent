import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Handle, NodeResizer, Position } from "@xyflow/react";
import { GitFork, ArrowUpToLine, BookOpen, BrainCircuit, ClipboardList, Copy, FileText, Minimize2, Maximize2, Palette, ScanSearch, Sparkles, Wrench, Image as IconeImage, Link2, Lock, LockOpen, MoreHorizontal, Music, PanelRight, Target, Trash2, Users, Video, Folder, FolderOutput, Waypoints, Workflow } from "lucide-react";
import type { ObjetBoard, Priorite } from "../types";
import { CONTEXTUALISABLES, TAILLES, useActions } from "./contexte";
import { Avatar } from "../components/Avatar";
import { useCommandes } from "../commandes/react";
import { sourceEligible } from "../relations/aiguillage";
import { EtatsCarte, SousCarte } from "../cartes/Provenance";
import { useNiveauDetail, vientDEtrePose } from "../board/detail";
import { Vignette } from "./Vignette";

interface Props {
  objet: ObjetBoard;
  selected: boolean;
  classe: string;
  children: ReactNode;
  /** badge de priorité et menu en surimpression (cartes à visuel) ou laissés à la carte */
  entete?: boolean;
  ratio?: boolean;
  /** nombre de relations entrantes (pied « provenance ») */
  sources?: number;
  nombreEnfants?: number;
}

const COTES = [Position.Top, Position.Right, Position.Bottom, Position.Left];
const ICONES: Record<string, typeof FileText> = { image: IconeImage, capture: IconeImage, lien: Link2, audio: Music, video: Video,
  mission: Target, agents: Users, dossier: Folder, plan: ClipboardList, tache: Wrench };

const COULEURS = ["", "indigo", "violet", "rose", "orange", "jaune", "vert", "cyan", "gris"];

export const CardShell = memo(function CardShell({ objet, selected, classe, children, entete = true, ratio, sources = 0, nombreEnfants }: Props) {
  const t = TAILLES[objet.type] ?? TAILLES.note!;
  const verrou = Boolean(objet.verrouille);
  // niveau de détail selon le zoom : la carte ne se re-rend qu'au franchissement d'un seuil, pas à chaque image.
  // 0 = carte complète ; 1 = rectangle titré (médias et iframes démontés) ; 2 = simple bloc de couleur.
  const niveau = useNiveauDetail();
  const resume = niveau > 0;
  // posée à l'instant (par toi, le chef ou un livrable) : elle se dépose, une fois
  const [neuve] = useState(() => vientDEtrePose(objet.cree));
  // format choisi par le chef ou par toi : couleur d'accent, vignette compacte
  const accent = typeof objet.meta.couleur === "string" && objet.meta.couleur ? ` accent accent-${objet.meta.couleur}` : "";
  if (niveau === 2) {
    return (
      <article className={`carte carte-bloc ${classe}${accent}`} aria-label={objet.meta.titre || objet.type} />
    );
  }
  if (objet.meta.compact && !resume) {
    const Icone = ICONES[objet.type] ?? FileText;
    return (
      <>
        <NodeResizer isVisible={selected && !verrou} minWidth={120} minHeight={56} maxWidth={2400} maxHeight={2400} />
        {COTES.map((p) => <Handle key={p} id={p} type="source" position={p} />)}
        <Vignette objet={objet} icone={Icone} nombreEnfants={nombreEnfants}
          classe={`${classe}${accent}${verrou ? " verrouillee" : ""}${objet.relations?.bloquee ? " bloquee-par-dependance" : ""}`}>
          <MenuCarte objet={objet} />
        </Vignette>
        <EtatsCarte objet={objet} />
        <SousCarte objet={objet} sources={sources} />
      </>
    );
  }
  if (resume) {
    const Icone = ICONES[objet.type] ?? FileText;
    return (
      <>
        <Handle id="top" type="source" position={Position.Top} />
        <article className={`carte carte-resume ${classe}`} aria-label={objet.meta.titre || objet.type}>
          {objet.priorite && <span className={`badge-p ${objet.priorite}`}>{objet.priorite}</span>}
          <Icone size={64} strokeWidth={1.5} />
          <span className="titre-resume">{objet.meta.titre || objet.mission?.objectif || objet.asset?.nom || objet.contenu.slice(0, 60) || objet.type}</span>
        </article>
      </>
    );
  }
  return (
    <>
      <NodeResizer isVisible={selected && !verrou} minWidth={t.min[0]} minHeight={t.min[1]} maxWidth={2400} maxHeight={2400}
        keepAspectRatio={ratio} />
      {COTES.map((p) => <Handle key={p} id={p} type="source" position={p} />)}
      <article className={`carte ${classe}${accent}${verrou ? " verrouillee" : ""}${objet.relations?.bloquee ? " bloquee-par-dependance" : ""}${neuve ? " vient-d-etre-pose" : ""}`} aria-label={objet.meta.titre || objet.type}>
        {entete && (
          <div className="entete-flottante">
            {objet.priorite ? <span className={`badge-p ${objet.priorite}`}>{objet.priorite}</span> : <span />}
            <MenuCarte objet={objet} />
          </div>
        )}
        {children}
        {(objet.meta.source === "telegram" || objet.meta.source === "chef") && (
          <span className="origine-carte" title={objet.meta.source === "telegram" ? "Arrivé par Telegram" : "Posé par le chef"}>
            {objet.meta.source === "telegram" ? "via Telegram" : "par le chef"}</span>
        )}
        <BandeauJarvis objet={objet} />
      </article>
      {/* hors de la carte, dans la place libre mesurée (jamais sur une carte voisine) : états, effets des relations, crédit */}
      <EtatsCarte objet={objet} />
      <SousCarte objet={objet} sources={sources} />
    </>
  );
});

const TERMINAUX = new Set(["SUCCEEDED", "FAILED", "CANCELLED", "EXPIRED"]);

/** État de la contextualisation par le chef, lu dans la base (jamais simulé). */
export function etatJarvis(o: ObjetBoard): { etat: "analyse" | "attente" | "pret" | "echec"; texte: string } | null {
  if (o.type === "mission" || o.type === "agents" || o.type === "dossier") return null;
  const props = o.meta.propositions;
  if (props) {
    const ouvertes = props.filter((p) => p.statut === "proposee").length;
    return { etat: "pret", texte: ouvertes ? `${ouvertes} action${ouvertes > 1 ? "s" : ""} proposée${ouvertes > 1 ? "s" : ""}` : "Contextualisé" };
  }
  const m = o.mission;
  if (!m) return null;
  const t = m.taches[0];
  if (t && ["FAILED", "CANCELLED", "EXPIRED"].includes(t.statut)) return { etat: "echec", texte: "Analyse impossible" };
  if (t && ["WAITING_PROVIDER", "WAITING_APPROVAL"].includes(t.statut)) return { etat: "attente", texte: "En attente d'un exécutant" };
  if (t && TERMINAUX.has(t.statut)) return null;
  return { etat: "analyse", texte: "Analyse en cours" };
}

function BandeauJarvis({ objet }: { objet: ObjetBoard }) {
  const a = useActions();
  const e = etatJarvis(objet);
  if (!e) return null;
  const outils = objet.mission?.agents[0]?.outils ?? [];
  return (
    <button type="button" className={`bandeau-jarvis nodrag ${e.etat}`} onClick={() => a.inspecter(objet.id)}
      aria-label={`Jarvis : ${e.texte}. Ouvrir les détails`}
      title={outils.length ? `Outils : ${outils.map((o) => `${o.outil} ${o.detail}`).join(" · ")}` : undefined}>
      <Avatar id="chef" role="chef" taille={20} /><b>Jarvis</b><span>{e.texte}</span>
    </button>
  );
}

export function BadgePriorite({ p }: { p: Priorite }) {
  return p ? <span className={`badge-p ${p}`}>{p}</span> : null;
}

/** Menu « … » d'une carte : chaque entrée exécute une commande du registre, sur CETTE carte. */
export function MenuCarte({ objet }: { objet: ObjetBoard }) {
  const { executer, registre, contexte } = useCommandes();
  const lancer = (id: string) => executer(id, "menu", { selection: [objet] });
  const [ouvert, setOuvert] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  // Le menu est de l'interface, pas du contenu : il sort du calque zoomé (portail) et garde sa taille à tous les zooms.
  // Posé sous le bouton, bord droit aligné, ramené dans la fenêtre s'il en sortirait.
  useLayoutEffect(() => {
    if (!ouvert) { setPos(null); return; }
    const b = ref.current?.getBoundingClientRect(), m = menu.current?.getBoundingClientRect();
    if (!b || !m) return;
    const dessous = b.bottom + 4 + m.height <= innerHeight - 8;
    setPos({ x: Math.max(8, Math.min(b.right - m.width, innerWidth - m.width - 8)), y: dessous ? b.bottom + 4 : Math.max(8, b.top - 4 - m.height) });
  }, [ouvert]);
  useEffect(() => {
    if (!ouvert) return;
    const fermer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setOuvert(false);
    };
    const echap = (e: KeyboardEvent) => e.key === "Escape" && setOuvert(false);
    // le canevas bouge sous le menu (molette, redimensionnement) : il se referme plutôt que de se détacher de sa carte
    const bouge = (e: Event) => { if (!menu.current?.contains(e.target as Node)) setOuvert(false); };
    window.addEventListener("pointerdown", fermer);
    window.addEventListener("keydown", echap);
    window.addEventListener("wheel", bouge, { passive: true });
    window.addEventListener("resize", bouge);
    return () => {
      window.removeEventListener("pointerdown", fermer);
      window.removeEventListener("keydown", echap);
      window.removeEventListener("wheel", bouge);
      window.removeEventListener("resize", bouge);
    };
  }, [ouvert]);
  const faire = (f: () => void) => () => {
    f();
    setOuvert(false);
  };
  return (
    <div ref={ref} className="ancre-menu nodrag nopan">
      <button type="button" className="menu-carte" aria-label="Actions de la carte" aria-haspopup="menu" aria-expanded={ouvert}
        onClick={() => setOuvert((v) => !v)}>
        <MoreHorizontal size={20} />
      </button>
      {ouvert && createPortal(
        <div ref={menu} role="menu" className="menu-deroulant menu-flottant nodrag nopan nowheel" aria-label="Actions de la carte"
          style={pos ? { left: pos.x, top: pos.y } : { left: 0, top: 0, visibility: "hidden" }}>
          <div className="menu-priorites" role="group" aria-label="Priorité">
            {(["P1", "P2", "P3", ""] as Priorite[]).map((p) => (
              <button key={p || "aucune"} role="menuitemradio" aria-checked={objet.priorite === p} className={p ? `badge-p ${p}` : "badge-p aucune"}
                onClick={faire(() => lancer(`carte.priorite.${p || "aucune"}`))}>{p || "Aucune"}</button>
            ))}
          </div>
          <button role="menuitem" onClick={faire(() => lancer("carte.fiche"))}><BookOpen size={16} /> Ouvrir la fiche</button>
          {sourceEligible(objet) && <>
            <button role="menuitem" onClick={faire(() => lancer("relation.connexions"))}><GitFork size={16} /> Connexions</button>
            <button role="menuitem" onClick={faire(() => lancer("carte.automatisations"))}><Workflow size={16} /> Automatisations</button>
            <button role="menuitem" onClick={faire(() => lancer("carte.orchestre"))}><Waypoints size={16} /> Chef d’orchestre</button>
            <button role="menuitem" onClick={faire(() => lancer("carte.planifier"))}><Sparkles size={16} /> Planifier avec Roseline</button>
            <button role="menuitem" onClick={faire(() => lancer("carte.memoire"))}><BrainCircuit size={16} /> Mémoire contextuelle</button>
          </>}
          <button role="menuitem" onClick={faire(() => lancer("carte.ouvrir"))}><PanelRight size={16} /> Détails</button>
          {CONTEXTUALISABLES.has(objet.type) && (() => {
            // même source que partout : le registre dit si la commande est possible, et sinon pourquoi
            const e = registre.etat("carte.analyser", contexte({ selection: [objet] }));
            return e.disponible
              ? <button role="menuitem" onClick={faire(() => lancer("carte.analyser"))}><ScanSearch size={16} /> Analyser avec Jarvis</button>
              : <button role="menuitem" aria-disabled="true" className="avec-raison" title={e.raison ?? undefined}><ScanSearch size={16} />
                <span>Analyser avec Jarvis<small>{e.raison}</small></span></button>;
          })()}
          <button role="menuitem" onClick={faire(() => lancer("edition.dupliquer"))}><Copy size={16} /> Dupliquer</button>
          <button role="menuitem" onClick={faire(() => lancer("edition.devant"))}><ArrowUpToLine size={16} /> Amener devant</button>
          <button role="menuitem" disabled={!!objet.verrouille} title={objet.verrouille ? "Déverrouille la carte pour changer son format" : undefined}
            style={objet.verrouille ? { opacity: .5, cursor: "not-allowed" } : undefined}
            onClick={faire(() => lancer("carte.compacte"))}>
            {objet.meta.compact ? <><Maximize2 size={16} /> Taille normale</> : <><Minimize2 size={16} /> Vignette compacte</>}
          </button>
          <div className="menu-couleurs" role="group" aria-label="Couleur de la carte">
            <Palette size={16} aria-hidden />
            {COULEURS.map((c) => (
              <button key={c || "aucune"} role="menuitemradio" aria-checked={(objet.meta.couleur ?? "") === c}
                aria-label={c ? `Couleur ${c}` : "Sans couleur"} className={`pastille-couleur ${c ? `accent-${c}` : "aucune"}`}
                onClick={faire(() => lancer(`style.couleur.${c || "aucune"}`))} />
            ))}
          </div>
          <button role="menuitem" onClick={faire(() => lancer("edition.verrouiller"))}>
            {objet.verrouille ? <><LockOpen size={16} /> Déverrouiller</> : <><Lock size={16} /> Verrouiller</>}
          </button>
          {objet.parent_id && <button role="menuitem" onClick={faire(() => lancer("carte.sortirDuDossier"))}><FolderOutput size={16} /> Sortir du dossier</button>}
          <button role="menuitem" className="danger" onClick={faire(() => lancer("edition.supprimer"))}><Trash2 size={16} /> Supprimer</button>
        </div>, document.body)}
    </div>
  );
}

export function Tags({ tags, max = 3 }: { tags?: string[]; max?: number }) {
  if (!tags?.length) return null;
  return (
    <div className="tags">
      {tags.slice(0, max).map((t) => <span key={t} className="tag">#{t}</span>)}
      {tags.length > max && <span className="tag plus">+{tags.length - max}</span>}
    </div>
  );
}
