import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SourceDemo } from "../api";
import { demoCreer, demoEnvoyer, demoLire } from "./demo";
import { ROLES, type Conversion, type Envoi, type Role } from "./types";

const reseau = vi.fn(() => { throw new Error("La démo ne doit pas contacter le réseau."); });
beforeEach(() => { vi.stubGlobal("fetch", reseau); });
afterEach(() => {
  vi.unstubAllGlobals();
  expect(reseau).not.toHaveBeenCalled();
});

function projet() {
  const espace = "Album polaire";
  return new SourceDemo({ espace, objets: [], liens: [] }, espace);
}

function envoi(source: SourceDemo, options: Partial<Envoi> = {}): Envoi {
  return { espace: source.espace, role: "conception", fil: null, operation_id: "envoi-1", question: "Où commencer ?",
    sources: [], contexte: "", fournisseur: "auto", ...options };
}

function conversion(source: SourceDemo, tour: string): Conversion {
  return { espace: source.espace, operation_id: "carte-1", nature: "tache", tour,
    titre: "  Tester l’accueil  ", contenu: "Texte relu et corrigé.", x: 12, y: 34 };
}

it("présente une seule paire avec la photo réelle de l’accueil, sans mention en double", async () => {
  const source = new SourceDemo();
  const page = await demoLire(source);
  expect(page.fils).toHaveLength(3);
  expect(page.fils[0]).toMatchObject({ id: page.fil, titre: "Un accueil plus humain" });
  expect(page.tours).toHaveLength(1);
  const premier = page.tours[0]!;
  expect(premier).toMatchObject({ role: "conception", question: "Comment rendre la première visite plus accueillante ?",
    statut: "SUCCEEDED", sources: [{ id: "BO-demo-image", titre: "Photo d'ouverture", extrait: "montagne.jpg" }] });
  expect(premier.reponse.length).toBeLessThanOrEqual(300);
  expect(premier.reponse).toContain("\n");
  const photo = (await source.lire({ objets: [premier.sources[0]!.id] })).objets[0]!;
  expect(photo.version).toBe(premier.sources[0]!.version);
  expect(photo.asset?.url).toBe("/v2/demo/montagne.jpg");
  expect(await demoLire(source, "nouveau")).toEqual({ fils: page.fils, fil: null, tours: [], avant: null });
  premier.sources[0]!.titre = "Écrasé";
  page.fils[0]!.titre = "Écrasé";
  const relu = await demoLire(source);
  expect(relu.fils[0]!.titre).toBe("Un accueil plus humain");
  expect(relu.tours[0]!.sources[0]!.titre).toBe("Photo d'ouverture");
  expect((await demoLire(new SourceDemo(), page.fil!)).tours[0]!.id).toBe(premier.id);
});

it("isole deux adaptateurs de même nom, y compris les identifiants de fil et les conversions", async () => {
  const a = projet(), b = projet();
  const recu = await demoEnvoyer(a, envoi(a));
  expect(await demoLire(b)).toEqual({ fils: [], tours: [], fil: null, avant: null });
  await expect(demoLire(b, recu.fil)).rejects.toMatchObject({ statut: 404 });
  await expect(demoEnvoyer(b, envoi(b, { fil: recu.fil }))).rejects.toMatchObject({ statut: 404 });
  await expect(demoCreer(b, conversion(b, recu.id))).rejects.toMatchObject({ statut: 404 });
  await expect(demoEnvoyer(a, envoi(a, { espace: "Autre" }))).rejects.toMatchObject({ statut: 404 });
  a.demo = false;
  await expect(demoLire(a)).rejects.toMatchObject({ statut: 404 });
});

it("conserve les extraits choisis, varie les quatre rôles et signale une carte modifiée ou supprimée", async () => {
  const source = projet();
  const id = await source.creer({ type: "note", contenu: "Texte non sélectionné", x: 12, y: 34, largeur: 400, hauteur: 300 });
  const piece = { id, titre: "Palette", version: 1, extrait: "Bleu glacier" };
  const reponses = new Set<string>();
  for (const role of Object.keys(ROLES) as Role[]) {
    const demande = envoi(source, { operation_id: role, role, question: "@" + ROLES[role] + " Comment faire ?", sources: [piece] });
    const recu = await demoEnvoyer(source, demande);
    const tour = (await demoLire(source)).tours[0]!;
    expect(tour).toMatchObject({ ...recu, role, question: "Comment faire ?", sources: [piece] });
    expect(tour.reponse).toContain(piece.extrait);
    expect(tour.reponse).not.toContain("Texte non sélectionné");
    reponses.add(tour.reponse);
  }
  expect(reponses.size).toBe(4);
  const demande = envoi(source, { sources: [piece] });
  await source.enregistrerTexte(id, 1, "Nouvelle version");
  await expect(demoEnvoyer(source, demande)).rejects.toMatchObject({ statut: 409 });
  await source.supprimer([id]);
  await expect(demoEnvoyer(source, demande)).rejects.toMatchObject({ statut: 404 });
  piece.extrait = "Modification après envoi";
  expect((await demoLire(source)).tours[0]!.sources[0]!.extrait).toBe("Bleu glacier");
});

