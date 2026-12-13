import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeftRight, ArrowRight, Check, ChevronDown, CircleCheck, CircleDashed, ClipboardCheck, Diamond,
  File, FileText, GitFork, Image, Link2, Music, Play, RotateCcw, Target, Trash2, Video, X,
} from "lucide-react";
import { ErreurApi } from "../api";
import { LIBELLE_TYPE } from "../lib/format";
import type { Aiguillage, CritereAiguillage, EtatBoard, LienBoard, ObjetBoard } from "../types";
import { cibleEligible, LIBELLES_CRITERES, lireRegle, sourceEligible, testerCritere, versionsAiguillage } from "./aiguillage";
import { ChoisirCarte, SEUIL_RECHERCHE } from "./ChoisirCarte";
import "./connexions.css";

type Donnees = Pick<EtatBoard, "objets" | "liens">;

interface Props {
  etat: Donnees;
  sourceId?: string;
  cibleId?: string;
  demo: boolean;
  fermer(): void;
  enregistrer(regle: Aiguillage, cartes: string[]): Promise<void>;
  rafraichir(ids: string[]): Promise<void>;
}

const titre = (o: ObjetBoard) => (o.meta.titre || o.mission?.objectif || o.asset?.nom || o.contenu?.split("\n", 1)[0] || LIBELLE_TYPE[o.type] || "Carte").trim().slice(0, 120);
const icones = { mission: Target, tache: ClipboardCheck, lien: Link2, note: FileText, texte: FileText, image: Image,
  capture: Image, audio: Music, video: Video, pdf: File, document: File };
function Icone({ carte, taille = 18 }: { carte?: ObjetBoard; taille?: number }) {
  const Dessin = carte && Object.hasOwn(icones, carte.type) ? icones[carte.type as keyof typeof icones] : CircleDashed;
  return <Dessin size={taille} aria-hidden/>;
}

function depart(etat: Donnees, sourceId?: string, cibleId?: string) {
  const source = sourceId ?? etat.liens.find(l => l.regle)?.source_id
    ?? etat.objets.find(o => sourceEligible(o) && !o.verrouille)?.id ?? "";
  // Conserver les versions à l'ouverture. Un événement reçu pendant l'édition ne vaut pas consentement.
  const liens = etat.liens.filter(l => l.source_id === source);
  const oui = liens.find(l => lireRegle(l.regle)?.branche === "oui");
  const non = liens.find(l => lireRegle(l.regle)?.branche === "non");
  return { source, liens, oui: oui?.cible_id ?? cibleId ?? "", non: non?.cible_id ?? "",
    critere: lireRegle(oui?.regle)?.critere ?? "p1" as CritereAiguillage };
}

function Champ({ nom, valeur, changer, icone, children, desactive }: {
  nom: string; valeur: string; changer(v: string): void; icone: ReactNode; children: ReactNode; desactive?: boolean;
}) {
  return <label className="cx-champ">
    <span>{nom}</span>
    <span className="cx-valeur">{icone}<select aria-label={nom} value={valeur} disabled={desactive}
      onChange={e => changer(e.target.value)}>{children}</select><ChevronDown size={16} aria-hidden/></span>
  </label>;
}

function Destination({ carte, active, oui }: { carte?: ObjetBoard; active: boolean; oui: boolean }) {
  return <div className="cx-destination" data-branche={oui ? "oui" : "non"} data-active={active}>
    <div className="cx-etiquette">{oui ? "Oui" : "Non"}{active && <Check size={13} aria-hidden/>}</div>
    <div className="cx-carte">
      <span className="cx-icone"><Icone carte={carte}/></span>
      <span><small>{carte ? LIBELLE_TYPE[carte.type] : "Destination"}</small>
        <strong title={carte && titre(carte)}>{carte ? titre(carte) : oui ? "À choisir" : "Aucune"}</strong>
      </span>
    </div>
  </div>;
}

