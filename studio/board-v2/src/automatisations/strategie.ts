import type { ConfigurationOrchestre, PlanAuto, RoleAuto } from "./types";
import { calculer } from "./ordonnancement";

export type PlanOrchestre = PlanAuto & { orchestre: ConfigurationOrchestre };
export const EQUIPE: RoleAuto[] = ["recherche", "conception", "redaction", "qualite"];

/** Proposition de départ modifiable. La rédaction rassemble les études indépendantes.
 * Le contrôle reçoit le texte, ou les études directement si la rédaction n'est pas prévue. */
export function proposer(roles: RoleAuto[]): ConfigurationOrchestre {
  const etudes = roles.filter(r => r === "recherche" || r === "conception");
  const dependances: ConfigurationOrchestre["dependances"] = {};
  for (const r of roles) {
    if (r === "redaction") dependances[r] = [...etudes];
    else if (r === "qualite") dependances[r] = roles.includes("redaction") ? ["redaction"] : [...etudes];
    else dependances[r] = [];
  }
  return { dependances, parallele: Math.max(1, etudes.length), budget: roles.length + Math.floor(roles.length / 2), autonomie: "vague" };
}

export function orchestrer(plan: PlanAuto, exemple: boolean): PlanOrchestre {
  if (plan.orchestre) return { ...plan, orchestre: plan.orchestre };
  const roles = exemple ? EQUIPE : plan.roles;
  return { ...plan, roles, orchestre: proposer(roles) };
}

export function equipe(plan: PlanOrchestre, role: RoleAuto): PlanOrchestre {
  const inclus = plan.roles.includes(role);
  if (inclus && plan.roles.length === 1) return plan;
  const roles = inclus ? plan.roles.filter(r => r !== role) : [...plan.roles, role];
  const config = plan.orchestre;
  const dependances: ConfigurationOrchestre["dependances"] = {};
  for (const r of roles) dependances[r] = (config.dependances[r] ?? []).filter(p => roles.includes(p));
  const budget = Math.max(roles.length, Math.min(roles.length * 3, config.budget + (inclus ? -1 : 1)));
  const orchestre = { ...config, dependances, budget };
  if (inclus && config.consignes) {
    orchestre.consignes = { ...config.consignes };
    delete orchestre.consignes[role];
  }
  if (inclus && config.memoire) {
    orchestre.memoire = { ...config.memoire };
    delete orchestre.memoire[role];
  }
  return { ...plan, roles, orchestre };
}

export function relier(plan: PlanOrchestre, cible: RoleAuto, source: RoleAuto): ConfigurationOrchestre | null {
  const config = plan.orchestre, parents = config.dependances[cible]!;
  const liste = parents.includes(source) ? parents.filter(p => p !== source) : [...parents, source];
  const suivant = { ...config, dependances: { ...config.dependances, [cible]: liste } };
  try { calculer(plan.roles, suivant); return suivant; }
  catch { return null; }
}

/** Plus petite capacité qui atteint la durée minimale en vagues à dépendances constantes. */
export function capaciteUtile({ roles, orchestre }: PlanOrchestre) {
  const durees = roles.map((_, i) => calculer(roles, { ...orchestre, parallele: i + 1 }).vagues.length);
  const minimum = Math.min(...durees);
  return { minimum, capacite: durees.indexOf(minimum) + 1 };
}
