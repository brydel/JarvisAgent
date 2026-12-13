// ════════════════════════════════════════════════════════════════════════════════════════════════════════════
// MODE DÉMO — données FICTIVES, isolées de l'état réel. Affichées uniquement avec ?demo=1 et le bandeau « DÉMO ».
// Composition reprise de design/references/JARVIS_BOARD_V2_REFERENCE.png (géométrie mesurée, écran ÷ 0,8) ; la rangée du bas
// est descendue de 16 unités pour que la ligne « Alimentée par » de la mission tienne avant la carte suivante.
// Les fichiers (public/demo) sont réels (lecture, forme d'onde, vignettes PDF) ; les missions et agents ne le sont pas.
// ════════════════════════════════════════════════════════════════════════════════════════════════════════════
import type { Approbation, Asset, EtatBoard, MissionResume, ObjetBoard } from "../types";
import type { Inspection } from "../api";
import { chronologieJournalDemo, tentativesJournalDemo } from "../fichiers/journal-demo";

const T0 = 1_760_000_000;
const D = "/v2/demo/";
/** les agents de la démo travaillent « depuis quelques minutes », pas depuis une date figée */
const MAINTENANT = Math.floor(Date.now() / 1000);

function asset(id: string, nom: string, mime: string, famille: Asset["famille"], taille: number,
  meta: Asset["meta"] = {}, vignette?: string): Asset {
  return { id, nom, mime, famille, taille, meta, url: D + nom, vignette_url: vignette ? D + vignette : null };
}

const missionDemo: MissionResume = {
  id: "MI-demo00000001",
  objectif: "Refondre l'accueil du Studio",
  statut: "OPEN",
  cree: T0,
  taches: [
    { id: "TA-demo1", type: "recherche", libelle: "Audit de l'accueil actuel", niveau: "L1", statut: "SUCCEEDED", fournisseur_choisi: "claude", fournisseur: "auto", essais: 1, raison: "" },
    { id: "TA-demo2", type: "design", libelle: "Maquette du nouvel accueil", niveau: "L1", statut: "SUCCEEDED", fournisseur_choisi: "claude", fournisseur: "auto", essais: 1, raison: "" },
    { id: "TA-demo3", type: "developpement", libelle: "Intégration React", niveau: "L2", statut: "RUNNING", fournisseur_choisi: "codex", fournisseur: "auto", essais: 2, raison: "" },
    { id: "TA-demo4", type: "tests", libelle: "Tests Playwright et PR", niveau: "L2", statut: "WAITING_APPROVAL", fournisseur_choisi: null, fournisseur: "auto", essais: 0, raison: "" },
  ],
  faites: 2,
  total: 4,
  progression: 50,
  agents: [
    { id: "AT-demo-analyste", nom: "Analyste", role: "Recherche", fournisseur: "claude", issue: null, debut: MAINTENANT - 41 * 60, fin: null, executant: "démo", tache_id: "TA-demo1", statut_tache: "RUNNING" },
    { id: "AT-demo-designer", nom: "Designer", role: "UI/UX", fournisseur: "claude", issue: null, debut: MAINTENANT - 26 * 60, fin: null, executant: "démo", tache_id: "TA-demo2", statut_tache: "RUNNING" },
    { id: "AT-demo-developpeur", nom: "Développeur", role: "Code", fournisseur: "codex", issue: null, debut: MAINTENANT - 12 * 60, fin: null, executant: "démo", tache_id: "TA-demo3", statut_tache: "RUNNING" },
    { id: "AT-demo-redacteur", nom: "Rédacteur", role: "Contenu", fournisseur: "claude", issue: "reussi", debut: T0, fin: T0 + 600, executant: "démo", tache_id: "TA-demo4", statut_tache: "QUEUED" },
  ],
  approbations_en_attente: 1,
};

function objet(o: Partial<ObjetBoard> & Pick<ObjetBoard, "id" | "type" | "x" | "y" | "largeur" | "hauteur">): ObjetBoard {
  return {
    espace: "accueil", contenu: "", z: 1, priorite: "", meta: {}, asset_id: null, asset: null, mission_id: null, mission: null,
    parent_id: null, verrouille: 0, version: 1, cree: T0, maj: T0, commentaires: 0, ...o,
  };
}

