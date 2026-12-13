export const ROLES = { recherche: "Recherche", conception: "Conception", redaction: "Rédaction", qualite: "Qualité" } as const;
export type Role = keyof typeof ROLES;
export type Piece = { id: string; version: number; titre: string; extrait: string };
export type Fil = { id: string; titre: string; maj: number };
export type Tour = {
  id: string; fil: string; question: string; role: Role; cree: number; statut: string;
  mission_id: string; reponse: string; sources: Piece[]; tache_id: string | null; decision_id: string | null;
};
export type Discussion = { fils: Fil[]; fil: string | null; tours: Tour[]; avant: string | null };
export type Envoi = {
  espace: string; operation_id: string; fil: string | null; question: string; role: Role;
  sources: Piece[]; contexte: string; fournisseur: "auto" | "claude" | "codex";
};
export type Recu = { fil: string; id: string; mission_id: string };
export type Nature = "tache" | "decision";
export type Conversion = {
  espace: string; operation_id: string; tour: string; nature: Nature; titre: string; contenu: string; x: number; y: number;
};
