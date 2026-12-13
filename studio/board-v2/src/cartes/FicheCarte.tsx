import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft, Check, ChevronRight, CircleCheck, Crosshair, History, Layers, LockKeyhole, MessageCircle,
  MessagesSquare, Orbit, Pencil, RotateCcw, X,
} from "lucide-react";
import { ErreurApi, type Source, type VersionCarte } from "../api";
import { TYPES } from "../board/brief";
import type { Instantane } from "../donnees/store";
import { dateHeure } from "../lib/format";
import { useStudioNavigation } from "../product/routing";
import type { ObjetBoard } from "../types";
import { changerStatut, origineConversation } from "./conversation";
import { FilCarte } from "./FilCarte";
import { ContenuCarte, MemoireCarte, icone, modifiable, titre } from "./MemoireCarte";
import { Comparaison, VersionsCarte } from "./VersionsCarte";
import "./fiche-carte.css";

interface Props {
  id: string;
  etat: Instantane;
  source: Source;
  tick: number;
  brouillons: Map<string, string>;
  fermer: () => void;
  localiser: (id: string) => void;
  proposer: (objet: ObjetBoard, commentaire?: string) => void;
  repos: () => Promise<void>;
  actualiser: (id: string) => Promise<void>;
}

const ONGLETS = [
  ["memoire", "Mémoire", Layers], ["discussion", "Discussion", MessageCircle], ["versions", "Versions", History],
] as const;
type Onglet = typeof ONGLETS[number][0];
interface Edition { base: number; initial: string; texte: string }

export default function FicheCarte(props: Props) {
  const [pile, naviguer] = useState([props.id]);
  const cible = pile.at(-1)!;
  const objet = props.etat.objets.find(o => o.id === cible);
  const dialogue = useRef<HTMLDialogElement>(null);
  const sortie = useRef<() => void>(props.fermer);
  useLayoutEffect(() => {
    const d = dialogue.current!;
    d.showModal();
    return () => d.close();
  }, []);

  return <dialog className="rc-fiche" ref={dialogue} aria-label="Fiche de la carte"
    onKeyDown={e => e.stopPropagation()} onPaste={e => e.stopPropagation()}
    onCancel={e => { e.preventDefault(); if (objet) sortie.current(); else props.fermer(); }}>
    {objet ? <Feuillet {...props} objet={objet} key={cible} sortie={sortie}
      retour={pile.length > 1 ? () => naviguer(p => p.slice(0, -1)) : undefined}
      ouvrir={id => naviguer(p => p.includes(id) ? p.slice(0, p.indexOf(id) + 1) : [...p, id])}/> :
      <div className="rc-absente"><p>Cette carte n’est plus disponible.</p>
        <button className="rc-bouton" onClick={props.fermer}>Retour au Board</button></div>}
  </dialog>;
}

