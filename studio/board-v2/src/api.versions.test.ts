import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceDemo, SourceReelle } from "./api";
import { carte } from "./donnees/essais";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("versions des cartes en démonstration", () => {
  it("enregistre le texte complet une fois et vérifie les mêmes droits à la restauration", async () => {
    const source = new SourceDemo();
    const id = "BO-demo-note";
    const contenu = "  Texte modifié sans perdre les espaces.  ";
    expect(await source.enregistrerTexte(id, 3, contenu)).toEqual({ version: 4 });
    expect(await source.enregistrerTexte(id, 4, contenu)).toEqual({ version: 4 });
    await expect(source.enregistrerTexte(id, 3, "Concurrent")).rejects.toMatchObject({ statut: 409 });
    expect((await source.versions(id)).map(v => v.version)).toEqual([3, 2, 1]);
    await source.restaurerVersion(id, 4, 1);
    expect((await source.versions(id))[0]).toMatchObject({ version: 4, contenu });
    await expect(source.enregistrerTexte("BO-demo-image", 1, "Texte")).rejects.toMatchObject({ statut: 400 });
    await expect(source.restaurerVersion("BO-demo-image", 1, 1)).rejects.toMatchObject({ statut: 400 });
  });

  it("préserve les copies des commentaires et actualise le compteur sans changer la version du texte", async () => {
    const source = new SourceDemo();
    const id = "BO-demo-note";
    await source.commenter(id, "Premier");
    const avant = await source.commentaires(id);
    await source.commenter(id, "Second");
    expect(avant).toHaveLength(1);
    avant[0]!.texte = "Copie modifiée";
    expect((await source.commentaires(id)).map(c => c.texte)).toEqual(["Premier", "Second"]);
    expect((await source.lire({ objets: [id] })).objets[0]).toMatchObject({ version: 3, commentaires: 2 });
  });

  it("compare deux états du brief et restaure seulement le texte, sans appel réseau ni analyse", async () => {
    const reseau = vi.fn();
    vi.stubGlobal("fetch", reseau);
    const source = new SourceDemo();
    const analyse = vi.spyOn(source, "contextualiser");
    const id = "BO-demo-note";
    const lire = async () => (await source.lire({ objets: [id] })).objets[0]!;
    const initiale = await lire();
    const anciennes = await source.versions(id);
    expect(initiale.version).toBe(3);
    expect(anciennes.map(v => v.version)).toEqual([2, 1]);
    expect(new Set([initiale.contenu, ...anciennes.map(v => v.contenu)]).size).toBe(3);
    const precedent = anciennes[0]!.contenu;
    anciennes[0]!.contenu = "Copie locale altérée";
    anciennes.pop();
    await source.modifier([{ id, version: 3, champs: { x: 777, priorite: "P3", meta: { titre: "Nouveau titre" } } }]);
    expect((await source.versions(id)).map(v => v.version)).toEqual([2, 1]);
    expect(await source.restaurerVersion(id, 4, 2)).toEqual({ version: 5 });
    expect(await lire()).toMatchObject({ contenu: precedent, x: 777, priorite: "P3", meta: { titre: "Nouveau titre" } });
    expect((await source.versions(id))[0]).toMatchObject({ version: 4, contenu: initiale.contenu });
    expect(await source.restaurerVersion(id, 5, 2)).toEqual({ version: 5 });
    expect(await source.restaurerVersion(id, 5, 4)).toEqual({ version: 6 });
    expect((await lire()).contenu).toBe(initiale.contenu);
    expect(reseau).not.toHaveBeenCalled();
    expect(analyse).not.toHaveBeenCalled();
  });

  it("conserve dix anciens contenus complets par carte de texte, sans mouvement ni contenu identique", async () => {
    const types = ["note", "texte", "adhesif", "texte_libre", "image", "forme"] as const;
    const objets = types.map(type => carte(type, { type, contenu: "Initial" }));
    const source = new SourceDemo({ espace: "Essai", objets, liens: [] }, "Essai");
    const long = "Texte intégral\n".repeat(200);
    for (let i = 1; i <= 12; i++) {
      await source.modifier(types.map(id => ({ id, champs: { contenu: long + id + i } })));
    }
    await source.modifier([{ id: "note", champs: { contenu: long + "note12", y: 164 } }]);
    for (const id of types.slice(0, 4)) {
      const versions = await source.versions(id);
      expect(versions.map(v => v.version)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
      expect(versions[9]!.contenu).toBe(long + id + 2);
    }
    expect(await source.versions("image")).toEqual([]);
    expect(await source.versions("forme")).toEqual([]);
    await expect(source.restaurerVersion("note", 14, 2)).rejects.toMatchObject({ statut: 404 });
    await source.restaurerVersion("note", 14, 3);
    expect(await source.versions("note")).toHaveLength(10);
    expect(objets[0]!.contenu).toBe("Initial");
  });

  it("refuse les conflits, les cartes verrouillées ou supprimées et les lectures annulées", async () => {
    const source = new SourceDemo();
    const id = "BO-demo-note";
    const archives = await source.versions(id);
    await expect(source.restaurerVersion(id, 2, 1)).rejects.toMatchObject({ statut: 409 });
    expect(await source.modifier([{ id, version: 2, champs: { contenu: "Périmé" } }])).toMatchObject([{ ok: false, code: "conflit" }]);
    await source.modifier([{ id, version: 3, champs: { verrouille: true } }]);
    await expect(source.restaurerVersion(id, 4, 1)).rejects.toThrow(/verrouill/);
    await expect(source.enregistrerTexte(id, 4, "Test")).rejects.toThrow(/verrouill/);
    expect(await source.versions(id)).toEqual(archives);
    await source.supprimer([id]);
    await expect(source.versions(id)).rejects.toMatchObject({ statut: 404 });
    await expect(source.enregistrerTexte(id, 4, "Test")).rejects.toMatchObject({ statut: 404 });
    await expect(source.restaurerVersion(id, 4, 1)).rejects.toMatchObject({ statut: 404 });
    await source.supprimer([id], true);
    expect(await source.versions(id)).toEqual(archives);
    await expect(source.versions(id, AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("API des versions", () => {
  it("envoie le contenu seul avec l’espace et la version courante", async () => {
    const reseau = vi.fn().mockResolvedValue(Response.json({ version: 5 }));
    vi.stubGlobal("fetch", reseau);
    const source = new SourceReelle("Projet");
    expect(await source.enregistrerTexte("BO-1", 4, "Révision")).toEqual({ version: 5 });
    expect(reseau).toHaveBeenCalledTimes(1);
    expect(reseau).toHaveBeenCalledWith("/api/v2/objets/BO-1/texte", expect.objectContaining({
      method: "POST", body: JSON.stringify({ espace: "Projet", version: 4, contenu: "Révision" }),
    }));
  });

  it("transmet l’espace, le signal et les deux numéros de version, puis propage un conflit", async () => {
    const versions = [{ version: 1, cree: 1, contenu: "Initial" }];
    const reseau = vi.fn()
      .mockResolvedValueOnce(Response.json({ versions }))
      .mockResolvedValueOnce(Response.json({ version: 3 }))
      .mockResolvedValueOnce(Response.json({ erreur: "Version périmée" }, { status: 409 }));
    vi.stubGlobal("fetch", reseau);
    const espace = "Café & thé";
    const source = new SourceReelle(espace);
    const { signal } = new AbortController();
    expect(await source.versions("BO-1", signal)).toEqual(versions);
    expect(reseau).toHaveBeenNthCalledWith(1, "/api/v2/objets/BO-1/versions?espace=" + encodeURIComponent(espace),
      { credentials: "same-origin", signal });
    expect(await source.restaurerVersion("BO-1", 2, 1)).toEqual({ version: 3 });
    expect(reseau).toHaveBeenNthCalledWith(2, "/api/v2/objets/BO-1/restaurer-version", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Jarvis-Studio": "1" },
      body: JSON.stringify({ espace, version: 2, cible: 1 }),
    });
    await expect(source.restaurerVersion("BO-1", 2, 1)).rejects.toMatchObject({ statut: 409, message: "Version périmée" });
  });
});
