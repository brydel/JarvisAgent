import type { Competence, FicheAtelier, PassageMemoire, Preuve, ReferenceAtelier, RoleAuto, VersionAtelier } from "../automatisations/types";

export type Paire<T> = [T, T];
export type Cote = 0 | 1;
export const COTES = [0, 1] as const;
export type Fournisseur = "claude" | "codex" | "factice";
export type Variante = { role: RoleAuto; competence: Competence; fournisseur: Fournisseur; atelier?: ReferenceAtelier };
export type ComparaisonEquipe = { source_id: string; objectif: string; profils: Paire<Omit<Variante, "fournisseur">> };
export type Plan = { objectif: string; source_id: string; attendus: string[]; preuves: Preuve[]; variantes: Paire<Variante> };
export type Apercu = { documents: Paire<string>; payants: Paire<boolean>; empreinte: string };
export type Mesures = {
  tentatives: number; duree_ms: number | null; entree: number | null; sortie: number | null;
  cache_lu: number | null; cache_ecrit: number | null; micro_usd: number | null;
};
export type Rapport = {
  statut: string; revue: "acceptee" | "refusee" | null; empreinte: string | null;
  texte: string; tronque: boolean; factice: boolean; mesures: Mesures;
};
export const MOTIFS = {
  preuves: "Fiabilité des faits", pertinence: "Pertinence", consignes: "Respect des consignes",
  delai: "Rapidité", cout: "Coût API", incertain: "Écart insuffisant",
};
export const CHOIX = { a: "Variante A", b: "Variante B", egalite: "Égalité", aucun: "Aucune des deux" };
export type Motif = keyof typeof MOTIFS;
export type Choix = keyof typeof CHOIX;
export type Verdict = { revision: number; choix: Choix; motif: Motif; cree: number };
export type EtatMission = "OPEN" | "SUCCEEDED" | "CANCELLED" | "FAILED";
type Mission = { mission_id: string; cree: number; statut: EtatMission };
export type Essai = Mission & {
  plan: Plan; source: string; passages: PassageMemoire[]; rapports: Paire<Rapport>; empreinte: string; verdicts: Verdict[];
};
export type Resume = Mission & Pick<Plan, "source_id" | "objectif" | "variantes"> & { simulation: boolean; verdict: Verdict | null };
export type Connexion = { fournisseur: Fournisseur; payant: boolean; raison: string };
export type Historique = { connexions: Connexion[]; essais: Resume[]; incomplet: boolean };
export type Lancement = { operation_id: string; empreinte: string; plan: Plan; confirmer: true };
export type Decision = Omit<Verdict, "cree"> & { mission_id: string; empreinte: string };
export type Amelioration = { fiche: FicheAtelier; origine?: ReferenceAtelier; temoignage: string };
export type Revision = { cote: Cote; version: VersionAtelier };
export interface ServiceLaboratoire {
  historique(signal: AbortSignal): Promise<Historique>;
  ouvrir(mission_id: string, signal: AbortSignal): Promise<Essai>;
  preparer(plan: Plan, signal: AbortSignal): Promise<Apercu>;
  lancer(demande: Lancement): Promise<{ mission_id: string; doublon: boolean }>;
  decider(demande: Decision): Promise<Verdict>;
}
