import type { Competence, RoleAuto } from "./types";

export const COMPETENCES: Record<Competence, { nom: string; consigne: string }> = {
  recouper: { nom: "Recouper les sources", consigne: "Distingue les faits confirmés, les divergences et les points sans preuve." },
  comparer: { nom: "Comparer les options", consigne: "Compare les options selon leurs avantages, leurs contraintes et leurs compromis." },
  synthetiser: { nom: "Synthétiser", consigne: "Résume les décisions, leurs motifs et les prochaines étapes." },
  auditer: { nom: "Vérifier les risques", consigne: "Relève les risques, les exigences non vérifiées et les contrôles à prévoir." },
};

export const PAR_ROLE: Record<RoleAuto, Competence> = {
  recherche: "recouper", conception: "comparer", redaction: "synthetiser", qualite: "auditer",
};
