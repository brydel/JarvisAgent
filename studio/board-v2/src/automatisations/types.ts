export type RoleAuto = "recherche" | "conception" | "redaction" | "qualite";
export type ConditionAuto = "p1" | "p2" | "p3" | "termine" | "texte";
export type DeclencheurAuto = "manuel" | "priorite" | "termine";

export type PlanAuto = {
  source_id: string;
  nom: string;
  declencheur: DeclencheurAuto;
  mode: "toutes" | "une";
  conditions: ConditionAuto[];
  roles: RoleAuto[];
  active: boolean;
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
};

export type EtatAutomatisations = { automatisations: Automatisation[]; executions: ExecutionAuto[] };

export type DemandeAuto =
  | { action: "enregistrer"; version: number; plan: PlanAuto }
  | { action: "preparer"; id: string; version: number; operation_id: string }
  | { action: "approuver" | "refuser"; id: string; version: number };
