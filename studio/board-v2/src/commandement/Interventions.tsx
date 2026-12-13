import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Check, CircleStop, FileCheck2, MessageSquareText, ShieldCheck, X } from "lucide-react";
import type { Source } from "../api";
import type { Approbation, ObjetBoard } from "../types";
import { dateHeure } from "../lib/format";
import { useStudioNavigation } from "../product/routing";
import type { Resultat } from "./missions";

interface Actions {
  source: Source;
  fermer: () => void;
  actualiser: (texte: string, id?: string) => Promise<void>;
}

function Fenetre({ titre, icone, fermer, children }: {
  titre: string; icone: ReactNode; fermer: () => void;
  children: (soumettre: (action: () => Promise<void>) => void, attente: boolean) => ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const verrou = useRef(false);
  const [attente, patienter] = useState(false);
  const [erreur, signaler] = useState("");
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const soumettre = async (action: () => Promise<void>) => {
    if (verrou.current) return;
    verrou.current = true;
    patienter(true);
    signaler("");
    try { await action(); }
    catch (e) { signaler(e instanceof Error ? e.message : "Action impossible. Actualise la mission."); }
    finally { patienter(false); verrou.current = false; }
  };
  return <dialog className="mc-dialogue" aria-labelledby={id} ref={ref}
    onCancel={e => { e.preventDefault(); if (!verrou.current) fermer(); }}>
    <header>{icone}<h2 id={id}>{titre}</h2>
      <button className="mc-icone" aria-label="Fermer" disabled={attente} onClick={fermer}><X/></button>
    </header>
    <div className="mc-corps">{children(soumettre, attente)}</div>
    {erreur && <p role="alert">{erreur}</p>}
  </dialog>;
}

export function Annulation({ source, id, objectif, fermer, actualiser }: Actions & { id: string; objectif: string }) {
  return <Fenetre titre="Annuler la mission" icone={<CircleStop/>} fermer={fermer}>
    {(envoyer, attente) => <>
      <strong>{objectif}</strong>
      <p>L’annulation arrête le traitement des tâches restantes. Les résultats déjà reçus restent sur le Board.
        Un appel en cours chez un fournisseur peut encore être facturé.</p>
      <footer>
        <button disabled={attente} onClick={fermer}>Garder la mission</button>
        <button className="mc-danger" disabled={attente} onClick={() => envoyer(async () => {
          await source.annulerMission(id);
          await actualiser("État de la mission actualisé");
          fermer();
        })}>Confirmer l’annulation</button>
      </footer>
    </>}
  </Fenetre>;
}

function afficherTravail(texte: string) {
  try { return JSON.stringify(JSON.parse(texte), null, 2); } catch { return texte; }
}

export function Autorisation({ source, demande, objectif, fermer, actualiser }: Actions & { demande: Approbation; objectif: string }) {
  const propre = !source.demo && demande.demandeur === "studio:humain";
  return <Fenetre titre="Examiner la demande" icone={<ShieldCheck/>} fermer={fermer}>
    {(envoyer, attente) => {
      const decider = (accord: boolean) => envoyer(async () => {
        await source.decider(demande.id, accord);
        await actualiser(accord ? "Demande approuvée" : "Demande refusée");
        fermer();
      });
      return <>
        <strong>{objectif}</strong>
        <p>{demande.demandeur} · {demande.niveau} · {dateHeure(demande.cree)}</p>
        <pre tabIndex={0}>{afficherTravail(demande.travail)}</pre>
        {propre ? <p>Tu es à l’origine de cette demande. Une autre personne habilitée doit la traiter.</p>
          : <p>{source.demo ? "Décision simulée. Aucun agent ne sera lancé." :
            "Approuver autorise cette tâche à s’exécuter. Refuser annule la tâche."}</p>}
        {!propre && <footer>
          <button className="mc-danger" disabled={attente} onClick={() => decider(false)}>Refuser</button>
          <button className="mc-primaire" disabled={attente} onClick={() => decider(true)}><Check/>Approuver</button>
        </footer>}
      </>;
    }}
  </Fenetre>;
}

export function Lecture({ source, resultat, titre, carte, fermer, actualiser }: Actions & {
  resultat: Resultat; titre: string; carte?: ObjetBoard;
}) {
  const { aller } = useStudioNavigation();
  const [avis, commenter] = useState("");
  // La fenêtre présente une version précise. Un flux concurrent ne doit jamais changer silencieusement la cible.
  const [version] = useState(carte?.version);
  const [demande, ouvrir] = useState(carte?.relecture);
  const obsolete = carte?.version !== version || carte?.relecture?.id !== demande?.id
    || carte?.relecture?.statut !== demande?.statut;
  const modifie = carte?.type === "note" && carte.contenu !== resultat.contenu;
  return <Fenetre titre="Lire le livrable" icone={<FileCheck2/>} fermer={fermer}>
    {(envoyer, attente) => {
      const rendre = (verdict: "pret" | "corrections") => envoyer(async () => {
        if (!carte || !demande || obsolete) return;
        await source.relecture(carte.id, "rendre", { verdict, avis: avis.trim(), version, relecture_id: demande.id });
        await actualiser(verdict === "pret" ? "Livrable validé" : "Corrections demandées", carte.id);
        fermer();
      });
      return <>
        <strong>{titre}</strong>
        <p>{source.demo || !!resultat.factice ? "Résultat simulé · " : ""}{resultat.revue === "acceptee"
          ? "Contrôle automatique réussi" : "Résultat écarté par le contrôle automatique"}</p>
        <pre tabIndex={0}>{resultat.contenu}</pre>
        {carte && <button className="mc-lien" disabled={attente} onClick={() => aller("board", { carte: carte.id })}>
          Voir la carte sur le Board <ArrowUpRight/></button>}
        {modifie ? <p>La carte diffère de ce résultat. Ouvre sa version actuelle sur le Board pour la relire.</p>
          : obsolete ? <p role="alert">Cette relecture a changé. Ferme puis rouvre le livrable.</p>
          : carte && (demande?.statut === "demandee" ? <>
            <label>Avis de relecture<textarea rows={3} maxLength={2000} value={avis} disabled={attente}
              placeholder="Précise les corrections souhaitées…" onChange={e => commenter(e.target.value)}/></label>
            <footer>
              <button disabled={attente} onClick={() => rendre("corrections")}>Demander des corrections</button>
              <button className="mc-primaire" disabled={attente} onClick={() => rendre("pret")}><Check/>Valider le livrable</button>
            </footer>
          </> : <>
            {demande?.statut === "rendue" && <p>{demande.verdict === "pret" ? "Livrable validé" : "Corrections demandées"}
              {demande.avis && " · " + demande.avis}</p>}
            <footer><button className="mc-primaire" disabled={attente} onClick={() => envoyer(async () => {
              const r = await source.relecture(carte.id, "demander", { version });
              await actualiser("Relecture ouverte", carte.id);
              ouvrir(r);
            })}><MessageSquareText/>{demande?.statut === "rendue" ? "Nouvelle relecture" : "Demander une relecture"}</button></footer>
          </>)}
      </>;
    }}
  </Fenetre>;
}
