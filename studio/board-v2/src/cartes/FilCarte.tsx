import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, MessageCircle, Target } from "lucide-react";
import type { Source } from "../api";
import { afficher } from "../commandes/raccourcis";
import { dateHeure, ilya } from "../lib/format";
import type { ObjetBoard } from "../types";
import "./fil-carte.css";

interface Props {
  source: Source;
  objet: ObjetBoard;
  tick: number;
  actualiser: (id: string) => Promise<void>;
  proposer: (texte: string) => void;
  brouillons: Map<string, string>;
}

type Messages = Awaited<ReturnType<Source["commentaires"]>>;
const LIMITE = 4000;
const ACTION = "Préparer une mission avec ce commentaire";

// Un envoi peut survivre à un changement d’onglet. À sa réouverture le fil suit
// la même promesse, sans nouvelle écriture ni partage entre deux Boards.
const enCours = new WeakMap<Props["brouillons"], Map<string, Promise<boolean>>>();

function initiales(nom: string) {
  const mots = nom.match(/[\p{L}\p{N}]+/gu) ?? [];
  return mots.slice(0, 2).map(m => Array.from(m)[0]).join("").toUpperCase() || "·";
}

function Message({ message, proposer }: { message: Messages[number]; proposer: Props["proposer"] }) {
  const { auteur, texte, cree } = message;
  const nom = auteur === "studio:humain" ? "Membre du Studio" : auteur.trim() || "Anonyme";
  const date = new Date(cree * 1000);
  return <li className="rc-fil-message">
    <div className="rc-fil-entete">
      <span className="rc-fil-avatar" aria-hidden>{initiales(nom)}</span>
      <bdi title={nom}>{nom}</bdi>
      {Number.isFinite(date.getTime()) && <time dateTime={date.toISOString()} title={dateHeure(cree)}>{ilya(cree)}</time>}
    </div>
    <p dir="auto">{texte}</p>
    <button type="button" className="rc-fil-mission" aria-label={ACTION} title={ACTION}
      onClick={() => proposer(texte)}><Target aria-hidden />Préparer une mission</button>
  </li>;
}

export function FilCarte(props: Props) {
  // Un changement de carte remplace d’un coup les messages et le brouillon visibles.
  return <Discussion key={JSON.stringify([props.source.demo, props.source.espace, props.objet.id])} {...props} />;
}

function Discussion({ source, objet: { id }, tick, proposer, actualiser, brouillons }: Props) {
  const [messages, setMessages] = useState<Messages | null>(null);
  const [erreurLecture, setErreurLecture] = useState(false);
  const [revision, setRevision] = useState(0);
  const [texte, setTexte] = useState(() => brouillons.get(id) ?? "");
  const [envoi, setEnvoi] = useState(() => enCours.get(brouillons)?.get(id));
  const [resultat, setResultat] = useState<"envoye" | "echec" | null>(null);
  const liste = useRef<HTMLDivElement>(null);
  const champ = useRef<HTMLTextAreaElement>(null);
  const suivre = useRef(true);
  // Une frappe dans le brouillon ne doit pas recalculer les dates de tout le fil.
  const lignes = useMemo(() => messages?.map(m => <Message key={m.id} message={m} proposer={proposer} />), [messages, proposer]);

  useEffect(() => {
    let actuel = true;
    source.commentaires(id).then(lignes => {
      if (!actuel) return;
      // La démo garde une liste mutable. Le fil affiche un instantané.
      setMessages([...lignes]);
      setErreurLecture(false);
    }).catch(() => { if (actuel) setErreurLecture(true); });
    return () => { actuel = false; };
  }, [source, id, tick, revision]);

  useLayoutEffect(() => {
    const el = liste.current;
    if (el && suivre.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!envoi) return;
    let actuel = true;
    envoi.then(ok => {
      if (!actuel) return;
      setEnvoi(undefined);
      setResultat(ok ? "envoye" : "echec");
      if (ok) {
        setTexte(brouillons.get(id) ?? "");
        suivre.current = true;
        setRevision(r => r + 1);
      }
    });
    return () => { actuel = false; };
  }, [envoi, brouillons, id]);

  function envoyer() {
    if (!texte.trim() || envoi || texte.length > LIMITE) return;
    const attentes = enCours.get(brouillons) ?? new Map<string, Promise<boolean>>();
    if (attentes.has(id)) return;
    champ.current?.focus({ preventScroll: true });
    setResultat(null);
    const requete = source.commenter(id, texte.trim()).then(() => {
      if (brouillons.get(id) === texte) brouillons.delete(id);
      // Le commentaire est déjà envoyé, même si la relecture du compteur échoue.
      void actualiser(id).catch(() => undefined);
      return true;
    }, () => false).finally(() => attentes.delete(id));
    attentes.set(id, requete);
    enCours.set(brouillons, attentes);
    setEnvoi(requete);
  }

  return <div className="rc-fil" onPaste={e => e.stopPropagation()}>
    <div className="rc-fil-liste" role="region" aria-label="Commentaires" tabIndex={0} ref={liste}
      onScroll={e => {
        const el = e.currentTarget;
        suivre.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
      }}>
      {messages === null && !erreurLecture && <p role="status">Chargement des commentaires…</p>}
      {messages?.length === 0 && !erreurLecture && <div className="rc-fil-vide">
        <MessageCircle aria-hidden /><p>Aucun commentaire pour le moment.</p>
      </div>}
      {lignes && lignes.length > 0 && <ol>{lignes}</ol>}
      {erreurLecture && <div className="rc-fil-erreur" role="alert">
        Lecture des commentaires impossible.
        <button type="button" onClick={() => setRevision(r => r + 1)}>Réessayer</button>
      </div>}
    </div>
    <form className="rc-fil-saisie" onSubmit={e => { e.preventDefault(); e.stopPropagation(); envoyer(); }}>
      <textarea ref={champ} aria-label="Nouveau commentaire" placeholder="Écrire un commentaire…"
        value={texte} rows={2} maxLength={LIMITE} readOnly={!!envoi}
        onChange={e => {
          const valeur = e.target.value;
          if (valeur) brouillons.set(id, valeur);
          else brouillons.delete(id);
          setTexte(valeur);
          setResultat(null);
        }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
          e.stopPropagation();
          e.preventDefault();
          if (!e.repeat) envoyer();
        }} />
      <div className="rc-fil-actions">
        {resultat === "echec"
          ? <span className="rc-fil-erreur" role="alert">Envoi impossible. Réessaie.</span>
          : <span role="status">{envoi ? "Envoi…" : resultat === "envoye" ? "Envoyé" :
            texte.length >= LIMITE - 200 ? `${texte.length} / ${LIMITE}` : <kbd>{afficher("mod+entree")}</kbd>}</span>}
        <button type="submit" aria-label="Commenter" aria-keyshortcuts="Control+Enter Meta+Enter"
          disabled={!texte.trim() || !!envoi}><span>Commenter</span><ArrowUp aria-hidden /></button>
      </div>
    </form>
  </div>;
}
