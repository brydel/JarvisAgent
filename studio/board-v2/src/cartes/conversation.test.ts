import { describe, expect, it, vi } from "vitest";
import { SourceDemo } from "../api";
import { carte, lien } from "../donnees/essais";
import { changerStatut, origineConversation } from "./conversation";

const origine = { origine: "conversation", conversation_id: "FI-demo1", tour_id: "TR-demo2", titre: "Relire" };
const meta = { ...origine, nature: "tache", statut: "à faire", tags: ["Hiver"] };
const tache = carte("T", { type: "tache", meta });
const decision = carte("D", { type: "note", meta: { ...origine, nature: "decision" } });
const repos = async () => {};

describe("cartes issues d’une conversation", () => {
  it("retrouve le message d’origine de la décision et ignore les métadonnées invalides", () => {
    expect(origineConversation(decision)).toEqual({ nature: "decision", fil: "FI-demo1", tour: "TR-demo2" });
    expect(origineConversation({ ...tache, meta: { ...meta, tour_id: [] } })).toBeUndefined();
    expect(origineConversation({ ...tache, meta: { ...meta, conversation_id: "nouveau" } })).toBeUndefined();
    expect(origineConversation({ ...tache, meta: { ...meta, statut: "en cours" } })).toBeUndefined();
  });

  it("termine puis rouvre la tâche et actualise les cartes dépendantes en conservant toutes ses données", async () => {
    const source = new SourceDemo({ espace: "accueil", objets: [tache, decision],
      liens: [lien("L", "D", "T", { style: "depend" })] }, "accueil");
    const lire = async () => (await source.lire({ objets: ["T"] })).objets[0]!;
    const actualiser = vi.fn(repos);
    expect(await changerStatut(await lire(), source, repos, actualiser)).toBe("");
    expect(await lire()).toMatchObject({ version: 2, meta: { ...meta, statut: "terminé" }, contenu: tache.contenu });
    expect(await changerStatut(await lire(), source, repos, actualiser)).toBe("");
    expect(await lire()).toMatchObject({ version: 3, meta, contenu: tache.contenu });
    expect(actualiser.mock.calls).toEqual([["T"], ["D"], ["T"], ["D"]]);
  });

  it("ne modifie ni les notes, ni les tâches d’agents, ni les cartes verrouillées ou étrangères", async () => {
    const source = { espace: tache.espace, modifier: vi.fn() };
    for (const objet of [decision, { ...tache, meta: { agent: "codex" } }, { ...tache, verrouille: 1 },
      { ...tache, espace: "autre" }, { ...tache, version: 0 }]) {
      expect(await changerStatut(objet, source, repos, repos)).toBeTruthy();
    }
    expect(source.modifier).not.toHaveBeenCalled();
  });

  it("ne rejoue pas une écriture périmée ou incertaine et relit la carte", async () => {
    const source = new SourceDemo({ espace: "accueil", objets: [tache], liens: [] }, "accueil");
    const actualiser = vi.fn(repos);
    const concurrent = async () => { await source.modifier([{ id: "T", version: 1, champs: { verrouille: true } }]); };
    expect(await changerStatut(tache, source, concurrent, actualiser)).toMatch(/changé ailleurs/);
    expect((await source.charger()).objets[0]).toMatchObject({ version: 2, meta, verrouille: 1 });
    const panne = vi.spyOn(source, "modifier").mockRejectedValueOnce(new TypeError());
    expect(await changerStatut(tache, source, repos, actualiser)).toMatch(/non confirmée/);
    expect(panne).toHaveBeenCalledTimes(1);
    expect(actualiser).toHaveBeenCalledTimes(2);
  });
});
