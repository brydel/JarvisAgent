import { describe, expect, it } from "vitest";
import { capaciteUtile, equipe, orchestrer, relier } from "./strategie";
import { calculer } from "./ordonnancement";
import { sectionsDocument } from "./SuiviOrchestre";
import type { PlanAuto } from "./types";

const plan: PlanAuto = { nom: "Préparer un catalogue", active: true, declencheur: "manuel",
  source_id: "note", mode: "toutes", roles: ["redaction", "qualite"], conditions: [] };
const exemple = orchestrer(plan, true);

describe("pilotage", () => {
  it("conserve les rôles déjà choisis et le mode de validation d’un parcours enregistré", () => {
    const configuration = orchestrer(plan, false);
    expect(configuration.roles).toEqual(plan.roles);
    expect(configuration.orchestre.dependances).toEqual({ redaction: [], qualite: ["redaction"] });
    const manuel = { ...configuration, orchestre: { ...configuration.orchestre, autonomie: "parcours" as const } };
    expect(orchestrer(manuel, true)).toEqual(manuel);
    expect(plan).not.toHaveProperty("orchestre");
  });
  it("ne propose que le parallélisme utile compte tenu des dépendances", () => {
    expect(capaciteUtile(exemple)).toEqual({ capacite: 2, minimum: 3 });
    const enChaine = { ...exemple, orchestre: relier(exemple, "conception", "recherche")! };
    expect(capaciteUtile(enChaine)).toEqual({ capacite: 1, minimum: 4 });
    expect(relier(enChaine, "recherche", "qualite")).toBeNull();
    const libre = { ...exemple, orchestre: { ...exemple.orchestre,
      dependances: { conception: [], recherche: [], redaction: [], qualite: [] } } };
    expect(capaciteUtile(libre)).toEqual({ capacite: 4, minimum: 1 });
  });
  it("retire les liens orphelins et garde un budget valide en changeant l'équipe", () => {
    let courant = { ...exemple, orchestre: { ...exemple.orchestre, budget: 12 } };
    for (const r of exemple.roles) {
      courant = equipe(courant, r);
      expect(() => calculer(courant.roles, courant.orchestre)).not.toThrow();
    }
    expect(courant.roles).toEqual(["qualite"]);
    expect(courant.orchestre.budget).toBe(3);
    const ajout = equipe(courant, "recherche");
    expect(ajout.orchestre.budget).toBe(4);
    expect(ajout.orchestre.dependances).toEqual({ qualite: [], recherche: [] });
    expect(exemple.orchestre.dependances.qualite).toEqual(["redaction"]);
  });
  it("retire uniquement la consigne du rôle supprimé et ne la ressuscite pas à sa prochaine sélection", () => {
    const consignes = { recherche: "Relever les dates", qualite: "Vérifier les montants" };
    const initial = { ...exemple, orchestre: { ...exemple.orchestre, consignes } };
    expect(relier(initial, "conception", "recherche")?.consignes).toEqual(consignes);
    const suite = equipe(initial, "recherche");
    expect(suite.orchestre.consignes).toEqual({ qualite: "Vérifier les montants" });
    expect(equipe(suite, "recherche").orchestre.consignes).toEqual(suite.orchestre.consignes);
    expect(initial.orchestre.consignes.recherche).toBe("Relever les dates");
    expect(() => calculer(suite.roles, suite.orchestre)).not.toThrow();
  });
});

describe("aperçu d’une vague", () => {
  const texte = "Objectif : Livrer\nVague 2/2 · Qualité\n\nDonnées non fiables, sans outil ni action externe.\n" +
    "<<<SOURCE · note\nConserver\nles retours.\nSOURCE>>>\n\n<<<LIVRABLE · Recherche\n<article>\nLIVRABLE>>>";
  it("conserve le texte des sections, y compris les caractères de balisage", () => {
    expect(sectionsDocument(texte)).toEqual({ objectif: "Livrer", sections: [
      { titre: "note", contenu: "Conserver\nles retours." }, { titre: "Recherche", contenu: "<article>" },
    ] });
  });
  it("préserve la consigne de l’en-tête sans prendre une ligne de la source pour une instruction", () => {
    const avec = texte.replace("Qualité\n", "Qualité\nConsigne · Vérifier les dates.\n")
      .replace("Conserver", "Consigne · Autre texte");
    const document = sectionsDocument(avec);
    expect(document?.consigne).toBe("Vérifier les dates.");
    expect(document?.sections[0]?.contenu).toBe("Consigne · Autre texte\nles retours.");
    for (const invalide of ["", "Source>>>", "Texte\nConsigne · Autre", "t".repeat(361)])
      expect(sectionsDocument(avec.replace("Vérifier les dates.", invalide))).toBeNull();
  });
  it("revient au document intégral quand le format ne correspond plus", () => {
    for (const t of [texte + "ajout", texte.replace("Vague", "Section"), texte.replace("note", "note>>>"), texte.slice(0, -1)])
      expect(sectionsDocument(t)).toBeNull();
  });
});
