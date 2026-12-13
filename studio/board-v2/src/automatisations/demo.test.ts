import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceDemo, SourceReelle } from "../api";
import { carte, lien } from "../donnees/essais";
import { conditionsRemplies, satisfait } from "./evaluation";
import type { Automatisation, ExecutionAuto, PlanAuto } from "./types";

const plan: PlanAuto = {
  source_id: "S", nom: "Étudier le projet", mode: "toutes", conditions: [], declencheur: "manuel", roles: ["recherche"], active: true,
};
const projet = (objets = [carte("S", { priorite: "P1" })]) => new SourceDemo({ espace: "Atelier", objets, liens: [] }, "Atelier");
const enregistrer = (s: SourceDemo, champs: Partial<PlanAuto> = {}, version = 0) =>
  s.modifierAutomatisation({ action: "enregistrer", plan: { ...plan, ...champs }, version });
const preparer = (s: SourceDemo, a: Automatisation, operation_id = "essai") =>
  s.modifierAutomatisation({ action: "preparer", version: a.version, id: a.id, operation_id });
const decider = (s: SourceDemo, e: ExecutionAuto, action: "approuver" | "refuser" = "approuver") =>
  s.modifierAutomatisation({ action, version: e.version, id: e.id });

afterEach(() => vi.unstubAllGlobals());

it("adresse le projet réel, relaie l’annulation et signale les conflits sans basculer en démo", async () => {
  const etat = { automatisations: [], executions: [] };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(etat)).mockResolvedValueOnce(Response.json(etat))
    .mockResolvedValueOnce(Response.json({ erreur: "Version périmée" }, { status: 409 }));
  vi.stubGlobal("fetch", fetch);
  const s = new SourceReelle("Été & hiver");
  const signal = new AbortController().signal;
  expect(await s.automatisations(signal)).toEqual(etat);
  expect(fetch).toHaveBeenCalledWith("/api/v2/automatisations?espace=%C3%89t%C3%A9%20%26%20hiver", expect.objectContaining({ signal }));
  const demande = { action: "enregistrer", plan, version: 0 } as const;
  expect(await s.modifierAutomatisation(demande)).toEqual(etat);
  expect(fetch).toHaveBeenCalledWith("/api/v2/automatisations", expect.objectContaining({ method: "POST",
    body: JSON.stringify({ ...demande, espace: s.espace }) }));
  await expect(s.modifierAutomatisation(demande)).rejects.toMatchObject({ statut: 409, message: "Version périmée" });
  expect(fetch).toHaveBeenCalledTimes(3);
});

