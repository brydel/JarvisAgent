import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Layers, Plus, RefreshCw, SearchX } from "lucide-react";
import type { Source } from "../api";
import { placerMission } from "../board/brief";
import { DialogueMission, type DemandeMission } from "../components/DialogueMission";
import { useBoard } from "../donnees/useBoard";
import { dateCourte, MENTION_DEMO } from "../lib/format";
import { requete } from "../product/api";
import { ProductNav } from "../product/ProductNav";
import { useStudioNavigation } from "../product/routing";
import { useDecisionsProjet } from "../product/DecisionsProjet";
import { filtrer, missionsDuProjet, statut, type CarteMission } from "./missions";
import { Suivi } from "./Suivi";
import "./commandement.css";

type Capacite = { max_agents: number; arret_urgence: boolean; executants_actifs: number };
const simulation: Capacite = { max_agents: 3, arret_urgence: false, executants_actifs: 0 };

function Liste({ missions, selection, choisir }: {
  missions: CarteMission[]; selection?: string; choisir: (id: string) => void;
}) {
  return <ul className="mc-liste">
    {missions.map(({ mission: m }) => <li key={m.id}>
      <button onClick={() => choisir(m.id)} aria-current={selection === m.id || undefined}>
        <span><strong>{m.objectif}</strong><small>{statut(m.statut)} · {m.faites}/{m.total} · {dateCourte(m.cree)}</small></span>
        {selection === m.id && <Check/>}
      </button>
    </li>)}
  </ul>;
}

function Selecteur({ missions, selection, choisir }: Parameters<typeof Liste>[0]) {
  const [ouvert, ouvrir] = useState(false);
  const zone = useRef<HTMLDivElement>(null);
  const bouton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!ouvert) return;
    const fermer = (e: Event) => { if (!zone.current?.contains(e.target as Node)) ouvrir(false); };
    document.addEventListener("pointerdown", fermer);
    document.addEventListener("focusin", fermer);
    return () => {
      document.removeEventListener("pointerdown", fermer);
      document.removeEventListener("focusin", fermer);
    };
  }, [ouvert]);
  return <div className="mc-selecteur" ref={zone} onKeyDown={e => {
    if (e.key === "Escape" && ouvert) { ouvrir(false); bouton.current?.focus(); }
  }}>
    <button className="mc-selection" ref={bouton} aria-label="Choisir une mission" aria-expanded={ouvert}
      onClick={() => ouvrir(!ouvert)}>{missions.length} <ChevronDown/></button>
    {ouvert && <Liste missions={missions} selection={selection} choisir={id => {
      ouvrir(false); bouton.current?.focus(); choisir(id);
    }}/>}
  </div>;
}

