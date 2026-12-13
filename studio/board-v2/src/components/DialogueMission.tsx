import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRight, BookOpen, CalendarRange, ChevronDown, Eye, FileText, Image, Layers, Link2,
  ListChecks, Loader, Orbit, Pencil, ShieldCheck, SlidersHorizontal, X,
} from "lucide-react";
import { composerContexte, type SourceBrief } from "../board/brief";
import { EquipeMission } from "../commandement/EquipeMission";
import { ChoixSource } from "./ChoixSource";
import type { ObjetBoard, Priorite } from "../types";
import "../styles/dialogue-mission.css";

export interface DemandeMission {
  objectif: string;
  contexte: string;
  fournisseur: "auto" | "claude" | "codex";
  priorite: Exclude<Priorite, "">;
  sources?: Pick<SourceBrief, "id" | "version">[];
  equipe?: string[];
  operation_id: string;
}

interface Props {
  ouvert: boolean;
  initialObjectif?: string;
  contexteInitial?: string;
  selection?: SourceBrief[];
  objets?: ObjetBoard[];
  maxEquipe?: number;
  demo: boolean;
  fermer: () => void;
  lancer: (d: DemandeMission) => Promise<void>;
}

const MAX_CONTEXTE = 20_000;
const FOURNISSEURS = [["auto", "Automatique"], ["claude", "Claude"], ["codex", "Codex"]] as const;
const IDEES = [
  [BookOpen, "Synthèse", "Résumer les idées clés et signaler les questions encore ouvertes."],
  [CalendarRange, "Plan d’action", "Proposer un plan d’action en précisant les étapes, les dépendances et les points à valider."],
  [ListChecks, "Relecture", "Repérer les incohérences et proposer des corrections par ordre de priorité."],
] as const;

function identifiant() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
}

function Extrait({ source, modifier, retirer }: {
  source: SourceBrief; modifier: (champs: Partial<Pick<SourceBrief, "titre" | "extrait">>) => void; retirer: () => void;
}) {
  const [edition, editer] = useState(false);
  const { titre, extrait, type, tronque } = source;
  const Icone = type === "lien" ? Link2 : ["image", "capture", "video"].includes(type) ? Image : FileText;
  return <li className="brief-source">
    <div>
      <span className="brief-type" data-type={type}><Icone size={17} aria-hidden/></span>
      {edition ? <input aria-label="Titre transmis" maxLength={100} value={titre} placeholder="Sans titre"
        onChange={e => modifier({ titre: e.target.value })} onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }}/> :
        <strong title={titre}>{titre || "Sans titre"}</strong>}
      <button type="button" className="brief-icone" aria-label={"Modifier l’extrait de " + titre} title="Modifier l’extrait"
        aria-expanded={edition} onClick={() => editer(!edition)}><Pencil size={15}/></button>
      <button type="button" className="brief-icone" aria-label={"Retirer " + titre} title="Retirer de la mission"
        onClick={retirer}><X size={16}/></button>
    </div>
    {edition ? <textarea autoFocus maxLength={1200} rows={4} value={extrait} aria-label={"Extrait de " + titre}
      onChange={e => modifier({ extrait: e.target.value })}/> : <p>{extrait || "Titre uniquement"}</p>}
    {tronque && <small>Extrait raccourci</small>}
  </li>;
}

