import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceDemo, SourceReelle } from "../api";
import { SPECIALITES } from "./competences";
import { proposer } from "./strategie";
import type { Automatisation, Competence, ExecutionAuto, Memoire, PlanAuto, RoleAuto } from "./types";

afterEach(() => vi.unstubAllGlobals());

const mesure = { role: "recherche", competence: "chiffrer", acceptes: 0, echecs: 0, reprises: 0, simulations: 1 };
const registre = { competences: ["chiffrer", "recouper"], limite: 100, incomplet: false, mesures: [mesure] };

describe("registre du projet", () => {
  it("conserve la session et l’annulation, accepte un catalogue partiel et relaie un refus de session", async () => {
    const reponse = { ...registre, incomplet: true, mesures: [{ ...mesure, acceptes: 3, echecs: 2, reprises: 10 }] };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(reponse)).mockResolvedValueOnce(Response.json({}, { status: 401 }));
    vi.stubGlobal("fetch", fetch);
    const source = new SourceReelle("Équipe & moi"), signal = new AbortController().signal;
    await expect(source.registreCompetences(signal)).resolves.toEqual(reponse);
    expect(fetch).toHaveBeenCalledWith("/api/v2/automatisations/registre?espace=%C3%89quipe%20%26%20moi",
      { credentials: "same-origin", cache: "no-store", signal });
    await expect(source.registreCompetences()).rejects.toMatchObject({ statut: 401 });
  });

  it("refuse l’ensemble du registre si la réponse est incohérente ou contient un champ inattendu", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const source = new SourceReelle();
    const ligne = (champs: object) => ({ ...registre, mesures: [{ ...mesure, ...champs }] });
    for (const invalide of [
      null, {}, { ...registre, limite: 99 }, { ...registre, incomplet: 0 }, { ...registre, source_id: "privé" },
      { ...registre, competences: ["chiffrer", "chiffrer"] }, { ...registre, competences: ["chiffrer", "__proto__"] },
      { ...registre, mesures: [mesure, mesure] }, { ...registre, mesures: [null] },
      { ...registre, mesures: [mesure, { ...mesure, competence: "recouper", simulations: 100 }] },
      ligne({ competence: "auditer" }), ligne({ role: "constructor" }), ligne({ texte: "privé" }),
      ligne({ acceptes: -1 }), ligne({ echecs: 0.5 }), ligne({ reprises: 1 }), ligne({ simulations: "3" }),
    ]) {
      fetch.mockResolvedValueOnce(Response.json(invalide));
      await expect(source.registreCompetences()).rejects.toMatchObject({ statut: 502 });
    }
  });
});

const source_id = "BO-demo-note";
async function enregistrer(s: SourceDemo, memoire: Memoire, version = 1) {
  const roles = Object.keys(memoire) as RoleAuto[];
  const plan: PlanAuto = {
    source_id, nom: "Budget confidentiel", active: true, mode: "toutes", conditions: [], declencheur: "manuel",
    roles, orchestre: { ...proposer(roles), memoire },
  };
  return (await s.modifierAutomatisation({ action: "enregistrer", plan, version })).automatisations[0]!;
}
async function preparer(s: SourceDemo, a: Automatisation, operation_id = "manuel") {
  return (await s.modifierAutomatisation({ action: "preparer", id: a.id, version: a.version, operation_id })).executions[0]!;
}
async function approuver(s: SourceDemo, e: ExecutionAuto) {
  return (await s.modifierAutomatisation({ action: "approuver_vague", id: e.id, version: e.version, continu: false })).executions[0]!;
}
const choisir = (competence: Competence) => ({ competence, preuves: [] });

describe("registre de la démo", () => {
  it("compte uniquement les simulations validées de chaque rôle, par session, sans exposer les documents", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const s = new SourceDemo();
    const vide = { competences: SPECIALITES, limite: 100, incomplet: false, mesures: [] };
    expect(SPECIALITES).toHaveLength(8);
    await expect(s.registreCompetences(AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
    const a = await enregistrer(s, { recherche: choisir("chiffrer"), redaction: choisir("chiffrer") });
    const e = await preparer(s, a);
    await expect(s.registreCompetences()).resolves.toEqual(vide);
    const suite = await approuver(s, e);
    await expect(s.registreCompetences()).resolves.toEqual({ ...vide, mesures: [mesure] });
    await expect(approuver(s, e)).rejects.toMatchObject({ statut: 409 });
    await approuver(s, suite);
    const attendu = { ...vide, mesures: [mesure, { ...mesure, role: "redaction" }] };
    const etat = await s.registreCompetences();
    expect(etat).toEqual(attendu);
    etat.mesures[0]!.acceptes++;
    etat.competences.pop();
    await enregistrer(s, { recherche: choisir("recouper") }, a.version);
    await expect(s.registreCompetences()).resolves.toEqual(attendu);
    await expect(new SourceDemo().registreCompetences()).resolves.toEqual(vide);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("écarte les annulations et les cartes supprimées, même après un départ effectif", async () => {
    const s = new SourceDemo();
    const a = await enregistrer(s, { recherche: choisir("chiffrer"), redaction: choisir("vulgariser") });
    const suite = await approuver(s, await preparer(s, a));
    await s.modifierAutomatisation({ action: "refuser", id: suite.id, version: suite.version });
    await approuver(s, await preparer(s, a, "suivant"));
    expect((await s.registreCompetences()).mesures).toEqual([{ ...mesure, simulations: 2 }]);
    await s.supprimer([source_id]);
    expect((await s.registreCompetences()).mesures).toEqual([]);
    await s.supprimer([source_id], true);
    expect((await s.registreCompetences()).mesures).toEqual([mesure]);
  });

  it("limite l’historique à 100 départs, indépendamment des 20 exécutions visibles", async () => {
    const s = new SourceDemo();
    const a = await enregistrer(s, { recherche: choisir("chiffrer") });
    await approuver(s, await preparer(s, a));
    const b = await enregistrer(s, { recherche: choisir("recouper") }, a.version);
    for (let i = 1; i < 100; i++) await approuver(s, await preparer(s, b, String(i)));
    const derniere = await preparer(s, b, "centieme");
    expect((await s.registreCompetences()).incomplet).toBe(false);
    await approuver(s, derniere);
    await expect(s.registreCompetences()).resolves.toMatchObject({
      incomplet: true, mesures: [{ ...mesure, competence: "recouper", simulations: 100 }],
    });
  });
});
