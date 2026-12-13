import { retrouver } from "../automatisations/atelier-moteur";
import { COMPETENCES } from "../automatisations/competences";
import { ROLES } from "../automatisations/Parcours";
import type { VersionAtelier } from "../automatisations/types";
import type { Cote, Mesures, Variante } from "./types";

export const FOURNISSEURS = { claude: "Claude", codex: "Codex", factice: "Simulation" };
export const lettres = ["A", "B"];
export const dateCourte = (ts: number) => new Date(ts * 1000).toLocaleString("fr-CA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const nombre = (n: number | null) => n === null ? "—" : n.toLocaleString("fr-FR");
export const duree = (n: number | null) => n === null ? "—" : n < 1000 ? n + " ms" :
  (n / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 2 }) + " s";
export const cout = (n: number | null) => n === null ? "—" : (n / 1e6).toLocaleString("fr-FR", {
  minimumFractionDigits: 2, maximumFractionDigits: n < 100 ? 6 : n < 10000 ? 5 : 4,
}) + " $";
export const jetons = (m: Mesures) => m.entree === null || m.sortie === null ? null : m.entree + m.sortie;
export function competence(v: Variante, versions: VersionAtelier[]) {
  const nom = COMPETENCES[v.competence].nom;
  if (!v.atelier) return nom;
  return (retrouver(versions, v.atelier)?.nom ?? nom) + " · v" + v.atelier.version;
}

export function libelle(v: Variante, versions: VersionAtelier[], i: Cote, masque: boolean) {
  const nom = ROLES[v.role].nom;
  const prestataire = FOURNISSEURS[v.fournisseur];
  const expertise = competence(v, versions);
  return masque ? { nom: "Réponse " + lettres[i], expertise: "Profil masqué" } :
    v.fournisseur === "factice" ? { nom, expertise } :
      { nom: prestataire, expertise: nom + " · " + expertise };
}

export function statut(s: string) {
  return ({
    CREATED: "Création", VALIDATED: "Validation", WAITING_APPROVAL: "Accord attendu", QUEUED: "En file",
    RUNNING: "En cours", OPEN: "En cours", REVIEW: "Contrôle", LEASED: "Attribuée",
    WAITING_PROVIDER: "Fournisseur en attente", SUCCEEDED: "Terminée", RETRY_SCHEDULED: "Reprise prévue",
    FAILED: "Échec", CANCELLED: "Annulée", EXPIRED: "Expirée",
  } as Record<string, string>)[s] ?? "À vérifier";
}
