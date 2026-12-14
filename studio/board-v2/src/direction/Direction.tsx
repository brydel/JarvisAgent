import { ArrowRight, ChevronRight, FlaskConical, LockKeyhole, SlidersHorizontal, Sparkles, Target } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Source } from "../api";
import type { Bibliotheque } from "../automatisations/bibliotheque";
import { ROLES } from "../automatisations/Parcours";
import type { Proposition } from "../automatisations/planification";
import { proposer as orchestrer, type PlanOrchestre } from "../automatisations/strategie";
import type { RoleAuto } from "../automatisations/types";
import type { ComparaisonEquipe } from "../laboratoire/types";
import { cle, type Profil } from "./decisions";
import { completer, composer, DEFAUT, disponible, duelPour, recomposer, type Choix, type Reglages } from "./equipe";
import { Justification, nom } from "./Justification";
import { ReglagesEquipe } from "./ReglagesEquipe";
import { controler, lire, type Lecture } from "./service";

interface Props {
  source: Source; plan: PlanOrchestre; version: number; titre: string; bibliotheque: Bibliotheque;
  identifiant?: string; depuis?: string; exemple: boolean; blocage: string; suspendu: boolean;
  tester?(essai: ComparaisonEquipe): void;
  modifier(v: boolean): void; retour(): void; appliquer(p: PlanOrchestre): void;
}

const message = (e: unknown) => e instanceof Error ? e.message : "Lecture du projet impossible.";

