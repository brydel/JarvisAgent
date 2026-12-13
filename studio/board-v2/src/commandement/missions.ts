import type { Inspection } from "../api";
import type { MissionResume, ObjetBoard } from "../types";
import { libelleTache } from "../lib/format";

export type CarteMission = ObjetBoard & { mission: MissionResume };
export type Tache = Inspection["taches"][number];
export type Resultat = Inspection["artefacts"][number];

const ETATS: Record<string, string> = {
  OPEN: "En cours", SUCCEEDED: "Terminée", FAILED: "Échec", CANCELLED: "Annulée", WAITING_APPROVAL: "À valider",
  WAITING_PROVIDER: "En attente du fournisseur", QUEUED: "En attente", RUNNING: "En cours", LEASED: "Attribuée",
  REVIEW: "En vérification", CREATED: "Créée", VALIDATED: "Validée", RETRY_WAIT: "Nouvel essai prévu",
  EXPIRED: "Expirée", BLOCKED: "Bloquée",
};
export const statut = (s: string) => ETATS[s] ?? s.replaceAll("_", " ").toLowerCase();
export const fournisseur = (f?: string | null) => f === "factice" ? "Simulation" : f === "claude" ? "Claude" : f === "codex" ? "Codex"
  : !f || f === "auto" ? "Attribution automatique" : f;
const ROLES: Record<string, string> = {
  recherche: "Recherche", conception: "Conception", redaction: "Rédaction", qualite: "Qualité",
  design: "Design", developpement: "Développement", tests: "Qualité",
};
export function role(t: Tache) {
  return ROLES[t.travail?.role_documentaire ?? t.type] ?? libelleTache(t);
}

export function missionsDuProjet(objets: ObjetBoard[]): CarteMission[] {
  const liste = new Map<string, CarteMission>();
  for (const o of objets) {
    if (!o.mission || o.mission.id !== o.mission_id) continue;
    const precedente = liste.get(o.mission.id);
    if (!precedente || (o.type === "mission" && precedente.type !== "mission")) {
      liste.set(o.mission.id, o as CarteMission);
    }
  }
  return [...liste.values()].sort((a, b) => b.mission.cree - a.mission.cree || a.id.localeCompare(b.id));
}
function normaliser(s: string) {
  return s.normalize("NFD").replace(/\p{M}/gu, "").trim().toLocaleLowerCase("fr");
}
export function filtrer(liste: CarteMission[], recherche: string) {
  const q = normaliser(recherche);
  return q ? liste.filter(({ mission: m }) =>
    normaliser([m.objectif, statut(m.statut), ...m.taches.map(libelleTache), ...m.agents.map(a => a.nom)].join(" ")).includes(q)) : liste;
}

// Seules les cartes du projet courant peuvent être ouvertes ou relues.
// Un deuxième essai refusé ne doit jamais être associé à la carte du résultat accepté.
export function carteResultat(a: Resultat, mission: CarteMission, objets: ObjetBoard[], nombre: number) {
  if (a.revue !== "acceptee") return;
  const notes = objets.filter(o => o.type === "note" && o.auteur === "jarvis" && o.meta.livrable_de === mission.mission.id);
  const note = a.tache_id && notes.find(o => o.meta.tache_livrable === a.tache_id);
  if (note) return note;
  if (nombre === 1) {
    if (notes.length === 1 && !notes[0]!.meta.tache_livrable) return notes[0];
    if (!notes.length && mission.type === "mission") return mission;
  }
}

export function titreEvenement(e: Inspection["chronologie"][number], detail: Inspection) {
  const d = e.donnees;
  const t = detail.taches.find(t => t.id === e.tache_id);
  const nom = t ? role(t) : "Mission";
  switch (e.type) {
    case "demo": return String(d.texte ?? "Activité de démonstration");
    case "mission_creee": return "Mission créée";
    case "tache_creee": return nom + " · tâche créée";
    case "tache_etat": return nom + " · " + statut(String(d.vers ?? ""));
    case "artefact": return nom + " · résultat reçu";
    case "approbation": return nom + (d.decision === "accordee" ? " · autorisation accordée" : " · autorisation refusée");
    case "board_objet": return d.livrable ? "Livrable déposé sur le Board" : "Carte créée sur le Board";
    case "board_lien": return "Cartes reliées sur le Board";
    default: return e.type.replaceAll("_", " ");
  }
}
