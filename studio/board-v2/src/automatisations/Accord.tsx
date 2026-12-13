import { useState } from "react";
import { Check, Pause } from "lucide-react";
import type { DemandeAuto, ExecutionAuto } from "./types";

/** Remonté à chaque version, pour qu’un accord n’autorise jamais un autre plan. */
export function Accord({ execution, envoyer, occupe, pause }: {
  execution: ExecutionAuto; envoyer(d: DemandeAuto): void; occupe: boolean; pause: boolean;
}) {
  const [confirmation, confirmer] = useState(false);
  const { id, version, etape, plan, orchestration: etat } = execution;
  if (!etat || !plan.orchestre) return null;
  if (etat.continu) return <button type="button" disabled={occupe} className="cx-sauver"
    onClick={() => envoyer({ action: "suspendre_suite", id, version })}><Pause size={15}/>Suspendre la suite</button>;
  const parcours = plan.orchestre.autonomie === "parcours" && etape === 0 && etat.vagues.length > 1;
  const interdit = occupe || pause || !!execution.motif || !etat.vagues[etape]?.length ||
    etat.vagues[etape]!.some(r => !etat.documents[r]);
  const approuver = (continu: boolean) => envoyer({ action: "approuver_vague", id, version, continu });
  return parcours && confirmation ? <div className="ro-confirmation">
    <p>{etat.vagues.length} vagues · {plan.orchestre.budget} essais maximum. Les livrables suivants seront transmis sans nouvelle validation de ta part.</p>
    <button disabled={occupe} onClick={() => confirmer(false)}>Retour</button>
    <button disabled={interdit} onClick={() => approuver(false)}>Cette vague seulement</button>
    <button disabled={interdit} className="cx-sauver" onClick={() => approuver(true)}>Confirmer le parcours</button>
  </div> : <>
    <button disabled={occupe || pause} onClick={() => envoyer({ action: "refuser", id, version })}>Refuser</button>
    <button disabled={interdit} className="cx-sauver" onClick={() => parcours ? confirmer(true) : approuver(false)}>
      <Check size={16}/>{parcours ? "Autoriser le parcours" : "Approuver la vague"}</button>
  </>;
}
