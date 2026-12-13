import catalogue from "../../../../lib/jarvis/competences.json" with { type: "json" };
import type { Competence, RoleAuto } from "./types";

export const COMPETENCES = catalogue;
export const SPECIALITES = Object.keys(COMPETENCES) as Competence[];

export const PAR_ROLE: Record<RoleAuto, Competence> = {
  recherche: "recouper", conception: "comparer", redaction: "synthetiser", qualite: "auditer",
};
