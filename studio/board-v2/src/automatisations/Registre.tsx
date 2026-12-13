import { useEffect, useId, useState } from "react";
import { ArrowRight, BrainCircuit, Calculator, ChartNoAxesColumn, Check, ChevronDown, ChevronRight,
  FileText, GitCompare, ListOrdered, MessagesSquare, SearchCheck, ShieldCheck, Sparkles, Target, TextSearch } from "lucide-react";
import type { Source } from "../api";
import { COMPETENCES } from "./competences";
import { calculer } from "./ordonnancement";
import { ROLES } from "./Parcours";
import { planifier, type Proposition } from "./planification";
import { attribuer, choixInitiaux, SEUIL, specialiser, type Attribution } from "./registre";
import type { PlanOrchestre } from "./strategie";
import type { Competence, EtatRegistre, RoleAuto } from "./types";

type Props = {
  source: Source; plan: PlanOrchestre; version: number; titre: string; initial?: RoleAuto; blocage: string;
  suspendu: boolean; modifier(v: boolean): void; retour(): void; appliquer(p: PlanOrchestre, enrichir: boolean): void;
};
const ICONES = {
  recouper: SearchCheck, comparer: GitCompare, synthetiser: FileText, auditer: ShieldCheck,
  chiffrer: Calculator, prioriser: ListOrdered, vulgariser: MessagesSquare, coherence: TextSearch,
};

function Insigne({ competence }: { competence: Competence }) {
  const id = useId(), Icone = ICONES[competence];
  return <div className="rg-insigne" aria-hidden>
    <svg viewBox="-64 -64 128 128" fill="none">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
        <stop stopColor="var(--rl-petale)" stopOpacity=".36"/>
        <stop offset="1" stopColor="var(--rl-glace)" stopOpacity=".04"/>
      </linearGradient></defs>
      {Array.from({ length: 12 }, (_, i) =>
        <path key={i} d="M-8 -11 Q-35 -42 0 -58 Q24 -36 7 -13 Q2 -5 -8 -11Z" transform={"rotate(" + i * 30 + ")"}
          stroke="currentColor" strokeOpacity=".6" strokeWidth=".8" fill={"url(#" + id + ")"}/>)}
    </svg><span><Icone size={23}/></span>
  </div>;
}

function Resultats({ attribution: { role, choix }, etat, apprendre, regler }: {
  attribution: Attribution; etat: EtatRegistre; apprendre: boolean; regler(v: boolean): void;
}) {
  const { acceptes = 0, echecs = 0, reprises = 0, simulations = 0 } = choix.mesure ?? {};
  const reel = acceptes + echecs;
  return <details className="rg-resultats">
    <summary><ChartNoAxesColumn size={16}/>Résultats du projet<ChevronDown size={14}/></summary>
    <div>
      <strong>{ROLES[role].nom} · {COMPETENCES[choix.competence].nom}</strong>
      <p>{reel ? acceptes + " rapport" + (acceptes > 1 ? "s acceptés" : " accepté") + " · " + echecs + " échec" +
        (echecs > 1 ? "s" : "") + " · " + reprises + " reprise" + (reprises > 1 ? "s" : "") : "Aucun résultat réel."}
        {" · "}{simulations} simulation{simulations > 1 ? "s" : ""}</p>
      <label><input type="checkbox" checked={apprendre} onChange={e => regler(e.target.checked)}/>
        Tenir compte des résultats réels</label>
      <p>À partir de {SEUIL} résultats pour un même rôle et une même compétence, les rapports acceptés, les échecs et
        les reprises peuvent départager les suggestions. Les simulations sont exclues.
        {etat.incomplet && " Seules les " + etat.limite + " dernières exécutions sont prises en compte."}</p>
    </div>
  </details>;
}

function Fiche({ attribution, choisir }: { attribution: Attribution; choisir(c: Competence): void }) {
  const { choix, role, active, imposee, classement } = attribution;
  const recommandee = classement[0]!.competence;
  const fiche = COMPETENCES[choix.competence];
  return <section className="rg-inspecteur" aria-label={"Compétences pour " + ROLES[role].nom}>
    <div className="rg-fiche" aria-live="polite">
      <Insigne key={choix.competence} competence={choix.competence}/>
      <div>
        <small>{!active ? "Suggestion" : imposee ? "Ton choix" : "Recommandée"} · {ROLES[role].nom}</small>
        <h3>{fiche.nom}</h3><p>{fiche.consigne}</p>
        <div className="rg-motifs">{choix.indices.length ? <>{choix.indices.length > 1 ? "Mots repérés" : "Mot repéré"}
          {choix.indices.slice(0, 3).map(mot => <span key={mot}>{mot}</span>)}</> :
          fiche.role === role ? ROLES[role].texte : "Compétence transversale"}
          {!!choix.ajustement && <span>Historique pris en compte</span>}
        </div>
      </div>
    </div>
    <div className="rg-legende"><strong>Compétences disponibles</strong>
      <small><Sparkles size={13}/>Recommandée</small></div>
    <div className="rg-grille">
      {classement.map(({ competence: c }) => {
        const Icone = ICONES[c], selection = active && choix.competence === c;
        return <button type="button" key={c} aria-label={COMPETENCES[c].nom} aria-pressed={selection} onClick={() => choisir(c)}>
          <Icone size={17}/>{COMPETENCES[c].nom}
          <span>{c === recommandee && <Sparkles size={13} aria-label="Recommandée"/>}{selection && <Check size={16}/>}</span>
        </button>;
      })}
    </div>
  </section>;
}

