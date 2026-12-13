import { ArrowDown, ArrowUp, Check, CheckCheck, CircleCheck, CircleDashed, Clock3, FilePenLine, Fingerprint, Lightbulb, LoaderCircle, Plus, ScanSearch, ShieldCheck, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import type { ExecutionAuto, RoleAuto } from "./types";

export const ROLES = {
  recherche: { nom: "Recherche", icone: ScanSearch, texte: "Rassemble les faits" },
  conception: { nom: "Conception", icone: Lightbulb, texte: "Propose une approche" },
  redaction: { nom: "Rédaction", icone: FilePenLine, texte: "Rédige le livrable" },
  qualite: { nom: "Qualité", icone: ShieldCheck, texte: "Vérifie le résultat" },
};
export const ETATS = {
  validation: "À valider", en_cours: "En cours", terminee: "Terminée", refusee: "Refusée",
  ignoree: "Conditions non remplies", echec: "Échec", annulee: "Annulée",
};

interface Props {
  roles: RoleAuto[];
  execution?: ExecutionAuto;
  modifier?(roles: RoleAuto[]): void;
}

function position(e: ExecutionAuto, i: number) {
  if (e.statut === "ignoree") return "inactive";
  if (e.etape > i || e.statut === "terminee") return "faite";
  if (e.etape < i) return "inactive";
  return e.statut;
}

const ETAPES = {
  faite: { texte: "Livrable accepté", Icone: CircleCheck },
  validation: { texte: "À valider", Icone: Fingerprint },
  en_cours: { texte: "Mission en cours", Icone: LoaderCircle },
  echec: { texte: "Échec", Icone: X },
  refusee: { texte: "Étape refusée", Icone: X },
  annulee: { texte: "Séquence arrêtée", Icone: X },
  inactive: { texte: "Non lancée", Icone: CircleDashed },
};

export function Parcours({ roles, modifier, execution }: Props) {
  const disponibles = (Object.keys(ROLES) as RoleAuto[]).filter(r => !roles.includes(r));
  const liste = useRef<HTMLOListElement>(null);
  const positions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const reduire = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const avant = positions.current;
    const apres = new Map<string, number>();
    for (const item of liste.current!.querySelectorAll("li")) {
      const cle = item.dataset.role!;
      const y = item.offsetTop;
      apres.set(cle, y);
      const ancien = avant.get(cle);
      if (!reduire && ancien !== undefined && ancien !== y) {
        item.animate([{ transform: "translateY(" + (ancien - y) + "px)" }, { transform: "translateY(0)" }],
          { duration: 220, easing: "cubic-bezier(.2,.8,.3,1)" });
      }
    }
    positions.current = apres;
  }, [roles]);
  function deplacer(i: number, delta: number) {
    const prochaine = [...roles];
    prochaine.splice(i + delta, 0, ...prochaine.splice(i, 1));
    modifier?.(prochaine);
  }
  return <div className="ra-parcours">
    <div className="ra-sous-titre">
      <strong>{execution ? "Progression" : "Séquence"}</strong>
      {execution ? <small>{execution.statut === "terminee" ? <CheckCheck size={15}/> : <Clock3 size={14}/>}
        {ETATS[execution.statut]}</small> : <small>{roles.length} étape{roles.length > 1 ? "s" : ""}</small>}
    </div>
    <ol aria-label="Étapes du parcours" ref={liste}>
      {roles.map((role, i) => {
        const { nom, icone: Icone, texte } = ROLES[role];
        const etat = execution && position(execution, i);
        const Suivi = etat && ETAPES[etat].Icone;
        return <li key={role} data-role={role} data-etat={etat} aria-current={etat === "validation" || etat === "en_cours" ? "step" : undefined}>
          <span className="ra-numero">{etat === "faite" ? <Check size={14}/> : i + 1}</span>
          <div className="ra-agent">
            <span className="ra-embleme"><Icone size={21} strokeWidth={1.65}/></span>
            <div><strong>{nom}</strong><small>{etat ? ETAPES[etat].texte : texte}</small></div>
            {Suivi && <Suivi className="ra-etat" size={19} aria-hidden/>}
            {modifier && <div className="ra-ordre">
              <button type="button" title="Monter" aria-label={"Monter " + nom} disabled={!i} onClick={() => deplacer(i, -1)}><ArrowUp size={15}/></button>
              <button type="button" title="Descendre" aria-label={"Descendre " + nom} disabled={i === roles.length - 1} onClick={() => deplacer(i, 1)}><ArrowDown size={15}/></button>
              <button type="button" title="Retirer" aria-label={"Retirer " + nom} disabled={roles.length === 1}
                onClick={() => modifier(roles.filter(r => role !== r))}><X size={15}/></button>
            </div>}
          </div>
        </li>;
      })}
    </ol>
    {modifier && disponibles.length > 0 && <label className="ra-ajouter"><Plus size={16}/>Ajouter une étape
      <select aria-label="Ajouter une étape" value="" onChange={e => modifier([...roles, e.target.value as RoleAuto])}>
        <option value="" disabled>Choisir un rôle</option>
        {disponibles.map(r => <option key={r} value={r}>{ROLES[r].nom}</option>)}
      </select>
    </label>}
    <p className="ra-note"><Fingerprint size={17} aria-hidden/>Validation humaine avant chaque étape</p>
  </div>;
}
