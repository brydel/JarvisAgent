import { Check, ChevronRight, FlaskConical, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { dateCourte, statut } from "./affichage";
import { CHOIX, type Historique as Etat } from "./types";

export function Historique({ etat, ouvrir, actualiser, nouveau, retour, suspendu }: {
  etat: Etat; ouvrir(id: string): void; actualiser(): void; nouveau(): void; retour?: () => void; suspendu: boolean;
}) {
  const [q, chercher] = useState("");
  const essais = etat.essais.filter(e => e.objectif.toLowerCase().includes(q.trim().toLowerCase()));
  return <>
    <section className="rlab-corps">
      <div className="rlab-ligne"><h3>Historique des essais</h3>
        <button type="button" onClick={actualiser}><RefreshCw size={15}/>Actualiser</button>
      </div>
      {!!etat.essais.length && <div className="at-champs">
        <input type="search" aria-label="Rechercher un essai" value={q} onChange={e => chercher(e.target.value)} placeholder="Rechercher un objectif"/>
      </div>}
      <div className="rlab-liste rlab-historique">
        {essais.map(e => <button type="button" key={e.mission_id} onClick={() => ouvrir(e.mission_id)}>
          {e.verdict ? <Check/> : <FlaskConical/>}
          <span>{e.objectif}<small>{dateCourte(e.cree)} · {statut(e.statut)}{e.simulation && " · Simulation"}</small></span>
          {e.verdict && <b>{CHOIX[e.verdict.choix]}</b>}<ChevronRight/>
        </button>)}
      </div>
      {!essais.length && <p>{q ? "Aucun essai ne correspond à ta recherche." :
        "Crée un essai sur une carte pour retrouver ici ses résultats et tes décisions."}</p>}
      {etat.incomplet && <p>Historique partiel · jusqu’aux 40 essais les plus récents.</p>}
    </section>
    {!suspendu && <footer className="cx-pied rlab-pied">
      {retour && <button type="button" onClick={retour}>Retour</button>}
      <button type="button" className="cx-sauver" onClick={nouveau}><Plus size={16}/>Nouvel essai</button>
    </footer>}
  </>;
}
