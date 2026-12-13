import { expurgerSecrets } from "../automatisations/atelier-contrat";
import { PAR_ROLE } from "../automatisations/competences";
import { champsValides, verifierMemoire } from "../automatisations/ordonnancement";
import type { PassageMemoire } from "../automatisations/types";
import { identite } from "./conseils";
import { CHOIX, MOTIFS, type Apercu, type Essai, type Historique, type Plan, type Rapport,
  type Resume, type Variante, type Verdict } from "./types";

const texte = (s: string, min: number, max: number) => typeof s === "string" && s.length <= max * 2 &&
  Array.from(s).length >= min && Array.from(s).length <= max;
const entier = (n: number) => Number.isSafeInteger(n) && n >= 0;
const date = (n: number) => Number.isFinite(n) && n >= 0 && n < 8.64e12;
const paire = (x: unknown) => Array.isArray(x) && x.length === 2 && 0 in x && 1 in x;
const fournisseur = (s: string) => ["claude", "codex", "factice"].includes(s);
const empreinte = (s: string) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const ligne = (s: string) => texte(s, 3, 160) && s.trim() === s && !/(?! )[<>\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u.test(s)
  && expurgerSecrets(s) === s;
export const idMission = (id: string) => typeof id === "string" && /^MI-[a-f0-9]{12}$/.test(id);

function verifierVariantes(v: [Variante, Variante], preuves: Plan["preuves"], lectureLocale = false) {
  if (!paire(v)) throw new Error("Choisis deux variantes.");
  for (const x of v) {
    if (!champsValides(x, ["fournisseur", "role", "competence", "atelier"]) ||
        typeof x.role !== "string" || !Object.hasOwn(PAR_ROLE, x.role) || !fournisseur(x.fournisseur))
      throw new Error("Choisis un fournisseur, un rôle et une compétence.");
    verifierMemoire([x.role], { [x.role]: { competence: x.competence, preuves,
      ...(Object.hasOwn(x, "atelier") && { atelier: x.atelier }) } });
  }
  if (!lectureLocale && identite(v[0]) === identite(v[1]))
    throw new Error("Change le fournisseur, le rôle ou la compétence d’une variante.");
  if (!lectureLocale && (v[0].fournisseur === "factice") !== (v[1].fournisseur === "factice"))
    throw new Error("Une simulation nécessite deux variantes simulées.");
}

export function verifierPlan(plan: Plan, lectureLocale = false) {
  if (!champsValides(plan, ["source_id", "objectif", "attendus", "variantes", "preuves"])
    || typeof plan.source_id !== "string" || !/^BO-(?:[0-9a-f]{12}|demo[\w-]{1,120})$/.test(plan.source_id))
    throw new Error("Choisis une carte source.");
  if (!ligne(plan.objectif)) throw new Error("Indique un objectif de 3 à 160 caractères, sans chevrons ni secrets.");
  if (!Array.isArray(plan.attendus) || !plan.attendus.length || plan.attendus.length > 8 || !plan.attendus.every(ligne)
    || new Set(plan.attendus.map(t => t.toLowerCase())).size !== plan.attendus.length)
    throw new Error("Indique 1 à 8 critères distincts de 3 à 160 caractères par ligne, sans chevrons ni secrets.");
  verifierVariantes(plan.variantes, plan.preuves, lectureLocale);
}

export function verdictValide(v: Verdict) {
  return champsValides(v, ["revision", "choix", "motif", "cree"]) && entier(v.revision) && v.revision > 0 &&
    typeof v.choix === "string" && Object.hasOwn(CHOIX, v.choix) && typeof v.motif === "string" &&
    Object.hasOwn(MOTIFS, v.motif) && date(v.cree);
}

function mission(e: Essai | Resume) {
  return idMission(e.mission_id) && date(e.cree) && ["OPEN", "SUCCEEDED", "FAILED", "CANCELLED"].includes(e.statut);
}

export function historiqueValide(h: Historique) {
  if (!champsValides(h, ["essais", "incomplet", "connexions"]) || !Array.isArray(h.essais) || h.essais.length > 40
    || typeof h.incomplet !== "boolean" || !Array.isArray(h.connexions) || h.connexions.length > 3
    || !h.connexions.every(f => champsValides(f, ["fournisseur", "payant", "raison"]) && fournisseur(f.fournisseur)
      && typeof f.payant === "boolean" && texte(f.raison, 0, 200))) return false;
  const ids = new Set();
  return h.essais.every(e => {
    if (!champsValides(e, ["mission_id", "source_id", "objectif", "cree", "simulation", "statut", "variantes", "verdict"]) ||
      !mission(e) || typeof e.source_id !== "string" || !/^BO-[0-9a-f]{12}$/.test(e.source_id) ||
      typeof e.simulation !== "boolean" || !ligne(e.objectif) || ids.has(e.mission_id) ||
      (e.verdict !== null && (!verdictValide(e.verdict) || e.statut !== "SUCCEEDED"))) return false;
    ids.add(e.mission_id);
    verifierVariantes(e.variantes, []);
    return e.variantes[0].fournisseur !== "factice" || e.simulation;
  });
}

function rapport(r: Rapport) {
  const champs = ["duree_ms", "entree", "sortie", "cache_lu", "cache_ecrit", "micro_usd"] as const;
  if (!champsValides(r, ["texte", "empreinte", "revue", "statut", "tronque", "factice", "mesures"]) ||
    !champsValides(r.mesures, [...champs, "tentatives"]) || !entier(r.mesures.tentatives) ||
    !champs.every(k => r.mesures[k] === null || entier(r.mesures[k])) || !texte(r.texte, 0, 24000) ||
    !["CREATED", "VALIDATED", "WAITING_APPROVAL", "QUEUED", "WAITING_PROVIDER", "LEASED", "RUNNING",
      "REVIEW", "RETRY_SCHEDULED", "SUCCEEDED", "CANCELLED", "EXPIRED", "FAILED"].includes(r.statut) ||
    typeof r.tronque !== "boolean" || typeof r.factice !== "boolean") return false;
  const m = r.mesures;
  if (m.tentatives > 1 || (m.entree === null) !== (m.sortie === null) ||
      ((m.cache_lu !== null || m.cache_ecrit !== null) &&
        (m.entree === null || (m.cache_lu ?? 0) + (m.cache_ecrit ?? 0) > m.entree)) ||
      (r.factice && champs.slice(1).some(k => m[k] !== null)) ||
      champs.slice(1).some(k => (m[k] ?? 0) > (k === "micro_usd" ? 1e12 : 1e9))) return false;
  if (r.revue === null) return r.empreinte === null && !r.texte && !r.tronque && r.statut !== "SUCCEEDED";
  return empreinte(r.empreinte!) && m.tentatives === 1 &&
    ((r.revue === "acceptee" && r.statut === "SUCCEEDED") || (r.revue === "refusee" && r.statut === "FAILED"));
}

function passage(p: PassageMemoire, plan: Plan, i: number) {
  return !!p && typeof p === "object" && p.id === plan.preuves[i]?.id && p.empreinte === plan.preuves[i]?.empreinte &&
    texte(p.extrait, 1, 8000) && texte(p.titre, 1, 100) && texte(p.citation, 1, 360);
}

export function essaiValide(e: Essai, id: string) {
  if (!champsValides(e, ["mission_id", "cree", "statut", "plan", "source", "passages", "rapports", "empreinte", "verdicts"])
    || !mission(e) || id !== e.mission_id || !empreinte(e.empreinte)) return false;
  verifierPlan(e.plan);
  return /^BO-[0-9a-f]{12}$/.test(e.plan.source_id) && texte(e.source, 1, 8400) &&
    Array.isArray(e.passages) && e.passages.length === e.plan.preuves.length &&
    e.passages.every((p, i) => passage(p, e.plan, i)) && paire(e.rapports) && e.rapports.every(rapport)
    && (e.statut !== "SUCCEEDED" || e.rapports.every(r => r.revue === "acceptee"))
    && (e.plan.variantes[0].fournisseur !== "factice" || e.rapports.every(r => r.factice))
    && Array.isArray(e.verdicts) && e.verdicts.length <= 10 && e.verdicts.every((v, i) =>
      e.statut === "SUCCEEDED" && verdictValide(v) && (i === 0 || e.verdicts[i - 1]!.revision === v.revision + 1));
}

export function apercuValide(donnee: unknown): donnee is Apercu {
  if (!champsValides(donnee, ["empreinte", "payants", "documents"])) return false;
  const a = donnee as Apercu;
  return empreinte(a.empreinte) &&
    paire(a.payants) && a.payants.every(p => typeof p === "boolean") &&
    paire(a.documents) && a.documents.every(d => texte(d, 1, 40000));
}