export default function CentreMissions({ source }: { source: Source }) {
  const { aller, parametres } = useStudioNavigation();
  const [recherche, chercher] = useState("");
  const [dialogue, ouvrir] = useState(false);
  const [notice, notifier] = useState("");
  const [relance, relire] = useState(0);
  const [capacite, definir] = useState<Capacite | null>(source.demo ? simulation : null);
  const [indisponible, echec] = useState(false);
  const b = useBoard(source, {
    conflit: () => notifier("Le Board a changé."), erreur: notifier, chargerHistorique: false,
  });
  const { demandes } = useDecisionsProjet(b.etat?.objets, b.approbations);
  const missions = useMemo(() => missionsDuProjet(b.etat?.objets ?? []), [b.etat?.objets]);
  const id = parametres.get("mission");
  const rechercheActive = !!recherche.trim();
  // À l’arrivée sans lien direct, conserver la mission ouverte pendant toute la lecture.
  // Une autre personne peut lancer une mission sur le même projet pendant la rédaction d’un avis.
  const [initiale, retenir] = useState<string>();
  const demandee = missions.find(o => o.mission.id === (id || initiale));
  const active = id ? demandee : demandee ?? missions[0];
  const selection = active?.mission.id;
  useEffect(() => { if (!id) retenir(selection); }, [id, selection]);
  const choisir = (mission: string) => { chercher(""); aller("missions", { mission }); };
  const cadre = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!parametres.has("evenement")) cadre.current?.scrollTo({ top: 0 });
  }, [parametres]);
  useEffect(() => {
    if (!notice) return;
    const minuteur = window.setTimeout(() => notifier(""), 3400);
    return () => clearTimeout(minuteur);
  }, [notice]);
  useEffect(() => {
    if (source.demo) return;
    const abort = new AbortController();
    echec(false);
    requete<Capacite>("/api/v2/commandement", undefined, abort.signal)
      .then(v => { if (!abort.signal.aborted) definir(v); })
      .catch(() => { if (!abort.signal.aborted) { echec(true); definir(null); } });
    return () => abort.abort();
  }, [source, relance, dialogue]);
  const rafraichir = useCallback(async () => {
    relire(i => i + 1);
    await b.recharger();
  }, [b.recharger]);

  // Seul un identifiant provenant des cartes du projet peut conduire à une inspection.
  const tentative = useRef<{ operation: string; x: number; y: number } | null>(null);
  const lancer = async (d: DemandeMission) => {
    if (!capacite || capacite.arret_urgence || !d.equipe?.length) throw new Error("La délégation est indisponible.");
    // Le flux peut déjà avoir placé la carte avant la reprise du POST. Conserver le corps à l’identique.
    if (tentative.current?.operation !== d.operation_id) {
      const objets = b.etat?.objets ?? [];
      const ids = new Set(d.sources?.map(s => s.id));
      const position = placerMission(objets.filter(o => ids.has(o.id)), objets, { x: 400, y: 340 });
      tentative.current = { operation: d.operation_id, ...position };
    }
    const { x, y } = tentative.current;
    const carte = await source.lancerMission(d, x, y);
    if (source.demo) await b.recharger();
    else await b.sync.lireMaintenant([carte]);
    const mission = b.store.objet(carte)?.mission_id;
    if (mission) choisir(mission);
    else aller("board", { carte });
  };
  const resultats = rechercheActive ? filtrer(missions, recherche) : [];
  const arret = capacite?.arret_urgence;
  return <div className="product-app mc-app">
    <ProductNav source={source} espaces={b.espaces} recherche={recherche} setRecherche={chercher}/>
    <main className="product-main" id="contenu-produit" ref={cadre}>
      <div className="p-page mc-page">
        <header className="mc-entete">
          <h1>Missions</h1>
          {!!missions.length && <Selecteur missions={missions} selection={active?.mission.id} choisir={choisir}/>}
          <div className="mc-actions">
            <button className="mc-icone mc-actualiser" title="Actualiser" aria-label="Actualiser les missions" onClick={rafraichir}><RefreshCw/></button>
            <button className="mc-primaire" aria-label="Nouvelle mission" disabled={!b.etat || !capacite || arret || !capacite.max_agents}
              onClick={() => ouvrir(true)}><Plus/><span>Nouvelle mission</span></button>
          </div>
        </header>
        {(b.erreur || indisponible || arret || capacite?.max_agents === 0) &&
          <div className="mc-erreur" role="alert">{b.erreur || (indisponible ? "Capacité de l’équipe indisponible."
            : arret ? "Les lancements sont suspendus par l’arrêt d’urgence." : "Aucun rôle autorisé par la configuration.")}
            <button className="mc-lien" onClick={rafraichir}>Actualiser</button>
          </div>}
        {!b.etat ? !b.erreur && <p role="status">Chargement des missions…</p>
          : rechercheActive ? <section className="mc-resultats">
            {resultats.length ? <Liste missions={resultats} selection={active?.mission.id} choisir={choisir}/>
              : <div className="mc-vide"><SearchX/><h2>Aucune mission trouvée</h2>
                <button className="mc-lien" onClick={() => chercher("")}>Effacer la recherche</button></div>}
          </section> : active ? <Suivi key={active.mission.id} source={source} carte={active} board={b}
            demandes={demandes.filter(d => d.mission_id === active.mission.id)}
            relance={relance} avertir={notifier} sansExecutant={!source.demo && capacite?.executants_actifs === 0}/>
          : <section className="mc-vide"><Layers/>
            <h2>{id ? "Mission introuvable dans ce projet" : "Quelle mission veux-tu déléguer ?"}</h2>
            {id ? <button className="mc-lien" onClick={() => aller("missions")}>Revenir aux missions du projet</button>
              : <p>Compose une équipe, joins les cartes utiles et retrouve ici chaque livrable à relire.</p>}
          </section>}
        {source.demo && <p className="mc-demo">{MENTION_DEMO}</p>}
      </div>
    </main>
    <DialogueMission ouvert={dialogue} demo={source.demo} fermer={() => ouvrir(false)} lancer={lancer}
      objets={b.etat?.objets} maxEquipe={arret ? 0 : capacite?.max_agents ?? 0}/>
    {notice && <div className="p-feedback" role="status"><Check size={17}/>{notice}</div>}
  </div>;
}
