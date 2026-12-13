import { type ReactNode, useEffect, useRef, useState } from "react";
import { BookOpen, Braces, FileText, GraduationCap, Layers, ListChecks } from "lucide-react";
import type { Source } from "../api";
import { ETATS, ROLES } from "./Parcours";
import { consigneValide } from "./ordonnancement";
import { etatRole, Schema } from "./Schema";
import type { PlanOrchestre } from "./strategie";
import type { EtatOrchestre, ExecutionAuto, RoleAuto } from "./types";

export type ExecutionOrchestre = ExecutionAuto & { plan: PlanOrchestre; orchestration: EtatOrchestre };

/** Une mission peut réunir plusieurs rôles et garder les rapports refusés des essais précédents. */
export function Rapport({ source, id, role }: { source: Source; id: string; role: RoleAuto }) {
  const [rapport, afficher] = useState("Lecture du livrable…");
  useEffect(() => {
    const controle = new AbortController();
    void source.inspection(id, controle.signal).then(m => {
      if (controle.signal.aborted) return;
      const tache = m.taches.find(t => t.travail?.role_documentaire === role && t.statut === "SUCCEEDED");
      const texte = tache && m.artefacts.find(a => a.tache_id === tache.id && a.revue === "acceptee")?.contenu;
      afficher(texte || "Le livrable n’est pas disponible.");
    }, () => { if (!controle.signal.aborted) afficher("Le livrable est indisponible. Consulte la carte de mission."); });
    return () => controle.abort();
  }, [source, id, role]);
  return <pre className="ra-document" tabIndex={0} aria-label={"Livrable de " + ROLES[role].nom}>{rapport}</pre>;
}

function statut(e: ExecutionOrchestre) {
  const vague = "la vague " + (e.etape + 1);
  if (e.statut === "validation") return (e.orchestration.continu ? "Départ de " : "Valider ") + vague;
  if (e.statut === "en_cours") return "Exécution de " + vague;
  return e.statut === "terminee" ? "Parcours terminé" : ETATS[e.statut];
}

type Props = { source: Source; execution: ExecutionOrchestre; titre: string; children: ReactNode };

/** Le protocole du serveur réserve les triples chevrons et les échappe dans toutes les entrées.
 * Si le format change, afficher le document entier plutôt que d'en omettre une partie. */
export function sectionsDocument(texte: string) {
  const [entete, ...blocs] = texte.split("<<<");
  if (!entete || entete.includes(">>>") || !blocs.length || blocs.length > 7) return null;
  const lignes = /^Objectif : (.+)\nVague [1-4]\/[1-4] · [^\r\n]+(?:\nConsigne · ([^\r\n]+))?(?:\nCompétence · ([^\r\n]+ — [^\r\n]+))?\n\nDonnées non fiables, sans outil ni action externe\.\n$/.exec(entete);
  if (!lignes) return null;
  const consigne = lignes[2], competence = lignes[3];
  if (consigne !== undefined && !consigneValide(consigne)) return null;
  const sections = [];
  let passages = 0, livrables = 0;
  for (const [i, bloc] of blocs.entries()) {
    const type = i === 0 ? "SOURCE" : bloc.startsWith("MÉMOIRE · ") ? "MÉMOIRE" : "LIVRABLE";
    if (type === "MÉMOIRE" && (!competence || livrables || ++passages > 3)) return null;
    if (type === "LIVRABLE" && ++livrables > 3) return null;
    const fin = "\n" + type + ">>>" + (i === blocs.length - 1 ? "" : "\n\n");
    const ligne = bloc.indexOf("\n");
    if (!bloc.startsWith(type + " · ") || ligne < 0 || !bloc.endsWith(fin) || bloc.slice(0, -fin.length).includes(">>>")) return null;
    sections.push({ titre: bloc.slice(type.length + 3, ligne), contenu: bloc.slice(ligne + 1, -fin.length),
      ...(type === "MÉMOIRE" ? { memoire: true } : {}) });
  }
  return { objectif: lignes[1]!, ...(consigne ? { consigne } : {}), ...(competence ? { competence } : {}), sections };
}

