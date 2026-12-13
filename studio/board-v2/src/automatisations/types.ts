export type RoleAuto = "recherche" | "conception" | "redaction" | "qualite";
export type ConditionAuto = "p1" | "p2" | "p3" | "termine" | "texte";
export type DeclencheurAuto = "manuel" | "priorite" | "termine";

export type Competence = keyof typeof import("../../../../lib/jarvis/competences.json");
export interface Preuve { id: string; empreinte: string }
export interface MemoireRole { competence: Competence; preuves: Preuve[]; atelier?: ReferenceAtelier }
export type Memoire = Partial<Record<RoleAuto, MemoireRole>>;

export interface PassageMemoire extends Preuve {
  carte_id: string;
  nature: "decision" | "fichier" | "note";
  titre: string;
  section: string;
  extrait: string;
  citation: string;
  raisons: string[];
}

export interface DemandeMemoire extends MemoireRole {
  source_id: string;
  nom: string;
  role: RoleAuto;
  consigne: string;
  recherche: string;
}

export interface ResultatMemoire {
  propositions: PassageMemoire[];
  selection: PassageMemoire[];
  incomplets: boolean;
}

export type ConfigurationOrchestre = {
  dependances: Partial<Record<RoleAuto, RoleAuto[]>>;
  consignes?: Partial<Record<RoleAuto, string>>;
  memoire?: Memoire;
  parallele: number;
  budget: number;
  autonomie: "vague" | "parcours";
};

export type CalculOrchestre = {
  vagues: RoleAuto[][];
  critique: RoleAuto[];
  essais: Partial<Record<RoleAuto, number>>;
};

export type PlanAuto = {
  source_id: string;
  nom: string;
  declencheur: DeclencheurAuto;
  mode: "toutes" | "une";
  conditions: ConditionAuto[];
  roles: RoleAuto[];
  active: boolean;
  orchestre?: ConfigurationOrchestre;
};

export type Automatisation = PlanAuto & { id: string; version: number; maj: number };

export type ExecutionAuto = {
  id: string;
  automatisation_id: string;
  version: number;
  statut: "validation" | "en_cours" | "terminee" | "refusee" | "echec" | "ignoree" | "annulee";
  /** Indice de l’étape courante ou de la dernière étape, à partir de zéro. */
  etape: number;
  plan: PlanAuto;
  missions: string[];
  cree: number;
  maj: number;
  motif: string;
  /** Texte destiné à la prochaine étape, présent uniquement pendant la validation. */
  document: string;
  orchestration?: CalculOrchestre & {
    documents: Partial<Record<RoleAuto, string>>;
    consommes: number;
    continu: boolean;
    etats: Partial<Record<RoleAuto, string>>;
  };
};

export type EtatOrchestre = NonNullable<ExecutionAuto["orchestration"]>;

export type EtatAutomatisations = { automatisations: Automatisation[]; executions: ExecutionAuto[] };

export type DemandeAuto =
  | { action: "enregistrer"; version: number; plan: PlanAuto }
  | { action: "preparer"; id: string; version: number; operation_id: string }
  | { action: "approuver_vague"; id: string; version: number; continu: boolean }
  | { action: "suspendre_suite"; id: string; version: number }
  | { action: "approuver" | "refuser"; id: string; version: number };

export const LIMITE_REGISTRE = 100;

export interface MesureCompetence {
  competence: Competence;
  role: RoleAuto;
  acceptes: number;
  echecs: number;
  reprises: number;
  simulations: number;
}

export interface EtatRegistre {
  competences: Competence[];
  mesures: MesureCompetence[];
  incomplet: boolean;
  limite: number;
}

export interface ReferenceAtelier { id: string; version: number }
export interface FicheAtelier {
  nom: string;
  role: RoleAuto;
  competence: Competence;
  consigne: string;
  mots: string;
  maximum: number;
  requis: string;
  interdits: string;
}
export interface VersionAtelier extends FicheAtelier, ReferenceAtelier { cree: number }
export interface EtatAtelier { versions: VersionAtelier[] }
export interface PublicationAtelier { fiche: FicheAtelier; origine?: ReferenceAtelier }
