import { Check, ChevronDown, FlaskConical, RotateCcw } from "lucide-react";
import { useId } from "react";
import { courantes, reference as versionDe, retrouver } from "../automatisations/atelier-moteur";
import { COMPETENCES } from "../automatisations/competences";
import { ROLES } from "../automatisations/Parcours";
import type { VersionAtelier } from "../automatisations/types";
import { dateCourte, FOURNISSEURS } from "../laboratoire/affichage";
import { MOTIFS } from "../laboratoire/types";
import { cle, type Profil, type Vote } from "./decisions";
import type { PropositionRole } from "./equipe";

export function nom(p: Profil | null, versions: VersionAtelier[]) {
  if (!p) return "Sans spécialité";
  const version = retrouver(versions, p.atelier);
  return version ? version.nom + " · v" + version.version : COMPETENCES[p.competence].nom;
}

type Duel = PropositionRole["essais"][number];
const RAISONS = {
  peu: "Il faut au moins cinq choix tranchés pour départager ces compétences.",
  incertain: "Les votes ne suffisent pas à modifier la suggestion. La majorité reste incertaine.",
  divergence: "Les fournisseurs donnent des résultats divergents. La suggestion reste inchangée.",
  concurrence: "Plusieurs spécialités dépassent la référence. Il manque un duel pour les départager.",
  confirmation: "Les décisions confirment la spécialité proposée par le registre.",
  version: "Cette version se distingue. À toi de confirmer sa consigne avant de la reprendre.",
  objectif: "Les mots de ta mission restent prioritaires sur les votes.",
  preference: "Les décisions penchent en faveur de cette compétence.",
};

function Rosace({ duel, profil, cote }: { duel: Duel; profil: string; cote: "alternative" | "reference" }) {
  const id = useId();
  const n = duel.votes.length;
  return <div className="rd-rosace" role="img" aria-label={"« " + profil + " » retenue " + duel.total[cote] +
    " fois sur " + n + (n > 1 ? " cartes" : " carte")}>
    <svg viewBox="-64 -64 128 128" fill="none" aria-hidden>
      <defs><linearGradient id={id} x1="0" y1="1" x2=".8" y2="0">
        <stop stopColor="var(--rl-glace)" stopOpacity=".04"/>
        <stop offset="1" stopColor="var(--rl-glace)" stopOpacity=".45"/>
      </linearGradient></defs>
      <circle r="38" stroke="var(--rl-filet)"/>
      {duel.votes.map(({ choix }, i) => {
        const rayon = Math.min(16, 145 / n);
        const couleur = choix === cote ? "premier" : choix === "reference" || choix === "alternative" ? "second" : choix;
        return <g key={i} transform={"rotate(" + i * 360 / n + ")"} data-vote={couleur}>
          <path d={`M0 -34 Q${-rayon} -42 0 -61 Q${rayon} -48 0 -34Z`}
            stroke="currentColor" strokeWidth="1.2" fill={choix === cote ? "url(#" + id + ")" : "currentColor"}
            fillOpacity={choix === cote ? 1 : .2}/>
        </g>;
      })}
    </svg>
    <span aria-hidden>{duel.total[cote]}<small>/{n}</small></span>
  </div>;
}

function Preuves({ duel, reference, versions }: { duel: Duel; reference: string; versions: VersionAtelier[] }) {
  const { votes, total, plage, fournisseur } = duel;
  const alternative = nom(duel.alternative, versions);
  const option: Record<Vote["choix"], string> = { alternative, reference, egalite: "Égalité", aucun: "Aucune" };
  return <details className="rd-preuves">
    <summary>{fournisseur === "exemple" ? "Comprendre l’exemple" : "Voir les décisions · " + FOURNISSEURS[fournisseur]}
      <ChevronDown size={15}/></summary>
    <p>{alternative} · {total.alternative} — {reference} · {total.reference}</p>
    <p>Égalités · {total.egalite} — Doubles refus · {total.aucun}</p>
    {plage && <p>Sur {plage.n} choix tranchés, la part de « {alternative} » est de {plage.part} %.
      Intervalle de Wilson à 95 % entre {plage.bas} et {plage.haut} %, en supposant les cartes indépendantes.</p>}
    {fournisseur === "exemple" ? <p>Ces votes fictifs illustrent le calcul. Ils restent en dehors de l’historique.</p> :
      <ol>{votes.map((v, i) => <li key={i}><span>{option[v.choix]}</span>
        <small>{MOTIFS[v.motif]} · {dateCourte(v.date!)}</small></li>)}</ol>}
  </details>;
}

type Props = {
  poste: PropositionRole;
  versions: VersionAtelier[];
  laboratoire: boolean;
  lectureSeule: boolean;
  essai?: { autre: Profil; ouvrir(): void };
  choisir(v?: Profil): void;
};