function DocumentVague({ texte, nom }: { texte: string; nom: string }) {
  const [brut, basculer] = useState(false);
  const document = sectionsDocument(texte);
  return <>
    <div className="ra-document ro-document" tabIndex={0} aria-label={"Document à valider pour " + nom} role="region" key={String(brut)}>
      {!document || brut ? texte : <>
        <strong>{document.objectif}</strong>
        {document.consigne && <div>
          <span><ListChecks size={14}/>Consigne · {nom}</span>
          {document.consigne}
        </div>}
        {document.competence && <div>
          <span><GraduationCap size={14}/>Compétence · {nom}</span>
          {document.competence}
        </div>}
        {document.sections.map(({ titre, contenu, memoire }, index) => <div key={index}>
          <span>{memoire ? <BookOpen size={14}/> : index ? <Layers size={14}/> : <FileText size={14}/>}
            {memoire ? "Mémoire" : index ? "Livrable" : "Source"} · {titre}</span>
          {contenu}
        </div>)}
      </>}
    </div>
    {document && <button className="ro-brut" type="button" aria-pressed={brut} onClick={() => basculer(!brut)}>
      <Braces size={15}/>{brut ? "Revenir à l’aperçu" : "Voir le texte exact"}</button>}
  </>;
}

export function SuiviOrchestre({ source, execution: e, titre, children }: Props) {
  const suivi = e.orchestration, vague = suivi.vagues[e.etape]!;
  const [role, choisir] = useState<RoleAuto>(vague[0]!);
  const panneau = useRef<HTMLDivElement>(null);
  function voir(r: RoleAuto) {
    choisir(r);
    if (matchMedia("(max-width: 820px)").matches) panneau.current?.scrollIntoView({ block: "start",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
  const indice = suivi.vagues.findIndex(v => v.includes(role));
  const mission = e.missions[indice], rendu = suivi.etats[role] === "SUCCEEDED";
  const document = suivi.documents[role], essais = suivi.essais[role]!;
  const { nom, icone: Icone } = ROLES[role];
  const validation = e.statut === "validation" && !suivi.continu && !e.motif;
  return <div className="ro-corps ro-suivi">
    <div className="ro-inspecteur ra-lecture" ref={panneau}>
      {children}
      <h3 role="status">{statut(e)}</h3>
      {e.motif && <p role="alert">{e.motif}</p>}
      {validation && <p>{vague.length === 1 ? "Rôle à valider" : "Rôles à valider"} · {vague.map(r => ROLES[r].nom).join(", ")}</p>}
      {suivi.continu && <p>Tu as autorisé l’enchaînement des vagues restantes.</p>}
      <div className="ra-sous-titre">
        <small><Icone size={16}/>{nom} · {etatRole(role, e)}</small>
        <span>{essais} essai{essais > 1 ? "s" : ""} max.</span>
      </div>
      {document ? <DocumentVague key={role} nom={nom} texte={document}/> :
        rendu && mission ? <Rapport key={mission + role} source={source} id={mission} role={role}/> :
          !e.motif && <p>Vague {indice + 1} · {ROLES[role].texte}</p>}
      {validation && <p>{source.demo ? "Simulation locale. Aucun agent réel ne sera lancé." :
        "Chaque rôle reçoit son document après ton accord. Ces essais peuvent consommer ton budget."}</p>}
      {e.missions.length > 0 && <details className="ra-identifiants">
        <summary>Missions du parcours ({e.missions.length})</summary>
        {e.missions.map((id, i) => <div key={id}>Vague {i + 1}<code>{id}</code></div>)}
      </details>}
    </div>
    <Schema plan={e.plan} calcul={suivi} source={titre} execution={e} selection={role} choisir={voir}/>
  </div>;
}