type ApercuProps = {
  source?: ObjetBoard; oui?: ObjetBoard; non?: ObjetBoard; critere: CritereAiguillage;
  simulation: boolean | null; simuler: (etat: boolean | null) => void;
};
function Apercu({ source, oui, non, critere, simulation, simuler }: ApercuProps) {
  const valeur = source && testerCritere(source, critere);
  const choix = simulation ?? valeur;
  const cible = choix === true ? oui : choix === false ? non : undefined;
  const simule = simulation !== null;
  const etat = !source ? "Choisis une source" : critere === "termine" ?
    valeur === null ? "État inconnu" : valeur ? "Terminé" : "Non terminé" : source.priorite || "Sans priorité";
  const message = !source ? "Ajoute une note, un lien ou une tâche au Board pour commencer."
    : choix == null ? "État indisponible. Aucune branche active."
    : !cible ? choix ? "Choisis la carte à alimenter si la condition est remplie." : "Aucune carte ne recevra le contexte."
    : `${simule ? "Le contexte irait vers" : "Contexte vers"} « ${titre(cible)} ».`;
  return <section className="cx-apercu" aria-label="Aperçu de la règle">
    <div className="cx-outils">
      <span className="cx-mode" data-simulation={simule}><i/>{simule ? "Simulation" : "Aperçu"}</span>
      {simule ? <div className="cx-test">
        <button type="button" aria-label="Simuler oui" aria-pressed={simulation} onClick={() => simuler(true)}>Oui</button>
        <button type="button" aria-label="Simuler non" aria-pressed={!simulation} onClick={() => simuler(false)}>Non</button>
        <button type="button" title="Revenir à l’état réel" aria-label="Arrêter la simulation" onClick={() => simuler(null)}><RotateCcw size={14}/></button>
      </div> : <button type="button" className="cx-tester" disabled={!source} onClick={() => simuler(valeur !== true)}>
        <Play size={13} aria-hidden/> Tester la règle
      </button>}
    </div>
    <div className="cx-flux" data-chemin={choix == null ? "" : choix ? "oui" : "non"}>
      <div className="cx-carte cx-depart">
        <span className="cx-icone"><Icone carte={source} taille={20}/></span>
        <span><small>{source ? LIBELLE_TYPE[source.type] : "Source"}</small>
          <strong title={source && titre(source)}>{source ? titre(source) : "À choisir"}</strong></span>
        {source && <b>{etat}</b>}
      </div>
      <div className="cx-tronc"/>
      <div className="cx-question"><Diamond size={14} aria-hidden/>{LIBELLES_CRITERES[critere]} ?</div>
      <div className="cx-branches">
        <svg className="cx-courbes" viewBox="0 0 400 90" preserveAspectRatio="none" fill="none" aria-hidden>
          <path className="cx-oui" d="M200 0 V12 Q200 32 180 32 H115 Q95 32 95 52 V90"/>
          <path className="cx-non" d="M200 0 V12 Q200 32 220 32 H285 Q305 32 305 52 V90"/>
        </svg>
        <Destination carte={oui} active={choix === true} oui/>
        <Destination carte={non} active={choix === false} oui={false}/>
      </div>
    </div>
    <div className="cx-resultat" role="status" title={message}>
      {simule ? <Play size={15} aria-hidden/> : cible ? <CircleCheck size={17} aria-hidden/> : <ArrowRight size={16} aria-hidden/>}
      <span>{message}</span>
    </div>
  </section>;
}

