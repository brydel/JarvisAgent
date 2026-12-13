import { useMemo, useState } from "react";
import {
  ArrowDownLeft, ArrowUpRight, ChevronRight, CircleCheck, ClipboardList, FileText, Folder, Image,
  Link2, MessagesSquare, Music, NotebookPen, Orbit, StickyNote, Users, Video,
} from "lucide-react";
import { useStudioNavigation } from "../product/routing";
import { TYPES } from "../board/brief";
import { Avatar } from "../components/Avatar";
import type { Instantane } from "../donnees/store";
import { dateHeure, libelleTache, taille } from "../lib/format";
import { rendreNote } from "../lib/markdown";
import { statutAgent } from "../nodes/CartesVivantes";
import { EFFETS } from "../relations/effets";
import type { MissionResume, ObjetBoard, TypeObjet } from "../types";
import { cartesProches } from "./etat";
import { origineConversation } from "./conversation";

export const modifiable = (o: ObjetBoard) => ["texte", "note", "adhesif", "texte_libre"].includes(o.type);
export const titre = (o: ObjetBoard) => o.meta.titre || o.mission?.objectif || o.asset?.nom || o.meta.libelle || TYPES[o.type];
export const icone = (type: TypeObjet) => ({
  mission: Orbit, agents: Users, image: Image, capture: Image, lien: Link2, video: Video, audio: Music, dossier: Folder,
  note: NotebookPen, adhesif: StickyNote, plan: ClipboardList, tache: CircleCheck,
} as Partial<Record<TypeObjet, typeof FileText>>)[type] ?? FileText;

export function Equipe({ mission }: { mission: MissionResume }) {
  return <div className="rc-equipe">
    {mission.agents.slice(0, 4).map(a => {
      const nom = a.nom || a.role || a.executant || "Agent";
      return <Avatar key={a.id} id={a.id} role={nom} statut={statutAgent(a)} titre={nom} taille={26}/>;
    })}
    {mission.agents.length > 4 && <span>+{mission.agents.length - 4}</span>}
    <span>{mission.faites} / {mission.total} tâches</span>
  </div>;
}

function Travail({ mission }: { mission: MissionResume }) {
  return <>
    <div className="rc-liste-taches">{mission.taches.map(t => <div key={t.id}>
      <CircleCheck size={17} data-termine={t.statut === "SUCCEEDED"} aria-hidden/>
      <span>{libelleTache(t)}</span>
      <small>{{ SUCCEEDED: "Terminée", FAILED: "Échec", CANCELLED: "Annulée", EXPIRED: "Expirée", REVIEW: "En revue",
        RUNNING: "En cours", LEASED: "Attribuée", WAITING_APPROVAL: "À valider" }[t.statut] || "En attente"}</small>
    </div>)}</div>
    {mission.agents.length > 0 && <section className="rc-intervenants"><h3>Agents de la mission</h3>
      {mission.agents.map(a => <div key={a.id}>
        <Avatar id={a.id} role={a.nom || a.role || "Agent"} taille={30} statut={statutAgent(a)}/>
        <span>{a.nom || a.role || a.executant || "Agent"}</span>
        <small>{a.fournisseur}</small>
      </div>)}
    </section>}
  </>;
}

export function ContenuCarte({ objet: o, demo }: { objet: ObjetBoard; demo: boolean }) {
  const src = o.asset?.url || (demo ? o.meta.demo_src : undefined);
  const image = o.type === "image" || o.type === "capture";
  const lien = o.type === "lien" ? o.meta.url || o.contenu : "";
  const apercu = o.meta.apercu_image?.url || (demo ? o.meta.demo_src : undefined);
  return <div className="rc-texte">
    {image && src && <img className="rc-media" alt={titre(o)} src={src}/>}
    {lien && apercu && <img className="rc-media" alt="" src={apercu}/>}
    {/^https?:\/\//i.test(lien) && <a href={lien} target="_blank" rel="noopener noreferrer">
      {o.meta.hote || lien}<ArrowUpRight size={15} aria-hidden/></a>}
    {o.type === "audio" && src && <audio controls preload="metadata" src={src}/>}
    {o.type === "video" && src && <video className="rc-media" playsInline controls preload="metadata" poster={o.asset?.vignette_url ?? undefined} src={src}/>}
    {o.asset && <p className="rc-fichier"><FileText size={16} aria-hidden/>{o.asset.nom} · {taille(o.asset.taille)}</p>}
    {o.meta.description && o.meta.description !== o.asset?.nom && o.meta.description !== o.contenu && <p>{o.meta.description}</p>}
    {!lien && o.contenu && rendreNote(o.contenu)}
    {modifiable(o) && !o.contenu && <p className="rc-aide">Cette carte ne contient pas encore de texte.</p>}
    {o.mission && (o.type === "mission" || o.type === "agents") && <Travail mission={o.mission}/>}
  </div>;
}