export function fixtureDemo(): EtatBoard {
  const montagne = asset("AS-demo-montagne", "montagne.jpg", "image/jpeg", "image", 62_999, { largeur: 1920, hauteur: 1080 });
  const pdf = asset("AS-demo-pdf", "plan-produit.pdf", "application/pdf", "pdf", 1_173);
  const audio = asset("AS-demo-audio", "reunion-ideation.mp3", "audio/mpeg", "audio", 144_866, { duree: 12 });
  const video = asset("AS-demo-video", "presentation-produit.mp4", "video/mp4", "video", 50_470,
    { duree: 6, largeur: 740, hauteur: 340 }, "video-vignette.jpg");
  const objets: ObjetBoard[] = [
    objet({ id: "BO-demo-image", type: "image", x: 168.75, y: 53.75, largeur: 491, hauteur: 309, priorite: "P2", asset: montagne,
      asset_id: montagne.id, meta: { titre: "Photo d'ouverture", description: "montagne.jpg" } }),
    objet({ id: "BO-demo-lien", type: "lien", x: 707.5, y: 35, largeur: 434, hauteur: 356, priorite: "P1", contenu: "https://claude.ai",
      meta: { titre: "Claude, le fournisseur de l'Analyste", url: "https://claude.ai", hote: "claude.ai",
        description: "Un assistant IA sûr et performant pour la recherche, l'écriture et le code.",
        tags: ["Fournisseur", "Référence"], demo_src: D + "claude-apercu.jpg", marque: "claude" } }),
    objet({ id: "BO-demo-pdf", type: "pdf", x: 1226, y: 43.75, largeur: 348, hauteur: 318, priorite: "P3", asset: pdf, asset_id: pdf.id,
      meta: { titre: "Plan produit v1.0.pdf", description: "Spécifications du produit, roadmap et maquettes initiales.",
        tags: ["Produit", "Roadmap", "Design"] } }),
    objet({ id: "BO-demo-note", type: "note", x: 182.5, y: 418.75, largeur: 408, hauteur: 391, priorite: "P1",
      contenu: "**Objectif** : un accueil qui montre le vrai Board dès l'ouverture.\n\n" +
        "- Reprendre les missions en cours\n- Aucune donnée inventée\n- Thèmes nuit et jour\n- PR relue avant fusion",
      meta: { titre: "Note de cadrage", tags: ["Cadrage", "Accueil"] } }),
    objet({ id: "BO-demo-decisions", type: "note", x: 180, y: 1210, largeur: 408, hauteur: 280,
      contenu: "L’accueil montre la progression des missions. Les critères sont dans [[BO-demo-note|Note de cadrage]].",
      meta: { titre: "Décisions de conception", tags: ["Produit"] } }),
    objet({ id: "BO-demo-mission", type: "mission", x: 747.5, y: 443.75, largeur: 452, hauteur: 362, z: 2, priorite: "P1",
      mission_id: missionDemo.id, mission: missionDemo,
      meta: { titre: missionDemo.objectif, echeance: "15 janv. 2026", tags: ["Accueil", "PR"],
        description: "Remplacer l'accueil par un aperçu du Board, puis ouvrir une PR avec ses tests Playwright." } }),
    objet({ id: "BO-demo-agents", type: "agents", x: 1270, y: 432.5, largeur: 331, hauteur: 342, mission_id: missionDemo.id,
      mission: missionDemo, meta: { titre: "Équipe d'agents" } }),
    objet({ id: "BO-demo-audio", type: "audio", x: 307.5, y: 852.25, largeur: 462, hauteur: 178, priorite: "P3", asset: audio,
      asset_id: audio.id, meta: { titre: "Point d'équipe du 9 octobre", demo_src: D + "reunion-ideation.mp3" } }),
    objet({ id: "BO-demo-video", type: "video", x: 795, y: 852.25, largeur: 378, hauteur: 178, priorite: "P2", asset: video,
      asset_id: video.id, meta: { titre: "Présentation produit.mp4" } }),
    objet({ id: "BO-demo-dossier", type: "dossier", x: 1205, y: 876, largeur: 378, hauteur: 152,
      meta: { titre: "Ressources design", demo_vignettes: [D + "ref-atelier-bureau.jpg", D + "ref-nordkit-bureau.jpg", D + "ref-verdier-bureau.jpg"],
        demo_elements: 4 } }),
  ];
  // Points d'attache mesurés sur la maquette (côté, position relative le long du côté) : démo seulement.
  const liens = [
    { id: "BL-demo1", source_id: "BO-demo-image", cible_id: "BO-demo-mission", libelle: "Inspire", style: "inspire" as const, cotes: { s: "right", sf: 0.44, t: "left", tf: 0.16, c: 0.5, lt: 0.62 } as const },
    { id: "BL-demo2", source_id: "BO-demo-image", cible_id: "BO-demo-mission", libelle: "", style: "inspire" as const, cotes: { s: "bottom", sf: 0.72, t: "left", tf: 0.16 } as const },
    { id: "BL-demo3", source_id: "BO-demo-note", cible_id: "BO-demo-mission", libelle: "Alimente", style: "alimente" as const, cotes: { s: "right", sf: 0.39, t: "left", tf: 0.57, lt: 0.42 } as const },
    { id: "BL-demo4", source_id: "BO-demo-mission", cible_id: "BO-demo-lien", libelle: "", style: "defaut" as const, cotes: { s: "top", sf: 0.45, t: "bottom", tf: 0.565 } as const },
    { id: "BL-demo5", source_id: "BO-demo-mission", cible_id: "BO-demo-pdf", libelle: "", style: "alimente" as const, cotes: { s: "top", sf: 0.945, t: "bottom", tf: 0.23 } as const },
    { id: "BL-demo6", source_id: "BO-demo-lien", cible_id: "BO-demo-pdf", libelle: "", style: "depend" as const, cotes: { s: "right", sf: 0.22, t: "left", tf: 0.22 } as const },
    { id: "BL-demo7", source_id: "BO-demo-agents", cible_id: "BO-demo-mission", libelle: "", style: "defaut" as const, cotes: { s: "left", sf: 0.45, t: "right", tf: 0.4 } as const },
    { id: "BL-demo8", source_id: "BO-demo-mission", cible_id: "BO-demo-video", libelle: "", style: "defaut" as const, cotes: { s: "bottom", sf: 0.49, t: "top", tf: 0.46 } as const },
    { id: "BL-demo9", source_id: "BO-demo-mission", cible_id: "BO-demo-audio", libelle: "", style: "defaut" as const, cotes: { s: "left", sf: 0.86, t: "top", tf: 0.74 } as const },
    { id: "BL-demo11", source_id: "BO-demo-note", cible_id: "BO-demo-pdf", libelle: "Cadre du projet", style: "alimente" as const },
    { id: "BL-demo10", source_id: "BO-demo-dossier", cible_id: "BO-demo-mission", libelle: "Utilisé par", style: "utilise" as const, cotes: { s: "top", sf: 0.36, t: "right", tf: 0.68, c: 0.2, lt: 0.22 } as const },
  ];
  return { espace: "accueil", objets, liens };
}

