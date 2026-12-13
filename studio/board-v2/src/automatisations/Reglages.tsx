import { Check, ChevronDown, CircleCheck, CircleMinus, FileText, Zap } from "lucide-react";
import type { ObjetBoard } from "../types";
import { testerCritere } from "../relations/aiguillage";
import { ChoisirCarte, SEUIL_RECHERCHE } from "../relations/ChoisirCarte";
import { conditionsRemplies, satisfait } from "./evaluation";
import type { ConditionAuto, PlanAuto } from "./types";

const CRITERES: Record<ConditionAuto, string> = {
  p1: "P1", p2: "P2", p3: "P3", texte: "Contenu présent", termine: "Travail terminé",
};

interface Props {
  sources: ObjetBoard[];
  titres: Map<string, string>;
  configurees: Set<string>;
  plan: PlanAuto;
  carte?: ObjetBoard;
  choisir(id: string): void;
  changer(p: Partial<PlanAuto>): void;
  occupe: boolean;
  lecture: boolean;
}

export function Reglages({ sources, titres, configurees, plan, carte, choisir, changer, occupe, lecture }: Props) {
  const suivi = carte && testerCritere(carte, "termine") !== null;
  const ok = carte && conditionsRemplies(plan, carte);
  const priorites = plan.conditions.filter(c => c.startsWith("p"));
  function basculer(c: ConditionAuto) {
    const conditions = plan.conditions.filter(k => k !== c);
    if (conditions.length !== plan.conditions.length) changer({ conditions });
    else {
      const unePriorite = plan.mode === "toutes" && c.startsWith("p");
      changer({ conditions: [...conditions.filter(k => !unePriorite || !k.startsWith("p")), c] });
    }
  }
  return <div className="ra-editeur">
    {sources.length > SEUIL_RECHERCHE ? <ChoisirCarte nom="Carte source" valeur={plan.source_id} vide="Choisir une carte"
      icone={<FileText size={17}/>} cartes={sources} etiquettes={titres} changer={choisir} reglees={configurees}
      desactive={occupe}/> : <label className="cx-champ">
      <span>Carte source</span>
      <span className="cx-valeur"><FileText size={17}/>
        <select disabled={occupe} value={plan.source_id} aria-label="Carte source" onChange={e => choisir(e.target.value)}>
          {!carte && <option value={plan.source_id}>Carte indisponible</option>}
          {[true, false].map(avec => {
            const groupe = sources.filter(o => configurees.has(o.id) === avec);
            return groupe.length > 0 && <optgroup key={String(avec)} label={avec ? "Avec automatisation" : "Autres cartes"}>
              {groupe.map(o => <option key={o.id} value={o.id}>{titres.get(o.id)}</option>)}
            </optgroup>;
          })}
        </select>
        <ChevronDown size={15}/>
      </span>
    </label>}
    <fieldset disabled={lecture || occupe}>
      <label className="cx-champ"><span>Objectif</span>
        <input type="text" value={plan.nom} maxLength={160} placeholder="Quel résultat souhaites-tu obtenir ?"
          onChange={e => changer({ nom: e.target.value })}/>
      </label>
      <label className="cx-champ"><span>Déclencheur</span>
        <span className="cx-valeur"><Zap size={17}/>
          <select value={plan.declencheur} aria-label="Déclencheur"
            onChange={e => changer({ declencheur: e.target.value as PlanAuto["declencheur"] })}>
            <option value="manuel">À la demande</option>
            <option value="priorite">Au changement de priorité</option>
            {suivi && <option value="termine">Quand le travail se termine</option>}
          </select>
          <ChevronDown size={15}/>
        </span>
      </label>
      <div className="ra-conditions">
        <div className="ra-sous-titre"><strong>Conditions</strong>
          <div className="ra-segments" role="group" aria-label="Combiner les conditions">
            <button type="button" disabled={priorites.length > 1} title={priorites.length > 1 ? "Garde une seule priorité pour exiger toutes les conditions" : "Toutes les conditions"}
              aria-pressed={plan.mode === "toutes"} onClick={() => changer({ mode: "toutes" })}>Toutes</button>
            <button type="button" aria-pressed={plan.mode === "une"} onClick={() => changer({ mode: "une" })}>Au moins une</button>
          </div>
        </div>
        <div className="ra-pastilles">
          {(Object.keys(CRITERES) as ConditionAuto[]).filter(c => suivi || c !== "termine").map(c => {
            const choisie = plan.conditions.includes(c);
            return <button type="button" key={c} aria-pressed={choisie} onClick={() => basculer(c)}>
              {choisie && <Check size={13}/>}{CRITERES[c]}</button>;
          })}
        </div>
        <div className="ra-bilan" role="status" data-ok={!!ok}>
          {ok ? <CircleCheck size={16}/> : <CircleMinus size={16}/>}
          {!carte ? "Carte indisponible" : !plan.conditions.length ? "Aucune condition requise" :
            ok ? "Conditions réunies" : "Manque : " + plan.conditions.filter(c => !satisfait(carte, c)).map(c => CRITERES[c]).join(", ")}
        </div>
      </div>
    </fieldset>
  </div>;
}
