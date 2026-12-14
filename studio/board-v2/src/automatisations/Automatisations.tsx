import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, BrainCircuit, Check, FlaskConical, History, LibraryBig, PencilRuler, Play, RefreshCw, Sparkles, UsersRound, Workflow, X } from "lucide-react";
import { ErreurApi, type Source } from "../api";
import { operation } from "../conversations/texte";
import { LIBELLE_TYPE } from "../lib/format";
import { sourceEligible } from "../relations/aiguillage";
import type { ObjetBoard } from "../types";
import { Parcours } from "./Parcours";
import { Accord } from "./Accord";
import { Orchestre } from "./Orchestre";
import { MemoireContextuelle } from "./Memoire";
import { Registre } from "./Registre";
import { Direction } from "../direction/Direction";
import { Atelier } from "./Atelier";
import { Laboratoire } from "../laboratoire/Laboratoire";
import type { Amelioration, ComparaisonEquipe } from "../laboratoire/types";
import type { VersionAtelier } from "./types";
import { appliquerVersion } from "./atelier-moteur";
import { useBibliotheque } from "./bibliotheque";
import type { PlanOrchestre } from "./strategie";
import { Planificateur } from "./Planificateur";
import { orchestrer } from "./strategie";
import { Schema } from "./Schema";
import { calculer } from "./ordonnancement";
import { Reglages } from "./Reglages";
import { Suivi } from "./Suivi";
import type { Automatisation, DemandeAuto, EtatAutomatisations, ExecutionAuto, PlanAuto, RoleAuto } from "./types";
import "../relations/connexions.css";
import "./automatisations.css";
import "./orchestre.css";
import "./planificateur.css";
import "./memoire.css";
import "./registre.css";
import "./atelier.css";
import "../laboratoire/laboratoire.css";
import "../direction/direction.css";

interface Props {
  source: Source;
  objets: ObjetBoard[];
  initiale?: string;
  orchestre?: boolean;
  planifier?: boolean;
  memoire?: boolean;
  registre?: boolean;
  atelier?: boolean;
  laboratoire?: boolean;
  direction?: boolean;
  execution?: string;
  fermer(): void;
}

type Brouillon = { plan: PlanAuto; version: number };
type Conseil = { depuis?: string; comparaison?: ComparaisonEquipe };

function titre(o: ObjetBoard) {
  const t = [o.meta.titre, o.mission?.objectif, o.contenu?.split("\n", 1)[0], LIBELLE_TYPE[o.type]]
    .find((v): v is string => typeof v === "string" && !!v.trim());
  return t?.trim().slice(0, 120) || "Carte";
}
const ouverte = (e: ExecutionAuto) => ["validation", "en_cours"].includes(e.statut);
function editer(a: Automatisation | undefined, id: string): PlanAuto {
  if (!a) return { source_id: id, nom: "", declencheur: "manuel", mode: "toutes", conditions: [], roles: ["recherche"], active: true };
  return { source_id: id, nom: a.nom, declencheur: a.declencheur, mode: a.mode, conditions: a.conditions, roles: a.roles, active: a.active, orchestre: a.orchestre };
}