function Feuillet({ objet, source, etat, fermer, ouvrir, retour, localiser, proposer, repos, actualiser, sortie,
  tick, brouillons }: Props & {
  objet: ObjetBoard; ouvrir: (id: string) => void; retour?: () => void; sortie: { current: () => void };
}) {
  const ongletId = useId();
  const { aller } = useStudioNavigation();
  const origine = origineConversation(objet);
  const tache = origine?.nature === "tache" ? origine : null;
  const terminee = tache?.statut === "terminé";
  const [onglet, activer] = useState<Onglet>("memoire");
  const [edition, editer] = useState<Edition | null>(null);
  const [choix, choisir] = useState<VersionCarte | null>(null);
  const [attente, patienter] = useState(false);
  const [erreur, signaler] = useState("");
  const [message, informer] = useState("");
  const [abandon, quitter] = useState(false);
  const verrou = useRef(false);
  const titreRef = useRef<HTMLHeadingElement>(null);
  const Icone = icone(objet.type);
  const texte = modifiable(objet);
  const onglets = texte ? ONGLETS : ONGLETS.slice(0, 2);
  const modifie = edition && edition.initial !== edition.texte;
  const conflit = edition && edition.base !== objet.version;
  const comparaison = onglet === "versions" ? choix : null;
  const fermerFiche = () => {
    if (attente) return;
    if (modifie) quitter(true);
    else fermer();
  };
  useLayoutEffect(() => { sortie.current = fermerFiche; });
  useLayoutEffect(() => { titreRef.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (!message) return;
    titreRef.current?.focus({ preventScroll: true });
    const minuterie = window.setTimeout(() => informer(""), 3400);
    return () => window.clearTimeout(minuterie);
  }, [message]);

  function changer(cle: Onglet) {
    if (attente || edition) return;
    activer(cle);
    choisir(null);
    signaler("");
  }

  async function basculerTache() {
    if (!tache || verrou.current || objet.verrouille || edition || comparaison) return;
    verrou.current = true;
    patienter(true);
    signaler("");
    informer("");
    try {
      const erreur = await changerStatut(objet, source, repos, actualiser);
      if (erreur) signaler(erreur);
      else informer(terminee ? "Tâche rouverte" : "Tâche terminée");
    } finally {
      verrou.current = false;
      patienter(false);
    }
  }

  // Ne jamais substituer la version courante à celle qui a servi à ouvrir l’éditeur.
  async function ecrire() {
    if (verrou.current || objet.verrouille || (!edition && !comparaison)) return;
    verrou.current = true;
    patienter(true);
    signaler("");
    try {
      await repos();
      if (edition) await source.enregistrerTexte(objet.id, edition.base, edition.texte);
      else await source.restaurerVersion(objet.id, objet.version, comparaison!.version);
      await actualiser(objet.id);
      editer(null);
      activer("memoire");
      choisir(null);
      quitter(false);
      informer(edition ? "Texte enregistré" : "Version restaurée");
    } catch (e) {
      if (e instanceof ErreurApi && (e.statut === 409 || e.statut === 404)) {
        await actualiser(objet.id);
        choisir(null);
        signaler("La carte ou sa version a changé. Vérifie le texte avant de continuer.");
      } else signaler(e instanceof ErreurApi ? e.message : "Connexion interrompue. Vérifie l’enregistrement avant de réessayer.");
    } finally {
      verrou.current = false;
      patienter(false);
    }
  }

  return <div className="rc-espace" data-onglet={onglet} data-edition={!!edition} data-comparaison={!!comparaison}>
    <header className="rc-entete">
      {retour && <button type="button" className="rc-rond" aria-label="Fiche précédente" onClick={retour} disabled={!!edition || attente}><ArrowLeft size={19}/></button>}
      <span className="rc-embleme"><Icone size={20}/></span>
      <span className="rc-projet">{source.espace}</span><ChevronRight className="rc-separateur" size={14}/>
      <span className="rc-type">{origine?.nature === "decision" ? "Décision" : TYPES[objet.type]}</span>
      {onglet !== "memoire" && !comparaison && <span className="rc-titre-mobile" title={titre(objet)}>{titre(objet)}</span>}
      {source.demo && <span className="rc-demo">Démo</span>}
      <div className="rc-actions">
        <button type="button" className="rc-bouton rc-discuter" aria-label="En discuter" title="En discuter"
          disabled={!!edition || attente || !!comparaison}
          onClick={() => aller("conversations", { carte: objet.id, fil: "nouveau" })}>
          <MessagesSquare size={17} aria-hidden/><span>En discuter</span>
        </button>
        <button type="button" className="rc-bouton rc-accent" aria-label="Préparer une mission avec cette carte"
          disabled={!!edition || attente || !!comparaison} onClick={() => proposer(objet)}><Orbit size={17}/>Mission</button>
        <button type="button" className="rc-rond" aria-label="Fermer la fiche" disabled={attente} onClick={fermerFiche}><X size={19}/></button>
      </div>
    </header>
    <div className="rc-grille">
      <section className="rc-page">
        <div className="rc-infos">
          {objet.priorite && <span className="rc-priorite">{objet.priorite}</span>}
          <span>{dateHeure(objet.maj)}</span>
          {tache && <span className="rc-statut-tache" data-terminee={terminee}>{terminee ? "Terminée" : "À faire"}</span>}
          {!!objet.verrouille && <LockKeyhole size={15} aria-label="Carte verrouillée"/>}
          {texte && !edition && !comparaison && !objet.verrouille && <button type="button" className="rc-lien"
            aria-label="Modifier le texte" onClick={() => {
              changer("memoire");
              editer({ base: objet.version, initial: objet.contenu, texte: objet.contenu });
            }}><Pencil size={15}/>Modifier</button>}
        </div>
        <h2 tabIndex={-1} ref={titreRef} title={titre(objet)}>{titre(objet)}</h2>
        {comparaison ? <Comparaison key={objet.version + "-" + comparaison.version} objet={objet}
          choix={comparaison} retour={() => choisir(null)} restaurer={ecrire} attente={attente}/> :
        edition ? <>
          <textarea className="rc-edition" aria-label="Contenu de la carte" autoFocus maxLength={50000} readOnly={attente}
            value={edition.texte} onChange={e => { quitter(false); editer({ ...edition, texte: e.target.value }); }}
            onKeyDown={e => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (!conflit && modifie && !abandon) void ecrire();
              }
            }}/>
          {conflit && <div className="rc-conflit">
            <strong>La carte a changé. Ton brouillon est conservé.</strong>
            <p>Texte actuel sur le Board</p><pre>{objet.contenu || "Texte vide"}</pre>
            {!objet.verrouille && <button type="button" className="rc-lien" onClick={() => {
              editer({ ...edition, initial: objet.contenu, base: objet.version }); signaler("");
            }}>Reprendre mon brouillon sur cette version</button>}
          </div>}
          {abandon ? <div className="rc-restaurer">
            <p>Fermer et perdre le texte non enregistré ?</p>
            <div className="rc-actions">
              <button className="rc-bouton" onClick={() => quitter(false)}>Continuer</button>
              <button className="rc-bouton" onClick={fermer}>Abandonner</button>
            </div>
          </div> : <div className="rc-actions rc-enregistrer">
            <span className="rc-aide">{edition.texte.length.toLocaleString("fr-FR")} / 50 000</span>
            <button type="button" className="rc-bouton" disabled={attente} onClick={() => { editer(null); signaler(""); }}>Annuler</button>
            <button type="button" className="rc-bouton rc-accent" disabled={!modifie || !!conflit || attente || !!objet.verrouille}
              onClick={ecrire}><Check size={16}/>Enregistrer</button>
          </div>}
        </> : <>
          <div className="rc-defile rc-lecture">
            <ContenuCarte objet={objet} demo={source.demo}/>
            {objet.meta.tags?.length ? <div className="rc-etiquettes">{objet.meta.tags.map((t, i) => <span key={i}>#{t}</span>)}</div> : null}
          </div>
          <footer className="rc-pied">
            <button type="button" className="rc-lien" disabled={attente} onClick={() => localiser(objet.parent_id || objet.id)}>
              <Crosshair size={16}/>{objet.parent_id ? "Voir le dossier" : "Voir sur le Board"}
            </button>
            {tache && <button type="button" className="rc-bouton rc-terminer" onClick={basculerTache}
              aria-label={terminee ? "Rouvrir la tâche" : "Terminer la tâche"}
              aria-busy={attente} disabled={attente || !!objet.verrouille}>
              {terminee ? <RotateCcw size={16} aria-hidden/> : <CircleCheck size={16} aria-hidden/>}
              {terminee ? "Rouvrir" : "Terminer"}
            </button>}
            {texte && <button type="button" className="rc-lien" onClick={() => changer("versions")}><History size={15}/>Version {objet.version}</button>}
          </footer>
        </>}
      </section>
      <div className="rc-onglets" role="tablist" aria-label="Ressources de la carte" onKeyDown={e => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
        const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
        const cible = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
        tabs[cible]?.focus();
        tabs[cible]?.click();
      }}>
        {onglets.map(([cle, nom, Symbole]) => <button type="button" key={cle} role="tab" aria-selected={cle === onglet}
          aria-controls={ongletId} id={ongletId + cle} tabIndex={cle === onglet ? 0 : -1} disabled={attente || !!edition}
          onClick={() => changer(cle)}><Symbole size={15} aria-hidden/>{nom}</button>)}
      </div>
      <div className="rc-aside" role="tabpanel" id={ongletId} aria-labelledby={ongletId + onglet} inert={!!edition || attente}>
        {onglet === "memoire" && <div className="rc-volet"><MemoireCarte objet={objet} etat={etat} ouvrir={ouvrir}/></div>}
        {onglet === "discussion" && <FilCarte actualiser={actualiser} source={source} objet={objet} tick={tick} brouillons={brouillons}
          proposer={commentaire => proposer(objet, commentaire)}/>}
        {onglet === "versions" && <div className="rc-volet">
          <VersionsCarte source={source} objet={objet} choix={choix} choisir={v => { signaler(""); choisir(v); }}/>
        </div>}
      </div>
    </div>
    {message && <p className="rc-notice" role="status"><Check size={17}/>{message}</p>}
    {erreur && <div className="rc-alerte" role="alert">{erreur}<button className="rc-rond" aria-label="Masquer l’erreur" onClick={() => signaler("")}><X size={16}/></button></div>}
  </div>;
}
