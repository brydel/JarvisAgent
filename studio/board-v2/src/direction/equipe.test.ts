import { describe, expect, it } from "vitest";
import { EXEMPLE, reference } from "../automatisations/atelier-moteur";
import { SPECIALITES } from "../automatisations/competences";
import { planifier } from "../automatisations/planification";
import { EQUIPE, proposer, type PlanOrchestre } from "../automatisations/strategie";
import type { EtatRegistre, VersionAtelier } from "../automatisations/types";
import type { Paire, Resume, Variante } from "../laboratoire/types";
import { observations } from "./decisions";
import { completer, composer, DEFAUT, duelPour, recomposer } from "./equipe";

const plan: PlanOrchestre = {
  source_id: "BO-123456abcdef", nom: "Préparer le lancement de Roseline", declencheur: "manuel",
  mode: "toutes", conditions: [], active: true, roles: EQUIPE, orchestre: proposer(EQUIPE),
};
const registre: EtatRegistre = { competences: SPECIALITES, mesures: [], limite: 100, incomplet: false };
const a: Variante = { role: "qualite", competence: "auditer", fournisseur: "codex" };
const b: Variante = { ...a, competence: "coherence" };
const v1: VersionAtelier = { ...EXEMPLE, id: "CP-abcdef012345", version: 1, cree: 11 };
const v2 = { ...v1, version: 2, cree: 12 };
const avec = (v: VersionAtelier): Variante => ({
  role: v.role, competence: v.competence, atelier: reference(v), fournisseur: "claude",
});

function duels(n = 10, variantes: Paire<Variante> = [a, b]): Resume[] {
  return Array.from({ length: n }, (_, i) => ({
    mission_id: "MI-" + i, source_id: "BO-" + i, statut: "SUCCEEDED", simulation: false, cree: i + 1,
    objectif: "Vérifier le lancement de Roseline", variantes: i % 2 ? [variantes[1], variantes[0]] : variantes,
    verdict: { cree: i + 1, choix: i % 2 ? "a" : "b", revision: 1, motif: "preuves" },
  }));
}
function proposerEquipe(essais: Resume[], parametres: Partial<Parameters<typeof composer>[0]> = {}) {
  return composer({ registre, observations: observations(essais), versions: [], plan, reglages: DEFAUT,
    choix: {}, exemple: false, ...parametres });
}
const qualite = (essais: Resume[]) => proposerEquipe(essais).postes.find(x => x.role === "qualite")!;