// La maquette est déjà terminée. La demande de la cloche concerne la prochaine étape.
const verification = missionDemo.taches[3]!;
export const approbationDemo: Approbation = {
  id: "AP-demo1", mission_id: missionDemo.id, tache_id: verification.id, type: verification.type, niveau: verification.niveau,
  demandeur: "Designer (démo)", travail: verification.libelle ?? verification.type, cree: MAINTENANT - 7200,
};

export function inspectionDemo(): Inspection {
  const m = missionDemo;
  return {
    id: m.id, objectif: m.objectif, statut: m.statut, source: "démo", demandeur: "démo", cree: T0,
    description: "Remplacer l'accueil par un aperçu du Board, puis ouvrir une PR avec ses tests Playwright.",
    tags: ["Accueil", "PR"],
    taches: m.taches.map(t => ({
      ...t, essais_max: 3, tentatives: t.id === "TA-demo3" ? structuredClone(tentativesJournalDemo) : [],
      approbations: t.id === approbationDemo.tache_id ? [{
        id: approbationDemo.id, statut: "en_attente",
        demandeur: approbationDemo.demandeur, decide_par: null, cree: approbationDemo.cree,
      }] : [],
    })),
    artefacts: [{
      id: "AR-demo-maquette", tache_id: "TA-demo2", fournisseur: "factice", factice: 1, revue: "acceptee",
      contenu: "**Maquette d’accueil · Exemple simulé**\n\nAfficher d’abord le projet en cours, puis les missions à reprendre. " +
        "Chaque mission indique sa progression et la prochaine décision attendue.\n\nÀ vérifier sur mobile et dans les deux thèmes.",
    }],
    chronologie: [
      { seq: 1, type: "mission_creee", ts: T0, tache_id: null, donnees: { factice: true } },
      { seq: 2, type: "demo", ts: T0 + 900, tache_id: "TA-demo1", donnees: { texte: "Analyste a terminé « Audit de l'accueil actuel »", agent: "AT-demo-analyste", factice: true } },
      { seq: 3, type: "artefact", ts: T0 + 1800, tache_id: "TA-demo2", donnees: { artefact_id: "AR-demo-maquette", factice: true } },
      ...structuredClone(chronologieJournalDemo).sort((a, b) => a.seq - b.seq),
    ],
  };
}