/** La sélection est figée à l'ouverture. Aucune modification du brief ne réécrit les cartes sources. */
export function DialogueMission({ ouvert, initialObjectif, contexteInitial, selection, objets = [], maxEquipe, demo, fermer, lancer }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const champ = useRef<HTMLTextAreaElement>(null);
  const resume = useRef<HTMLPreElement>(null);
  const tentative = useRef<{ contenu: string; id: string } | null>(null);
  const verrou = useRef(false);
  const id = useId();
  const [objectif, setObjectif] = useState("");
  const [contexte, setContexte] = useState("");
  const [sources, modifier] = useState<SourceBrief[]>([]);
  const [equipe, setEquipe] = useState<string[]>(["recherche"]);
  const [fournisseur, setFournisseur] = useState<DemandeMission["fournisseur"]>("auto");
  const [priorite, setPriorite] = useState<DemandeMission["priorite"]>("P1");
  const [apercu, voir] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const avecSelection = Boolean(selection?.length);
  const maximum = maxEquipe === undefined ? undefined :
    Number.isFinite(maxEquipe) ? Math.max(0, Math.min(4, Math.floor(maxEquipe))) : 0;
  useLayoutEffect(() => {
    const d = ref.current!;
    if (!ouvert) {
      if (d.open) d.close();
      return;
    }
    setObjectif(initialObjectif?.slice(0, 500) ?? "");
    setContexte(contexteInitial ?? "");
    setPriorite("P1");
    setFournisseur("auto");
    setEquipe(["recherche"]);
    modifier(selection ?? []);
    setErreur("");
    voir(false);
    tentative.current = null;
    d.showModal();
    champ.current?.focus({ preventScroll: true });
    return () => d.close();
  }, [ouvert, initialObjectif, contexteInitial, selection]);

  useLayoutEffect(() => {
    if (apercu) resume.current?.scrollIntoView({ block: "nearest" });
  }, [apercu]);

  const texte = composerContexte(contexte, sources);
  const tropLong = texte.length > MAX_CONTEXTE;
  const equipeValide = maximum === undefined || (equipe.length > 0 && equipe.length <= maximum);
  const valide = objectif.trim().length > 0 && objectif.length <= 500 && !tropLong && equipeValide;
  const soumettre = async () => {
    if (!valide || verrou.current) return;
    const demande = {
      objectif: objectif.trim(), contexte: texte, fournisseur, priorite,
      sources: sources.map(({ id, version }) => ({ id, version })),
      ...(maximum !== undefined && { equipe }),
    };
    // Réessayer après une coupure ne doit jamais lancer deux missions identiques.
    const contenu = JSON.stringify(demande);
    if (tentative.current?.contenu !== contenu) tentative.current = { contenu, id: identifiant() };
    verrou.current = true;
    setEnvoi(true);
    setErreur("");
    try {
      await lancer({ ...demande, operation_id: tentative.current.id });
      fermer();
    } catch (x) {
      setErreur(x instanceof TypeError ? "Connexion interrompue. Réessaie ici sans modifier la mission pour éviter un doublon."
        : x instanceof Error ? x.message : "La mission n’a pas pu être créée.");
    } finally {
      verrou.current = false;
      setEnvoi(false);
    }
  };

  return <dialog ref={ref} className="brief" data-selection={avecSelection || sources.length > 0} aria-labelledby={id + "-titre"}
    aria-describedby={id + "-politique"} onPaste={e => e.stopPropagation()}
    onCancel={e => { e.preventDefault(); if (!envoi) fermer(); }}
    onKeyDown={e => {
      e.stopPropagation();
      if (!e.nativeEvent.isComposing && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void soumettre();
      }
    }}>
    {ouvert && <form onSubmit={e => { e.preventDefault(); void soumettre(); }}>
      <header className="brief-entete">
        <span className="brief-signe"><Orbit size={24} aria-hidden/></span>
        <h2 id={id + "-titre"}>{maximum !== undefined ? "Nouvelle mission" : avecSelection ? "Préparer une mission" : "Lancer une mission"}</h2>
        {demo && <span className="brief-demo">Démo</span>}
        <button type="button" className="brief-icone" aria-label="Fermer" disabled={envoi} onClick={fermer}><X size={20}/></button>
      </header>
      <div className="brief-corps" inert={envoi}>
        <div className="brief-grille">
          <div className="brief-redaction">
            <label>Objectif
              <textarea ref={champ} rows={2} name="objectif" required autoComplete="off" maxLength={500}
                placeholder="Quel résultat veux-tu obtenir ?" value={objectif} onChange={e => setObjectif(e.target.value)}/>
            </label>
            {!objectif && <div className="brief-idees">
              {IDEES.map(([Icone, nom, texte]) => <button key={nom} type="button" onClick={() => {
                setObjectif(texte); champ.current?.focus(); champ.current?.select();
              }}><Icone size={14} aria-hidden/>{nom}</button>)}
            </div>}
            {maximum !== undefined && <EquipeMission maximum={maximum} selection={maximum === 0 ? [] : equipe} modifier={setEquipe}/>}
            <label>Contexte <span>Facultatif</span>
              <textarea name="contexte" rows={maximum !== undefined ? 2 : 4} maxLength={MAX_CONTEXTE} autoComplete="off"
                placeholder="Précise le public, le format ou les contraintes à respecter…"
                value={contexte} onChange={e => setContexte(e.target.value)}/>
            </label>
            <details className="brief-options" open={!avecSelection && maximum === undefined}>
              <summary><SlidersHorizontal size={16} aria-hidden/>Réglages
                <span>{FOURNISSEURS.find(([cle]) => cle === fournisseur)?.[1]} · {priorite}</span><ChevronDown size={15} aria-hidden/>
              </summary>
              <fieldset><legend>Fournisseur</legend>
                {FOURNISSEURS.map(([cle, nom]) => <label key={cle}>
                  <input type="radio" name="fournisseur" value={cle} checked={fournisseur === cle}
                    onChange={() => setFournisseur(cle)}/>{nom}
                </label>)}
              </fieldset>
              <fieldset><legend>Priorité</legend>
                {(["P1", "P2", "P3"] as const).map(p => <label key={p}>
                  <input type="radio" name="priorite" value={p} checked={priorite === p}
                    onChange={() => setPriorite(p)}/>{p}
                </label>)}
              </fieldset>
            </details>
          </div>
          {(avecSelection || objets.length > 0) && <section className="brief-sources" aria-label="Sources du Board">
            {(avecSelection || sources.length > 0) && <>
              <h3><Layers size={18} aria-hidden/>Sources du Board <span>{sources.length}</span></h3>
              <p>Seuls les titres et les extraits retenus accompagnent la mission. Les fichiers restent sur le Board.</p>
              {sources.length > 0 ? <ul>{sources.map(s => <Extrait key={s.id} source={s}
                modifier={champs => modifier(liste => liste.map(x => x.id === s.id ? { ...x, ...champs } : x))}
                retirer={() => modifier(liste => liste.filter(x => x.id !== s.id))}/>)}</ul> : <p>Aucune source retenue.</p>}
            </>}
            <ChoixSource objets={objets} sources={sources} ajouter={s => modifier(liste => [...liste, s])}/>
          </section>}
        </div>
        <div className="brief-apercu">
          <button type="button" aria-expanded={apercu} onClick={() => voir(!apercu)}>
            <Eye size={16} aria-hidden/>{apercu ? "Masquer le contexte" : "Voir le contexte transmis"}
            <span>{texte.length.toLocaleString("fr-FR")} / 20 000</span>
          </button>
          {apercu && <pre ref={resume} tabIndex={0}>{texte || "Aucun contexte ajouté."}</pre>}
        </div>
        <p className="brief-politique" id={id + "-politique"}><ShieldCheck size={17} aria-hidden/>
          {demo ? "Simulation sur ce Board. Aucun agent ne sera lancé." :
            "Analyse sans outils (L1). Le fournisseur reçoit l’objectif et le contexte ci-dessus."}</p>
      </div>
      {(erreur || tropLong) && <p className="brief-erreur" role="alert">{tropLong ? "Raccourcis le contexte ou retire un extrait pour rester sous 20 000 caractères." : erreur}</p>}
      <footer className="brief-pied">
        <span>{navigator.platform.includes("Mac") ? "⌘" : "Ctrl"} + Entrée</span>
        <button type="button" onClick={fermer} disabled={envoi}>Annuler</button>
        <button type="submit" disabled={!valide || envoi} aria-busy={envoi}>
          {envoi ? <Loader size={16} className="tourne" aria-hidden/> : <ArrowUpRight size={17} aria-hidden/>}
          {envoi ? "Création…" : demo ? "Simuler la mission" : "Lancer la mission"}
        </button>
      </footer>
    </form>}
  </dialog>;
}