it("rejoue les envois à l’identique et pagine sans doublon dans l’ordre des échanges", async () => {
  const source = projet();
  const demande = envoi(source);
  const [a, b] = await Promise.all([demoEnvoyer(source, demande), demoEnvoyer(source, demande)]);
  expect(a).toEqual(b);
  await expect(demoEnvoyer(source, { ...demande, question: "Autre question" })).rejects.toMatchObject({ statut: 409 });
  const ids = [a.id];
  for (let i = 2; i <= 41; i++) {
    const tour = await demoEnvoyer(source, envoi(source, { fil: a.fil, operation_id: "envoi-" + i, question: "Question " + i }));
    ids.push(tour.id);
  }
  const fin = await demoLire(source);
  expect(fin.tours).toHaveLength(20);
  expect(fin.avant).toBe(ids[21]);
  const milieu = await demoLire(source, a.fil, fin.avant!);
  expect(milieu.avant).toBe(ids[1]);
  const debut = await demoLire(source, a.fil, milieu.avant!);
  expect(debut.avant).toBeNull();
  expect([...debut.tours, ...milieu.tours, ...fin.tours].map(t => t.id)).toEqual(ids);
  await expect(demoLire(source, a.fil, "absent")).rejects.toMatchObject({ statut: 404 });
});

it("remonte le dernier fil actif et limite la liste aux 100 plus récents", async () => {
  const source = projet();
  const premier = await demoEnvoyer(source, envoi(source));
  for (let i = 0; i < 100; i++) await demoEnvoyer(source, envoi(source, { operation_id: "fil-" + i }));
  const page = await demoLire(source);
  expect(page.fils).toHaveLength(100);
  expect(page.fils.some(f => f.id === premier.fil)).toBe(false);
  await demoEnvoyer(source, envoi(source, { fil: premier.fil, operation_id: "suite",
    contexte: "Question\nOù commencer ?\nConception\nUne piste.\n\nQuestion\nUn album pour qui ?" }));
  const suite = await demoLire(source);
  expect(suite.fil).toBe(premier.fil);
  expect(suite.tours.at(-1)?.reponse).toContain("Un album pour qui ?");
});

it("dépose une tâche et une décision distinctes sur le Board, même en cas de double clic, sans analyse", async () => {
  const source = projet();
  const recu = await demoEnvoyer(source, envoi(source));
  const creer = vi.spyOn(source, "creer");
  const carte = conversion(source, recu.id);
  const [tache, double, decision] = await Promise.all([
    demoCreer(source, carte), demoCreer(source, carte),
    demoCreer(source, { ...carte, operation_id: "carte-2", nature: "decision" }),
  ]);
  expect(double).toEqual(tache);
  await expect(demoCreer(source, { ...carte, titre: "Autre titre" })).rejects.toMatchObject({ statut: 409 });
  await expect(demoCreer(source, { ...carte, operation_id: "carte-3" })).rejects.toMatchObject({ statut: 409 });
  expect(creer).toHaveBeenCalledTimes(2);
  expect(creer.mock.calls.every(([o]) => o.analyser === false)).toBe(true);
  const { objets } = await source.charger();
  const meta = { origine: "conversation", conversation_id: recu.fil, tour_id: recu.id, titre: "Tester l’accueil" };
  expect(objets).toMatchObject([
    { id: tache.objet_id, type: "tache", x: 12, y: 34, contenu: carte.contenu, meta: { ...meta, nature: "tache", statut: "à faire" } },
    { id: decision.objet_id, type: "note", contenu: carte.contenu, meta: { ...meta, nature: "decision" } },
  ]);
  expect(objets[1]!.meta).not.toHaveProperty("statut");
  expect(objets[1]!.y).toBeGreaterThanOrEqual(objets[0]!.y + objets[0]!.hauteur);
  expect((await demoLire(source)).tours[0]).toMatchObject({ tache_id: tache.objet_id, decision_id: decision.objet_id });
});