export function Registre({ source, plan, version, titre, initial, blocage, suspendu, modifier, retour, appliquer }: Props) {
  const [origine] = useState({ plan, version });
  const [etat, recevoir] = useState<EtatRegistre>();
  const [revision, relire] = useState(0);
  const [panne, signaler] = useState("");
  const [objectif, saisir] = useState(plan.nom);
  const [proposition, remplacer] = useState<Proposition>();
  const [erreur, avertir] = useState("");
  const [role, ouvrir] = useState(initial ?? plan.roles[0]!);
  const [choix, affecter] = useState(() => choixInitiaux(plan));
  const [apprendre, regler] = useState(true);
  const courant = proposition?.plan ?? origine.plan;
  const modifie = objectif !== courant.nom;
  const equipe = etat ? attribuer(courant, etat, choix, apprendre) : [];
  const attribution = equipe.find(a => a.role === role);
  const vagues = calculer(courant.roles, courant.orchestre).vagues;
  const obstacle = blocage || (origine.version !== version ? "Le plan a changé. Rouvre le registre." : "");
  const indisponible = etat && Object.values(choix).some(c => c && !etat.competences.includes(c));
  const interdit = !!obstacle || !attribution || modifie || !!erreur || indisponible || !objectif.trim();
  useEffect(() => {
    const controle = new AbortController();
    source.registreCompetences(controle.signal).then(r => {
      if (controle.signal.aborted) return;
      if (r.competences.length) recevoir(r);
      else signaler("Aucune compétence disponible dans ce projet.");
    }).catch(e => {
      if (!controle.signal.aborted) signaler(e instanceof Error ? e.message : "Lecture du registre impossible.");
    });
    return () => controle.abort();
  }, [source, revision]);

  function proposer() {
    if (!etat || obstacle) return;
    const resultat = planifier(origine.plan, objectif);
    if ("erreur" in resultat) { avertir(resultat.erreur); return; }
    avertir(""); saisir(resultat.plan.nom); remplacer(resultat);
    ouvrir(resultat.plan.roles[0]!); affecter({}); modifier(true);
  }

  return <>
    <div className="rg-registre" inert={suspendu}>
      <form className="rg-demande" onSubmit={e => { e.preventDefault(); proposer(); }}>
        <label><Target size={18}/><textarea rows={1} aria-label="Objectif du registre" value={objectif}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault(); e.currentTarget.form?.requestSubmit();
            }
          }}
          maxLength={160} disabled={!!obstacle} placeholder="Ex. Chiffrer le budget puis rédiger une synthèse"
          onChange={e => { saisir(e.target.value); avertir(""); modifier(true); }}/></label>
        <button disabled={!!obstacle || !etat || !objectif.trim()}><Sparkles size={16}/>Proposer une équipe</button>
      </form>
      {(obstacle || erreur) && <p role="alert" className="rg-note">{obstacle || erreur}</p>}
      {indisponible && <p role="alert" className="rg-note">Une compétence n’est plus disponible. Choisis une autre spécialité.</p>}
      {modifie && !erreur && <p role="status" className="rg-note">Propose une équipe pour appliquer ce nouvel objectif.</p>}
      {proposition?.avertissements.map(t => <p key={t} className="rg-note">{t}</p>)}
      {Object.keys(origine.plan.orchestre.memoire ?? {}).length > 0 &&
        <p className="rg-note">{proposition ? "Nouvelle équipe sans passage partagé." :
          "Une nouvelle proposition remplace les réglages et retire les passages du brouillon."}</p>}
      {!etat && !panne && <p className="ra-vide" role="status">Lecture du registre…</p>}
      {panne && <p className="cx-erreur" role="alert">{panne}
        <button type="button" onClick={() => { signaler(""); relire(n => n + 1); }}>Réessayer</button></p>}
      {etat && attribution && <div className="rg-corps">
        <div className="rg-selection">
          <div className="rg-legende"><strong>Équipe</strong><small>{vagues.length} vague{vagues.length > 1 ? "s" : ""}</small></div>
          <div className="rg-roles">
            {equipe.map(({ role: r, choix: c, active }) => {
              const Icone = ROLES[r].icone;
              return <button key={r} type="button" aria-label={ROLES[r].nom} aria-pressed={r === role} onClick={() => ouvrir(r)}>
                <i><Icone size={19}/></i><span><strong>{ROLES[r].nom}</strong>
                  <small>{active ? COMPETENCES[c.competence].nom : "Sans compétence"}</small></span>
                <ChevronRight size={16}/>
              </button>;
            })}
          </div>
          <Resultats attribution={attribution} etat={etat} apprendre={apprendre}
            regler={v => { regler(v); modifier(true); }}/>
        </div>
        <Fiche attribution={attribution} choisir={c => { affecter({ ...choix, [role]: c }); modifier(true); }}/>
      </div>}
    </div>
    {!suspendu && <footer className="cx-pied rg-pied">
      <button type="button" onClick={retour}>Annuler</button>
      <span title={titre}>Brouillon · {titre}</span>
      <button type="button" disabled={interdit} onClick={() => appliquer(specialiser(courant, equipe), true)}>
        <BrainCircuit size={16}/>Choisir les sources</button>
      <button type="button" disabled={interdit} className="cx-sauver" onClick={() => appliquer(specialiser(courant, equipe), false)}>
        Utiliser cette équipe<ArrowRight size={16}/></button>
    </footer>}
  </>;
}
