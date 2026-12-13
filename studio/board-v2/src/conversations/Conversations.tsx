import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight, Bookmark, ChevronRight, History, MessagesSquare, RefreshCw, SquarePen,
} from "lucide-react";
import type { Source } from "../api";
import { useBoard, type DonneesBoard } from "../donnees/useBoard";
import { origineConversation } from "../cartes/conversation";
import { ProductNav } from "../product/ProductNav";
import { useStudioNavigation } from "../product/routing";
import { dateCourte } from "../lib/format";
import { Compositeur } from "./Compositeur";
import { Dialogue, Pieces, Promotion } from "./Dialogues";
import { Echange } from "./Echange";
import { normaliser } from "./texte";
import { useDiscussion } from "./useDiscussion";
import type { Discussion, Nature, Tour } from "./types";
import "./conversations.css";

function Historique({ discussion, filtre, ouvrir }: {
  discussion?: Discussion; filtre: string; ouvrir: (fil: string) => void;
}) {
  const fils = discussion?.fils.filter(f => normaliser(f.titre).includes(normaliser(filtre)));
  return <div className="cv-historique">
    <h3>{filtre.trim() ? "Résultats" : "Récemment"}</h3>
    {fils?.map(f => <button key={f.id} aria-current={discussion?.fil === f.id ? "page" : undefined} onClick={() => ouvrir(f.id)}>
      <MessagesSquare/><span><strong>{f.titre}</strong><small>{dateCourte(f.maj)}</small></span>
    </button>)}
    {fils?.length === 0 && <p>{filtre.trim() ? "Aucun titre correspondant." : "Tes conversations apparaîtront ici."}</p>}
  </div>;
}

// Des courbes entrelacées à l'image du fil de la rosace de Missions.
function Ruban() {
  return <svg className="cv-ruban" viewBox="0 0 320 156" fill="none" aria-hidden>
    {Array.from({ length: 30 }, (_, i) => <path key={i} stroke="currentColor" strokeWidth=".75"
      d={`M-8 ${122 - i * 2} C74 ${-66 + i * 8} 143 ${240 - i * 6} 219 ${81 + i} S322 ${-24 + i * 4} 354 ${62 + i}`}/>)}
  </svg>;
}

