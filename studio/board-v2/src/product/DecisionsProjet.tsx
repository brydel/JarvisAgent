import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Bell, ChevronRight } from "lucide-react";
import { LIBELLE_TYPE } from "../lib/format";
import type { Approbation, ObjetBoard } from "../types";
import "./decisions-projet.css";

type Props = {
  decisions: Decision[];
  inspecter: (id: string) => void;
};

type Decision = { demande: Approbation; carte: ObjetBoard };

export function useDecisionsProjet(objets: ObjetBoard[] | undefined, approbations: Approbation[]) {
  const decisions = useMemo(() => {
    if (!objets || !approbations.length) return [];
    // Les demandes couvrent plusieurs projets. Seule une carte mission du Board permet de les ouvrir.
    const missions = new Map<string, ObjetBoard>();
    for (const carte of objets) {
      if (carte.type === "mission" && carte.mission_id && !missions.has(carte.mission_id)) {
        missions.set(carte.mission_id, carte);
      }
    }
    const uniques = new Map<string, Decision>();
    for (const demande of approbations) {
      const carte = missions.get(demande.mission_id);
      if (carte && !uniques.has(demande.id)) uniques.set(demande.id, { demande, carte });
    }
    return [...uniques.values()];
  }, [objets, approbations]);

  const demandes = useMemo(() => decisions.map(d => d.demande), [decisions]);
  return { decisions, demandes };
}

export function DecisionsProjet({ decisions, inspecter }: Props) {
  const [ouvert, ouvrir] = useState(false);
  const id = useId();
  const racine = useRef<HTMLDivElement>(null);
  const cloche = useRef<HTMLButtonElement>(null);
  const liste = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ouvert) return;
    liste.current?.querySelector("button")?.focus({ preventScroll: true });
    const sortir = (event: Event) => {
      if (event.target instanceof Node && !racine.current?.contains(event.target)) ouvrir(false);
    };
    document.addEventListener("pointerdown", sortir, true);
    document.addEventListener("focusin", sortir);
    return () => {
      document.removeEventListener("pointerdown", sortir, true);
      document.removeEventListener("focusin", sortir);
    };
  }, [ouvert]);

  function fermer() {
    ouvrir(false);
    cloche.current?.focus({ preventScroll: true });
  }

  function clavier(event: KeyboardEvent<HTMLDivElement>) {
    if (!ouvert) return;
    // Les raccourcis du Board ne doivent pas agir sur une carte derrière la liste.
    event.stopPropagation();
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      fermer();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const boutons = Array.from(liste.current?.querySelectorAll("button") ?? []);
    const index = boutons.findIndex((bouton) => bouton === event.target);
    const dernier = boutons.length - 1;
    const prochain = event.key === "Home" ? 0 : event.key === "End" ? dernier
      : event.key === "ArrowUp" ? (index <= 0 ? dernier : index - 1) : (index === dernier ? 0 : index + 1);
    boutons[prochain]?.focus();
  }

  return (
    <div className="rw-decisions" ref={racine} onKeyDown={clavier} onPaste={e => e.stopPropagation()}>
      <button type="button" className="rw-icon rw-decisions-cloche" ref={cloche}
        aria-label={`Décisions du projet (${decisions.length})`} aria-haspopup="dialog"
        aria-expanded={ouvert} aria-controls={ouvert ? id : undefined} onClick={() => ouvrir(!ouvert)}>
        <Bell size={18} aria-hidden />
        <span aria-hidden>{decisions.length > 99 ? "99+" : decisions.length}</span>
      </button>
      {ouvert && (
        <div id={id} className="rw-decisions-liste" ref={liste} role="dialog" aria-labelledby={`${id}-titre`}>
          <div id={`${id}-titre`} className="rw-decisions-titre">Décisions du projet</div>
          {decisions.map(({ demande, carte }) => (
            <button key={demande.id} type="button" className="rw-decisions-ligne"
              onClick={() => { fermer(); inspecter(carte.id); }}>
              <span>
                <strong>{carte.meta.titre || carte.mission?.objectif || carte.contenu || "Mission"}</strong>
                <small>{demande.niveau} · {LIBELLE_TYPE[demande.type] ?? "Action à valider"}</small>
              </span>
              <ChevronRight size={16} aria-hidden />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