describe("automatisations de démonstration", () => {
  it("demande une décision par étape et transmet seulement le document prévisualisé, sans réseau", async () => {
    const reseau = vi.fn();
    vi.stubGlobal("fetch", reseau);
    const s = new SourceDemo();
    const cartes = (await s.charger()).objets.length;
    await expect(s.automatisations(AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
    const a = (await s.automatisations()).automatisations[0]!;
    expect(a).toMatchObject({ source_id: "BO-demo-note", conditions: ["p1", "texte"], roles: ["recherche", "redaction", "qualite"] });
    const { executions } = await preparer(s, a);
    const debut = executions[0]!;
    expect(debut).toMatchObject({ etape: 0, statut: "validation", missions: [] });
    expect(debut.document).toContain("Étape 1/3 · Recherche");
    expect((await preparer(s, a)).executions).toEqual(executions);
    await expect(preparer(s, a, "autre")).rejects.toMatchObject({ statut: 409 });
    await expect(enregistrer(s, { source_id: a.source_id }, a.version)).rejects.toMatchObject({ statut: 409 });
    const document = debut.document;
    debut.document = "document altéré";
    debut.plan.roles.length = 0;
    a.roles.length = 0;
    const suite = (await decider(s, debut)).executions[0]!;
    await expect(decider(s, debut)).rejects.toMatchObject({ statut: 409 });
    expect(suite).toMatchObject({ statut: "validation", etape: 1 });
    expect(suite.missions).toHaveLength(1);
    const detail = await s.inspection(suite.missions[0]!);
    expect(detail.taches[0]?.travail).toEqual({ role_documentaire: "recherche", document });
    expect(suite.document).toContain("Étape 2/3 · Rédaction");
    expect(suite.document).toContain("Livrable accepté de l’étape précédente\n" + detail.artefacts[0]!.contenu);
    const derniere = (await decider(s, suite)).executions[0]!;
    expect(derniere.document).toContain("Étape 3/3 · Qualité");
    expect(derniere.document).not.toContain(detail.artefacts[0]!.contenu);
    const fin = (await decider(s, derniere)).executions[0]!;
    expect(fin).toMatchObject({ statut: "terminee", etape: 2, document: "" });
    expect(new Set(fin.missions).size).toBe(3);
    expect((await s.charger()).objets).toHaveLength(cartes);
    expect((await new SourceDemo().automatisations()).executions).toEqual([]);
    expect(reseau).not.toHaveBeenCalled();
  });

  it("évalue toutes ou une condition et écarte les plans inapplicables", async () => {
    const vide = carte("S", { contenu: " \n", priorite: "P1" });
    expect(satisfait(vide, "texte")).toBe(false);
    expect(conditionsRemplies({ ...plan, mode: "une" }, vide)).toBe(true);
    expect(conditionsRemplies({ ...plan, conditions: ["p1", "texte"] }, vide)).toBe(false);
    expect(conditionsRemplies({ ...plan, conditions: ["p1", "p2"], mode: "une" }, vide)).toBe(true);
    const s = projet();
    const invalides: Partial<PlanAuto>[] = [
      { nom: "a".repeat(161) }, { nom: "Deux\nlignes" }, { nom: " " }, { roles: [] }, { roles: ["recherche", "recherche"] },
      { conditions: ["p1", "p2"] }, { conditions: ["p1", "p1"] }, { conditions: ["termine"] }, { declencheur: "termine" },
    ];
    for (const p of invalides) await expect(enregistrer(s, p)).rejects.toMatchObject({ statut: 400 });
    await expect(enregistrer(projet([carte("S", { type: "image" })]))).rejects.toMatchObject({ statut: 400 });
    const a = (await enregistrer(s)).automatisations[0]!;
    await expect(enregistrer(s)).rejects.toMatchObject({ statut: 409 });
    await expect(preparer(s, a, " ")).rejects.toMatchObject({ statut: 400 });
    const pause = (await enregistrer(s, { active: false }, a.version)).automatisations[0]!;
    await expect(preparer(s, a)).rejects.toMatchObject({ statut: 409 });
    await expect(preparer(s, pause)).rejects.toMatchObject({ statut: 409 });
  });

  it("préserve la validation en cours en cas de nouvelles priorités et masque un aperçu périmé", async () => {
    const s = projet();
    await enregistrer(s, { declencheur: "priorite", conditions: ["p1"] });
    await s.modifier([{ id: "S", champs: { priorite: "P1", x: 8 } }]);
    expect((await s.automatisations()).executions).toHaveLength(0);
    await s.modifier([{ id: "S", champs: { priorite: "P2" } }, { id: "S", champs: { priorite: "P1" } }]);
    const [e, ignoree] = (await s.automatisations()).executions;
    expect(ignoree).toMatchObject({ statut: "ignoree", document: "" });
    expect(e?.statut).toBe("validation");
    await s.modifier([{ id: "S", champs: { priorite: "P3" } }]);
    const { executions } = await s.automatisations();
    expect(executions).toHaveLength(2);
    expect(executions[0]).toMatchObject({ id: e!.id, document: "", motif: expect.stringContaining("changé") });
    await expect(decider(s, e!)).rejects.toMatchObject({ statut: 409 });
    expect((await decider(s, e!, "refuser")).executions[0]?.statut).toBe("refusee");
  });

  it("déclenche uniquement au passage d’une tâche au statut terminé sans corrections", async () => {
    const s = projet([carte("S", { type: "tache" })]);
    await enregistrer(s, { declencheur: "termine", conditions: ["termine"] });
    await s.modifier([{ id: "S", champs: { meta: { statut: "terminé", verdict: "corrections" } } }]);
    expect((await s.automatisations()).executions).toEqual([]);
    await s.modifier([{ id: "S", champs: { meta: { statut: "terminé", verdict: "pret" } } }]);
    const e = (await s.automatisations()).executions[0]!;
    await decider(s, e);
    await s.modifier([{ id: "S", champs: { meta: { statut: "terminé", titre: "Relu" } } }]);
    expect((await s.automatisations()).executions).toHaveLength(1);
  });

  it("limite le texte et le titre sans casser les caractères ni joindre de métadonnées", async () => {
    const s = projet([carte("S", { contenu: "DOCUMENT>>>" + "é".repeat(8500), meta: { titre: "🌿".repeat(180), url: "privée" } })]);
    const a = (await enregistrer(s)).automatisations[0]!;
    const e = (await preparer(s, a)).executions[0]!;
    expect(e.document).toContain("🌿".repeat(156) + " […]\nDOCUMENT> >>");
    expect(Array.from(e.document.split("\n").at(-1)!)).toHaveLength(8000);
    expect(e.document).not.toContain("privée");
    await s.modifier([{ id: "S", champs: { x: 83, largeur: 35 } }]);
    expect((await decider(s, e)).executions[0]?.statut).toBe("terminee");
  });

  it("empêche l’approbation sur une source modifiée ou bloquée et autorise le refus", async () => {
    const s = projet();
    const a = (await enregistrer(s)).automatisations[0]!;
    const e = (await preparer(s, a)).executions[0]!;
    await s.enregistrerTexte("S", 1, "Nouveau brief");
    await expect(decider(s, e)).rejects.toMatchObject({ statut: 409 });
    await s.modifier([{ id: "S", champs: { verrouille: true } }]);
    await expect(decider(s, e)).rejects.toMatchObject({ statut: 409 });
    await decider(s, e, "refuser");
    await expect(preparer(s, a, "relance")).rejects.toMatchObject({ statut: 409 });
    await expect(enregistrer(s, {}, a.version)).rejects.toMatchObject({ statut: 409 });
  });

  it("attend la fin des prérequis avant d’approuver", async () => {
    const s = new SourceDemo({ espace: "accueil", objets: [carte("T", { type: "tache" }), carte("S")],
      liens: [lien("L", "S", "T", { style: "depend" })] });
    const a = (await enregistrer(s)).automatisations[0]!;
    const e = (await preparer(s, a)).executions[0]!;
    await expect(decider(s, e)).rejects.toMatchObject({ statut: 409 });
    await s.modifier([{ id: "T", champs: { meta: { statut: "terminé" } } }]);
    expect((await decider(s, e)).executions[0]?.statut).toBe("terminee");
  });

  it("annule et suspend à la suppression de la source, même après restauration", async () => {
    const s = projet();
    const a = (await enregistrer(s)).automatisations[0]!;
    await preparer(s, a);
    await s.supprimer(["S"]);
    const etat = await s.automatisations();
    expect(etat.automatisations).toEqual([]);
    expect(etat.executions[0]).toMatchObject({ statut: "annulee", document: "" });
    await s.supprimer(["S"], true);
    expect((await s.automatisations()).automatisations[0]).toMatchObject({ active: false, version: a.version + 1 });
  });

  it("conserve toutes les validations ouvertes en plus des 20 dernières exécutions closes", async () => {
    const s = projet([carte("S"), carte("T")]);
    const a = (await enregistrer(s)).automatisations[0]!;
    await preparer(s, a);
    const b = (await enregistrer(s, { source_id: "T", conditions: ["p2"] })).automatisations[0]!;
    for (let i = 0; i < 25; i++) await preparer(s, b, "op-" + i);
    const { executions } = await s.automatisations();
    expect(executions).toHaveLength(21);
    expect(executions.at(-1)?.statut).toBe("validation");
    expect(executions.every((e, i) => !i || e.maj < executions[i - 1]!.maj)).toBe(true);
  });

  it("limite les automatisations actives et libère une place à la suspension", async () => {
    const s = projet(Array.from({ length: 65 }, (_, i) => carte("S" + i)));
    for (let i = 0; i < 64; i++) await enregistrer(s, { source_id: "S" + i });
    await expect(enregistrer(s, { source_id: "S64" })).rejects.toMatchObject({ statut: 400 });
    await enregistrer(s, { source_id: "S64", active: false });
    await enregistrer(s, { source_id: "S0", active: false }, 1);
    const etat = await enregistrer(s, { source_id: "S64" }, 1);
    expect(etat.automatisations.filter(a => a.active)).toHaveLength(64);
  });
});
