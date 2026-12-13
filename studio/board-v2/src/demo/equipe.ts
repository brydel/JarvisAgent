import { dimensions } from "../nodes/formats";
import type { Inspection } from "../api";
import { placerMission } from "../board/brief";
import type { DemandeMission } from "../components/DialogueMission";
import type { LienBoard, MissionResume, ObjetBoard, TacheResume } from "../types";

const PROFILS = {
  recherche: ["Recherche", "Distinguer les faits indiqués dans le brief des hypothèses. Relever les informations qui demandent une source."],
  conception: ["Conception", "Esquisser un premier parcours, préciser le résultat attendu et identifier la première décision à prendre."],
  redaction: ["Rédaction", "Présenter l’objectif en une phrase, puis les points essentiels et la prochaine action proposée."],
  qualite: ["Qualité", "Vérifier que chaque affirmation est justifiée et que les critères du brief sont couverts avant validation."],
} as const;

type Profil = keyof typeof PROFILS;

export function profilsValides(equipe: unknown): equipe is Profil[] {
  return Array.isArray(equipe) && equipe.length >= 1 && equipe.length <= 3 && new Set(equipe).size === equipe.length
    && equipe.every(p => typeof p === "string" && Object.hasOwn(PROFILS, p));
}

/** Un résultat d’exemple immédiat par profil. Aucune tâche n’est confiée à un exécutant. */
export function creerEquipeDemo(demande: DemandeMission, equipe: Profil[], espace: string, objets: ObjetBoard[],
  x: number, y: number, id: (prefixe: string) => string) {
  const cree = Date.now() / 1000;
  const objectif = demande.objectif.trim();
  const document = demande.contexte ? "Objectif : " + objectif + "\n\n" + demande.contexte : objectif;
  const missionId = id("MI");
  const taches: TacheResume[] = [];
  const mission: MissionResume = {
    id: missionId, objectif, cree, statut: "SUCCEEDED", taches, faites: equipe.length, total: equipe.length,
    progression: 100, agents: [], approbations_en_attente: 0,
  };
  const detail: Inspection = {
    id: missionId, objectif, cree, statut: mission.statut, source: "démo", demandeur: "vous (démo)",
    taches: [], artefacts: [], chronologie: [],
  };
  let z = objets.reduce((max, o) => Math.max(max, o.z), 0);
  const base = {
    espace, ...dimensions("mission"), priorite: demande.priorite, asset_id: null, parent_id: null,
    verrouille: 0, version: 1, cree, maj: cree,
  };
  const carte: ObjetBoard = {
    ...base, id: id("BO"), x, y, z: ++z, type: "mission", contenu: "", meta: { titre: objectif },
    mission_id: missionId, mission, artefacts: detail.artefacts,
  };
  const livrables: ObjetBoard[] = [];
  const liens: LienBoard[] = (demande.sources ?? []).map(s => ({
    id: id("BL"), source_id: s.id, cible_id: carte.id, libelle: "Source du brief", style: "defaut", espace,
  }));
  for (const profil of equipe) {
    const [libelle, exemple] = PROFILS[profil];
    const tache: TacheResume = {
      id: id("TA"), type: "analyse_document", niveau: "L1", libelle, statut: "SUCCEEDED", essais: 1,
      fournisseur: demande.fournisseur, fournisseur_choisi: "factice", raison: "",
    };
    taches.push(tache);
    const tentative = {
      id: id("AT"), executant_nom: libelle + " (démo)", fournisseur: "factice", debut: cree, fin: cree, issue: "reussi",
    };
    detail.taches.push({
      ...tache, essais_max: 1, travail: { role_documentaire: profil, document }, tentatives: [tentative], approbations: [],
    });
    mission.agents.push({
      ...tentative, tache_id: tache.id, nom: libelle, role: profil, statut_tache: tache.statut, executant: tentative.executant_nom,
    });
    const contenu = "**" + libelle + " · Exemple simulé**\n\n" + objectif + "\n\n" + exemple;
    detail.artefacts.push({ id: id("AR"), tache_id: tache.id, fournisseur: "factice", factice: 1, revue: "acceptee", contenu });
    const position = placerMission([carte], [...objets, ...livrables], { x, y });
    const livrable: ObjetBoard = {
      ...base, ...dimensions("note"), ...position, id: id("BO"), z: ++z, type: "note", contenu, mission_id: null, auteur: "jarvis",
      meta: { titre: libelle + " — " + Array.from(objectif).slice(0, 70).join(""), livrable_de: missionId, tache_livrable: tache.id },
    };
    livrables.push(livrable);
    liens.push({ id: id("BL"), source_id: carte.id, cible_id: livrable.id, libelle: "livrable", style: "alimente", espace });
  }
  return { carte, detail, livrables, liens };
}
