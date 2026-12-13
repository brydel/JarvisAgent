import { useEffect, useRef, useState } from "react";
import {
  Activity, ArrowUpRight, Check, ChevronDown, ChevronRight, CircleDashed, CircleStop, Clock3, FileText,
  Layers, ListChecks, MessageCircle, MessagesSquare, ShieldCheck, Users,
} from "lucide-react";
import type { Inspection, Source } from "../api";
import { Avatar } from "../components/Avatar";
import type { DonneesBoard } from "../donnees/useBoard";
import { PreuveMission } from "../fichiers/PreuveMission";
import "../fichiers/journal-memoire.css";
import { dateCourte, dateHeure, libelleTache } from "../lib/format";
import { useStudioNavigation } from "../product/routing";
import type { Approbation } from "../types";
import { Annulation, Autorisation, Lecture } from "./Interventions";
import { carteResultat, fournisseur, role, statut, titreEvenement, type CarteMission, type Tache } from "./missions";
import { Rosace } from "./Rosace";

interface Props {
  source: Source;
  carte: CarteMission;
  board: DonneesBoard;
  demandes: Approbation[];
  relance: number;
  avertir: (texte: string) => void;
  sansExecutant: boolean;
}

// Les rafales du flux ne doivent ni ouvrir plusieurs inspections en parallèle, ni annuler une lecture lente.
// Suivi est monté par identifiant de mission. Une lecture terminée après un changement de projet est ignorée.
function useInspection(source: Source, id: string, revision: string) {
  const [detail, recevoir] = useState<Inspection>();
  const [erreur, signaler] = useState("");
  const demander = useRef<() => void>(() => {});
  useEffect(() => {
    const controle = new AbortController();
    let enCours = false, attente = false, delai: number | undefined;
    const charger = async () => {
      enCours = true;
      attente = false;
      try {
        const d = await source.inspection(id, controle.signal);
        if (d.id !== id) throw new Error("Mission introuvable.");
        if (!controle.signal.aborted) { recevoir(d); signaler(""); }
      } catch (e) {
        if (!controle.signal.aborted) signaler(e instanceof Error ? e.message : "Suivi indisponible.");
      } finally {
        enCours = false;
        if (attente && !controle.signal.aborted) demander.current();
      }
    };
    demander.current = () => {
      if (enCours) { attente = true; return; }
      delai ??= window.setTimeout(() => { delai = undefined; void charger(); }, 220);
    };
    void charger();
    return () => { controle.abort(); window.clearTimeout(delai); };
  }, [source, id]);
  const ancienne = useRef(revision);
  useEffect(() => {
    if (ancienne.current !== revision) { ancienne.current = revision; demander.current(); }
  }, [revision]);
  return { detail, erreur, relire: () => demander.current() };
}

function Etat({ valeur }: { valeur: string }) {
  return <span className="mc-etat" data-etat={valeur}>
    {valeur === "SUCCEEDED" ? <Check/> : valeur === "WAITING_APPROVAL" ? <ShieldCheck/>
      : valeur === "QUEUED" ? <Clock3/> : <i/>}<span>{statut(valeur)}</span>
  </span>;
}

const RESULTATS: Record<string, string> = {
  reussi: "Réussi", echec: "Échec", fournisseur_indisponible: "Fournisseur indisponible", annule: "Annulé",
};

function LigneTache({ t, fournisseurPrevu }: { t: Tache; fournisseurPrevu?: string }) {
  const [ouvert, ouvrir] = useState(false);
  const titre = libelleTache(t);
  const nom = role(t);
  const moteur = fournisseur(t.fournisseur_choisi || t.fournisseur || fournisseurPrevu);
  return <li className="mc-tache">
    <button aria-expanded={ouvert} onClick={() => ouvrir(!ouvert)}>
      <Avatar id={t.id} role={nom} taille={42}/>
      <span><strong>{t.libelle || nom}</strong>
        <small>{nom !== titre ? nom + " · " : ""}{moteur} · {t.niveau}</small>
      </span>
      <Etat valeur={t.statut}/><ChevronDown className="mc-chevron"/>
    </button>
    {ouvert && <div className="mc-traces">
      {t.raison && <p>{t.raison}</p>}
      <p>{t.tentatives.length} tentative{t.tentatives.length > 1 ? "s" : ""} · {t.essais_max} essais maximum</p>
      {t.tentatives.map(a => <div key={a.id}>
        <strong>{a.executant_nom || fournisseur(a.fournisseur)} · {a.issue ? RESULTATS[a.issue] ?? a.issue.replaceAll("_", " ") : "En cours"}</strong>
        <p>{dateHeure(a.debut)}{a.fin ? " — " + dateHeure(a.fin) : ""}</p>
      </div>)}
      {t.travail?.document && <details><summary>Brief transmis</summary><pre tabIndex={0}>{t.travail.document}</pre></details>}
    </div>}
  </li>;
}

