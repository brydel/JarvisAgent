import { ChartNoAxesColumn, ChevronDown, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { competence, cout, duree, jetons, lettres, nombre } from "./affichage";
import { experience, historiquePaire, intervalle } from "./conseils";
import { LOCAL_ID } from "./simulation";
import { Methode, type Lecture } from "./Synthese";
import { COTES, type Cote, type Mesures as Releve, type Resume } from "./types";

const LIBELLES = { entree: "Entrée", sortie: "Sortie", cache_lu: "Cache lu", cache_ecrit: "Cache écrit" };
type Tarifs = Record<keyof typeof LIBELLES, string>;

export function estimation(m: Releve, tarifs: Tarifs) {
  if (m.entree === null || m.sortie === null) return null;
  const demande = (valeur: string) => /^\d{1,5}(?:[,.]\d{1,6})?$/.test(valeur) ? Number(valeur.replace(",", ".")) : NaN;
  const entree = demande(tarifs.entree);
  const sortie = demande(tarifs.sortie);
  const lu = m.cache_lu ?? 0, ecrit = m.cache_ecrit ?? 0;
  if (lu + ecrit > m.entree) return null;
  const n = (m.entree - lu - ecrit) * entree + m.sortie * sortie +
    lu * demande(tarifs.cache_lu || tarifs.entree) + ecrit * demande(tarifs.cache_ecrit || tarifs.entree);
  return Number.isFinite(n) && Number.isSafeInteger(Math.round(n)) ? Math.round(n) : null;
}

function Calculateur({ mesure, i }: { mesure: Releve; i: Cote }) {
  const [tarifs, modifier] = useState<Tarifs>({ entree: "", sortie: "", cache_lu: "", cache_ecrit: "" });
  const total = estimation(mesure, tarifs);
  return <div className="rlab-calcul">
    <strong>Réponse {lettres[i]} <output>{total === null ? "—" : "≈ " + cout(total)}</output></strong>
    {jetons(mesure) === null ? <p>Jetons non communiqués.</p> :
      (Object.keys(LIBELLES) as (keyof Tarifs)[]).filter(k => !k.startsWith("cache") || mesure[k]).map(k =>
        <label key={k}>{LIBELLES[k]}<input inputMode="decimal" maxLength={12} aria-label={LIBELLES[k] + " " + lettres[i]}
          placeholder={k.startsWith("cache") ? "Prix d’entrée" : "$ US / million"} value={tarifs[k]}
          onChange={e => modifier({ ...tarifs, [k]: e.target.value })}/></label>)}
  </div>;
}

type Props = Lecture & { essais: Resume[]; inspecter(cote: Cote, indice?: number): void };

export function Mesures({ essai, ordre, diagnostics, essais, versions, inspecter }: Props) {
  const bilan = historiquePaire(essais, essai.plan.variantes);
  const plage = intervalle(bilan.a, bilan.b);
  const partiel = (i: Cote) => diagnostics[i].limite || !diagnostics[i].constats.length;
  const lignes = [
    ["Sujets traités", (i: Cote) => partiel(i) ? "—" : diagnostics[i].traites + " / " + diagnostics[i].criteres.length],
    ["Phrases concordantes", (i: Cote) => partiel(i) ? "—" : diagnostics[i].concordants + " / " + diagnostics[i].constats.length],
    ["Durée cumulée", (_: Cote, m: Releve) => duree(m.duree_ms)],
    ["Jetons d’entrée", (_: Cote, m: Releve) => nombre(m.entree)],
    ["Dont cache lu", (_: Cote, m: Releve) => nombre(m.cache_lu)],
    ["Dont cache écrit", (_: Cote, m: Releve) => nombre(m.cache_ecrit)],
    ["Jetons de sortie", (_: Cote, m: Releve) => nombre(m.sortie)],
    ["Total des jetons", (_: Cote, m: Releve) => nombre(jetons(m))],
    ["Équivalent API (USD)", (_: Cote, m: Releve) => cout(m.micro_usd)],
  ] as const;
  return <>
    <div className="rlab-grille">
      <table className="rlab-table"><thead><tr><th scope="col">Comparaison</th><th scope="col">A</th><th scope="col">B</th></tr></thead>
        <tbody>{lignes.map(([titre, valeur]) => <tr key={titre}><th scope="row">{titre}</th>
          {ordre.map(i => <td key={i}>{valeur(i, essai.rapports[i].mesures)}</td>)}</tr>)}</tbody>
      </table>
      <div className="rlab-detail">
        <strong><ChartNoAxesColumn size={16}/> Conditions de l’essai</strong>
        <p>{essai.mission_id === LOCAL_ID ? "Deux textes fournis localement. Leur provenance ne peut être vérifiée." :
          experience(essai.plan.variantes)}</p>
        {essai.rapports.some(r => r.factice) ? <p>Ces réponses sont exclues des préférences du projet.</p> :
          <><h4>Décisions sur cette paire</h4><p>{bilan.nombre ?
            "A retenue " + bilan.a + " fois, B retenue " + bilan.b + " fois. " + bilan.egalite +
            (bilan.egalite > 1 ? " égalités et " : " égalité et ") + bilan.aucun + " refus des deux réponses."
            : "Aucune décision enregistrée dans les 40 essais récents."}</p>
          <small>Dernier avis par carte parmi les 40 essais récents, mêmes profils et mêmes versions. Les simulations sont exclues.</small>
          {plage && <details className="rlab-deplier"><summary>Incertitude des préférences</summary>
            <p>A a été retenue dans {plage.part} % des {plage.n} choix tranchés. Intervalle de Wilson à 95 % entre {plage.bas} et {plage.haut} %.</p>
            <p>Les égalités et doubles refus sont exclus de ce calcul. Il suppose des cartes indépendantes. La sélection des cas ou le changement de modèle peut biaiser ce résultat.</p>
          </details>}</>}
        <p>La durée part de la prise en charge et exclut l’attente en file. Le coût API est un équivalent en dollars US. Un tiret indique une donnée non communiquée.</p>
      </div>
    </div>
    <details className="rlab-deplier">
      <summary>Comparer critère par critère</summary>
      <table className="rlab-table rlab-criteres"><thead><tr><th scope="col">Critère</th><th scope="col">A</th><th scope="col">B</th></tr></thead>
        <tbody>{essai.plan.attendus.map((texte, j) => <tr key={texte}><th scope="row">{texte}</th>
          {COTES.map(i => {
            const c = diagnostics[ordre[i]].criteres[j]!;
            const libelle = partiel(ordre[i]) ? "Partiel" : c.etaye ? "Étayé" : c.traite ? "À vérifier" : "Non repéré";
            return <td key={i}>{c.indice === undefined ? libelle :
              <button aria-label={lettres[i] + " · " + texte + " · " + libelle}
                onClick={() => inspecter(i, c.indice)}>{libelle}</button>}</td>;
          })}</tr>)}</tbody>
      </table>
      <small>Choisis un résultat souligné pour relire la phrase et son passage de référence.</small>
    </details>
    {essai.plan.variantes.some(v => v.atelier) && <details className="rlab-deplier">
      <summary>Contraintes des compétences</summary>
      <div className="rlab-grille">
        {COTES.map(i => {
          const v = essai.plan.variantes[ordre[i]], c = diagnostics[ordre[i]].contraintes;
          return <div key={i} className="rlab-config" data-cote={i}>
            <strong><i>{lettres[i]}</i>{competence(v, versions)}</strong>
            {c ? <>
              <p>{c.valide ? "Contraintes respectées" : "À revoir"} · {c.nombre} mots</p>
              {!!c.manquants.length && <p>Termes manquants · {c.manquants.join(", ")}</p>}
              {!!c.presents.length && <p>Termes interdits · {c.presents.join(", ")}</p>}
              {c.tropLong && <p>Limite de mots dépassée.</p>}
            </> : <p>{v.atelier ? "Version indisponible." : "Aucune contrainte personnalisée."}</p>}
          </div>;
        })}
      </div>
    </details>}
    <details className="rlab-deplier"><summary><SlidersHorizontal size={15}/>Estimer avec mes tarifs<ChevronDown size={15}/></summary>
      <p>Entre tes prix en dollars US par million de jetons. Le prix d’entrée s’applique au cache sans tarif propre. Cette estimation reste locale et ne modifie aucune mesure.</p>
      <div className="rlab-paire at-champs">
        {COTES.map(i => <Calculateur key={i} i={i} mesure={essai.rapports[ordre[i]].mesures}/>)}
      </div>
    </details>
    <Methode/>
  </>;
}