describe("Direction d’équipe", () => {
  it("retient les duels dans les deux sens en tenant compte du dernier choix par carte", () => {
    const essais = duels();
    const copie = structuredClone(essais);
    const e = qualite(essais);
    expect(e.influence).toBe(true);
    expect(e.retenu).toEqual({ competence: "coherence" });
    expect(e.essais[0]?.total).toEqual({ alternative: 10, reference: 0, egalite: 0, aucun: 0 });
    expect(essais).toEqual(copie);
    expect(qualite(essais.toReversed())).toEqual(e);
    expect(qualite(essais.map(t => ({ ...t, source_id: "unique" }))).influence).toBe(false);
    const revises = essais.map(t => ({ ...t, verdict: { ...t.verdict!, cree: 99, choix: "egalite" as const } }));
    expect(qualite([...essais, ...revises]).essais[0]?.total.egalite).toBe(10);
    expect(qualite([...essais, ...revises]).influence).toBe(false);
  });

  it("écarte simulations, échecs, essais sans décision et comparaisons ambiguës", () => {
    const essais = duels();
    for (const variantes of [
      [a, { ...b, fournisseur: "claude" }], [a, { ...b, role: "conception" }],
      [a, { ...b, atelier: reference(v1) }], [a, a], [a, { ...b, fournisseur: "factice" }],
    ] as Paire<Variante>[]) expect(observations(duels(9, variantes))).toHaveLength(0);
    for (const p of [{ simulation: true }, { statut: "FAILED" as const }, { verdict: null },
      { verdict: { ...essais[0]!.verdict!, motif: "incertain" as const } }]) {
      expect(observations(essais.map(t => ({ ...t, ...p })))).toHaveLength(0);
    }
  });

  it("sépare les sujets, les fournisseurs, les motifs et les versions", () => {
    const essais = duels();
    expect(qualite(essais.map(e => ({ ...e, objectif: "Préparer les devis de Pluton" }))).essais).toHaveLength(0);
    const prix = essais.map(e => ({ ...e, verdict: { ...e.verdict!, motif: "cout" as const } }));
    expect(qualite(prix).influence).toBe(false);
    expect(proposerEquipe(prix, { reglages: { ...DEFAUT, priorite: "cout" } }).postes.at(-1)?.influence).toBe(true);
    const contraires = duels(9, [{ ...b, fournisseur: "claude" }, { ...a, fournisseur: "claude" }]);
    expect(qualite([...essais, ...contraires]).influence).toBe(false);
    expect(qualite([...essais, ...contraires]).essais.some(e => e.raison === "divergence")).toBe(true);
    expect(qualite([...duels(3), ...contraires.slice(0, 3)]).influence).toBe(false);
  });

  it("reste prudent face à l’incertitude, aux égalités et aux doubles refus", () => {
    expect(qualite(duels(4)).essais[0]?.raison).toBe("peu");
    expect(qualite(duels(5)).influence).toBe(true);
    expect(qualite(duels().map((e, i) => i < 7 ? e : ({ ...e, variantes: [a, b],
      verdict: { ...e.verdict!, choix: "a" } }))).influence).toBe(false);
    const mixtes = duels().map((e, i): Resume => i < 5 ? e :
      { ...e, verdict: { ...e.verdict!, choix: i % 2 ? "egalite" : "aucun" } });
    expect(qualite(mixtes).essais[0]?.plage?.n).toBe(5);
    expect(qualite(mixtes).influence).toBe(false);
  });

  it("respecte les mots explicites, les choix manuels et le retrait du Laboratoire", () => {
    const p = planifier(plan, "Auditer les risques du lancement de Roseline");
    if ("erreur" in p) throw Error(p.erreur);
    const poste = proposerEquipe(duels(), { plan: p.plan }).postes[0]!;
    expect(poste.retenu?.competence).toBe("auditer");
    expect(poste.essais[0]?.raison).toBe("objectif");
    const manuel = proposerEquipe(duels(), { choix: { qualite: { competence: "chiffrer" } } });
    expect(manuel.postes.at(-1)?.retenu).toEqual({ competence: "chiffrer" });
    expect(proposerEquipe(duels(), { reglages: { ...DEFAUT, laboratoire: false } })
      .plan.orchestre.memoire?.qualite?.competence).toBe("auditer");
  });

  it("ne remplace jamais une version épinglée ni une affectation vide et conserve les preuves", () => {
    const v = { ...v1, consigne: "Synthèse de l’atelier en version 1" };
    const memoire = { redaction: { competence: v.competence, atelier: reference(v),
      preuves: [{ id: "FR-0123456789ab", empreinte: "f".repeat(64) }] } };
    const base = { ...plan, orchestre: { ...plan.orchestre, memoire } };
    const options = { plan: base, versions: [v, v2] };
    const essais = [...duels(8, [avec(v), avec(v2)]), ...duels()];
    const e = proposerEquipe(essais, options);
    expect(e.plan).toEqual(base);
    const redaction = e.postes.find(p => p.role === "redaction");
    expect(redaction?.essais[0]?.raison).toBe("version");
    expect(e.postes.at(-1)?.retenu).toBeNull();
    const manuel = proposerEquipe(essais, { ...options, choix: { redaction: avec(v2) } });
    expect(manuel.plan.orchestre.memoire?.redaction).toEqual({ ...memoire.redaction, atelier: reference(v2) });
    expect(base.orchestre.memoire.redaction.atelier.version).toBe(1);
    expect(() => proposerEquipe(essais, { plan: base, versions: [v2] })).toThrow(/indisponible/);
    expect(proposerEquipe(essais, { plan: base, versions: [v] }).postes[2]?.essais).toHaveLength(0);
  });

  it("ne transporte aucun contenu du laboratoire ni du fournisseur dans le plan", () => {
    const e = proposerEquipe(duels().map(t => ({ ...t, objectif: t.objectif + " ConsigneHistorique" })));
    expect(e.postes.at(-1)?.influence).toBe(true);
    expect(JSON.stringify(e.plan)).not.toMatch(/ConsigneHistorique|claude|codex|motif|mission_id|fournisseur/);
    expect(e.plan.orchestre.dependances).toEqual(plan.orchestre.dependances);
    expect(e.plan.orchestre.autonomie).toBe("vague");
  });

  it("respecte les plafonds du moteur et les compétences disponibles", () => {
    const essais = duels();
    const e = proposerEquipe(essais, { reglages: { ...DEFAUT, parallele: 1, budget: 4 } });
    expect(e.calcul.vagues).toHaveLength(4);
    expect(Object.values(e.calcul.essais)).toEqual([1, 1, 1, 1]);
    expect(() => proposerEquipe(essais, { reglages: { ...DEFAUT, budget: 3 } })).toThrow(/budget/);
    expect(proposerEquipe(essais, { registre: { ...registre, competences: ["auditer"] } }).postes.at(-1)?.essais)
      .toHaveLength(0);
  });

  it("distingue confirmation, négation et alternatives sans duel direct", () => {
    const confirmation = qualite(duels(7, [b, a]));
    expect(confirmation.essais[0]?.raison).toBe("confirmation");
    expect(confirmation.retenu).toEqual({ competence: a.competence });
    const concurrents = [...duels(), ...duels(5, [a, { ...b, competence: "comparer" }])];
    const concurrent = qualite(concurrents);
    expect(concurrent.influence).toBe(false);
    expect(concurrent.essais.map(e => e.raison)).toEqual(["concurrence", "concurrence"]);
    const non = "Vérifier le lancement de Roseline sans contrôler la cohérence";
    expect(qualite(duels().map(e => ({ ...e, objectif: non }))).essais).toHaveLength(0);
    const p = planifier(plan, non);
    if ("erreur" in p) throw Error(p.erreur);
    expect(proposerEquipe(duels(), { plan: p.plan }).postes[0]?.essais).toHaveLength(0);
    const contraintes = { ...plan.orchestre, consignes: { qualite: "Éviter de contrôler les chiffres" } };
    expect(proposerEquipe(duels(), { plan: { ...plan, orchestre: contraintes } }).postes.at(-1)?.influence).toBe(false);
  });

  it("conserve les limites demandées et signale tout dépassement nécessaire à une nouvelle équipe", () => {
    const base = { ...plan, orchestre: { ...plan.orchestre, memoire: { qualite: {
      competence: "auditer" as const, preuves: [{ id: "BO-123456abcdef", empreinte: "a".repeat(64) }] } } } };
    const p = recomposer(base, "Lancer Roseline", { ...DEFAUT, budget: 4, parallele: 1 });
    if ("erreur" in p) throw Error(p.erreur);
    expect(p.plan.orchestre).toMatchObject({ budget: 4, parallele: 1, autonomie: "vague" });
    expect(p.plan.orchestre.memoire).toBeUndefined();
    expect(base.orchestre.memoire.qualite.preuves).toHaveLength(1);
    const petit = { ...plan, roles: ["qualite" as const], orchestre: proposer(["qualite"]) };
    const autre = recomposer(petit, "Lancer Roseline", DEFAUT);
    if ("erreur" in autre) throw Error(autre.erreur);
    expect(autre.plan.orchestre.budget).toBe(4);
    expect(autre.avertissements.join(" ")).toContain("de 1 à 4 essais");
  });

  it("sépare les résultats des missions de l’effet des préférences de l’équipe", () => {
    const mesures = [{ role: b.role, competence: b.competence, acceptes: 6, echecs: 0, reprises: 0, simulations: 90 }];
    const options = { registre: { ...registre, mesures }, reglages: { ...DEFAUT, laboratoire: false } };
    expect(proposerEquipe([], options).postes.at(-1)?.retenu?.competence).toBe("coherence");
    const sans = { ...options, reglages: { ...options.reglages, missions: false } };
    expect(proposerEquipe(duels(), sans).postes.at(-1)?.retenu?.competence).toBe("auditer");
    expect(proposerEquipe(duels(), { ...sans, reglages: { ...DEFAUT, missions: false } })
      .postes.at(-1)?.influence).toBe(true);
    expect(proposerEquipe([], { registre: { ...registre, mesures: [{ ...mesures[0]!, acceptes: 2 }] } })
      .postes.at(-1)?.retenu?.competence).toBe("auditer");
  });

  it("prépare un essai à rôle constant en excluant les preuves, les consignes internes et le fournisseur", () => {
    const proposee = proposerEquipe(duels());
    expect(duelPour(plan, proposee.postes.at(-1)!)).toEqual({
      source_id: plan.source_id, objectif: plan.nom, profils: [
        { role: "qualite", competence: "coherence" }, { role: "qualite", competence: "auditer" },
      ],
    });
    const memoire = { redaction: { competence: v1.competence, atelier: reference(v1),
      preuves: [{ id: "FR-0123456789ab", empreinte: "f".repeat(64) }] } };
    const base = { ...plan, orchestre: { ...plan.orchestre, memoire, consignes: { redaction: "Texte privé" } } };
    const equipe = proposerEquipe([], { plan: base, versions: [v1] });
    const preparation = duelPour(base, equipe.postes[2]!);
    expect(preparation?.profils).toEqual([
      { role: "redaction", competence: v1.competence, atelier: reference(v1) },
      { role: "redaction", competence: v1.competence },
    ]);
    expect(JSON.stringify(preparation)).not.toMatch(/privé|preuves|FR-|fournisseur|consigne/);
    expect(duelPour(base, equipe.postes[0]!)).toBeUndefined();
    const limite = proposerEquipe([], { registre: { ...registre, competences: ["auditer"] } });
    expect(duelPour(plan, limite.postes.at(-1)!)).toBeUndefined();
  });

  it("ajoute un rôle uniquement sur demande, sans dépendance, accès ou permission implicite", () => {
    const base: PlanOrchestre = { ...plan, roles: ["qualite"], orchestre: {
      ...proposer(["qualite"]), budget: 3, autonomie: "parcours",
      memoire: { qualite: { competence: "auditer", preuves: [{ id: "FR-0123456789ab", empreinte: "b".repeat(64) }] } },
    } };
    expect(completer(base, "qualite")).toBe(base);
    const suivant = completer(base, "recherche");
    expect(suivant.orchestre).toMatchObject({ dependances: { recherche: [], qualite: [] }, budget: 3, autonomie: "vague" });
    expect(suivant.orchestre.memoire).toEqual(base.orchestre.memoire);
    expect(suivant.orchestre.memoire?.recherche).toBeUndefined();
    expect(base.roles).toEqual(["qualite"]);
    expect(base.orchestre.autonomie).toBe("parcours");
  });
});
