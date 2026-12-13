import { afterEach, expect, it, vi } from "vitest";
import { SourceDemo, SourceReelle } from "../api";
import { FileEcritures } from "../donnees/ecritures";
import { Horloge, carte, lien } from "../donnees/essais";
import { StoreBoard } from "../donnees/store";
import { planifier, Synchroniseur } from "../donnees/synchro";
import type { Aiguillage, Evenement, LienBoard, ObjetBoard } from "../types";
import { brancheActive, cibleEligible, lireRegle, sourceEligible, testerCritere, versionsAiguillage } from "./aiguillage";
import { calculerRelations, lireFleche } from "./effets";

afterEach(() => vi.unstubAllGlobals());

const groupe: Aiguillage = { source_id: "S", critere: "p1", oui_id: "A", non_id: "B", versions: {} };
const mission = (statut: string) => carte("S", { type: "mission", mission_id: "MI-1",
  mission: { id: "MI-1", objectif: "Relire", statut, cree: 1, taches: [], faites: 0, total: 1, progression: 0, agents: [], approbations_en_attente: 0 } });
const demo = (source = carte("S", { priorite: "P1" }), liens: LienBoard[] = [], autres: ObjetBoard[] = []) =>
  new SourceDemo({ espace: "accueil", objets: [source, carte("A"), carte("B"), carte("C"), ...autres], liens }, "accueil");

it("lit seulement les règles complètes et n’active ni Oui ni Non si le critère est impossible", () => {
  for (const r of [undefined, "", "p1", "P1:oui", "p1:oui:non", "p2:autre", "priorite:oui"]) expect(lireRegle(r)).toBeNull();
  expect(lireRegle("p3:non")).toEqual({ critere: "p3", branche: "non" });
  const note = carte("S");
  expect(testerCritere(note, "termine")).toBeNull();
  expect(brancheActive(note, "termine:non")).toBe(false);
  expect(brancheActive(note, "termine:oui")).toBe(false);
  expect(brancheActive(note, "p2:non")).toBe(true);
  expect(brancheActive(carte("S", { priorite: "P2" }), "p2:oui")).toBe(true);
  expect(testerCritere(carte("S", { type: "mission" }), "termine")).toBeNull();
  expect(testerCritere(mission("SUCCEEDED"), "termine")).toBe(true);
  for (const statut of ["OPEN", "FAILED", "CANCELLED"]) expect(testerCritere(mission(statut), "termine")).toBe(false);
  expect(testerCritere(carte("S", { type: "tache", meta: { statut: "terminé", verdict: "corrections" } }), "termine")).toBe(false);
});

it("vérifie les types indépendamment du verrou et ne transmet rien sur une règle invalide", () => {
  for (const type of ["note", "texte", "tache", "mission", "lien"] as const)
    expect(sourceEligible(carte("S", { type, verrouille: 1 }))).toBe(true);
  for (const type of ["image", "pdf", "capture", "audio", "video", "document"] as const) {
    expect(sourceEligible(carte("S", { type }))).toBe(false);
    expect(cibleEligible(carte("A", { type }))).toBe(true);
  }
  for (const type of ["agents", "dossier", "plan", "forme", "adhesif", "texte_libre", "cadre", "trait", "fleche"] as const)
    expect(cibleEligible(carte("A", { type }))).toBe(false);
  expect(calculerRelations([carte("S"), carte("A")], [lien("L", "S", "A", { style: "alimente", regle: "invalide" })]).size).toBe(0);
});

it("protège exactement les anciennes branches et les relations à convertir, par source et par sens", () => {
  const liens = [lien("L", "S", "A", { version: 4, regle: "p1:oui" }), lien("M", "S", "B", { version: undefined }),
    lien("N", "S", "C"), lien("P", "A", "S", { regle: "p3:oui" })];
  expect(versionsAiguillage(liens, "S", "B", null)).toEqual({ L: 4, M: 1 });
  expect(versionsAiguillage(liens, "S", null, null)).toEqual({ L: 4 });
});

it("envoie le groupe complet dans le projet réel et relaie les conflits sans repli", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ liens: ["BL-1"] }))
    .mockResolvedValueOnce(Response.json({ erreur: "Conflit" }, { status: 409 }));
  vi.stubGlobal("fetch", fetch);
  const source = new SourceReelle("Atelier");
  expect(await source.aiguiller(groupe)).toEqual({ liens: ["BL-1"] });
  expect(fetch).toHaveBeenCalledWith("/api/v2/aiguillages", expect.objectContaining({ method: "POST",
    body: JSON.stringify({ ...groupe, espace: "Atelier" }), credentials: "same-origin" }));
  await expect(source.aiguiller(groupe)).rejects.toMatchObject({ statut: 409 });
});

