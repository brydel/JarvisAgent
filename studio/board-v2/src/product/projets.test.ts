import { afterEach, describe, expect, test, vi } from "vitest";
import { ErreurApi, SourceDemo, SourceReelle } from "../api";
import { creerSourceDemo, grapheGlobalDemo, sourceProjetDemo } from "../fichiers/global-demo";
import { creerProjet, erreurBrief, erreurNomProjet, listerProjets, normaliserNomProjet, trouverProjet } from "./projets";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("validation du premier projet", () => {
  test("le nom est imprimable, normalisé en NFC, sans troncature ni alias d’accueil", () => {
    expect(normaliserNomProjet("  E\u0301tude  ")).toBe("Étude");
    expect(erreurNomProjet("E\u0301".repeat(80))).toBe("");
    expect(erreurNomProjet("🌻".repeat(80))).toBe("");
    for (const nom of ["  ", " AcCuEiL ", "Plan\n", "Plan\u200bA", "A".repeat(81)]) {
      expect(erreurNomProjet(nom)).toBeTruthy();
    }
  });

  test("les lignes et tabulations du brief sont admises dans la limite de 4 000 caractères", () => {
    expect(erreurBrief("A\r\n\tB")).toBe("");
    expect(erreurBrief("Pour l’équipe\u00a0: un guide à 10\u202f€ 👩‍💻")).toBe("");
    expect(erreurBrief("🌻".repeat(4000))).toBe("");
    for (const brief of [" \n\t", "A\u0000B", "A\ud800B", "A".repeat(4000) + " "]) expect(erreurBrief(brief)).toBeTruthy();
  });
});

describe("projets en démonstration", () => {
  test("recharger le Board depuis son URL laisse son nom libre jusqu’à la première carte", async () => {
    const { espace } = await creerProjet(new SourceDemo(), "Album polaire", "Brief avant rechargement");
    // Un nouveau contexte mémoire ne reçoit que le nom issu de l’URL du Board.
    const apres = creerSourceDemo(espace);
    expect((await apres.charger()).objets).toHaveLength(0);
    const exemples = await listerProjets(apres);
    expect(exemples.map((e) => e.nom)).toEqual(["Refonte de l'accueil", "Campagne de lancement"]);

    const premier = creerProjet(apres, espace, "Nouveau brief");
    await expect(creerProjet(apres, "ALBUM POLAIRE", "Deuxième clic")).rejects.toMatchObject({ statut: 409 });
    const { objet_id } = await premier;
    expect((await apres.charger()).objets).toMatchObject([{ id: objet_id, contenu: "Nouveau brief" }]);
    expect(await listerProjets(creerSourceDemo())).toEqual([...exemples, expect.objectContaining({ nom: espace, objets: 1 })]);
  });

  test("la liste partagée affiche les compteurs sans charger les cartes et conserve le brief édité", async () => {
    const reseau = vi.fn();
    vi.stubGlobal("fetch", reseau);
    const source = new SourceDemo();
    const chargement = vi.spyOn(SourceDemo.prototype, "charger");
    const creation = vi.spyOn(SourceDemo.prototype, "creer");
    const a = await creerProjet(source, "  E\u0301tude  ", "  Ligne 1\nLigne 2  ");
    expect(a.espace).toBe("Étude");
    expect(creation).toHaveBeenCalledWith(expect.objectContaining({ analyser: false }));
    const cible = sourceProjetDemo(source, a.espace);
    const b = await creerProjet(cible, "Archive", "Autre note");
    expect(b.objet_id).not.toBe(a.objet_id);
    const projets = await listerProjets(cible);
    expect(projets).toHaveLength(4);
    expect(trouverProjet(projets, "e\u0301TUDE")).toMatchObject({ nom: "Étude", objets: 1 });
    expect(await listerProjets(source)).toEqual(projets);
    expect(chargement).not.toHaveBeenCalled();

    const note = (await cible.lire({ objets: [a.objet_id] })).objets[0];
    expect(note).toMatchObject({
      type: "note", espace: "Étude", meta: { titre: "Brief du projet" }, contenu: "Ligne 1\nLigne 2",
      x: 180, y: 160, largeur: 420, hauteur: 320, mission_id: null, verrouille: 0,
    });
    await cible.modifier([{ id: a.objet_id, champs: { contenu: "Brief révisé" } }]);
    const graphe = await grapheGlobalDemo(source);
    expect(chargement).toHaveBeenCalledTimes(projets.length);
    expect(graphe.objets.find((o) => o.id === a.objet_id)).toMatchObject({ espace: a.espace, contenu: "Brief révisé" });
    expect(graphe.objets.find((o) => o.id === b.objet_id)).toMatchObject({ espace: b.espace, contenu: "Autre note" });
    expect(reseau).not.toHaveBeenCalled();
  });

  test("deux créations simultanées ne dupliquent pas le projet et préservent le premier brief", async () => {
    const source = new SourceDemo();
    const premier = creerProjet(source, "Café", "Premier");
    await expect(creerProjet(source, "  CAFE\u0301 ", "Second")).rejects.toMatchObject({ statut: 409 });
    const { espace } = await premier;
    const etat = await sourceProjetDemo(source, espace).charger();
    expect(etat.objets.map((o) => o.contenu)).toEqual(["Premier"]);
    await expect(creerProjet(source, "Campagne de lancement", "Second")).rejects.toMatchObject({ statut: 409 });
    await expect(creerProjet(source, "Accueil", "Second")).rejects.toMatchObject({ statut: 400 });
    expect(await listerProjets(source)).toHaveLength(3);
  });
});

describe("API des projets réels", () => {
  test("liste par la source puis crée le projet et le brief en un seul POST authentifié", async () => {
    const source = new SourceReelle();
    const espaces = vi.spyOn(source, "espaces").mockResolvedValue([]);
    const projet = { espace: "Étude", objet_id: "BO-123" };
    const reseau = vi.fn().mockResolvedValue(Response.json(projet, { status: 201 }));
    vi.stubGlobal("fetch", reseau);
    expect(await listerProjets(source)).toEqual([]);
    await expect(creerProjet(source, " E\u0301tude ", "Objectif")).resolves.toEqual(projet);
    expect(espaces).toHaveBeenCalledTimes(1);
    expect(reseau).toHaveBeenCalledTimes(1);
    expect(reseau).toHaveBeenCalledWith("/api/v2/espaces", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Jarvis-Studio": "1" },
      body: JSON.stringify({ nom: "Étude", brief: "Objectif" }),
    });
  });

  test("une saisie invalide ne part pas au serveur, un conflit remonte sans repli démo", async () => {
    const reseau = vi.fn().mockResolvedValue(Response.json({ erreur: "Projet existant" }, { status: 409 }));
    vi.stubGlobal("fetch", reseau);
    const creationDemo = vi.spyOn(SourceDemo.prototype, "creer");
    const source = new SourceReelle();
    await expect(creerProjet(source, "Nom", " ")).rejects.toMatchObject({ statut: 400 });
    expect(reseau).not.toHaveBeenCalled();
    const reponse = creerProjet(source, "Nom", "Texte");
    await expect(reponse).rejects.toBeInstanceOf(ErreurApi);
    await expect(reponse).rejects.toMatchObject({ statut: 409, message: "Projet existant" });
    expect(reseau).toHaveBeenCalledTimes(1);
    expect(creationDemo).not.toHaveBeenCalled();
  });
});
