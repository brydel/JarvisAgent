import { describe, expect, it } from "vitest";
import { PAR_ROLE, SPECIALITES } from "./competences";
import { planifier } from "./planification";
import { attribuer, choixInitiaux, specialiser } from "./registre";
import { EQUIPE, proposer, type PlanOrchestre } from "./strategie";
import type { EtatRegistre, MesureCompetence } from "./types";

const base: PlanOrchestre = {
  nom: "Mon projet", source_id: "BO-123", mode: "toutes", declencheur: "manuel", conditions: [],
  active: true, roles: EQUIPE, orchestre: proposer(EQUIPE),
};
const registre: EtatRegistre = { competences: SPECIALITES, mesures: [], limite: 100, incomplet: false };
const mesure: MesureCompetence = {
  role: "recherche", competence: "chiffrer", acceptes: 3, echecs: 0, reprises: 0, simulations: 0,
};
function equipe(texte: string) {
  const resultat = planifier(base, texte);
  if ("erreur" in resultat) throw new Error(resultat.erreur);
  return resultat.plan;
}

describe("Registre documentaire", () => {
  it("propose le profil par défaut à froid sans interpréter la consigne générique", () => {
    const attributions = attribuer(equipe("Préparer le lancement"), registre, {}, true);
    expect(attributions.map(a => a.choix.competence)).toEqual(EQUIPE.map(r => PAR_ROLE[r]));
    expect(attributions.every(a => !a.imposee && !a.choix.indices.length && !a.choix.mesure)).toBe(true);
  });
  it.each([
    ["Chiffrer le budget, puis vulgariser le rapport et contrôler les contradictions", ["chiffrer", "vulgariser", "coherence"]],
    ["Comparer les offres puis prioriser les actions", ["comparer", "prioriser"]],
    ["Analyser le budget puis vérifier la cohérence", ["chiffrer", "coherence"]],
    ["Écrire une synthèse pour les lecteurs puis auditer les risques", ["synthetiser", "auditer"]],
    ["ESTIMER les coûts puis EXPLIQUER au public", ["chiffrer", "vulgariser"]],
    ["Analyser les sources sans chiffrer le budget", ["recouper"]],
    ["Relire les dates", ["coherence"]],
  ] as const)("isole le sens de chaque partie de « %s »", (nom, attendu) => {
    const a = attribuer(equipe(nom), registre, {}, true);
    expect(a.map(x => x.choix.competence)).toEqual(attendu);
  });
  it("réserve les indices d’un objectif commun aux profils pertinents et écarte les exclusions", () => {
    const a = attribuer({ ...base, nom: "Estimer un budget sans priorité ni audit" }, registre, {}, true);
    expect(a.map(x => x.choix.competence)).toEqual(["chiffrer", "comparer", "synthetiser", "auditer"]);
    expect(a[0]!.choix.indices).toEqual(["Estimer", "budget"]);
    expect(a[3]!.choix.indices).toEqual([]);
  });
  it("écarte les simulations, les petits échantillons, les autres rôles et les historiques désactivés", () => {
    const choisir = (ligne: Partial<MesureCompetence>, apprendre = true, plan = base) =>
      attribuer(plan, { ...registre, mesures: [{ ...mesure, ...ligne }] }, {}, apprendre)[0]!.choix.competence;
    expect(choisir({ acceptes: 0, simulations: 100 })).toBe("recouper");
    expect(choisir({ acceptes: 2, simulations: 50 })).toBe("recouper");
    expect(choisir({ role: "conception" })).toBe("recouper");
    expect(choisir({}, false)).toBe("recouper");
    expect(choisir({})).toBe("chiffrer");
    expect(choisir({ reprises: 5 })).toBe("recouper");
    expect(choisir({ echecs: 6 })).toBe("recouper");
    expect(choisir({ acceptes: 100 }, true, equipe("Étudier les sources"))).toBe("recouper");
  });
  it("propose uniquement les spécialités disponibles et préserve la priorité d’un choix explicite", () => {
    const etat: EtatRegistre = { ...registre, competences: ["recouper", "chiffrer"], mesures: [mesure] };
    const r = attribuer(base, etat, { recherche: "recouper" }, true)[0]!;
    expect(r.imposee).toBe(true);
    expect(r.choix.competence).toBe("recouper");
    expect(r.classement.map(c => c.competence)).toEqual(["chiffrer", "recouper"]);
    expect(attribuer(base, { ...registre, competences: [] }, {}, true)).toEqual([]);
    expect(attribuer(base, etat, { recherche: "coherence" }, true)[0]!.active).toBe(false);
  });
  it("conserve les sources et les rôles sans accès, puis retire les preuves si l’objectif est recomposé", () => {
    const preuves = [{ id: "BO-abc", empreinte: "a".repeat(64) }];
    const plan: PlanOrchestre = { ...base, declencheur: "priorite", orchestre: { ...base.orchestre, autonomie: "parcours",
      memoire: { recherche: { competence: "chiffrer", preuves } } } };
    const selections = choixInitiaux(plan);
    const sansChangement = specialiser(plan, attribuer(plan, registre, selections, true));
    expect(sansChangement).toEqual(plan);
    const modifie = specialiser(plan, attribuer(plan, registre, { ...selections, recherche: "auditer" }, true));
    expect(modifie.orchestre.memoire).toEqual({ recherche: { competence: "auditer", preuves } });
    expect(plan.orchestre.memoire?.recherche?.competence).toBe("chiffrer");
    const resultat = planifier(modifie, "Estimer le budget");
    if ("erreur" in resultat) throw new Error(resultat.erreur);
    const nouveau = specialiser(resultat.plan, attribuer(resultat.plan, registre, {}, true));
    expect(nouveau.declencheur).toBe("manuel");
    expect(nouveau.orchestre.autonomie).toBe("vague");
    expect(nouveau.orchestre.memoire).toEqual({ recherche: { competence: "chiffrer", preuves: [] } });
  });
});