function Specialites({ poste, versions, choisir, lectureSeule }: Props) {
  const { initial, attribution, role, manuel, retenu } = poste;
  const specialites = attribution.classement.map(({ competence }) => ({ competence }));
  const pertinents = [retenu, initial, ...poste.essais.map(e => e.alternative)];
  const actives = new Set(courantes(versions));
  for (const p of pertinents) {
    const v = retrouver(versions, p?.atelier);
    if (v) actives.add(v);
  }
  const ateliers = [...actives].filter(v => v.role === role && specialites.some(s => s.competence === v.competence))
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr") || b.version - a.version)
    .map(v => ({ competence: v.competence, atelier: versionDe(v) }));
  return <label className="rd-remplacer">Changer <ChevronDown size={14}/>
    <select aria-label={"Spécialité pour " + ROLES[role].nom} disabled={lectureSeule}
      value={manuel && retenu ? cle(retenu) : ""} onChange={e => {
        choisir([...specialites, ...ateliers].find(p => cle(p) === e.target.value));
      }}>
      <option value="">{poste.protege ? "Choix initial" : "Suggestion"} · {nom(initial, versions)}</option>
      <optgroup label="Registre">{specialites.map(p =>
        <option value={cle(p)} key={cle(p)}>{nom(p, versions)}</option>)}</optgroup>
      {!!ateliers.length && <optgroup label="Atelier">{ateliers.map(p =>
        <option value={cle(p)} key={cle(p)}>{nom(p, versions)}</option>)}</optgroup>}
    </select>
  </label>;
}

export function Justification(props: Props) {
  const { poste, versions, laboratoire, choisir, lectureSeule, essai } = props;
  const { retenu, essais, role, reference, attribution, influence, protege, manuel } = poste;
  const [duel] = essais;
  const variante = retrouver(versions, retenu?.atelier);
  const base = nom(reference, versions);
  const selection = retenu && cle(retenu);
  const autre = duel && nom(duel.alternative, versions);
  const confirme = duel && duel.total.reference > duel.total.alternative;
  const origine = manuel ? "Ton choix" : protege ? "Choix conservé" : influence ? "Laboratoire" : "Registre";
  const indices = attribution.choix.indices.slice(0, 3);
  const m = !retenu?.atelier && attribution.classement.find(c => c.competence === retenu?.competence)?.mesure;
  return <section className="rd-justification" aria-label={"Choix pour " + ROLES[role].nom}>
    <div className="rd-specialite">
      <div className="rd-origine"><small>{ROLES[role].nom} · {origine}</small><Specialites {...props}/></div>
      <h3>{nom(retenu, versions)}</h3>
      <p>{variante?.consigne ?? (retenu ? COMPETENCES[retenu.competence].consigne : ROLES[role].texte)}</p>
      {variante && <details><summary>Contraintes de la version <ChevronDown size={15}/></summary>
        <p>Base · {COMPETENCES[variante.competence].nom}</p>
        {variante.maximum > 0 && <p>Maximum · {variante.maximum} mots</p>}
        {variante.requis && <p>À inclure · {variante.requis}</p>}
        {variante.interdits && <p>À éviter · {variante.interdits}</p>}
      </details>}
    </div>
    {duel && autre ? <div className="rd-comparaison">
      <div className="rd-chiffres">
        <Rosace duel={duel} profil={confirme ? base : autre} cote={confirme ? "reference" : "alternative"}/>
        <div>
          <small><FlaskConical size={14}/>{duel.fournisseur === "exemple" ? "Votes fictifs" :
            "Décisions · " + FOURNISSEURS[duel.fournisseur]}</small>
          <strong>{confirme ? base : autre}</strong>
          <p>Face à « {confirme ? autre : base} »</p>
        </div>
      </div>
      <p>{influence ? "La préférence est assez nette pour modifier la suggestion du registre." :
        manuel || protege ? "Ton choix reste prioritaire." :
        !laboratoire ? "Les décisions sont affichées sans influencer le choix." : RAISONS[duel.raison]}</p>
      <Preuves duel={duel} reference={base} versions={versions}/>
      {essais.length > 1 && <details><summary>Autres comparaisons · {essais.length - 1}<ChevronDown size={15}/></summary>
        {essais.slice(1).map((d, i) => <Preuves key={i} duel={d} reference={base} versions={versions}/>)}
      </details>}
    </div> : <div className="rd-comparaison">
      <strong>Pourquoi ce choix ?</strong>
      <p>{manuel ? "Tu as choisi cette compétence pour ce rôle." : protege ? "Ce rôle conserve les réglages de ton parcours." :
        indices.length ? "Le registre reconnaît dans l’objectif « " + indices.join(" », « ") + " »." :
        ROLES[role].texte + ". Le registre privilégie la spécialité du rôle."}</p>
      <small>Aucun duel comparable pour cette spécialité et cette priorité.</small>
    </div>}
    {m && m.acceptes + m.echecs > 0 && <small className="rd-mesure">Missions du projet · {m.acceptes}
      {m.acceptes === 1 ? " rapport accepté" : " rapports acceptés"} sur {m.acceptes + m.echecs}
      {" · "}{m.reprises} reprise{m.reprises !== 1 && "s"}</small>}
    {!lectureSeule && <div className="rd-choisir">
      {manuel ? <button type="button" onClick={() => choisir()}><RotateCcw size={15}/>
        {protege ? "Rétablir le choix initial" : "Rétablir la suggestion"}</button> :
        <>{influence ? <button type="button" onClick={() => choisir(reference)}>Garder « {base} »</button> :
        duel && !confirme && cle(duel.alternative) !== selection && <button type="button" onClick={() => choisir(duel.alternative)}>
          <Check size={15}/>Choisir « {autre} »</button>}</>}
      {essai && <button type="button" className="rd-tester" onClick={essai.ouvrir}
        title={"Comparer avec « " + nom(essai.autre, versions) + " » au Laboratoire"}>
        <FlaskConical size={15}/>Préparer un essai</button>}
    </div>}
  </section>;
}