const protege = (l?: LienBoard) => l && !["defaut", "alimente"].includes(l.style);
export default function Connexions({ etat, sourceId, cibleId, demo, fermer, rafraichir, enregistrer }: Props) {
  const dialogue = useRef<HTMLDialogElement>(null);
  const [form, definir] = useState(() => depart(etat, sourceId, cibleId));
  const [simulation, simuler] = useState<boolean | null>(null);
  const [retrait, retirer] = useState(false);
  const [attente, patienter] = useState(false);
  const [erreur, signaler] = useState("");
  const [conflit, marquerConflit] = useState(false);
  const { source, oui, non, critere, liens } = form;
  const existe = liens.some(l => l.regle);
  const cartes = useMemo(() => new Map(etat.objets.map(o => [o.id, o])), [etat.objets]);
  const origine = cartes.get(source);
  const a = cartes.get(oui), b = cartes.get(non);
  const vers = useMemo(() => new Map(liens.map(l => [l.cible_id, l])), [liens]);
  const sources = useMemo(() => etat.objets.filter(sourceEligible), [etat.objets]);
  const cibles = useMemo(() => etat.objets.filter(o => o.id !== source && cibleEligible(o)), [etat.objets, source]);
  const avecRegle = useMemo(() => new Set(etat.liens.filter(l => l.regle).map(l => l.source_id)), [etat.liens]);
  const etiquettes = useMemo(() => {
    const noms = new Map<string, number>();
    for (const o of etat.objets) noms.set(titre(o), (noms.get(titre(o)) ?? 0) + 1);
    return new Map(etat.objets.map(o => [o.id, noms.get(titre(o))! > 1 ? `${titre(o)} · ${o.id.slice(-6)}` : titre(o)]));
  }, [etat.objets]);
  const listeSources = (reglees: boolean) => sources.filter(o => avecRegle.has(o.id) === reglees)
    .map(o => <option key={o.id} value={o.id}>{etiquettes.get(o.id)}</option>);
  const suivie = origine && (origine.type === "tache" || origine.type === "mission");
  const conditionImpossible = origine && testerCritere(origine, critere) === null;
  const interdit = !origine || !!origine.verrouille || attente || conflit;
  const valide = !interdit && !conditionImpossible && !!a && !a.verrouille && !protege(vers.get(oui))
    && (!non || (b && !b.verrouille && non !== oui && !protege(vers.get(non))));
  const convertit = [oui, non].some(id => id && vers.has(id) && !vers.get(id)!.regle);
  const detache = liens.some(l => l.regle && l.cible_id !== oui && l.cible_id !== non);
  useLayoutEffect(() => {
    const d = dialogue.current!;
    d.showModal();
    d.querySelector("h2")?.focus({ preventScroll: true });
    return () => d.close();
  }, []);

  function modifier(changement: Partial<typeof form>) {
    definir({ ...form, ...changement });
    retirer(false);
    signaler("");
    simuler(null);
  }
  function charger(id: string) {
    modifier(depart(etat, id));
    marquerConflit(false);
  }
  async function appliquer() {
    if (interdit || (!retrait && !valide)) return;
    const ouiId = retrait ? null : oui;
    const nonId = retrait ? null : non || null;
    const versions = versionsAiguillage(liens, source, ouiId, nonId);
    const ids = [...new Set([source, ...liens.filter(l => l.regle).map(l => l.cible_id), oui, non].filter(Boolean))];
    patienter(true);
    signaler("");
    try {
      await enregistrer({ source_id: source, critere: retrait ? null : critere, oui_id: ouiId, non_id: nonId, versions }, ids);
    } catch (e) {
      const obsolete = e instanceof ErreurApi && e.statut === 409;
      marquerConflit(obsolete);
      signaler(obsolete ? "Les connexions ont changé ailleurs. Ton brouillon est conservé." :
        e instanceof Error ? e.message : "Impossible d’enregistrer la règle.");
      if (obsolete) await rafraichir(ids);
    } finally { patienter(false); }
  }
  function destination(nom: string, valeur: string, autre: string, vide: string, changer: (v: string) => void) {
    const indisponible = (o: ObjetBoard) => o.verrouille ? "verrouillée" : protege(vers.get(o.id)) ?
      "relation protégée" : o.id === autre ? "déjà choisie" : "";
    const props = { nom, valeur, changer, icone: <Icone carte={cartes.get(valeur)}/>, desactive: !origine };
    if (cibles.length > SEUIL_RECHERCHE) return <ChoisirCarte {...props} vide={vide} etiquettes={etiquettes} cartes={cibles} indisponible={indisponible}/>;
    return <Champ {...props}>
      <option value="">{vide}</option>
      {cibles.map(o => {
        const motif = indisponible(o);
        return <option key={o.id} value={o.id} disabled={!!motif}>{etiquettes.get(o.id)}{motif && ` · ${motif}`}</option>;
      })}
    </Champ>;
  }
  return <dialog ref={dialogue} className="cx-dialogue" aria-label="Connexions" onCancel={e => {
    e.preventDefault();
    if (attente) return;
    if (retrait) retirer(false); else fermer();
  }} onKeyDown={e => e.stopPropagation()}>
    <header className="cx-entete">
      <span><GitFork size={23} aria-hidden/></span>
      <h2 tabIndex={-1}>Connexions</h2>
      {demo && <small>Démo</small>}
      <button type="button" aria-label="Fermer les connexions" disabled={attente} onClick={fermer}><X size={19}/></button>
    </header>
    <div className="cx-corps">
      <fieldset className="cx-reglages" disabled={attente || retrait}>
        {sources.length > SEUIL_RECHERCHE ? <ChoisirCarte nom="Carte source" valeur={source} icone={<Icone carte={origine}/>}
          changer={charger} cartes={sources} reglees={avecRegle} etiquettes={etiquettes} vide="Sélectionner une carte"/> :
        <Champ nom="Carte source" icone={<Icone carte={origine}/>} valeur={source} changer={charger}>
          {!origine && <option value={source}>Sélectionner une carte</option>}
          {avecRegle.size ? <>
            <optgroup label="Avec une règle">{listeSources(true)}</optgroup>
            {avecRegle.size < sources.length && <optgroup label="Sans règle">{listeSources(false)}</optgroup>}
          </> : listeSources(false)}
        </Champ>}
        <Champ nom="Condition" icone={<Diamond size={16} aria-hidden/>} valeur={critere} desactive={!origine}
          changer={v => modifier({ critere: v as CritereAiguillage })}>
          {(Object.keys(LIBELLES_CRITERES) as CritereAiguillage[]).map(k =>
            <option value={k} key={k} disabled={k === "termine" && !suivie}>{LIBELLES_CRITERES[k]}</option>)}
        </Champ>
        <div className="cx-sorties">
          {destination("Si oui", oui, non, "Choisir une carte", v => modifier({ oui: v }))}
          {destination("Sinon", non, oui, "Ne rien transmettre", v => modifier({ non: v }))}
          <button type="button" className="cx-inverser" title="Inverser les destinations" aria-label="Inverser les destinations"
            disabled={!oui || !non} onClick={() => modifier({ oui: non, non: oui })}><ArrowLeftRight size={15}/></button>
        </div>
        <div className="cx-explication">
        <p className="cx-aide">{origine?.verrouille ? "Déverrouille la source pour modifier cette règle."
          : !origine ? "Les notes, liens, missions et tâches peuvent servir de source."
          : !cibles.length ? "Ajoute une deuxième carte au Board pour la relier."
          : conditionImpossible ? "L’état du travail est indisponible. Choisis une autre condition."
          : a?.verrouille || b?.verrouille ? "Une destination est verrouillée. Choisis une autre carte."
          : detache ? "Les branches retirées deviendront des liens simples."
          : convertit ? "Les liens choisis deviendront conditionnels. Aucune mission ne sera lancée."
          : "La branche active fournit du contexte au prochain travail. Aucun agent ne démarre automatiquement."}</p>
        <details>
          <summary>Quel contexte est transmis ?</summary>
          <p>À la prochaine analyse, la carte choisie reçoit le contenu disponible de la source ou son livrable accepté. Les autres liens actifs restent utilisables.</p>
          <p>Pour les deux destinations, cette analyse écarte la mémoire collective du projet. Ainsi, elle ne réintroduit pas la source par un résumé.</p>
          <p>La simulation reste locale. Seuls le critère et les destinations sont enregistrés.</p>
        </details>
        </div>
      </fieldset>
      <Apercu source={origine} oui={a} non={b} critere={critere} simulation={simulation} simuler={simuler}/>
    </div>
    {erreur && <div className="cx-erreur" role="alert">{erreur}
      {conflit && <button type="button" disabled={attente} onClick={() => charger(source)}>Actualiser la règle</button>}
    </div>}
    {retrait && <p className="cx-retrait" role="status">Les liens resteront sur le Board. Ils ne transmettront plus de contexte.</p>}
    <footer className="cx-pied">
      {existe && !retrait && <button type="button" className="cx-retirer" aria-label="Retirer la règle" title="Retirer la règle"
        disabled={interdit} onClick={() => { retirer(true); simuler(null); }}><Trash2 size={16}/><span>Retirer la règle</span></button>}
      <button type="button" disabled={attente} onClick={() => retrait ? retirer(false) : fermer()}>Annuler</button>
      <button type="button" className={retrait ? "cx-danger" : "cx-sauver"} disabled={retrait ? interdit : !valide}
        onClick={() => void appliquer()}>{!retrait && <Check size={16} aria-hidden/>}
        {attente ? "Enregistrement…" : retrait ? "Confirmer le retrait" : "Enregistrer"}</button>
    </footer>
  </dialog>;
}
