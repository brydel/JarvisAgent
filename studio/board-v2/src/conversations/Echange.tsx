import { memo, useState } from "react";
import { ArrowUpRight, Bookmark, Check, CircleCheck, Copy, FileText } from "lucide-react";
import { Avatar } from "../components/Avatar";
import { rendreNote } from "../lib/markdown";
import { dateHeure } from "../lib/format";
import { useStudioNavigation } from "../product/routing";
import type { ObjetBoard } from "../types";
import { apercu } from "./Dialogues";
import { enAttente } from "./texte";
import { ROLES, type Nature, type Tour } from "./types";

type Props = {
  tour: Tour; objets: Map<string, ObjetBoard>; selection: boolean;
  convertir: (tour: Tour, nature: Nature) => void;
};

export const Echange = memo(function Echange({ tour: t, objets, selection, convertir }: Props) {
  const { aller } = useStudioNavigation();
  const [copie, confirmer] = useState<"ok" | "refus" | null>(null);
  const voir = (carte: string) => aller("board", { carte });
  const reussi = t.statut === "SUCCEEDED" && !!t.reponse;
  async function copier() {
    try { await navigator.clipboard.writeText(t.reponse); confirmer("ok"); }
    catch { confirmer("refus"); }
    window.setTimeout(() => confirmer(null), 3000);
  }
  return <article className="cv-tour" data-tour={t.id} data-cible={selection}>
    <div className="cv-humain">
      <div className="cv-bulle">
        <p><span>@{ROLES[t.role]}</span> {t.question}</p>
        {!!t.sources.length && <div className="cv-sources">{t.sources.map(s => {
          const carte = objets.get(s.id);
          const img = carte?.version === s.version && apercu(carte);
          return <button key={s.id} title={carte ? "Voir sur le Board" : "Carte indisponible"} disabled={!carte} onClick={() => voir(s.id)}>
            {img ? <img src={img} alt=""/> : <FileText/>}<span>{s.titre}</span><ArrowUpRight/>
          </button>;
        })}</div>}
      </div>
    </div>
    <div className="cv-reponse">
      <Avatar role={t.role} id={t.role} taille={42}/>
      <div className="cv-message">
        <header><strong>{ROLES[t.role]}</strong><time dateTime={new Date(t.cree * 1000).toISOString()}>{dateHeure(t.cree)}</time></header>
        {reussi ? <>
          <div className="cv-texte">{rendreNote(t.reponse)}</div>
          <div className="cv-outils">
            {t.tache_id ? <button disabled={!objets.has(t.tache_id)} onClick={() => voir(t.tache_id!)}><ArrowUpRight/>{objets.has(t.tache_id) ? "Voir la tâche" : "Tâche retirée"}</button> :
              <button onClick={() => convertir(t, "tache")}><CircleCheck/>Créer une tâche</button>}
            {t.decision_id ? <button disabled={!objets.has(t.decision_id)} onClick={() => voir(t.decision_id!)}><ArrowUpRight/>{objets.has(t.decision_id) ? "Voir la décision" : "Décision retirée"}</button> :
              <button onClick={() => convertir(t, "decision")}><Bookmark/>Retenir une décision</button>}
            <button className="cv-rond" aria-label="Copier la réponse" title="Copier la réponse" onClick={copier}>{copie === "ok" ? <Check/> : <Copy/>}</button>
          </div>
          {copie && <small role="status">{copie === "ok" ? "Réponse copiée." : "Copie indisponible. Sélectionne le texte de la réponse."}</small>}
        </> : enAttente(t) ? <p role="status" className="cv-attente"><i/><i/><i/> En attente de la réponse</p> :
          <p role="status">{t.statut === "CANCELLED" ? "Demande annulée." : "L’agent n’a pas pu produire de réponse."}</p>}
      </div>
    </div>
  </article>;
});
