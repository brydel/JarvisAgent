import { useNiveauDetail } from "../board/detail";
import { memo, useState } from "react";
import {
  BaseEdge, EdgeLabelRenderer, Position, getBezierPath, useInternalNode, useReactFlow, type Edge, type EdgeProps, type InternalNode,
} from "@xyflow/react";
import { ArrowRightToLine, Check, CircleCheck, CircleDashed, GitFork, Link2, Lock, X } from "lucide-react";
import { contourDe } from "../outils/fleche";
import { pointSurContour } from "../outils/geometrie";
import { etiquetteParlante, libelleUtile, type EtatFleche, type LectureFleche } from "../relations/effets";
import type { CoteLien, DonneesNoeud, StyleLien } from "../types";
import "./aiguillage.css";

export interface BrancheLien {
  branche: "oui" | "non";
  etat: "active" | "inactive" | "indeterminee";
  aide: string;
  /** Pour espacer les boutons quand deux liens automatiques sortent du même côté. */
  cibleOui?: string;
  ouvrir(source: string, cible: string): void;
}

export function couleurBranche(etat: BrancheLien["etat"]) {
  return etat === "active" ? "var(--edge-alimente)" : "var(--edge-default)";
}

export interface DonneesLien extends Record<string, unknown> {
  libelle: string;
  style: StyleLien;
  renommer: (id: string, libelle: string) => void;
  auteur?: string;
  /** hors du cadre mis en avant (concentration, présentation) : trait atténué, étiquette masquée */
  estompe?: boolean;
  cotes?: { s: CoteLien; sf: number; t: CoteLien; tf: number; c?: number; lt?: number };
  /** ce que la relation fait en ce moment, lu dans le résumé calculé par le serveur (relations/effets.ts) */
  lecture?: LectureFleche;
  aiguillage?: BrancheLien;
}

/** Un rendu distinct par type de relation : couleur ET tracé (le type se lit aussi sans la couleur). L'EFFET du
 *  moment (bloquante, débloquée, jointe, sans effet) modifie ce rendu : voir RENDU_ETAT. */
export const RENDU_RELATION: Record<StyleLien, { couleur: string; tirets?: string; epaisseur: number; nom: string }> = {
  defaut: { couleur: "var(--edge-default)", epaisseur: 2.6, nom: "Relation" },
  inspire: { couleur: "var(--edge-inspire)", tirets: "2 7", epaisseur: 3, nom: "Inspire" },
  alimente: { couleur: "var(--edge-alimente)", epaisseur: 3.4, nom: "Alimente" },
  utilise: { couleur: "var(--edge-utilise)", tirets: "7 7", epaisseur: 2.6, nom: "Utilisé par" },
  depend: { couleur: "var(--edge-depend)", tirets: "14 5 3 5", epaisseur: 2.8, nom: "Dépend de" },
};

/** L'effet du moment se voit sur le trait : une dépendance BLOQUANTE est rouge, pleine et épaisse, avec un cadenas ;
 *  débloquée, elle redevient fine et verte ; une relation qui ne joint rien (ou ne bloque rien) est atténuée. */
export const RENDU_ETAT: Record<EtatFleche, { couleur?: string; tirets?: string | null; epaisseur?: number; opacite?: number; icone?: typeof Lock }> = {
  bloquante: { couleur: "var(--edge-bloquante)", tirets: null, epaisseur: 4.2, icone: Lock },
  debloquee: { couleur: "var(--edge-debloquee)", tirets: "3 6", epaisseur: 2.4, icone: CircleCheck },
  non_suivie: { opacite: 0.55, icone: CircleDashed },
  jointe: { icone: ArrowRightToLine },
  inerte: { opacite: 0.55, icone: CircleDashed },
  neutre: {},
};

/** Couleur du trait (et de sa pointe) pour ce type dans cet état. */
export function couleurRelation(style: StyleLien, etat: EtatFleche = "neutre"): string {
  return RENDU_ETAT[etat].couleur ?? (RENDU_RELATION[style] ?? RENDU_RELATION.defaut).couleur;
}

const POS: Record<CoteLien, Position> = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };

/** Point à la fraction f du côté donné (ancrage explicite). */
function ancre(n: InternalNode, cote: CoteLien, f: number): { x: number; y: number; cote: Position } {
  const { x, y } = n.internals.positionAbsolute;
  const w = n.measured.width ?? 0, h = n.measured.height ?? 0;
  const p = cote === "top" ? { x: x + w * f, y } : cote === "bottom" ? { x: x + w * f, y: y + h }
    : cote === "left" ? { x, y: y + h * f } : { x: x + w, y: y + h * f };
  return { ...p, cote: POS[cote] };
}

