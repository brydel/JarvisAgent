import { testerCritere } from "../relations/aiguillage";
import type { ObjetBoard } from "../types";
import type { ConditionAuto, PlanAuto } from "./types";

export function satisfait(o: ObjetBoard, c: ConditionAuto): boolean {
  return c === "texte" ? !!o.contenu.trim() : testerCritere(o, c) === true;
}

export function conditionsRemplies(plan: PlanAuto, o: ObjetBoard): boolean {
  const { conditions, mode } = plan;
  return !conditions.length || (mode === "toutes" ? conditions.every(c => satisfait(o, c)) : conditions.some(c => satisfait(o, c)));
}