export function Direction(p: Props) {
  const { source, bibliotheque, depuis, suspendu } = p;
  const [{ plan: origine, version, id }] = useState({ plan: p.plan, version: p.version, id: p.identifiant });
  const [lecture, recevoir] = useState<Lecture>();
  const [revision, relire] = useState(0);
  const [erreurLecture, signalerLecture] = useState("");
  const [erreur, signaler] = useState("");
  const [attente, attendre] = useState(false);
  const [objectif, saisir] = useState(origine.nom);
  const [nouveau, proposer] = useState<Proposition>();
  const [extension, etendre] = useState<PlanOrchestre>();
  const [confirme, confirmer] = useState(false);
  const [reglages, regler] = useState(DEFAUT);
  const [avance, deplier] = useState(false);
  const [choix, fixer] = useState<Choix>({});
  const [role, voir] = useState<RoleAuto>();
  const plan = extension ?? nouveau?.plan ?? origine;
  const change = objectif !== plan.nom;
  const { versions, prete } = bibliotheque;
  const exemple = p.exemple && source.demo && !nouveau;
  const racine = useRef<HTMLElement>(null);
  const requete = useRef<AbortController | null>(null);
  const blocage = p.blocage || (p.version !== version || p.identifiant !== id ?
    "Le parcours a changé. Rouvre le conseiller." : "");

  useLayoutEffect(() => {
    const dialogue = racine.current?.closest("dialog");
    if (!suspendu) dialogue?.querySelector<HTMLElement>("#ra-titre")?.focus();
    return () => { requete.current?.abort(); requete.current = null; };
  }, [suspendu]);
  useEffect(() => {
    if (suspendu) return;
    const controle = new AbortController();
    recevoir(undefined); signalerLecture("");
    lire(source, origine.source_id, controle.signal, depuis).then(d => {
      if (!controle.signal.aborted) recevoir(d);
    }).catch(e => { if (!controle.signal.aborted) signalerLecture(message(e)); });
    return () => controle.abort();
  }, [source, origine, depuis, revision, suspendu]);
  useEffect(() => {
    if (suspendu) attendre(false);
  }, [suspendu]);
  const resultat = useMemo(() => {
    if (!lecture || !prete || !plan.nom || change) return;
    try { return composer({ ...lecture, plan, versions, reglages, choix, exemple }); }
    catch (e) { return { erreur: message(e) }; }
  }, [lecture, prete, plan, change, versions, reglages, choix, exemple]);
  const equipe = resultat && "postes" in resultat ? resultat : undefined;
  const decision = lecture?.decision;
  const poste = equipe?.postes.find(x => x.role === role) ?? equipe?.postes.find(x => x.role === decision?.role)
    ?? equipe?.postes.find(x => x.influence) ?? equipe?.postes.find(x => x.essais.length) ?? equipe?.postes[0];
  const essai = p.tester && poste && duelPour(plan, poste);
  const panne = erreurLecture || bibliotheque.erreur || erreur || (resultat && "erreur" in resultat ? resultat.erreur : "");
  const interdit = !!blocage || suspendu || attente;
  const retire = nouveau && !!Object.keys(origine.orchestre.memoire ?? {}).length;
  const augmente = !!(extension || nouveau) && !!origine.nom && plan.roles.length > origine.orchestre.budget;
  const validation = retire || augmente;
  const reprise = decision && lecture && prete && disponible(decision.profil, decision.role, { ...lecture, versions });
  const cible = decision && choix[decision.role];
  const influences = equipe?.postes.filter(x => x.influence).length ?? 0;
  const actualite = useRef(p);
  useLayoutEffect(() => { actualite.current = p; });
  useLayoutEffect(() => {
    if (panne && !suspendu && !attente) racine.current?.querySelector<HTMLElement>(".cx-erreur")?.focus();
  }, [panne, suspendu, attente]);

  function proposerObjectif() {
    if (interdit || !change) return;
    signaler("");
    const intention = recomposer(origine, objectif, reglages);
    if ("erreur" in intention) { signaler(intention.erreur); return; }
    saisir(intention.plan.nom);
    if (intention.plan.nom === plan.nom) return;
    proposer(intention.plan.nom === origine.nom ? undefined : intention); fixer({}); voir(undefined); etendre(undefined);
    confirmer(false);
    regler({ ...reglages, budget: undefined, parallele: undefined });
    p.modifier(true);
  }
  function reglerProjet(options: Partial<Reglages>) {
    voir(poste?.role); signaler(""); regler({ ...reglages, ...options });
    if (!blocage) p.modifier(true);
  }
  function choisir(r: RoleAuto, v?: Profil) {
    signaler(""); fixer({ ...choix, [r]: v }); voir(r); p.modifier(true);
  }
  function partirDeLEssai() {
    if (!decision || !reprise || interdit || plan.nom) return;
    const roles = [decision.role];
    proposer({ plan: { ...origine, roles, nom: decision.objectif, declencheur: "manuel", orchestre: orchestrer(roles) },
      motifs: {}, avertissements: [] });
    saisir(decision.objectif);
    choisir(decision.role, decision.profil);
  }
  function ajouterProfil() {
    if (!decision || !reprise || interdit || change || plan.roles.includes(decision.role)) return;
    const suivant = completer(plan, decision.role);
    if (reglages.budget && reglages.budget < suivant.roles.length) regler({ ...reglages, budget: suivant.roles.length });
    etendre(suivant); confirmer(false); choisir(decision.role, decision.profil);
  }
  function inspecter(r: RoleAuto) {
    voir(r);
    if (matchMedia("(max-width: 740px)").matches) requestAnimationFrame(() =>
      racine.current?.querySelector(".rd-justification")?.scrollIntoView({
        block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      }));
  }
  async function appliquer() {
    if (interdit || !lecture || !equipe || requete.current || change || (validation && !confirme)) return;
    const controle = new AbortController();
    requete.current = controle;
    attendre(true); signaler("");
    try {
      const selection = versions.filter(v => equipe.postes.some(({ retenu }) =>
        retenu?.atelier?.id === v.id && retenu.atelier.version === v.version));
      const actuel = await controler(source, plan.source_id, { id, version, depuis, versions: selection }, controle.signal);
      const courant = actualite.current;
      if (controle.signal.aborted || courant.suspendu || courant.blocage ||
          courant.version !== version || courant.identifiant !== id) return;
      const frais = composer({ ...actuel, plan, reglages, choix, exemple, versions });
      if (JSON.stringify(actuel.decision) !== JSON.stringify(decision) ||
          JSON.stringify(frais) !== JSON.stringify(equipe)) {
        recevoir(actuel);
        if (decision) choisir(decision.role);
        signaler("Les résultats ont changé. Vérifie la nouvelle proposition avant de l’appliquer.");
        return;
      }
      actualite.current.appliquer(frais.plan);
    } catch (e) {
      if (!controle.signal.aborted) signaler(message(e));
    } finally {
      if (requete.current === controle) { requete.current = null; attendre(false); }
    }
  }

  return <>
    <section ref={racine} className="rd-direction" inert={suspendu || attente}>
      <form className="rd-entree" onSubmit={e => { e.preventDefault(); proposerObjectif(); }}>
        <label><Target size={18}/>
          <input aria-label="Objectif de l’équipe" maxLength={160} type="text" disabled={!!blocage}
            value={objectif} placeholder="Quel résultat veux-tu obtenir ?"
            onChange={e => { saisir(e.target.value); signaler(""); p.modifier(true); }}/>
        </label>
        {change || !plan.nom ? <button className="rd-proposer" disabled={interdit || !objectif.trim()}>
          <Sparkles size={16}/>Proposer</button> :
          <button type="button" aria-expanded={avance} onClick={() => deplier(!avance)}>
            <SlidersHorizontal size={16}/>Réglages</button>}
      </form>
      {blocage && <p className="rd-note" role="alert"><LockKeyhole size={15}/>{blocage}</p>}
      {panne && <div className="cx-erreur" role="alert" tabIndex={-1}>{panne}
        {(erreurLecture || bibliotheque.erreur) && <button onClick={() => {
          signaler(""); if (!lecture) relire(r => r + 1); if (bibliotheque.erreur) bibliotheque.actualiser();
        }}>Réessayer</button>}
      </div>}
      {(!lecture || !prete) && !panne && <p className="ra-vide" role="status">Lecture des résultats du projet…</p>}
      {depuis && lecture && <div className="rd-reprise">
        {decision ? <>
          <span>{decision.simulation ? "Simulation" : "Choix du Laboratoire"} · {ROLES[decision.role].nom}
            {" · "}{nom(decision.profil, versions)}</span>
          {!prete ? null : !reprise ? <small>Ce profil est indisponible.</small> :
            !plan.nom ? <><p>{decision.objectif}</p>
              <button type="button" disabled={interdit} onClick={partirDeLEssai}>Reprendre l’objectif et le profil</button></> :
            !plan.roles.includes(decision.role) ? <button type="button" disabled={interdit || change}
              onClick={ajouterProfil}>Ajouter le rôle {ROLES[decision.role].nom}</button> :
            <button type="button" disabled={interdit || change || !!cible && cle(cible) === cle(decision.profil)}
              onClick={() => choisir(decision.role, decision.profil)}>Reprendre ce profil</button>}
        </> : <span>Le choix d’origine n’est plus disponible.</span>}
      </div>}
      {(change || !plan.nom) && <div className="rd-vide">
        <Sparkles size={26}/><h3>Partons de ta mission</h3>
        <p>Décris le travail attendu. Roseline associera chaque étape à une spécialité.</p>
        <button disabled={interdit} type="button" onClick={() => {
          saisir("Chiffrer le budget puis rédiger une synthèse et vérifier les risques"); signaler(""); p.modifier(true);
        }}>Essayer avec un budget</button>
        {plan.nom && <button type="button" onClick={() => { saisir(plan.nom); signaler(""); }}>Revenir à l’objectif</button>}
      </div>}
      {avance && !change && !!plan.nom && <ReglagesEquipe plan={plan} reglages={reglages} regler={reglerProjet}/>}
      {equipe && poste && lecture && <>
        <div className="rd-bandeau">
          <span role="status">{plan.roles.length} rôle{plan.roles.length > 1 && "s"} · {equipe.calcul.vagues.length} vague{equipe.calcul.vagues.length > 1 && "s"}
            {" · "}{equipe.plan.orchestre.budget} essai{equipe.plan.orchestre.budget > 1 && "s"} max.</span>
          <button type="button" role="switch" aria-label="Tenir compte du Laboratoire" aria-checked={reglages.laboratoire}
            onClick={() => reglerProjet({ laboratoire: !reglages.laboratoire })}><FlaskConical size={15}/>Laboratoire<i/></button>
        </div>
        <div className="rd-grille">
          <section className="rd-postes" aria-label="Composition par vague">
            {equipe.calcul.vagues.flatMap((v, i) => v.map(r => {
              const candidat = equipe.postes.find(x => x.role === r)!;
              const Icone = ROLES[r].icone;
              return <button key={r} type="button" aria-pressed={r === poste.role} data-role={r} onClick={() => inspecter(r)}>
                <i><Icone size={19}/></i>
                <span><strong>{ROLES[r].nom}</strong><small>{nom(candidat.retenu, versions)}</small></span>
                {candidat.manuel ? <small>Ton choix</small> : candidat.protege ? <LockKeyhole size={14} aria-label="Conservé"/> :
                  candidat.influence ? <FlaskConical size={15} aria-label="Laboratoire"/> : null}
                <small>Vague {i + 1}</small><ChevronRight size={15}/>
              </button>;
            }))}
          </section>
          <Justification key={poste.role} poste={poste} versions={versions} lectureSeule={!!blocage}
            essai={essai && p.tester ? { autre: essai.profils[1], ouvrir: () => {
              voir(poste.role); signaler(""); p.tester?.(essai);
            } } : undefined}
            laboratoire={reglages.laboratoire} choisir={v => choisir(poste.role, v)}/>
        </div>
        <p className="rd-note" role="status">
          {exemple && "Exemple fictif · "}{!reglages.laboratoire ? "Influence du Laboratoire désactivée." :
            influences ? influences + (influences === 1 ? " spécialité ajustée" : " spécialités ajustées") + " grâce aux décisions." :
            "Aucune spécialité modifiée par le Laboratoire."}
          {lecture.incomplet && " Historique partiel, 40 essais maximum."}
          {lecture.registre.incomplet && " Registre limité aux 100 dernières exécutions."}
        </p>
        {nouveau?.avertissements.map(t => <p key={t} className="rd-note">{t}</p>)}
        {extension && <p className="rd-note">Chaque rôle ajouté démarre sans passage ni dépendance.
          Vérifie ses liens dans l’orchestre. Le lancement est manuel avec accord par vague.</p>}
        {validation && <label className="rd-accord rd-case">
          <input type="checkbox" checked={confirme} onChange={e => confirmer(e.target.checked)}/>
          <span>Je confirme le nouveau parcours{retire && " sans les spécialités ni les passages partagés de l’ancien objectif"}
            {augmente && " avec un budget plus élevé"}.</span>
        </label>}
      </>}
    </section>
    {!suspendu && <footer className="cx-pied rd-pied">
      <button type="button" onClick={p.retour} disabled={attente}>Retour</button>
      <span title={p.titre}>Brouillon · {p.titre}</span>
      <button type="button" className="cx-sauver" disabled={interdit || !equipe || (validation && !confirme)} onClick={() => void appliquer()}>
        {attente ? "Vérification…" : "Appliquer au brouillon"}<ArrowRight size={15}/></button>
    </footer>}
  </>;
}