interface Props {
  objet: ObjetBoard;
  etat: Instantane;
  ouvrir: (id: string) => void;
}

function CarteLiee({ objet, etiquette, entrant, ouvrir }: {
  objet: ObjetBoard; etiquette: string; entrant?: boolean; ouvrir: Props["ouvrir"];
}) {
  const Icone = icone(objet.type);
  const Sens = entrant ? ArrowDownLeft : ArrowUpRight;
  const m = objet.mission;
  return <button type="button" className="rc-liee" onClick={() => ouvrir(objet.id)}>
    <span className="rc-glyphe" data-type={objet.type}><Icone size={17}/></span>
    <span className="rc-liee-corps">
      <small>{entrant !== undefined && <Sens size={13} aria-label={entrant ? "Relation entrante" : "Relation sortante"}/>}
        {etiquette}</small>
      <strong>{titre(objet)}</strong>
      {m && <><span className="rc-jauge"><i style={{ width: Math.max(0, Math.min(m.progression, 100)) + "%" }}/></span>
        <Equipe mission={m}/></>}
    </span>
    <ChevronRight size={16} aria-hidden/>
  </button>;
}

export function MemoireCarte({ objet, etat, ouvrir }: Props) {
  const { aller } = useStudioNavigation();
  const origine = origineConversation(objet);
  const mission = objet.mission?.id || objet.meta.livrable_de;
  const [plus, voir] = useState(false);
  const { proches, liens } = useMemo(() => {
    const index = new Map(etat.objets.map(o => [o.id, o]));
    const liens = new Map<string, { objet: ObjetBoard; entrant?: boolean; etiquette: string }>();
    for (const l of etat.liens) {
      const entrant = l.cible_id === objet.id;
      if (!entrant && l.source_id !== objet.id) continue;
      const o = index.get(entrant ? l.source_id : l.cible_id);
      if (!o || liens.has(o.id)) continue;
      liens.set(o.id, { objet: o, entrant, etiquette: l.libelle || EFFETS[l.style]?.nom || TYPES[o.type] });
    }
    for (const o of etat.objets) {
      if (o.parent_id === objet.id) liens.set(o.id, { objet: o, etiquette: "Dans le dossier" });
      if (objet.parent_id === o.id) liens.set(o.id, { objet: o, etiquette: "Dossier parent" });
    }
    // Les suggestions sont un calcul local secondaire. Ne pas analyser tout un grand Board à l'ouverture.
    const proches = etat.objets.length <= 300 && liens.size < 5
      ? cartesProches(objet, etat.objets.filter(o => !liens.has(o.id)), 3) : [];
    return { liens: [...liens.values()], proches };
  }, [objet, etat]);

  return <div className="rc-memoire rc-defile">
    {origine && <button type="button" className="rc-lien rc-origine"
      onClick={() => aller("conversations", { fil: origine.fil, tour: origine.tour })}>
      <MessagesSquare size={16} aria-hidden/>Conversation d’origine<ArrowUpRight size={15} aria-hidden/></button>}
    {mission && <button className="rc-lien" onClick={() => aller("missions", { mission })}>
      <Orbit size={16}/>Suivre la mission<ArrowUpRight size={15}/></button>}
    {objet.meta.jarvis_resume && <section><h3><Orbit size={16}/>Dernière analyse</h3><p>{objet.meta.jarvis_resume}</p></section>}
    {objet.mission && objet.type !== "mission" && <section><h3>Mission associée</h3>
      <p>{objet.mission.objectif}</p><Equipe mission={objet.mission}/></section>}
    <section>
      <h3>Cartes liées <span>{liens.length}</span></h3>
      {!liens.length && <p>Les relations du Board et les missions préparées avec cette carte apparaîtront ici.</p>}
      {liens.slice(0, plus ? liens.length : 6).map(item => <CarteLiee key={item.objet.id} {...item} ouvrir={ouvrir}/>)}
      {liens.length > 6 && <button className="rc-lien" onClick={() => voir(!plus)}>{plus ? "Voir moins" : "Voir toutes les relations"}</button>}
    </section>
    {proches.length > 0 && <section>
      <h3>Mots en commun</h3>
      {proches.map(({ objet: o, communs }) => <CarteLiee key={o.id} objet={o} ouvrir={ouvrir}
        etiquette={communs.slice(0, 3).join(" · ")}/>)}
    </section>}
    <section>
      <p>Création le {dateHeure(objet.cree)}{objet.auteur && " · " + (objet.auteur === "studio" ? "Studio" : objet.auteur)}</p>
      {objet.verrouille === 1 && <p>Carte verrouillée sur le Board</p>}
    </section>
  </div>;
}
