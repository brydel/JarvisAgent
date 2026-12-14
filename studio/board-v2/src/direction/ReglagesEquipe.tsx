import { ChevronDown } from "lucide-react";
import type { PlanOrchestre } from "../automatisations/strategie";
import type { Priorite } from "./decisions";
import type { Reglages } from "./equipe";

export function ReglagesEquipe({ plan, reglages, regler }: {
  plan: PlanOrchestre; reglages: Reglages; regler(v: Partial<Reglages>): void;
}) {
  const n = plan.roles.length;
  return <section className="rd-reglages" aria-label="Réglages de l’équipe">
    <label>Motifs du Laboratoire
      <select aria-label="Motifs du Laboratoire" value={reglages.priorite}
        onChange={e => regler({ priorite: e.target.value as Priorite })}>
        <option value="qualite">Qualité des réponses</option>
        <option value="delai">Rapidité</option>
        <option value="cout">Coût API</option>
      </select>
    </label>
    <label>Budget d’essais
      <select aria-label="Budget d’essais" value={reglages.budget ?? plan.orchestre.budget}
        onChange={e => regler({ budget: Number(e.target.value) })}>
        {Array.from({ length: n * 2 + 1 }, (_, i) => <option key={i} value={n + i}>
          {n + i} · {i === 0 ? "Sans reprise" : i + (i > 1 ? " reprises" : " reprise")}
        </option>)}
      </select>
    </label>
    <label>Rôles simultanés
      <select aria-label="Rôles simultanés" value={reglages.parallele ?? plan.orchestre.parallele}
        onChange={e => regler({ parallele: Number(e.target.value) })}>
        {[1, 2, 3, 4].map(v => <option key={v} value={v}>{v === 1 ? "Un à la fois" : "Jusqu’à " + v}</option>)}
      </select>
    </label>
    <label className="rd-case"><input type="checkbox" checked={reglages.missions}
      onChange={e => regler({ missions: e.target.checked })}/>Tenir compte des missions du projet</label>
    <details><summary>Comment les choix sont-ils faits ?<ChevronDown size={14}/></summary>
      <p>Le registre lit ton objectif et les consignes des rôles. Dès trois résultats réels par spécialité,
        les missions acceptées, les échecs et les reprises peuvent départager des choix proches.</p>
      <p>Le Laboratoire retient le dernier avis par carte et par paire sur des objectifs similaires, à rôle et
        fournisseur constants. Les simulations, les textes collés et les avis incertains sont exclus.
        La qualité regroupe fiabilité, pertinence et respect des consignes.</p>
      <p>Il faut au moins cinq choix tranchés, une majorité de toutes les cartes comparées et une borne basse
        de Wilson à 95 % supérieure à 50 %. Une négation, une demande explicite, une version de l’Atelier
        ou des résultats contradictoires empêchent un remplacement automatique.</p>
      <p>Les votes décrivent une préférence passée pour un fournisseur donné. Le prochain résultat peut
        varier, surtout si l’orchestre emploie un autre fournisseur.</p>
      <p>Le coût et la rapidité filtrent les motifs de décision. Le budget limite les tentatives,
        sans fixer un montant en dollars ni changer le fournisseur.</p>
    </details>
  </section>;
}