it("convertit, déplace puis retire un groupe sans perdre identité, titre ou positions des liens", async () => {
  const initial = lien("L", "S", "A", { version: undefined, libelle: "Contexte", cotes: { s: "top", sf: .1, t: "left", tf: .5 } });
  const source = demo(undefined, [initial, lien("M", "S", "C", { style: "alimente", version: 5 })]);
  const { liens } = await source.aiguiller({ ...groupe, versions: { L: 1 } });
  expect(liens).toHaveLength(2);
  const [existant, cree] = liens;
  expect(existant).toBe("L");
  const page = await source.charger();
  expect(page.liens[0]).toMatchObject({ ...initial, style: "alimente", regle: "p1:oui", version: 2 });
  expect(page.liens.find(l => l.id === cree)).toMatchObject({ style: "alimente", regle: "p1:non", version: 1 });
  await source.aiguiller({ ...groupe, oui_id: "C", non_id: null, critere: "p2", versions: versionsAiguillage(page.liens, "S", "C", null) });
  const avant = (await source.charger()).liens;
  expect(avant[0]).toMatchObject({ id: "L", style: "defaut", regle: "", version: 3 });
  expect(avant[1]).toMatchObject({ id: "M", style: "alimente", regle: "p2:oui", version: 6 });
  expect(avant[2]).toMatchObject({ id: cree, style: "defaut", regle: "", version: 2 });
  const retrait = { source_id: "S", critere: null, oui_id: null, non_id: null, versions: { M: 6 } };
  expect(await source.aiguiller(retrait)).toEqual({ liens: ["M"] });
  expect((await source.charger()).liens.every(l => !l.regle && l.style === "defaut")).toBe(true);
  expect(await source.aiguiller({ ...retrait, versions: {} })).toEqual({ liens: [] });
});

it("refuse les versions incomplètes ou périmées et les modifications isolées sans altérer le groupe", async () => {
  const source = demo(undefined, [lien("L", "S", "A"), lien("Z", "S", "C", { style: "depend" })]);
  const { liens } = await source.aiguiller({ ...groupe, versions: { L: 1 } });
  expect(await source.lier("S", "A", "Autre", "defaut")).toBe("L");
  await source.modifierLien("L", { libelle: "Renommée" }, 2);
  const page = await source.charger();
  const versions = versionsAiguillage(page.liens, "S", "A", "B");
  for (const v of [{}, { ...versions, L: 2 }, { ...versions, inconnu: 1 }, { L: 3 }])
    await expect(source.aiguiller({ ...groupe, versions: v })).rejects.toMatchObject({ statut: 409 });
  await expect(source.aiguiller({ ...groupe, non_id: "C", versions: { ...versions, Z: 1 } })).rejects.toMatchObject({ statut: 409 });
  await expect(source.modifierLien("L", { libelle: "Ancienne" }, 2)).rejects.toMatchObject({ statut: 409 });
  await expect(source.modifierLien("L", { style: "inspire" })).rejects.toMatchObject({ statut: 409 });
  await expect(source.modifierLien(liens[1]!, { supprime: true })).rejects.toMatchObject({ statut: 409 });
  expect(await source.charger()).toEqual(page);
});

it("refuse une destination absente, verrouillée, non compatible ou identique à la source", async () => {
  const source = demo(undefined, [], [carte("V", { verrouille: 1 }), carte("D", { type: "dossier" })]);
  for (const id of ["A", "S", "V", "D", "absent"]) await expect(source.aiguiller({ ...groupe, non_id: id })).rejects.toThrow();
  await expect(source.aiguiller({ ...groupe, oui_id: null })).rejects.toThrow();
  await expect(source.aiguiller({ ...groupe, critere: "termine" })).rejects.toThrow();
  await expect(source.aiguiller({ ...groupe, source_id: "V" })).rejects.toThrow();
  expect((await source.charger()).liens).toEqual([]);
});