function Journal({ detail }: { detail: Inspection }) {
  const [limite, etendre] = useState(6);
  const { aller } = useStudioNavigation();
  const lignes = detail.chronologie;
  return <>
    {!lignes.length && <p>Aucune activité enregistrée.</p>}
    <ol className="mc-evenements">{lignes.slice(-limite).reverse().map(e => <li key={e.seq}>
      <button onClick={() => aller("missions", { mission: detail.id, evenement: String(e.seq),
        ...(e.tache_id && { etape: e.tache_id }) })}>
        <span><strong>{titreEvenement(e, detail)}</strong><small>{dateHeure(e.ts)} · #{e.seq}</small></span><ChevronRight/>
      </button>
    </li>)}</ol>
    {limite < lignes.length && <button className="mc-lien" onClick={() => etendre(n => n + 12)}>Voir plus d’activité</button>}
  </>;
}

type Intervention = { type: "annuler" } | { type: "autoriser" | "lire"; id: string };

export function Suivi({ source, carte, board, demandes, relance, avertir, sansExecutant }: Props) {
  const m = carte.mission;
  const { aller, parametres } = useStudioNavigation();
  const [intervention, ouvrir] = useState<Intervention>();
  const [journal, montrer] = useState(false);
  const dernier = board.evenements.findLast(e => e.mission_id === m.id)?.seq;
  const revision = JSON.stringify([relance, dernier, m.statut, m.approbations_en_attente, m.taches.map(t => [t.statut, t.essais])]);
  const { detail, erreur, relire } = useInspection(source, m.id, revision);
  const objets = board.etat!.objets;
  const sequence = Number(parametres.get("evenement"));
  const cible = parametres.get("mission") === m.id && Number.isSafeInteger(sequence) && sequence > 0
    ? { sequence, etape: parametres.get("etape") || undefined, tentative: parametres.get("tentative") || undefined } : undefined;
  const etat = m.statut === "OPEN" ? detail?.statut ?? m.statut : m.statut;
  const actifs = m.taches.filter(t => ["LEASED", "RUNNING"].includes(t.statut)).length;
  const actions = {
    source, fermer: () => ouvrir(undefined),
    actualiser: async (texte: string, id?: string) => {
      await board.sync.lireMaintenant(id ? [carte.id, id] : [carte.id]);
      board.rafraichirApprobations();
      relire();
      avertir(texte);
    },
  };
  const livrables = (detail?.artefacts ?? []).map(a => {
    const t = detail?.taches.find(t => t.id === a.tache_id);
    const titre = t ? t.libelle || role(t) : "Rapport";
    return { resultat: a, titre, carte: carteResultat(a, carte, objets, detail!.artefacts.length) };
  });
  const lecture = intervention?.type === "lire" && livrables.find(l => l.resultat.id === intervention.id);
  const decision = intervention?.type === "autoriser" && demandes.find(d => d.id === intervention.id);
  const description = detail?.description || carte.meta.description;
  return <>
    <article className="mc-hero" aria-label={m.objectif}>
      <Rosace faites={m.faites} total={m.total}/>
      <div className="mc-presentation">
        <div className="mc-infos"><Etat valeur={etat}/>{carte.priorite && <span>{carte.priorite}</span>}
          <span>{dateCourte(m.cree)}</span></div>
        <h2>{m.objectif}</h2>
        {description && <p>{description}</p>}
        <div className="mc-outils">
          <button onClick={() => aller("board", { carte: carte.id })}><Layers/>Voir sur le Board<ArrowUpRight/></button>
          <button className="mc-discuter" aria-label="En discuter" title="En discuter"
            onClick={() => aller("conversations", { carte: carte.id, fil: "nouveau" })}>
            <MessagesSquare aria-hidden/><span>En discuter</span>
          </button>
          {etat === "OPEN" && carte.type === "mission" &&
            <button className="mc-stop" aria-label="Annuler la mission" title="Annuler la mission"
              onClick={() => ouvrir({ type: "annuler" })}><CircleStop/></button>}
        </div>
      </div>
    </article>
    {erreur && <div role="alert" className="mc-erreur">{erreur}<button className="mc-lien" onClick={relire}>Réessayer</button></div>}
    {cible && detail && <PreuveMission detail={detail} cible={cible}/>}
    <div className="mc-grille">
      <section className="mc-bloc mc-equipe">
        <header><Users/><h3>Équipe</h3><span className="mc-nombre">{m.total}</span>
          {actifs > 0 && <small>{actifs} en activité</small>}
        </header>
        {sansExecutant && m.taches.some(t => t.statut === "QUEUED" && t.type === "analyse_document") &&
          <p className="mc-attention">Aucun exécutant d’analyse actif lors de la dernière vérification. Les tâches restent en attente.</p>}
        {!detail && !erreur && <p role="status">Chargement des tâches…</p>}
        {detail && <ul>{detail.taches.map(t => <LigneTache key={t.id} t={t}
          fournisseurPrevu={m.taches.find(x => x.id === t.id)?.fournisseur}/>)}</ul>}
      </section>
      {demandes.length > 0 && <section className="mc-decision mc-bloc">
        <header><ShieldCheck/><h3>À valider</h3><span className="mc-nombre">{demandes.length}</span></header>
        {demandes.map(d => <div key={d.id}>
          <span><strong>{libelleTache(m.taches.find(t => t.id === d.tache_id) ?? d)}</strong>
            <small>{d.demandeur} · {d.niveau}</small>
          </span>
          <button className="mc-action" aria-label="Examiner la demande"
            onClick={() => ouvrir({ type: "autoriser", id: d.id })}>Examiner <ChevronRight/></button>
        </div>)}
      </section>}
      <section className="mc-bloc mc-ressources">
        <header>
          <button aria-pressed={!journal} onClick={() => montrer(false)}><ListChecks/>Livrables
            <span className="mc-nombre">{livrables.length}</span></button>
          <button aria-pressed={journal} onClick={() => montrer(true)}><Activity/>Activité</button>
        </header>
        {detail && (journal ? <Journal detail={detail}/> : <>
          {livrables.length === 0 && <p className="mc-attente"><CircleDashed/>Aucun livrable reçu.</p>}
          {livrables.map(l => {
            const r = l.carte?.relecture;
            const verdict = l.carte?.type === "note" && l.carte.contenu !== l.resultat.contenu
              ? "Carte modifiée" : r?.statut === "rendue" ? r.verdict === "pret" ? "Validé" : "Corrections demandées"
              : r?.statut === "demandee" ? "Relecture ouverte" : l.resultat.revue !== "acceptee" ? "Contrôle refusé"
                : l.carte ? "À relire" : "Résultat";
            const extrait = livrables.length === 1 && demandes.length > 0
              ? l.resultat.contenu.slice(0, 320).replace(/[*_#]/g, "").trim() : "";
            return <button key={l.resultat.id} className="mc-rapport" aria-label={"Lire le livrable · " + l.titre}
              onClick={() => ouvrir({ type: "lire", id: l.resultat.id })}>
              <span className="mc-doc">{r?.statut === "demandee" ? <MessageCircle/> : <FileText/>}</span>
              <span><strong>{l.titre}</strong><small>{verdict}{l.resultat.factice ? " · Simulation" : " · " + fournisseur(l.resultat.fournisseur)}</small></span>
              <ChevronRight/>
              {extrait && <span className="mc-extrait" aria-hidden>{extrait}</span>}
            </button>;
          })}
        </>)}
      </section>
    </div>
    {intervention?.type === "annuler" && etat === "OPEN" && <Annulation {...actions} id={m.id} objectif={m.objectif}/>}
    {decision && <Autorisation {...actions} demande={decision} objectif={m.objectif}/>}
    {lecture && <Lecture {...actions} {...lecture}/>}
  </>;
}