let mesureur: SVGPathElement | null = null;
/** Position de l'étiquette à la fraction lt du chemin (0,5 par défaut = milieu donné par React Flow). */
function pointSur(d: string, lt: number | undefined, cx: number, cy: number): [number, number] {
  if (lt === undefined || lt === 0.5 || typeof document === "undefined") return [cx, cy];
  mesureur ??= document.createElementNS("http://www.w3.org/2000/svg", "path");
  mesureur.setAttribute("d", d);
  const p = mesureur.getPointAtLength(mesureur.getTotalLength() * lt);
  return [p.x, p.y];
}

function centre(n: InternalNode) {
  const w = n.measured.width ?? 0;
  const h = n.measured.height ?? 0;
  return { x: n.internals.positionAbsolute.x + w / 2, y: n.internals.positionAbsolute.y + h / 2, w, h };
}

/** Point du bord de `a` sur la droite qui joint les centres de a et b, et le côté correspondant. Pour une forme
 *  (ellipse, losange), le point est sur son PÉRIMÈTRE RÉEL, pas sur sa boîte englobante. */
function bord(a: InternalNode, b: InternalNode): { x: number; y: number; cote: Position } {
  const ca = centre(a), cb = centre(b);
  const dx = cb.x - ca.x, dy = cb.y - ca.y;
  if (!dx && !dy) return { x: ca.x, y: ca.y, cote: Position.Right };
  const sx = ca.w / 2 / Math.abs(dx || 1e-9), sy = ca.h / 2 / Math.abs(dy || 1e-9);
  const s = Math.min(sx, sy);
  const cote = sx < sy ? (dx > 0 ? Position.Right : Position.Left) : (dy > 0 ? Position.Bottom : Position.Top);
  const objet = (a.data as Partial<DonneesNoeud>).objet;
  const contour = objet ? contourDe(objet) : "rectangle";
  if (contour !== "rectangle") {
    const p = pointSurContour(contour, { x: ca.x - ca.w / 2, y: ca.y - ca.h / 2, largeur: ca.w, hauteur: ca.h }, cb);
    return { ...p, cote };
  }
  return { x: ca.x + dx * s, y: ca.y + dy * s, cote };
}

function tracer(s: InternalNode, t: InternalNode, c?: DonneesLien["cotes"]) {
  const a = c ? ancre(s, c.s, c.sf) : bord(s, t), b = c ? ancre(t, c.t, c.tf) : bord(t, s);
  return getBezierPath({ sourceX: a.x, sourceY: a.y, sourcePosition: a.cote,
    targetX: b.x, targetY: b.y, targetPosition: b.cote, curvature: c?.c ?? 0.35 });
}

/** En cas de chevauchement seulement, chercher une autre place sur la courbe « Non ». */
function espacer(chemin: string, x: number, y: number, source: InternalNode, cibleOui: InternalNode): [number, number] {
  const [, sx, sy] = tracer(source, cibleOui);
  const libre = (px: number, py: number) => Math.abs(px - sx) >= 82 || Math.abs(py - sy) >= 42;
  if (libre(x, y)) return [x, y];
  for (const fraction of [0.75, 0.25]) {
    const p = pointSur(chemin, fraction, x, y);
    if (libre(...p)) return p;
  }
  return [x, sy + (y < sy ? -42 : 42)];
}

