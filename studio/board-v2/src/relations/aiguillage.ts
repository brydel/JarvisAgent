import type { CritereAiguillage, LienBoard, ObjetBoard } from "../types";

export const LIBELLES_CRITERES: Record<CritereAiguillage, string> = {
  p1: "Priorité P1", p2: "Priorité P2", p3: "Priorité P3", termine: "Travail terminé",
};

export function sourceEligible(o: ObjetBoard): boolean {
  return ["note", "texte", "tache", "mission", "lien"].includes(o.type);
}

export function cibleEligible(o: ObjetBoard): boolean {
  return sourceEligible(o) || ["image", "capture", "audio", "video", "document", "pdf"].includes(o.type);
}

/** Une condition impossible n’active aucune branche, même « non ». */
export function testerCritere(o: ObjetBoard, critere: CritereAiguillage): boolean | null {
  if (!sourceEligible(o) || !Object.hasOwn(LIBELLES_CRITERES, critere)) return null;
  if (critere !== "termine") return o.priorite === critere.toUpperCase();
  if (o.type === "tache") return o.meta.statut === "terminé" && o.meta.verdict !== "corrections";
  if (o.type === "mission" && o.mission_id && o.mission) return o.mission.statut === "SUCCEEDED";
  return null;
}

type Regle = { critere: CritereAiguillage; branche: "oui" | "non" };

export function lireRegle(regle?: string): Regle | null {
  const morceaux = typeof regle === "string" && /^(p1|p2|p3|termine):(oui|non)$/u.exec(regle);
  return morceaux ? { critere: morceaux[1] as CritereAiguillage, branche: morceaux[2] as Regle["branche"] } : null;
}

export function brancheActive(o: ObjetBoard, regle: string): boolean {
  const r = lireRegle(regle);
  return r !== null && testerCritere(o, r.critere) === (r.branche === "oui");
}

/** Le formulaire protège les anciennes branches et toute relation qui serait convertie. */
export function versionsAiguillage(liens: readonly LienBoard[], sourceId: string, ouiId: string | null, nonId: string | null): Record<string, number> {
  return Object.fromEntries(liens
    .filter(l => l.source_id === sourceId && (l.regle || l.cible_id === ouiId || l.cible_id === nonId))
    .map(l => [l.id, l.version ?? 1]));
}

/** Relire aussi les branches inactives, car l’une d’elles a pu devenir active et l’autre perdre sa source. */
export function cartesAiguillage(liens: readonly LienBoard[], sources: readonly string[]): Set<string> {
  const ids = new Set(sources), cartes = new Set<string>();
  for (const l of liens) if (l.regle && ids.has(l.source_id)) {
    cartes.add(l.source_id);
    cartes.add(l.cible_id);
  }
  return cartes;
}
