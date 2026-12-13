import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, BookmarkCheck, Check, FileText, Search, X } from "lucide-react";
import { placerMission, sourceBrief, TYPES } from "../board/brief";
import { useStudioNavigation } from "../product/routing";
import { dateCourte } from "../lib/format";
import type { ObjetBoard } from "../types";
import type { Source } from "../api";
import { creer } from "./service";
import { erreur, normaliser, operation, raccourcir } from "./texte";
import type { Conversion, Nature, Piece, Tour } from "./types";

export function Dialogue({ titre, fermer, children }: { titre: string; fermer: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    d.querySelector<HTMLElement>("[data-initial]")?.focus();
    return () => d.close();
  }, []);
  return <dialog className="cv-dialogue" ref={ref} aria-label={titre}
    onClick={e => { if (e.target === e.currentTarget) fermer(); }}
    onCancel={e => { e.preventDefault(); fermer(); }}>
    <div><header><h2>{titre}</h2><button type="button" className="cv-rond" aria-label="Fermer" onClick={fermer}><X/></button></header>
      {children}
    </div>
  </dialog>;
}

export function apercu(carte?: ObjetBoard) {
  const a = carte?.asset;
  if (!a || a.famille !== "image") return;
  const url = a.vignette_url ?? a.url;
  // L'image reste chez Roseline. Une URL enregistrée dans une carte n'est jamais chargée ici.
  return /^\/(?:api\/|v2\/demo\/)/.test(url) || /^data:image\/(?:png|jpeg|webp);base64,/.test(url) ? url : undefined;
}

export function piece(o: ObjetBoard): Piece {
  const { id, version, titre, extrait } = sourceBrief(o);
  return { id, version, titre, extrait };
}

export function Pieces({ objets, joindre, fermer, pieces, decisions = false }: {
  objets: ObjetBoard[]; joindre: (p: Piece) => void; fermer: () => void; pieces: Piece[]; decisions?: boolean;
}) {
  const [filtre, chercher] = useState("");
  const cartes = useMemo(() => objets.filter(o => !["fleche", "trait", "agents", "dossier"].includes(o.type))
    .map(carte => ({ carte, source: piece(carte) })), [objets]);
  const visibles = cartes.filter(({ source, carte }) => !filtre.trim() ||
    normaliser([source.titre, source.extrait, TYPES[carte.type]].join(" ")).includes(normaliser(filtre)));
  const [limite, plus] = useState(30);
  const { aller } = useStudioNavigation();
  return <Dialogue titre={decisions ? "Décisions du projet" : "Joindre une carte"} fermer={fermer}>
    <label className="cv-recherche"><Search/><input type="search" data-initial aria-label="Rechercher une carte"
      placeholder="Rechercher une carte" value={filtre} onChange={e => { chercher(e.target.value); plus(30); }}/></label>
    <div className="cv-choix">
      {!visibles.length && <p>{decisions && !filtre ? "Les décisions retenues dans tes conversations apparaîtront ici." : "Aucune carte trouvée."}</p>}
      {visibles.slice(0, limite).map(({ source: s, carte }) => {
        const url = apercu(carte);
        const fait = pieces.some(p => p.id === s.id);
        return <button key={s.id} disabled={fait} onClick={() => decisions ? aller("board", { carte: s.id }) : joindre(s)}>
          {url ? <img src={url} alt=""/> : decisions ? <BookmarkCheck/> : <FileText/>}
          <span><strong>{s.titre}</strong><small>{decisions ? dateCourte(carte.cree) : TYPES[carte.type]} · {s.extrait || "Titre uniquement"}</small></span>
          {fait ? <Check/> : decisions && <ArrowUpRight/>}
        </button>;
      })}
      {limite < visibles.length && <button onClick={() => plus(n => n + 30)}>Afficher la suite</button>}
    </div>
    {!decisions && <p>Seuls le titre et un extrait de texte seront transmis. Tu pourras les modifier avant l’envoi.</p>}
  </Dialogue>;
}

export function Promotion({ source, tour, nature, objets, fermer, terminer }: {
  source: Source; tour: Tour; nature: Nature; objets: ObjetBoard[]; fermer: () => void; terminer: (id: string) => void;
}) {
  const tache = nature === "tache";
  const [titre, titrer] = useState(() => raccourcir(tour.question.replace(/\s+/g, " "), 100));
  const [contenu, modifier] = useState(() => raccourcir(tour.reponse, 5000));
  const [attente, patienter] = useState(false);
  const [alerte, signaler] = useState("");
  const tentative = useRef<Conversion | null>(null);
  async function enregistrer() {
    if (attente || !titre.trim() || !contenu.trim()) return;
    signaler("");
    patienter(true);
    const avant = tentative.current;
    if (!avant || avant.titre !== titre || avant.contenu !== contenu) {
      const cibles = objets.filter(o => tour.sources.some(s => s.id === o.id));
      const position = placerMission(cibles, objets, { x: 400, y: 320 });
      tentative.current = { espace: source.espace, tour: tour.id, nature, titre, contenu, operation_id: operation(), ...position };
    }
    try {
      const r = await creer(source, tentative.current!);
      terminer(r.objet_id);
    } catch (e) { signaler(erreur(e)); patienter(false); }
  }
  return <Dialogue titre={tache ? "Créer une tâche" : "Retenir une décision"} fermer={() => { if (!attente) fermer(); }}>
    <form onSubmit={e => { e.preventDefault(); void enregistrer(); }}>
      <label>Titre<input data-initial required maxLength={100} value={titre} disabled={attente} onChange={e => titrer(e.target.value)}/></label>
      <label>Contenu<textarea maxLength={5000} rows={6} required disabled={attente} value={contenu} onChange={e => modifier(e.target.value)}/></label>
      {Array.from(tour.reponse).length > 5000 && <p>La réponse dépasse la limite de la carte. Vérifie l’extrait avant de continuer.</p>}
      <p>{tache ? "Tu pourras marquer cette tâche comme terminée depuis le Board. Aucun agent ne sera lancé."
        : "La décision sera conservée dans la mémoire du projet et sur le Board."}</p>
      {alerte && <p role="alert">{alerte}</p>}
      <footer><button className="cv-action" disabled={attente || !titre.trim() || !contenu.trim()}>
        <Check/>{tache ? "Créer la tâche" : "Enregistrer la décision"}
      </button></footer>
    </form>
  </Dialogue>;
}
