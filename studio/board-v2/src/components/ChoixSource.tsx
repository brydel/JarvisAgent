import { useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { MAX_SOURCES, sourceBrief, type SourceBrief } from "../board/brief";
import type { ObjetBoard } from "../types";

const normaliser = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();

// Recherche locale bornée. Ne charger ni la pièce jointe, ni une autre collection du projet.
function chercher(objets: ObjetBoard[], sources: SourceBrief[], saisie: string) {
  const exclus = new Set(sources.map(s => s.id));
  const mot = normaliser(saisie);
  const resultats: SourceBrief[] = [];
  for (const o of objets) {
    if (o.parent_id || exclus.has(o.id)) continue;
    if (mot && !normaliser([o.meta.titre, o.meta.libelle, o.mission?.objectif, o.asset?.nom,
      o.meta.description, o.contenu?.slice(0, 1200)].join(" ")).includes(mot)) continue;
    resultats.push(sourceBrief(o));
    if (resultats.length === 6) break;
  }
  return resultats;
}

export function ChoixSource({ objets, sources, ajouter }: {
  objets: ObjetBoard[]; sources: SourceBrief[]; ajouter: (source: SourceBrief) => void;
}) {
  const [recherche, saisir] = useState<string | null>(null);
  const bouton = useRef<HTMLButtonElement>(null);
  const plein = sources.length >= MAX_SOURCES;
  const resultats = recherche === null ? [] : chercher(objets, sources, recherche);
  function fermer() {
    saisir(null);
    bouton.current?.focus({ preventScroll: true });
  }

  return <div className="choix-source">
    <button ref={bouton} type="button" aria-expanded={recherche !== null} disabled={plein}
      onClick={() => recherche === null ? saisir("") : fermer()}>
      {recherche !== null ? <><X size={15} aria-hidden/>Fermer la recherche</> :
        plein ? "Limite de " + MAX_SOURCES + " sources atteinte" : <><Plus size={15} aria-hidden/>Ajouter une source</>}
    </button>
    {recherche !== null && <div onKeyDown={e => {
      if (e.key === "Escape") { e.preventDefault(); fermer(); }
    }}>
      <input autoFocus type="search" placeholder="Rechercher une carte…" aria-label="Rechercher une carte"
        autoComplete="off" value={recherche} onChange={e => saisir(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); } }}/>
      {resultats.length === 0 && <p role="status">Aucune autre carte trouvée.</p>}
      {resultats.map(s => <button key={s.id} type="button" aria-label={"Ajouter " + s.titre}
        onClick={() => { ajouter(s); fermer(); }}>
        <Plus size={14} aria-hidden/><span>{s.titre}{s.extrait && <small>{s.extrait.slice(0, 100)}</small>}</span>
      </button>)}
    </div>}
  </div>;
}
