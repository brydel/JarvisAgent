import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceDemo, SourceReelle } from "./api";
import type { DemandeMission } from "./components/DialogueMission";
import { fixtureDemo } from "./demo/fixture";

const demande: DemandeMission = {
  operation_id: "essai", objectif: "Préparer une exposition", contexte: "Conserver les crédits.",
  fournisseur: "auto", priorite: "P2", equipe: ["recherche", "conception", "qualite"],
};
const initiale = "MI-demo00000001";

afterEach(() => vi.unstubAllGlobals());

describe("missions simulées", () => {
  it("conserve la scène, la preuve du journal et le lancement historique sans équipe", async () => {
    const source = new SourceDemo();
    const board = await source.charger();
    expect(board.objets.map(o => o.id)).toEqual(fixtureDemo().objets.map(o => o.id));
    const detail = await source.inspection(initiale);
    expect(detail.statut).toBe("OPEN");
    expect(detail.chronologie.find(e => e.seq === 105)).toMatchObject({
      type: "frustration_declaree", tache_id: "TA-demo3", donnees: { tentative_id: "AT-demo-integration-echec" },
    });
    expect(detail.taches.find(t => t.id === "TA-demo3")!.tentatives).toHaveLength(2);
    expect(detail.artefacts).toHaveLength(1);
    const mission = board.objets.find(o => o.id === "BO-demo-mission")!;
    expect(mission.artefacts).toEqual(detail.artefacts);
    const r = await source.relecture(mission.id, "demander", { version: mission.version });
    await expect(source.relecture(mission.id, "rendre", {
      version: mission.version, relecture_id: r.id, verdict: "pret",
    })).resolves.toMatchObject({ statut: "rendue", verdict: "pret" });
    const id = await source.lancerMission({ ...demande, equipe: undefined }, 1, 2);
    expect((await source.lire({ objets: [id] })).objets[0]).toMatchObject({ type: "note", mission_id: null });
    await expect(source.inspection("MI-inconnue")).rejects.toMatchObject({ statut: 404 });
  });

  it("crée une carte et un livrable par rôle, sans envoyer les sources originales ni appeler le réseau", async () => {
    const reseau = vi.fn();
    vi.stubGlobal("fetch", reseau);
    const source = new SourceDemo();
    const a = { ...demande, sources: [{ id: "BO-demo-note", version: 3 }] };
    const [id, copie] = await Promise.all([source.lancerMission(a, 30, 45), source.lancerMission(a, 30, 45)]);
    expect(id).toBe(copie);
    const board = await source.charger();
    const mission = board.objets.find(o => o.id === id)!;
    expect(mission).toMatchObject({ type: "mission", x: 30, y: 45, mission: {
      statut: "SUCCEEDED", progression: 100, faites: 3, total: 3, approbations_en_attente: 0,
    } });
    expect(board.liens).toContainEqual(expect.objectContaining({ source_id: "BO-demo-note", cible_id: id, style: "defaut" }));
    expect(mission.mission!.agents).toHaveLength(3);
    const detail = await source.inspection(mission.mission_id!);
    const notes = board.objets.filter(o => o.meta.livrable_de === detail.id);
    expect(notes).toHaveLength(3);
    expect(detail.taches).toHaveLength(3);
    expect(detail.artefacts).toHaveLength(3);
    for (const [i, t] of detail.taches.entries()) {
      expect(t).toMatchObject({
        type: "analyse_document", niveau: "L1", libelle: ["Recherche", "Conception", "Qualité"][i],
        travail: { role_documentaire: demande.equipe![i], document: "Objectif : Préparer une exposition\n\nConserver les crédits." },
      });
      const note = notes.find(o => o.meta.tache_livrable === t.id)!;
      expect(note.type).toBe("note");
      expect(detail.artefacts.find(a => a.tache_id === t.id)).toMatchObject({ factice: 1, contenu: note.contenu, revue: "acceptee" });
      expect(board.liens).toContainEqual(expect.objectContaining({ source_id: id, cible_id: note.id, style: "alimente" }));
      expect(detail.chronologie).toContainEqual(expect.objectContaining({ tache_id: t.id, type: "artefact" }));
    }
    expect(board.objets).toHaveLength(fixtureDemo().objets.length + 4);
    detail.taches.length = 0;
    expect((await source.inspection(detail.id)).taches).toHaveLength(3);
    await source.annulerMission(detail.id);
    expect((await source.inspection(detail.id)).statut).toBe("SUCCEEDED");
    await expect(source.lancerMission({ ...a, objectif: "Autre" }, 30, 45)).rejects.toMatchObject({ statut: 409 });
    expect(reseau).not.toHaveBeenCalled();
  });

  it("refuse une sélection périmée et une équipe invalide sans création partielle", async () => {
    const source = new SourceDemo();
    const avant = await source.charger();
    for (const equipe of [[], ["inconnu"], ["qualite", "qualite"], [...demande.equipe!, "redaction"]]) {
      await expect(source.lancerMission({ ...demande, equipe }, 0, 0)).rejects.toMatchObject({ statut: 400 });
    }
    await expect(source.lancerMission({ ...demande, sources: [{ id: "BO-demo-note", version: 1 }] }, 0, 0))
      .rejects.toMatchObject({ statut: 409 });
    expect(await source.charger()).toEqual(avant);
  });

  it("lie le verdict à la version affichée et à la demande exacte du livrable", async () => {
    const source = new SourceDemo({ espace: "A", objets: [], liens: [] }, "A");
    const carte = await source.lancerMission({ ...demande, equipe: ["redaction"] }, 1, 2);
    const board = await source.charger();
    const { id, version } = board.objets.find(o => o.type === "note")!;
    const mission = board.objets.find(o => o.id === carte)!.mission_id!;
    const ancienne = await source.relecture(id, "demander", { version });
    await source.relecture(id, "annuler", { version, relecture_id: ancienne.id });
    const nouvelle = await source.relecture(id, "demander", { version });
    expect(nouvelle.id).not.toBe(ancienne.id);
    await expect(source.relecture(id, "rendre", { version, relecture_id: ancienne.id, verdict: "pret" }))
      .rejects.toMatchObject({ statut: 409 });
    const maj = await source.enregistrerTexte(id, version, "Contenu révisé");
    await expect(source.relecture(id, "rendre", { version, relecture_id: nouvelle.id, verdict: "pret" }))
      .rejects.toMatchObject({ statut: 409 });
    const r = await source.relecture(id, "rendre", { version: maj.version, relecture_id: nouvelle.id, verdict: "corrections", avis: "Préciser." });
    expect((await source.lire({ objets: [id] })).objets[0]!.relecture).toEqual(r);
    expect((await source.inspection(mission)).chronologie.at(-1)).toMatchObject({
      type: "board_relecture", donnees: { objet_id: id, verdict: "corrections" },
    });
  });

  it.each([true, false])("répercute la décision %s dans la fiche, la cloche et les cartes", async accord => {
    const source = new SourceDemo();
    const demande = (await source.approbations())[0]!;
    await source.decider(demande.id, accord);
    expect(await source.approbations()).toEqual([]);
    const detail = await source.inspection(initiale);
    const t = detail.taches.find(t => t.id === demande.tache_id)!;
    expect(t.statut).toBe(accord ? "QUEUED" : "CANCELLED");
    expect(t.approbations[0]!.statut).toBe(accord ? "accordee" : "refusee");
    expect((await source.historique(2)).map(e => e.type)).toEqual(["approbation", "tache_etat"]);
    await expect(source.decider(demande.id, !accord)).rejects.toMatchObject({ statut: 409 });
    for (const carte of (await source.charger()).objets.filter(o => o.mission_id === initiale)) {
      expect(carte.mission!.approbations_en_attente).toBe(0);
      expect(carte.mission!.taches.find(etape => etape.id === t.id)?.statut).toBe(t.statut);
    }
  });

  it("annule uniquement les étapes ouvertes de la bonne mission et clôt la tentative en cours", async () => {
    const source = new SourceDemo();
    await source.annulerMission(initiale);
    const detail = await source.inspection(initiale);
    expect(detail.statut).toBe("CANCELLED");
    expect(detail.taches.map(t => t.statut)).toEqual(["SUCCEEDED", "SUCCEEDED", "CANCELLED", "CANCELLED"]);
    expect(detail.taches[3]!.approbations[0]!.statut).toBe("caduque");
    expect(detail.taches[2]!.tentatives.map(a => a.issue)).toEqual(["echec", "annule"]);
    const mission = (await source.lire({ objets: ["BO-demo-mission"] })).objets[0]!.mission!;
    expect(mission.agents.every(a => a.fin !== null)).toBe(true);
    expect(await source.approbations()).toEqual([]);
    expect(await new SourceDemo().approbations()).toHaveLength(1);
    await expect(source.inspection(initiale, AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
    await expect(source.annulerMission("inconnue")).rejects.toMatchObject({ statut: 404 });
    expect((await source.historique(1))[0]).toMatchObject({ mission_id: initiale, type: "mission_etat", donnees: { vers: "CANCELLED" } });
  });
});

it("transmet le projet à l’annulation et les références précises à la relecture", async () => {
  const reseau = vi.fn().mockResolvedValueOnce(Response.json({ annulees: 2 })).mockResolvedValueOnce(Response.json({ id: "RL-1" }));
  vi.stubGlobal("fetch", reseau);
  const source = new SourceReelle("Projet A");
  await source.annulerMission("MI-1");
  expect(reseau).toHaveBeenNthCalledWith(1, "/api/missions/MI-1/annuler",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ espace: "Projet A" }) }));
  const options = { version: 3, relecture_id: "RL-1", verdict: "pret" as const, avis: "Conforme" };
  await source.relecture("BO-1", "rendre", options);
  expect(reseau).toHaveBeenNthCalledWith(2, "/api/v2/objets/BO-1/relecture",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ action: "rendre", ...options }) }));
});