export function Automatisations({ source, objets, initiale, fermer, execution, orchestre, planifier, memoire, registre, atelier, laboratoire, direction }: Props) {
  const dialogue = useRef<HTMLDialogElement>(null);
  const [etat, poser] = useState<EtatAutomatisations>();
  const [erreur, alerter] = useState("");
  const [occupe, bloquer] = useState(false);
  const [activite, suivre] = useState(!!execution);
  const [visuel, composer] = useState(!!orchestre || !!planifier || !!memoire || !!registre || !!atelier || !!laboratoire || !!direction);
  const [conseil, diriger] = useState<Conseil | undefined>(direction ? {} : undefined);
  const comparaison = conseil?.comparaison;
  const conseilVisible = !!conseil && !comparaison;
  const [avantConseil, memoriser] = useState<{ id: string; brouillon?: Brouillon }>();
  const [labo, evaluer] = useState<boolean | VersionAtelier>(!!laboratoire);
  const [essaiModifie, noterEssai] = useState(false);
  const [proposition, suggerer] = useState<Amelioration>();
  const retester = useRef<((v: VersionAtelier) => void) | undefined>(undefined);
  const [fabrication, creer] = useState(!!atelier);
  const [ficheModifiee, noterFiche] = useState(false);
  const [baseAtelier, definirBase] = useState<{ plan: PlanOrchestre; version: number }>();
  const [catalogue, parcourir] = useState<boolean | RoleAuto>(!!registre);
  const [modifie, noterChoix] = useState(false);
  const [contexte, consulter] = useState<boolean | RoleAuto>(!!memoire);
  const [intention, planifierAvec] = useState(!!planifier);
  const [saisie, noterDemande] = useState<string>();
  const [sourceId, selectionner] = useState(initiale);
  const [executionId, examiner] = useState(execution);
  const [brouillons, modifier] = useState(new Map<string, Brouillon>());
  const [revision, recharger] = useState(0);
  const lecture = useRef<AbortController | undefined>(undefined);
  const ecriture = useRef(false);
  const tentative = useRef<Extract<DemandeAuto, { action: "preparer" }> | null>(null);
  const [abandon, confirmer] = useState(false);
  const [pause, temporiser] = useState(false);

  const { sources, titres } = useMemo(() => {
    const sources = objets.filter(o => sourceEligible(o) && (o.type !== "mission" || o.mission_id && o.mission));
    const vus = new Set<string>(), doubles = new Set<string>(), titres = new Map<string, string>();
    for (const o of sources) {
      const t = titre(o);
      if (vus.has(t)) doubles.add(t);
      vus.add(t);
      titres.set(o.id, t);
    }
    for (const [id, t] of titres) if (doubles.has(t)) titres.set(id, t + " · " + id);
    return { sources, titres };
  }, [objets]);
  const configurees = useMemo(() => new Set(etat?.automatisations.map(a => a.source_id)), [etat]);
  const enCours = etat?.executions.some(e => e.statut === "en_cours" || (e.statut === "validation" && e.orchestration?.continu)) ?? false;
  const attentes = etat?.executions.filter(e => e.statut === "validation" && !e.orchestration?.continu).length ?? 0;
  const e = etat?.executions.find(item => item.id === executionId) ?? (!executionId ? etat?.executions.find(ouverte) ?? etat?.executions[0] : undefined);
  const id = sourceId ?? etat?.executions.find(ouverte)?.plan.source_id ?? etat?.automatisations[0]?.source_id
    ?? sources.find(o => !o.verrouille)?.id ?? sources[0]?.id ?? "";
  useEffect(() => {
    // Une autre mission peut se terminer pendant la saisie. Garder la carte affichée lors de l’ouverture.
    if ((intention || contexte || catalogue || fabrication || conseil) && etat && id && !sourceId) selectionner(id);
  }, [intention, contexte, catalogue, fabrication, conseil, etat, id, sourceId]);
  const carte = sources.find(o => o.id === id);
  const a = etat?.automatisations.find(item => item.source_id === id);
  const instance = etat?.executions.find(item => item.automatisation_id === a?.id && ouverte(item));
  const brouillon = brouillons.get(id);
  const brut = brouillon?.plan ?? editer(a, id);
  const exemple = source.demo && a?.id === "AU-demo-lancement" && a.version === 1;
  const propose = orchestrer(brut, !brouillon && (!a || !!exemple));
  const plan = visuel ? propose : brut;
  const bibliotheque = useBibliotheque(source, !activite && (fabrication || !!labo || !!catalogue || !!conseil ||
    Object.values(plan.orchestre?.memoire ?? {}).some(m => m.atelier)));
  const lectureSeule = !!instance || !carte || !!carte.verrouille;
  const pret = !!a && !brouillon && (!visuel || !!a.orchestre);
  const changer = (parametres: Partial<PlanAuto>) => {
    confirmer(false);
    memoriser(undefined);
    const suivant = { ...plan, ...parametres };
    const copie = new Map(brouillons);
    if (JSON.stringify(suivant) === JSON.stringify(editer(a, id))) copie.delete(id);
    else copie.set(id, { plan: suivant, version: brouillon?.version ?? a?.version ?? 0 });
    modifier(copie);
  };
  const oublier = () => {
    const copie = new Map(brouillons);
    copie.delete(id);
    memoriser(undefined);
    modifier(copie);
    confirmer(false);
    alerter("");
  };
  function annulerConseil() {
    if (avantConseil?.id !== id) return;
    const copie = new Map(brouillons);
    if (avantConseil.brouillon) copie.set(id, avantConseil.brouillon);
    else copie.delete(id);
    modifier(copie);
    memoriser(undefined);
    alerter("");
  }

  useLayoutEffect(() => {
    const d = dialogue.current!;
    d.showModal();
    d.querySelector<HTMLElement>("#ra-titre")?.focus();
    return () => { lecture.current?.abort(); d.close(); };
  }, []);
  useEffect(() => {
    let fini = false;
    async function lire() {
      if (ecriture.current || fini) return;
      const controle = new AbortController();
      lecture.current?.abort();
      lecture.current = controle;
      try {
        const reponse = await source.automatisations(controle.signal);
        if (!controle.signal.aborted && !fini) poser(reponse);
      } catch (err) {
        if (!controle.signal.aborted && !fini) alerter(err instanceof Error ? err.message : "Lecture impossible.");
      }
    }
    if (!etat || revision) void lire();
    const timer = enCours ? window.setInterval(() => {
      if (!document.hidden && !ecriture.current) void lire();
    }, 3500) : undefined;
    return () => { fini = true; clearInterval(timer); lecture.current?.abort(); };
    // Une relecture en vol ne doit jamais remplacer la réponse d’une écriture.
  }, [source, revision, enCours]);
  useEffect(() => {
    if (!pause) return;
    const timer = window.setTimeout(() => temporiser(false), 650);
    return () => window.clearTimeout(timer);
  }, [pause]);
  useLayoutEffect(() => {
    if (dialogue.current && !intention) dialogue.current.scrollTop = 0;
  }, [activite, visuel, intention, contexte, catalogue, fabrication, labo, conseil, e?.id, e?.version]);

  function sortir() {
    if (ecriture.current) return;
    if ((brouillons.size || saisie !== undefined || modifie || ficheModifiee || essaiModifie) && !abandon) { confirmer(true); return; }
    fermer();
  }
  function onglet(versSuivi: boolean, execution?: ExecutionAuto) {
    confirmer(false);
    if (execution) examiner(execution.id);
    suivre(versSuivi);
  }
  function rafraichir() {
    alerter("");
    recharger(r => r + 1);
  }
  async function envoyer(demande: DemandeAuto) {
    if (ecriture.current) return;
    ecriture.current = true;
    lecture.current?.abort();
    bloquer(true);
    alerter("");
    confirmer(false);
    try {
      const resultat = await source.modifierAutomatisation(demande);
      if (!dialogue.current?.open) return;
      poser(resultat);
      tentative.current = null;
      if (demande.action === "enregistrer") oublier();
      else if (demande.action === "preparer") {
        const nouvelle = resultat.executions.find(item => item.automatisation_id === demande.id);
        examiner(nouvelle?.id);
        suivre(true);
        temporiser(true);
      } else if (demande.action === "approuver" || demande.action === "approuver_vague") {
        // Le flux du Board signale la nouvelle mission et ses liens, même si elle finit immédiatement.
        temporiser(true);
      }
    } catch (err) {
      if (err instanceof ErreurApi && err.statut < 500) tentative.current = null;
      alerter(err instanceof Error ? err.message : "Enregistrement impossible. Actualise puis réessaie.");
    } finally {
      ecriture.current = false;
      bloquer(false);
    }
  }
  function preparer() {
    if (!a) return;
    if (tentative.current?.id !== a.id || tentative.current.version !== a.version)
      tentative.current = { action: "preparer", id: a.id, version: a.version, operation_id: operation() };
    void envoyer(tentative.current);
  }

  const apercu = activite ? !!e?.orchestration : visuel;
  function retour() {
    diriger(undefined);
    creer(false);
    evaluer(false);
    suggerer(undefined);
    noterEssai(false);
    definirBase(undefined);
    noterFiche(false);
    parcourir(false);
    noterChoix(false);
    consulter(false);
    planifierAvec(false);
    noterDemande(undefined);
    confirmer(false);
    dialogue.current?.querySelector<HTMLElement>("#ra-titre")?.focus();
  }
  const blocage = instance ? "Une exécution est ouverte sur cette carte. Termine-la ou choisis une autre carte." :
    !carte ? "Choisis une carte disponible." : carte.verrouille ? "Déverrouille la carte ou choisis-en une autre." : "";
  const [Icone, rubrique] = conseilVisible ? [UsersRound, "Composer une équipe"] as const :
    fabrication ? [PencilRuler, "Atelier de compétences"] as const :
    labo || comparaison ? [FlaskConical, "Laboratoire d’évaluation"] as const :
    catalogue ? [LibraryBig, "Registre de compétences"] as const :
    contexte ? [BrainCircuit, "Mémoire contextuelle"] as const :
    intention ? [Sparkles, "Planifier avec Roseline"] as const :
    [Workflow, visuel && !activite ? "Chef d’orchestre" : "Automatisations"] as const;
  return <dialog ref={dialogue} aria-labelledby="ra-titre" className="cx-dialogue ra-dialogue" data-orchestre={apercu}
    data-planifier={intention} data-memoire={!!contexte} data-registre={!!catalogue && !fabrication && !labo} data-atelier={fabrication}
    data-laboratoire={(!!labo || !!comparaison) && !fabrication && !conseilVisible} data-direction={conseilVisible}
    onCancel={ev => { ev.preventDefault(); if (abandon) confirmer(false); else sortir(); }}
    onKeyDown={ev => ev.stopPropagation()}>
    <header className="cx-entete ra-entete">
      <span><Icone size={21} aria-hidden/></span>
      <h2 id="ra-titre" tabIndex={-1}>{rubrique}</h2>
      {source.demo && <small>Démo</small>}
      {!intention && !contexte && !catalogue && !fabrication && !labo && !conseil && <div className="ra-segments" role="group" aria-label="Affichage">
        <button type="button" disabled={occupe} aria-pressed={!activite && !visuel} onClick={() => { composer(false); onglet(false); }}>Parcours</button>
        <button type="button" disabled={occupe} aria-pressed={!activite && visuel} onClick={() => { composer(true); onglet(false); }}>Orchestre</button>
        <button type="button" disabled={occupe} aria-pressed={activite} onClick={() => onglet(true)}>
          <History size={15}/>Activité{attentes > 0 && <b>{attentes}</b>}</button>
      </div>}
      <button type="button" className="ra-fermer" aria-label="Fermer les automatisations" disabled={occupe} onClick={sortir}><X size={18}/></button>
    </header>
    {!etat && !erreur && !labo && <p className="ra-vide" role="status">Lecture des automatisations…</p>}
    {(labo || comparaison) && <div className="at-registre" hidden={fabrication || conseilVisible}>
      <Laboratoire source={source} sources={sources} titres={titres}
        initiale={comparaison?.source_id ?? (labo === true ? initiale : id)}
        version={typeof labo === "boolean" ? undefined : labo} bibliotheque={bibliotheque} modifie={noterEssai}
        suspendu={abandon || fabrication || conseilVisible} occuper={v => { ecriture.current = v; bloquer(v); }}
        equipe={comparaison ? { comparaison, retour: () => { noterEssai(false); diriger({ depuis: conseil.depuis }); } } : undefined}
        direction={etat ? (carte, mission) => { selectionner(carte); diriger({ depuis: mission }); } : undefined}
        atelier={etat && !comparaison ? (essai, sourceId, comparer) => {
          retester.current = comparer;
          if (titres.has(sourceId)) selectionner(sourceId);
          definirBase(undefined); suggerer(essai); noterFiche(true); creer(true);
        } : undefined}/>
    </div>}
    {etat && fabrication && <Atelier source={source} bibliotheque={bibliotheque} suspendu={abandon}
      proposition={proposition} comparer={proposition ? v => {
        creer(false); noterFiche(false); suggerer(undefined);
        retester.current?.(v); retester.current = undefined;
      } : !labo && !catalogue ? v => { selectionner(id); creer(false); evaluer(v); } : undefined}
      blocage={blocage || ((baseAtelier?.version ?? brouillon?.version ?? a?.version ?? 0) !== (a?.version ?? 0)
        ? "Le plan a changé. Rouvre l’atelier pour appliquer cette compétence." : "")}
      modifie={ficheModifiee} modifier={noterFiche} titre={titres.get(id) ?? id}
      roles={(baseAtelier?.plan ?? propose).roles} occuper={v => { ecriture.current = v; bloquer(v); }}
      registre={() => {
        retester.current = undefined;
        creer(false); noterFiche(false); definirBase(undefined); suggerer(undefined); if (!catalogue && !labo) parcourir(true);
        dialogue.current?.querySelector<HTMLElement>("#ra-titre")?.focus();
      }}
      appliquer={v => { changer(appliquerVersion(baseAtelier?.plan ?? propose, v)); selectionner(id); retour(); }}/>}
    {etat && conseil && !!id && <div className="at-registre" hidden={!conseilVisible}>
      <Direction key={id} source={source} plan={propose} identifiant={a?.id} version={a?.version ?? 0}
      depuis={conseil.depuis} bibliotheque={bibliotheque}
      tester={!labo ? essai => diriger({ ...conseil, comparaison: essai }) : undefined}
      exemple={!!exemple && !brouillon} titre={titres.get(id) ?? id} suspendu={abandon || !conseilVisible}
      blocage={blocage || (brouillon && brouillon.version !== (a?.version ?? 0) ? "Le plan a changé. Rouvre le parcours." : "")}
      modifier={noterChoix} retour={() => { diriger(undefined); noterChoix(false); dialogue.current?.querySelector<HTMLElement>("#ra-titre")?.focus(); }}
      appliquer={p => {
        if (JSON.stringify(p) !== JSON.stringify(brut)) { changer(p); memoriser({ id, brouillon }); }
        selectionner(id); retour();
      }}/></div>}
    {etat && !labo && (!conseil || !id) && (activite ?
      <Suivi source={source} titres={titres} executions={etat.executions} selection={e} choisir={examiner}/> :
      sources.length && catalogue ? <div className="at-registre" hidden={fabrication}><Registre key={id}
        source={source} plan={propose} titre={titres.get(id) ?? id} bibliotheque={bibliotheque}
        atelier={p => { definirBase({ plan: p, version: brouillon?.version ?? a?.version ?? 0 }); creer(true); }}
        version={a?.version ?? 0} initial={catalogue === true ? undefined : catalogue} suspendu={abandon}
        blocage={blocage || (brouillon && brouillon.version !== (a?.version ?? 0) ? "Le plan a changé. Rouvre le registre." : "")}
        modifier={noterChoix} retour={retour} appliquer={(p, enrichir) => {
          changer(p); selectionner(id); retour();
          if (enrichir) consulter(true);
        }}/></div> : fabrication ? null :
      sources.length && contexte ? <MemoireContextuelle key={id} source={source} plan={propose} objets={objets}
        versions={bibliotheque.versions}
        titre={titres.get(id) ?? id} initial={contexte === true ? undefined : contexte} blocage={blocage}
        changer={changer} retour={retour} suspendu={abandon}/> :
      sources.length && intention ? <Planificateur key={id} base={brut} version={a?.version ?? 0}
        sources={sources} titres={titres} configurees={configurees} suspendu={abandon} blocage={blocage}
        saisie={saisie} choisir={source => { selectionner(source); confirmer(false); }}
        modifier={noterDemande} retour={retour} appliquer={(p, enrichir) => {
          changer(p); selectionner(id); retour();
          if (enrichir) consulter(true);
        }}/> :
      sources.length && visuel ? <Orchestre key={id} plan={propose} titre={titres.get(id) ?? id} changer={changer} versions={bibliotheque.versions}
        diriger={() => { selectionner(id); diriger({}); confirmer(false); }}
        registre={r => { selectionner(id); parcourir(r ?? true); confirmer(false); dialogue.current?.querySelector<HTMLElement>("#ra-titre")?.focus(); }}
        memoire={r => { selectionner(id); consulter(r ?? true); confirmer(false); dialogue.current?.querySelector<HTMLElement>("#ra-titre")?.focus(); }}
        planifier={() => { selectionner(id); planifierAvec(true); confirmer(false); }} lecture={lectureSeule || occupe}/> :
      sources.length ? <div className="ra-corps">
        <Reglages sources={sources} titres={titres} plan={plan} carte={carte} configurees={configurees}
          choisir={valeur => { selectionner(valeur); confirmer(false); alerter(""); }}
          changer={changer} occupe={occupe} lecture={lectureSeule}/>
        {plan.orchestre ? <div className="ra-gauche">
          <Schema plan={propose} source={titres.get(id) ?? id} calcul={calculer(plan.roles, plan.orchestre)}/>
          <div className="ra-pastilles">
            <button disabled={occupe} onClick={() => composer(true)}>Voir l’orchestre</button>
            {!lectureSeule && <button disabled={occupe} onClick={() => changer({ orchestre: undefined })}>Revenir à une séquence</button>}
          </div>
        </div> : <Parcours roles={plan.roles} modifier={lectureSeule || occupe ? undefined : roles => changer({ roles })}/>}
      </div> : <div className="ra-vide"><Workflow size={26}/><strong>Ajoute une première carte</strong>
        <p>Une note, un texte, un lien, une mission ou une tâche peut servir de point de départ.</p></div>)}
    {erreur && <div className="cx-erreur" role="alert">{erreur} <button disabled={occupe} onClick={rafraichir}>Actualiser</button></div>}
    {abandon ? <footer className="cx-pied ra-pied"><span>Quitter sans enregistrer les modifications ?</span>
      <button onClick={() => confirmer(false)}>Rester</button><button className="cx-danger" onClick={fermer}>Quitter</button>
    </footer> : labo || etat && (fabrication || (conseil && id) || ((intention || contexte || catalogue) && sources.length)) ? null : <footer className="cx-pied ra-pied">
      {activite ? <>
        <button type="button" className="cx-retirer" disabled={occupe} onClick={rafraichir} title="Actualiser" aria-label="Actualiser l’activité">
          <RefreshCw size={16}/><span>Actualiser</span></button>
        {e?.orchestration && (e.statut === "validation" || (e.statut === "en_cours" && e.orchestration.continu)) ?
          <Accord key={e.id + "-" + e.version} execution={e} envoyer={envoyer} occupe={occupe} pause={pause}/> :
        e?.statut === "validation" ? <>
          <button disabled={occupe || pause} onClick={() => void envoyer({ action: "refuser", id: e.id, version: e.version })}>Refuser</button>
          <button disabled={occupe || pause || !e.document || !!e.motif} className="cx-sauver"
            onClick={() => void envoyer({ action: "approuver", id: e.id, version: e.version })}><Check size={16}/>Approuver</button>
        </> : <button className="cx-sauver" disabled={occupe}
          onClick={() => { if (e && titres.has(e.plan.source_id)) selectionner(e.plan.source_id); composer(!!e?.orchestration); onglet(false); }}>Voir le parcours</button>}
      </> : etat && sources.length ? <>
        {instance ? <span>Une exécution est ouverte.</span> : carte?.verrouille ? <span>Carte verrouillée</span> :
          <button className="ra-actif" role="switch" aria-label="Activer l’automatisation" aria-checked={plan.active}
            disabled={lectureSeule || occupe} onClick={() => changer({ active: !plan.active })}>
            <i/>{plan.active ? "Active" : "En pause"}</button>}
        {avantConseil?.id === id && <button className="ra-annuler" disabled={occupe} onClick={annulerConseil}>Annuler la proposition</button>}
        {brouillon && avantConseil?.id !== id && <button className="ra-annuler" disabled={occupe} onClick={oublier}>Annuler</button>}
        {instance ? <button className="cx-sauver" onClick={() => onglet(true, instance)}>Suivre<ArrowRight size={16}/></button> :
          pret ? <button className="cx-sauver" disabled={occupe || !plan.active || lectureSeule} onClick={preparer}>
            <Play size={15}/>Préparer</button> : <button className="cx-sauver" disabled={occupe || lectureSeule || !plan.nom.trim()}
              onClick={() => void envoyer({ action: "enregistrer", plan, version: brouillon?.version ?? a?.version ?? 0 })}>
              <Check size={16}/>Enregistrer</button>}
      </> : <button onClick={sortir}>Fermer</button>}
    </footer>}
  </dialog>;
}