it("relit les deux cibles après confirmation locale, jamais sur un glissement, et désactive tout après suppression", async () => {
  const source = demo();
  await source.aiguiller(groupe);
  const store = new StoreBoard();
  store.remplacer(await source.charger());
  const file = new FileEcritures(source, store);
  const lire = vi.spyOn(source, "lire");
  expect(store.objet("S")?.relations?.alimente.map(c => c.id)).toEqual(["A"]);
  expect(store.objet("B")?.relations).toBeUndefined();
  const non = store.lire().liens.find(l => l.cible_id === "B")!;
  expect(lireFleche(non, store.objet("S"), store.objet("B")).etat).toBe("inerte");
  await file.modifier([{ id: "S", champs: { x: 30 } }]);
  expect(lire).not.toHaveBeenCalled();
  await file.modifier([{ id: "S", champs: { priorite: "" } }]);
  expect(lire).toHaveBeenCalledExactlyOnceWith({ objets: ["S", "A", "B"] });
  expect(store.objet("S")?.relations?.alimente.map(c => c.id)).toEqual(["B"]);
  expect(store.objet("A")?.relations).toBeUndefined();
  expect(lireFleche(non, store.objet("S"), store.objet("B")).etat).toBe("jointe");
  await file.supprimer(["A"]);
  expect(store.objet("B")?.relations).toBeUndefined();
  await file.restaurer(["A"]);
  expect(store.lire().liens).toHaveLength(2);
  expect(store.lire().liens.every(l => !l.regle && l.style === "defaut")).toBe(true);
});

it("bascule au verdict de la tâche et après une lecture ciblée de la source", async () => {
  const source = demo(carte("S", { type: "tache", meta: { statut: "terminé" } }));
  await source.aiguiller({ ...groupe, critere: "termine" });
  const store = new StoreBoard();
  const sync = new Synchroniseur(source, store, { espace: "accueil" });
  await sync.recharger();
  expect(store.objet("A")?.relations?.alimentee_par).toHaveLength(1);
  await source.modifier([{ id: "S", champs: { meta: { statut: "terminé", verdict: "corrections" } } }]);
  await sync.lireMaintenant(["S"]);
  expect(store.objet("A")?.relations).toBeUndefined();
  expect(store.objet("B")?.relations?.alimentee_par).toHaveLength(1);
});

it("relit la branche apparue dans une réponse avant l’arrivée de son événement", async () => {
  const source = demo(carte("S"));
  const store = new StoreBoard();
  const sync = new Synchroniseur(source, store, { espace: "accueil", minuterie: new Horloge() });
  await sync.recharger();
  const { liens } = await source.aiguiller(groupe);
  for (const [i, cible_id] of ["A", "B"].entries()) {
    sync.surEvenement({ seq: i + 1, type: "board_lien", mission_id: null, tache_id: null, ts: 0,
      donnees: { lien_id: liens[i], source_id: "S", cible_id, style: "alimente", version: 1 } });
    await sync.lireMaintenant([]);
  }
  expect(store.objet("B")?.relations?.alimentee_par).toHaveLength(1);
  expect(sync.compteurs).toEqual({ complets: 1, cibles: 2 });
});

it("actualise les cibles même si une priorité distante est découverte lors d’un conflit local", async () => {
  const source = demo();
  await source.aiguiller(groupe);
  const store = new StoreBoard();
  store.remplacer(await source.charger());
  const file = new FileEcritures(source, store);
  await source.modifier([{ id: "S", champs: { priorite: "P3" } }]);
  await file.modifier([{ id: "S", champs: { x: 32 } }]);
  expect(store.objet("S")).toMatchObject({ priorite: "P3", x: 32 });
  expect(store.objet("A")?.relations).toBeUndefined();
  expect(store.objet("B")?.relations?.alimentee_par).toHaveLength(1);
});

it("invalide les cibles lors d’une mise à jour distante de la source, d’une mission ou d’un retrait de règle", async () => {
  const source = demo(mission("OPEN"));
  const { liens } = await source.aiguiller({ ...groupe, critere: "termine" });
  const store = new StoreBoard();
  store.remplacer(await source.charger());
  const plan = (type: string, donnees: Evenement["donnees"], mission_id: string | null = null) =>
    planifier({ seq: 1, type, mission_id, tache_id: null, ts: 0, donnees }, store, "accueil").objets;
  expect(plan("board_maj", { objet_id: "S", version: 2, champs: ["priorite"] })).toEqual(["S", "A", "B"]);
  expect(plan("board_maj", { objet_id: "S", version: 2, champs: ["x"] })).toEqual(["S"]);
  expect(plan("mission_etat", {}, "MI-1")).toEqual(["S", "A", "B"]);
  expect(plan("board_supprime", { objets: ["A"] })).toEqual(["S", "B"]);
  expect(plan("board_lien_maj", { lien_id: liens[0], version: 2, style: "defaut" })).toEqual(["S", "A"]);
});
