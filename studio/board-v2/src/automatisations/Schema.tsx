import { useLayoutEffect, useRef, useState } from "react";
import { BrainCircuit, Check, FileText, GitBranch, RotateCcw } from "lucide-react";
import { COMPETENCES } from "./competences";
import type { CalculOrchestre, ExecutionAuto, RoleAuto } from "./types";
import { ROLES } from "./Parcours";
import type { PlanOrchestre } from "./strategie";

const STATUTS: Record<string, string> = {
  SUCCEEDED: "Rendu", QUEUED: "En file", WAITING_APPROVAL: "Accord requis", LEASED: "Attribué",
  RUNNING: "En cours", REVIEW: "En revue", WAITING_PROVIDER: "Fournisseur attendu", RETRY_SCHEDULED: "Nouvel essai prévu",
  FAILED: "Échec", EXPIRED: "Expiré", CANCELLED: "Annulé",
};
export function etatRole(role: RoleAuto, e: ExecutionAuto) {
  const suivi = e.orchestration!;
  const statut = suivi.etats[role];
  if (statut) return STATUTS[statut] ?? statut;
  if (e.statut === "validation" && suivi.vagues[e.etape]?.includes(role))
    return suivi.continu ? "Autorisé" : "À valider";
  if (e.statut === "validation" || e.statut === "en_cours") return "En attente";
  return "Non lancé";
}

type Trait = { d: string; depart?: RoleAuto; arrivee: RoleAuto; x: number; y: number };
type Props = {
  plan: PlanOrchestre; calcul: CalculOrchestre; source: string; execution?: ExecutionAuto;
  selection?: RoleAuto; choisir?(r: RoleAuto): void;
};

/** Chaque courbe rejoint les dimensions mesurées de deux cartes. Lorsqu'un lien saute une
 * vague, il contourne les cartes intermédiaires par le bord du canevas. */
function dessiner(zone: HTMLElement, plan: PlanOrchestre, vagues: RoleAuto[][]): Trait[] {
  const noeud = (role?: RoleAuto) => {
    const el = zone.querySelector<HTMLElement>('[data-noeud="' + (role ?? "source") + '"]')!;
    return { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop, bas: el.offsetTop + el.offsetHeight };
  };
  const traits: Trait[] = [];
  let voie = 0;
  for (const arrivee of plan.roles) {
    const parents = plan.orchestre.dependances[arrivee]!;
    for (const depart of parents.length ? parents : [undefined]) {
      const a = noeud(depart), b = noeud(arrivee);
      const milieu = (b.y + a.bas) / 2;
      const saut = vagues.findIndex(v => v.includes(arrivee)) - (depart ? vagues.findIndex(v => v.includes(depart)) : -1);
      let d = "M " + a.x + " " + a.bas;
      if (saut === 1) {
        d += " C " + a.x + " " + (milieu + 6) + ", " + b.x + " " + (milieu - 6) + ", " + b.x + " " + b.y;
      } else {
        const gauche = a.x + b.x <= zone.clientWidth;
        const x = gauche ? 2 + (voie % 3) * 4 : zone.clientWidth - 2 - (voie % 3) * 4;
        voie++;
        const s = gauche ? 1 : -1;
        d += " q 0 9 " + (-9 * s) + " 9 H " + (x + 7 * s) + " q " + (-7 * s) + " 0 " + (-7 * s) + " 7 V "
          + (b.y - 16) + " q 0 7 " + (7 * s) + " 7 H " + (b.x - s * 9) + " Q " + b.x + " " + (b.y - 9) + " " + b.x + " " + b.y;
      }
      traits.push({ d, depart, arrivee, x: b.x, y: b.y });
    }
  }
  return traits;
}

