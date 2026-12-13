import { describe, expect, it } from "vitest";
import { calculer } from "./ordonnancement";
import type { ConfigurationOrchestre, RoleAuto } from "./types";

const roles: RoleAuto[] = ["qualite", "conception", "recherche", "redaction"];
const config: ConfigurationOrchestre = {
  dependances: { qualite: ["redaction", "conception"], conception: [], recherche: [], redaction: ["recherche"] },
  parallele: 2, budget: 6, autonomie: "vague",
};

describe("ordonnancement documentaire", () => {
  it("privilégie le chemin critique même si les rôles sont choisis à rebours", () => {
    const avant = structuredClone({ roles, config });
    expect(calculer(roles, config)).toEqual({
      critique: ["recherche", "redaction", "qualite"],
      vagues: [["recherche", "conception"], ["redaction"], ["qualite"]],
      essais: { recherche: 2, conception: 2, redaction: 1, qualite: 1 },
    });
    expect({ roles, config }).toEqual(avant);
    expect(calculer(roles, { ...config, parallele: 1 }).vagues).toEqual([["recherche"], ["conception"], ["redaction"], ["qualite"]]);
  });

  it("départage deux chemins équivalents selon la sélection, indépendamment de l’ordre des clés", () => {
    const dependances: ConfigurationOrchestre["dependances"] = {
      recherche: [], redaction: ["recherche"], conception: ["recherche"], qualite: ["redaction", "conception"],
    };
    expect(calculer(roles, { ...config, dependances, budget: 9 })).toEqual({
      critique: ["recherche", "conception", "qualite"],
      vagues: [["recherche"], ["conception", "redaction"], ["qualite"]],
      essais: { recherche: 3, conception: 2, redaction: 2, qualite: 2 },
    });
  });

  it("accepte une limite supérieure au nombre de rôles et alloue tous les essais sans redistribution", () => {
    expect(calculer(["qualite"], { ...config, dependances: { qualite: [] }, parallele: 4, budget: 3 })).toEqual({
      vagues: [["qualite"]], critique: ["qualite"], essais: { qualite: 3 },
    });
    for (let budget = 4; budget <= 12; budget++) {
      const { essais } = calculer(roles, { ...config, budget });
      expect(Object.values(essais).reduce((a, b) => a + b, 0)).toBe(budget);
      expect(Object.values(essais).every(n => n >= 1 && n <= 3)).toBe(true);
    }
  });

  it("refuse les cycles, les dépendances absentes, répétées ou inconnues et les champs calculés", () => {
    const deps = config.dependances;
    expect(() => calculer(roles, { ...config, dependances: { ...deps, recherche: ["qualite"] } })).toThrow(/cycle/);
    for (const dependances of [{}, [], { ...deps, redaction: ["redaction"] }, { ...deps, recherche: ["inconnu"] },
      { ...deps, qualite: ["recherche", "recherche"] }, { ...deps, autre: [] }, { ...deps, conception: null }]) {
      expect(() => calculer(roles, { ...config, dependances } as ConfigurationOrchestre)).toThrow();
    }
    for (const invalides of [[], ["recherche", "recherche"], ["inconnu"]])
      expect(() => calculer(invalides as RoleAuto[], config)).toThrow();
    for (const champs of [{ parallele: true }, { parallele: 1.5 }, { parallele: 0 }, { parallele: 5 }, { budget: 3 },
      { budget: 13 }, { budget: 6.5 }, { autonomie: "toujours" }, { vagues: [] }, { essais: {} }])
      expect(() => calculer(roles, { ...config, ...champs } as ConfigurationOrchestre)).toThrow();
  });
});