function Fil({ source, board, fil, initiale, cible, filtre, chercher }: {
  source: Source; board: DonneesBoard; fil?: string; initiale?: string; cible?: string; filtre: string; chercher: (s: string) => void;
}) {
  const { discussion: d, alerte, chargement, relire, chargerPage, ajouter, capacite } = useDiscussion(source, fil);
  const { aller } = useStudioNavigation();
  const [dialogue, afficher] = useState<"historique" | "decisions" | { tour: Tour; nature: Nature } | null>(null);
  const fils = useRef<HTMLDivElement>(null);
  const ancre = useRef<{ haut: number; hauteur: number } | null>(null);
  const fin = useRef(true);
  const premier = useRef(true);
  const origine = useRef(cible);
  const objets = board.etat?.objets;
  const index = useMemo(() => new Map(objets?.map(o => [o.id, o])), [objets]);
  const decisions = useMemo(() => (objets ?? []).filter(o => origineConversation(o)?.nature === "decision")
    .sort((a, b) => b.cree - a.cree), [objets]);
  const titre = d?.fils.find(f => f.id === d.fil)?.titre;
  const convertir = useCallback((tour: Tour, nature: Nature) => afficher({ tour, nature }), []);
  function ouvrir(id: string) {
    chercher(""); afficher(null); aller("conversations", { fil: id });
  }
  const historique = <Historique discussion={d} filtre={filtre} ouvrir={ouvrir}/>;
  const nouvelle = <button className="cv-nouvelle" title="Nouvelle conversation" aria-label="Nouvelle conversation"
    onClick={() => ouvrir("nouveau")}><SquarePen/><span>Nouvelle conversation</span></button>;
  const signets = <button className="cv-decisions" aria-label="Décisions du projet" title="Décisions du projet" onClick={() => afficher("decisions")}>
    <Bookmark/><span>Décisions du projet</span>{decisions.length > 0 ? <b>{decisions.length}</b> : <ChevronRight/>}
  </button>;

  useLayoutEffect(() => {
    const element = fils.current;
    if (!element || !d) return;
    if (premier.current) {
      premier.current = false;
      if (!fil && d.fil) {
        const u = new URL(location.href);
        u.searchParams.set("fil", d.fil);
        history.replaceState(null, "", u);
      }
      if (!origine.current && d.tours.length === 1) return;
    }
    if (origine.current) {
      const cible = Array.from(element.querySelectorAll<HTMLElement>("[data-tour]")).find(n => n.dataset.tour === origine.current);
      if (cible) {
        cible.scrollIntoView({ block: "center" });
        origine.current = undefined;
        ancre.current = null;
        return;
      }
    }
    if (ancre.current) {
      element.scrollTop = ancre.current.haut + element.scrollHeight - ancre.current.hauteur;
      ancre.current = null;
    } else if (fin.current) element.scrollTop = element.scrollHeight;
  }, [d, fil]);
  const precedents = () => {
    const element = fils.current!;
    ancre.current = { haut: element.scrollTop, hauteur: element.scrollHeight };
    void chargerPage(d?.avant ?? undefined);
  };
  const chercherFil = (s: string) => {
    chercher(s);
    if (s && matchMedia("(max-width: 800px)").matches) afficher("historique");
  };
  const fermer = () => { afficher(null); chercher(""); };

  return <>
    <ProductNav source={source} espaces={board.espaces} recherche={filtre} setRecherche={chercherFil}/>
    <main className="cv-cadre" id="contenu-produit">
      <aside className="cv-rail">
        <h1>Conversations</h1>
        {nouvelle}
        {historique}
        <div className="cv-socle"><Ruban/>{signets}</div>
      </aside>
      <section className="cv-fil" aria-label="Conversation">
        <header className="cv-entete">
          <button className="cv-rond cv-histo" aria-label="Historique des conversations" onClick={() => afficher("historique")}><History/></button>
          <h2 title={titre}>{titre ?? (d ? "Nouvelle conversation" : "Conversations")}</h2>
          <button className="cv-rond cv-actualiser" disabled={chargement} title="Actualiser" aria-label="Actualiser la conversation"
            onClick={() => { relire(); void board.recharger(); }}><RefreshCw/></button>
          {signets}{nouvelle}
        </header>
        {(alerte || board.erreur) && <p role="alert">{alerte || board.erreur} <button onClick={() => ouvrir("nouveau")}>Nouveau fil <ArrowUpRight/></button></p>}
        <div className="cv-echanges" ref={fils} onScroll={e => {
          const n = e.currentTarget;
          fin.current = n.scrollHeight - n.scrollTop - n.clientHeight < 72;
        }}>
          {d?.avant && <button className="cv-anciens" disabled={chargement} onClick={precedents}>Charger les échanges précédents</button>}
          {cible && d && !d.tours.some(t => t.id === cible) && <p role="status">
            {d.avant ? "L’échange recherché est plus ancien." : "Cet échange est introuvable."}
          </p>}
          {d?.tours.map(t => <Echange key={t.id} tour={t} objets={index} selection={cible === t.id} convertir={convertir}/>)}
          {d && !d.tours.length && <div className="cv-vide">
            <Ruban/><h3>Par où commence-t-on ?</h3>
            <p>Choisis un agent avec @ ou joins une carte du Board.</p>
          </div>}
          {!d && chargement && <p role="status">Ouverture du fil…</p>}
        </div>
        {capacite && (!capacite.max_agents || capacite.arret_urgence || !capacite.executants_actifs) &&
          <div className="cv-info" role="status">
            {capacite.arret_urgence ? "Envoi suspendu par l’arrêt d’urgence." : !capacite.max_agents
              ? "Les agents sont désactivés dans les réglages du projet." : "Aucun exécutant actif. Ton message restera en attente."}
            <button onClick={relire}>Actualiser</button>
          </div>}
        {d && objets && !capacite?.arret_urgence && capacite?.max_agents !== 0 && <Compositeur source={source} fil={d} objets={objets} initiale={initiale}
          actualiser={() => void board.recharger()} transmis={r => {
            fin.current = true;
            if (fil !== r.fil || cible || initiale) ouvrir(r.fil);
            else relire();
          }}/>}
      </section>
      {dialogue === "historique" && <Dialogue titre="Conversations" fermer={fermer}>
        <input type="search" data-initial aria-label="Rechercher un fil" value={filtre} placeholder="Rechercher un fil" onChange={e => chercher(e.target.value)}/>
        {historique}
      </Dialogue>}
      {dialogue === "decisions" && <Pieces objets={decisions} pieces={[]} decisions fermer={fermer} joindre={() => undefined}/>}
      {dialogue && typeof dialogue === "object" && objets && <Promotion source={source} objets={objets} {...dialogue} fermer={fermer}
        terminer={id => {
          fermer();
          ajouter(dialogue.tour.id, dialogue.nature, id);
          if (source.demo) void board.recharger();
          else void board.sync.lireMaintenant([id]);
        }}/>}
    </main>
  </>;
}

export default function Conversations({ source }: { source: Source }) {
  const { parametres } = useStudioNavigation();
  const [filtre, chercher] = useState("");
  const board = useBoard(source, { conflit: () => {}, erreur: () => {}, chargerHistorique: false });
  const fil = parametres.get("fil") || undefined;
  const initiale = parametres.get("carte") || undefined;
  const cible = parametres.get("tour") || undefined;
  return <div className="product-app cv-app">
    <Fil key={JSON.stringify([fil, initiale, cible])} source={source} board={board} fil={fil}
      initiale={initiale} cible={cible} filtre={filtre} chercher={chercher}/>
  </div>;
}