export const RelationEdge = memo(function RelationEdge({ id, source, target, data, selected, markerEnd }: EdgeProps<Edge<DonneesLien>>) {
  const s = useInternalNode(source);
  const t = useInternalNode(target);
  const [edition, setEdition] = useState(false);
  const [valeur, setValeur] = useState(data?.libelle ?? "");
  const { deleteElements, getInternalNode } = useReactFlow();
  const niveau = useNiveauDetail();
  if (!s || !t || !data) return null;
  const c = data.cotes;
  const [chemin, cx, cy] = tracer(s, t, c);
  const branche = data.aiguillage;
  const voisine = niveau === 0 && !data.estompe && branche?.cibleOui ? getInternalNode(branche.cibleOui) : undefined;
  const [lx, ly] = voisine ? espacer(chemin, cx, cy, s, voisine) : pointSur(chemin, c?.lt, cx, cy);
  if (branche) {
    const active = branche.etat === "active";
    const Icone = active ? Check : GitFork;
    return (
      <>
        <BaseEdge id={id} path={chemin} markerEnd={markerEnd} interactionWidth={18}
          className={`relation branche-${branche.etat}`}
          style={{ stroke: couleurBranche(branche.etat), strokeWidth: (active ? 3.6 : 2.6) + (selected ? 0.9 : 0),
            strokeDasharray: active ? undefined : "4 7", strokeLinecap: "round", opacity: active || selected ? 1 : 0.72 }} />
        {!data.estompe && niveau === 0 && (
          <EdgeLabelRenderer>
            <button type="button" className="aiguillage-lien nodrag nopan" data-branche={branche.branche} data-etat={branche.etat}
              title={branche.aide} aria-label={branche.aide} aria-haspopup="dialog"
              style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
              onPointerDown={e => e.stopPropagation()}
              onClick={e => { e.stopPropagation(); branche.ouvrir(source, target); }}>
              <Icone size={16} strokeWidth={active ? 2.6 : 2} aria-hidden />
              {branche.branche === "oui" ? "Oui" : "Non"}
            </button>
          </EdgeLabelRenderer>
        )}
      </>
    );
  }
  const rendu = RENDU_RELATION[data.style] ?? RENDU_RELATION.defaut;
  const lecture = data.lecture;
  const etat = lecture?.etat ?? "neutre";
  const effet = RENDU_ETAT[etat];
  const couleur = couleurRelation(data.style, etat);
  const tirets = effet.tirets === null ? undefined : effet.tirets ?? rendu.tirets;
  const Etat = effet.icone;
  // une relation à effet garde son étiquette visible : c'est elle qui dit ce que la flèche fait (« bloque », « débloquée »…)
  const parlante = etiquetteParlante(etat);
  // le libellé de l'humain n'est répété que s'il dit autre chose que l'effet
  const libelle = parlante && lecture ? libelleUtile(data.libelle, lecture, rendu.nom) : data.libelle;
  const aide = [data.libelle, lecture?.detail, data.auteur === "jarvis" ? "Relation tracée par Jarvis. Faux ? Sélectionne-la et retire-la." : ""].filter(Boolean).join(" ");
  return (
    <>
      <BaseEdge id={id} path={chemin} markerEnd={markerEnd} interactionWidth={18} className={`relation etat-${etat}`}
        style={{ stroke: couleur, strokeWidth: (effet.epaisseur ?? rendu.epaisseur) + (selected ? 0.9 : 0), strokeDasharray: tirets, strokeLinecap: tirets ? "round" : undefined,
          color: couleur, opacity: effet.opacite }} />
      {/* sous 35 % de zoom une étiquette ferait moins de 6 px : la couleur et le tracé de la flèche suffisent */}
      {!data.estompe && (niveau === 0 || edition) && (data.libelle || edition || selected || parlante) && (
        <EdgeLabelRenderer>
          <div key={etat} tabIndex={edition ? -1 : 0} onKeyDown={e => {
            if (e.key === "Enter" && !edition && e.target === e.currentTarget) {
              e.preventDefault(); e.stopPropagation(); setValeur(data.libelle); setEdition(true);
            }
          }} className={`etiquette-lien nodrag nopan${!edition && !selected && etat !== "bloquante" ? " discrete" : ""} etat-${etat}${data.auteur === "jarvis" ? " par-jarvis" : ""}`}
            title={aide || undefined} data-etat={etat} role="note" aria-label={lecture ? `${lecture.libelle} — ${lecture.detail}` : undefined}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, color: couleur, borderColor: couleur }}
            onDoubleClick={() => {
              setValeur(data.libelle);
              setEdition(true);
            }}>
            {edition ? (
              <input autoFocus value={valeur} maxLength={60} aria-label="Libellé de la relation"
                onChange={(e) => setValeur(e.target.value)}
                onBlur={() => {
                  setEdition(false);
                  data.renommer(id, valeur.trim());
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") setEdition(false);
                }} />
            ) : <>
              {Etat ? <Etat size={16} aria-hidden /> : <Link2 size={16} aria-hidden/>}
              {data.auteur === "jarvis" && <span className="trace-par" title="Tracé par Jarvis">Jarvis ·</span>}
              {/* le libellé de l'humain d'abord ; l'effet du moment est toujours dit (jamais remplacé par lui) */}
              {libelle && <span>{libelle}</span>}
              {parlante ? <span className="effet-lien">{libelle ? `· ${lecture!.libelle}` : lecture!.libelle}</span>
                : !libelle && <span className="nom-type">{data.style === "defaut" ? "Nommer" : lecture && etat !== "neutre" ? lecture.libelle : rendu.nom}</span>}
            </>}
            {selected && !edition && (
              <button type="button" className="retirer-lien" aria-label="Retirer cette relation"
                onClick={(e) => { e.stopPropagation(); deleteElements({ edges: [{ id }] }); }}><X size={12} className="trait-fort" /></button>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
