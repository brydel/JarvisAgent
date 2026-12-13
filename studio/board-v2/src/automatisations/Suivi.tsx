import { useEffect, useState } from "react";
import { CheckCheck, ChevronDown, ClipboardCheck, FileCheck, History } from "lucide-react";
import type { Source } from "../api";
import type { ExecutionAuto } from "./types";
import { ETATS, Parcours, ROLES } from "./Parcours";

const date = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });

function Rapport({ source, id }: { source: Source; id: string }) {
  const [rapport, afficher] = useState("Lecture du livrable…");
  useEffect(() => {
    const controle = new AbortController();
    void source.inspection(id, controle.signal).then(m => {
      if (controle.signal.aborted) return;
      const texte = m.artefacts.find(a => a.revue === "acceptee")?.contenu;
      afficher(texte || "Le livrable n’est pas disponible.");
    }, () => { if (!controle.signal.aborted) afficher("Le livrable est indisponible. Consulte la carte de mission."); });
    return () => controle.abort();
  }, [source, id]);
  return <pre className="ra-document" tabIndex={0}>{rapport}</pre>;
}

export function Suivi({ source, executions, selection, choisir }: {
  source: Source; executions: ExecutionAuto[]; selection?: ExecutionAuto; choisir(id: string): void;
}) {
  if (!selection) return <div className="ra-vide"><History size={28}/><strong>Aucune exécution</strong>
    <p>Prépare un parcours pour suivre chaque validation et retrouver les livrables ici.</p></div>;
  const e = selection, validation = e.statut === "validation", fin = e.statut === "terminee";
  const role = ROLES[e.plan.roles[e.etape]!], dernier = e.missions.at(-1);
  const Icone = validation ? ClipboardCheck : fin ? CheckCheck : FileCheck;
  return <div className="ra-corps ra-suivi">
    <div className="ra-gauche">
      <label className="cx-champ">
        <span>Exécutions récentes</span>
        <span className="cx-valeur"><History size={16}/>
          <select value={e.id} onChange={ev => choisir(ev.target.value)} aria-label="Exécutions récentes">
            {executions.map(item => <option key={item.id} value={item.id}>
              {item.plan.nom} · {ETATS[item.statut]} · {date.format(item.cree * 1000)}</option>)}
          </select><ChevronDown size={15}/>
        </span>
      </label>
      <Parcours roles={e.plan.roles} execution={e}/>
    </div>
    <div className="ra-lecture" key={e.id + "-" + e.version}>
      <div className="ra-sous-titre"><small><Icone size={16}/>{ETATS[e.statut]}</small>
        <time dateTime={new Date(e.maj * 1000).toISOString()}>{date.format(e.maj * 1000)}</time>
      </div>
      <h3 role="status">{validation ? "Valider l’étape " + (e.etape + 1) + " · " + role.nom :
        fin ? "Parcours terminé" : e.statut === "en_cours" ? role.nom + " en cours" : ETATS[e.statut]}</h3>
      {e.motif && <p role="alert">{e.motif}</p>}
      {validation && e.document && <>
        <p>Document transmis à l’agent après ton accord</p>
        <pre className="ra-document" tabIndex={0} aria-label="Document à valider">{e.document}</pre>
        <p>{source.demo ? "Simulation locale. Aucun agent réel ne sera lancé." :
          "Un agent documentaire sans outil sera sollicité. Cette étape peut consommer ton budget."}</p>
      </>}
      {e.statut === "en_cours" && <p>La mission est confiée au moteur. Tu peux fermer cette fenêtre et suivre la carte sur le Board.</p>}
      {fin && dernier && <><p>Dernier livrable accepté</p><Rapport source={source} id={dernier}/></>}
      {!fin && !validation && <p>{e.plan.nom}</p>}
      {e.missions.length > 0 && <details className="ra-identifiants">
        <summary>Missions du parcours ({e.missions.length})</summary>
        {e.missions.map((mid, i) => <div key={mid}>{ROLES[e.plan.roles[i]!].nom}<code>{mid}</code></div>)}
      </details>}
    </div>
  </div>;
}