export function Schema({ plan, calcul, source, execution, selection, choisir }: Props) {
  const zone = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, { x: number; y: number; largeur: number }>());
  const [traits, tracer] = useState<Trait[]>([]);
  const [critique, surligner] = useState(false);
  const graphe = JSON.stringify([calcul.vagues, plan.orchestre.dependances]);
  useLayoutEffect(() => {
    const el = zone.current!;
    const avant = positions.current;
    const reduire = matchMedia("(prefers-reduced-motion: reduce)").matches;
    positions.current = new Map();
    for (const carte of el.querySelectorAll<HTMLElement>("button[data-noeud]")) {
      const id = carte.dataset.noeud!, largeur = carte.offsetWidth;
      const x = carte.offsetLeft + largeur / 2, y = carte.offsetTop;
      const ancien = avant.get(id);
      positions.current.set(id, { x, y, largeur });
      if (!reduire && ancien && largeur > 0 && (ancien.x !== x || ancien.y !== y)) {
        const origine = "translate(" + (ancien.x - x) + "px," + (ancien.y - y) + "px) scaleX(" + (ancien.largeur / largeur) + ")";
        carte.animate([{ transform: origine }, { transform: "none" }], { duration: 230, easing: "cubic-bezier(.2,.8,.3,1)" });
      }
    }
    let dernier = "";
    const ajuster = () => {
      const nouveaux = dessiner(el, plan, calcul.vagues);
      const signature = JSON.stringify(nouveaux);
      if (signature !== dernier) { dernier = signature; tracer(nouveaux); }
    };
    ajuster();
    const observateur = new ResizeObserver(ajuster);
    observateur.observe(el);
    el.querySelectorAll("[data-noeud]").forEach(n => observateur.observe(n));
    return () => observateur.disconnect();
  }, [graphe]);
  return <section className="ro-schema" aria-label="Graphe des dépendances">
    <div className="ro-schema-tete">
      <span><i/>{calcul.vagues.length} vague{calcul.vagues.length > 1 ? "s" : ""}</span>
      <button type="button" aria-pressed={critique} onClick={() => surligner(!critique)}
        title="Plus longue chaîne de dépendances"><GitBranch size={14}/>Chemin critique</button>
    </div>
    <div ref={zone} className="ro-zone" data-critique={critique}>
      <svg className="ro-fils" aria-hidden>
        {traits.map(({ d, depart, arrivee, x, y }) => {
          const index = calcul.critique.indexOf(arrivee);
          const principal = index >= 0 && calcul.critique[index - 1] === depart;
          const proche = selection && (arrivee === selection || depart === selection);
          const actif = execution?.orchestration?.etats[arrivee] === "SUCCEEDED";
          const courant = execution && calcul.vagues[execution.etape]?.includes(arrivee) && execution.statut === "en_cours";
          return <g key={(depart ?? "source") + arrivee} data-accent={critique ? principal : !!proche}
            data-actif={actif} data-courant={!!courant}>
            <path d={d}/><circle cx={x} cy={y} r="2.5"/>
          </g>;
        })}
      </svg>
      <div className="ro-source" data-noeud="source"><FileText size={15}/><span>{source}</span></div>
      {calcul.vagues.map((vague, i) => <div className="ro-rangee" data-n={vague.length} key={vague.join(".")}>
        {vague.map(role => {
          const def = ROLES[role], statut = execution?.orchestration?.etats[role];
          const Icone = statut === "SUCCEEDED" ? Check : statut === "RETRY_SCHEDULED" ? RotateCcw : def.icone;
          const texte = execution ? etatRole(role, execution) : "Vague " + (i + 1);
          const parents = plan.orchestre.dependances[role]!;
          const contexte = plan.orchestre.memoire?.[role];
          const resume = contexte ? COMPETENCES[contexte.competence].nom + " · " + contexte.preuves.length +
            (contexte.preuves.length > 1 ? " passages" : " passage") : "";
          return <button type="button" key={role} data-noeud={role} data-principal={calcul.critique.includes(role)}
            data-courant={!!execution && i === execution.etape && ["en_cours", "validation"].includes(execution.statut)}
            data-statut={statut} aria-pressed={selection === role} onClick={() => choisir?.(role)}
            disabled={!choisir} aria-label={(execution ? "Voir " : "Configurer ") + def.nom}
            aria-description={resume || undefined}
            title={def.nom + " · " + texte + (parents.length ? " · Reçoit " + parents.map(p => ROLES[p].nom).join(", ") : " · Carte source")
              + (resume ? " · " + resume : "")}>
            {contexte && <i className="rm-insigne"><BrainCircuit size={12}/>{contexte.preuves.length || ""}</i>}
            <span className="ra-embleme"><Icone size={20} strokeWidth={1.75}/></span>
            <span><strong>{def.nom}</strong><small>{texte}</small></span>
          </button>;
        })}
      </div>)}
    </div>
    <div className="ro-legende" aria-live="polite">
      {critique ? calcul.critique.map(r => ROLES[r].nom).join(" → ") :
        execution ? "Budget utilisé · " + execution.orchestration!.consommes + " / " + plan.orchestre.budget + " essais" :
          calcul.vagues.length < plan.roles.length ? "Jusqu’à " + Math.max(...calcul.vagues.map(v => v.length)) + " rôles en parallèle" :
            plan.roles.length > 1 ? "Les rôles se relaient" : "Un seul rôle"}
    </div>
  </section>;
}
