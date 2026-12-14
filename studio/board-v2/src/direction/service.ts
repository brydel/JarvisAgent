import type { Source } from "../api";
import { retrouver } from "../automatisations/atelier-moteur";
import type { VersionAtelier } from "../automatisations/types";
import { serviceLaboratoire } from "../laboratoire/service";
import { EXEMPLE_ID } from "../laboratoire/simulation";
import type { Resume } from "../laboratoire/types";
import { observations, profil } from "./decisions";

function choixHumain(e: Resume) {
  if (e.statut !== "SUCCEEDED" || !e.verdict || e.verdict.motif === "incertain" ||
      !["a", "b"].includes(e.verdict.choix)) return;
  const v = e.variantes[e.verdict.choix === "a" ? 0 : 1];
  return { role: v.role, profil: profil(v), simulation: e.simulation || v.fournisseur === "factice",
    revision: e.verdict.revision, objectif: e.objectif };
}

export type Lecture = Awaited<ReturnType<typeof lire>>;

/** Deux lectures bornées du projet courant. Ni appel de modèle, ni ouverture des rapports. */
export async function lire(source: Source, carte: string, signal: AbortSignal, depuis?: string) {
  const [registre, historique] = await Promise.all([
    source.registreCompetences(signal), serviceLaboratoire(source).historique(signal),
  ]);
  signal.throwIfAborted();
  const e = historique.essais.find(e => e.mission_id === depuis && (e.source_id === carte ||
    source.demo && e.mission_id === EXEMPLE_ID && carte === "BO-demo-note"));
  return { registre, observations: observations(historique.essais), incomplet: historique.incomplet,
    decision: e && choixHumain(e) };
}

type Origine = { id?: string; version: number; depuis?: string; versions: VersionAtelier[] };
export async function controler(source: Source, carte: string, origine: Origine, signal: AbortSignal) {
  const [etat, lecture, atelier] = await Promise.all([
    source.automatisations(signal), lire(source, carte, signal, origine.depuis),
    origine.versions.length ? source.atelier(signal) : undefined,
  ]);
  signal.throwIfAborted();
  const plan = etat.automatisations.find(a => a.source_id === carte);
  if (plan?.id !== origine.id || (plan?.version ?? 0) !== origine.version)
    throw new Error("Le parcours a changé. Rouvre le Board avant de composer l’équipe.");
  if (plan && etat.executions.some(e => e.automatisation_id === plan.id && ["validation", "en_cours"].includes(e.statut)))
    throw new Error("Une exécution vient de démarrer sur cette carte. Termine-la avant de modifier l’équipe.");
  if (atelier && origine.versions.some(v => JSON.stringify(v) !== JSON.stringify(retrouver(atelier.versions, v))))
    throw new Error("Une version de l’Atelier a changé. Rouvre le Board avant de composer l’équipe.");
  return lecture;
}
