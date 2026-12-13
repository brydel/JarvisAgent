import { describe, expect, it } from "vitest";
import { calculer } from "./ordonnancement";
import { planifier, type Preferences } from "./planification";
import type { PlanAuto, RoleAuto } from "./types";

const base: PlanAuto = {
  source_id: "note", nom: "Ancien nom", roles: ["qualite"], declencheur: "priorite", active: false,
  conditions: ["texte"], mode: "une",
  orchestre: { dependances: { qualite: [] }, parallele: 1, budget: 1, autonomie: "parcours", consignes: { qualite: "Avant" } },
};

function proposition(texte: string, contraintes?: Preferences) {
  const p = planifier(base, texte, contraintes);
  if ("erreur" in p) throw new Error(p.erreur);
  return p.plan;
}

function vagues(texte: string, contraintes?: Preferences) {
  const plan = proposition(texte, contraintes);
  return calculer(plan.roles, plan.orchestre).vagues;
}

describe("interprétation de la demande", () => {
  it.each<[string, RoleAuto[][]]>([
    ["Relire le rapport", [["qualite"]]],
    ["Rédiger un rapport et le relire", [["redaction"], ["qualite"]]],
    ["Vérifie les chiffres puis rédige la note", [["qualite"], ["redaction"]]],
    ["Comparer les offres, puis rédiger une synthèse et vérifier les chiffres", [["recherche"], ["redaction"], ["qualite"]]],
    ["Faire une étude de marché et proposer deux solutions", [["recherche", "conception"]]],
    ["Rédiger une note après avoir comparé les offres", [["recherche"], ["redaction"]]],
    ["Après avoir vérifié les chiffres, rédiger le bilan", [["qualite"], ["redaction"]]],
    ["Vérifier avant d’écrire", [["qualite"], ["redaction"]]],
    ["Identifier les risques puis proposer une stratégie", [["recherche"], ["conception"]]],
    ["RÉDIGER LE TEXTE sans relecture", [["redaction"]]],
    ["Préparer le lancement de Roseline", [["recherche", "conception"], ["redaction"], ["qualite"]]],
    ["Préparer le lancement sans rédaction ni contrôle", [["recherche", "conception"]]],
    ["Préparer le lancement, puis rédiger un communiqué", [["recherche", "conception"], ["redaction"]]],
    ["Comparer des options et rédiger en parallèle", [["recherche", "redaction"]]],
    ["Analyser les besoins puis imaginer une solution et rédiger la note", [["recherche"], ["conception"], ["redaction"]]],
    ["Résumer cette fiche\nVérifier les hypothèses", [["redaction"], ["qualite"]]],
    ["Rédiger une note, ne pas vérifier les chiffres", [["redaction"]]],
    ["Ne pas rédiger de rapport mais comparer les offres", [["recherche"]]],
    ["Je ne veux pas de rédaction, je veux comparer les offres", [["recherche"]]],
    ["Imaginer une offre, sans oublier de vérifier les coûts", [["conception"], ["qualite"]]],
    ["Analyser le marché, rédiger le rapport et le corriger", [["recherche"], ["redaction"], ["qualite"]]],
  ])("%s", (texte, attendu) => expect(vagues(texte)).toEqual(attendu));

  it("respecte les contraintes sans modifier la source ni réutiliser une autorisation", () => {
    const nom = "Analyser les données et proposer un plan en parallèle, puis rédiger la synthèse et contrôler la qualité";
    const avant = structuredClone(base);
    const p = proposition(nom, { parallele: 1, reprises: false });
    expect(p).toMatchObject({ nom, active: false, source_id: "note", declencheur: "manuel", conditions: ["texte"],
      mode: "une", orchestre: { autonomie: "vague", parallele: 1, budget: 4,
        dependances: { recherche: [], conception: [], redaction: ["recherche", "conception"], qualite: ["redaction"] } } });
    expect(p.orchestre.consignes?.redaction).toContain("rédiger la synthèse");
    expect(p.orchestre.consignes?.qualite).not.toContain("rédiger la synthèse");
    expect(base).toEqual(avant);
    expect(proposition(nom + " sans reprise").orchestre.budget).toBe(4);
    expect(proposition(nom).orchestre.budget).toBe(6);
  });

  it("signale les limites sans proposer d’accès au réseau", () => {
    const p = planifier(base, "Rédiger un courriel puis l’envoyer au client");
    expect(p).toMatchObject({ plan: { roles: ["redaction"], declencheur: "manuel" } });
    if ("plan" in p) expect(p.avertissements.join(" ")).toContain("actions externes");
  });

  it.each(["", "Demain", "Rédiger" + "e".repeat(154), "Vérifier\u200b", "Ne pas rédiger",
    "Comparer, puis écrire, puis comparer", "Exécuter une commande", "Envoyer le courriel"])(
    "demande une précision pour « %s »", texte => expect(planifier(base, texte)).toHaveProperty("erreur"));

  it("conserve les limites et produit une consigne par rôle malgré la ponctuation ou les accents décomposés", () => {
    const texte = "Analyser " + "é".repeat(151);
    const p = proposition(texte.normalize("NFD"));
    expect(p.nom).toBe(texte);
    expect(p.orchestre.consignes?.recherche).toContain(texte);
    const q = proposition("Comparer les prix et analyser les délais");
    expect(q.orchestre.consignes?.recherche).toContain("délais");
    expect(q.roles).toEqual(["recherche"]);
  });
});
