import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceDemo, SourceReelle } from "../api";
import { atelierValide, consigneAtelier, erreurFiche } from "./atelier-contrat";
import { COMPETENCES } from "./competences";
import { referenceAtelierValide, verifierMemoire } from "./ordonnancement";
import { proposer } from "./strategie";
import type { DemandeMemoire, FicheAtelier, PlanAuto, ReferenceAtelier, RoleAuto, VersionAtelier } from "./types";

const fiche: FicheAtelier = {
  nom: "Nuancier", role: "recherche", competence: "recouper", consigne: "Relève la couleur dominante.",
  mots: "indigo", maximum: 50, requis: "teinte, pigment", interdits: "certitude",
};
const ref = ({ id, version }: ReferenceAtelier) => ({ id, version });
const v1: VersionAtelier = { ...fiche, id: "CP-a123b456c789", version: 1, cree: 1770038191.012 };
const source_id = "BO-demo-note";

afterEach(() => vi.unstubAllGlobals());

describe("contrat de l’atelier", () => {
  it("borne les champs par caractères et refuse les ambiguïtés avant tout partage", () => {
    expect(erreurFiche({ ...fiche, nom: "🌷".repeat(56), consigne: "c".repeat(240), mots: "m".repeat(100),
      maximum: 1000, requis: "a,b,c,d,e,f", interdits: "" })).toBe("");
    for (const delta of [
      { role: "constructor" }, { competence: "__proto__" }, { maximum: 0.5 }, { maximum: 1001 }, { maximum: -1 },
      { nom: " a " }, { nom: "🌷".repeat(57) }, { nom: COMPETENCES.comparer.nom.toUpperCase() },
      { consigne: "trop" }, { consigne: "a".repeat(241) }, { mots: "m".repeat(101) }, { requis: "r".repeat(101) },
      { requis: "a,b,c,d,e,f,g" }, { requis: "a, ,b" }, { requis: ",bleu" }, { interdits: "PIGMÉNT" },
      { interdits: "sûr,sur" }, { nom: "Une ligne\n" }, { nom: "Test\u200d" }, { consigne: "<<<SOURCE" },
      { mots: "ghp_" + "a".repeat(20) }, { outil: true },
    ]) expect(erreurFiche({ ...fiche, ...delta } as FicheAtelier)).not.toBe("");
    const libre = { ...v1, maximum: 0, requis: "", interdits: "" };
    expect(consigneAtelier("", libre)).toBe("Atelier · Nuancier v1 — Relève la couleur dominante.");
  });

  it("n’accepte dans un plan que la référence stricte d’une version", () => {
    const verifier = (atelier: unknown) => verifierMemoire(["recherche"], {
      recherche: { competence: "recouper", preuves: [], atelier: atelier as ReferenceAtelier },
    });
    for (const falsifiee of [undefined, null, v1, { ...ref(v1), id: "CP-123" }, { ...ref(v1), version: 0 },
      { ...ref(v1), version: "1" }, { ...ref(v1), version: 21 }, { ...ref(v1), mots: "texte" }]) {
      expect(referenceAtelierValide(falsifiee)).toBe(false);
      expect(() => verifier(falsifiee)).toThrow();
    }
    expect(() => verifier({ ...ref(v1), version: 20 })).not.toThrow();
  });

  it("vérifie l’identité et l’ordre des versions renvoyées par le serveur", async () => {
    const v2 = { ...v1, version: 2, nom: "Encrier" };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ versions: [v2, v1] }))
      .mockResolvedValueOnce(Response.json(v2)).mockResolvedValueOnce(Response.json(v1))
      .mockResolvedValueOnce(Response.json({ versions: [v2] })).mockResolvedValueOnce(Response.json({}, { status: 401 }));
    vi.stubGlobal("fetch", fetch);
    const source = new SourceReelle("Équipe & moi"), signal = new AbortController().signal;
    await expect(source.atelier(signal)).resolves.toEqual({ versions: [v2, v1] });
    expect(fetch).toHaveBeenNthCalledWith(1, "/api/v2/automatisations/atelier?espace=%C3%89quipe%20%26%20moi",
      { credentials: "same-origin", cache: "no-store", signal });
    const publication = { fiche: { ...fiche, nom: v2.nom }, origine: ref(v1) };
    await expect(source.publierCompetence(publication)).resolves.toEqual(v2);
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/v2/automatisations/atelier", expect.objectContaining({
      method: "POST", credentials: "same-origin", body: JSON.stringify({ ...publication, espace: source.espace }),
      headers: expect.objectContaining({ "X-Jarvis-Studio": "1" }),
    }));
    await expect(source.publierCompetence(publication)).rejects.toMatchObject({ statut: 502 });
    await expect(source.atelier()).rejects.toMatchObject({ statut: 502 });
    await expect(source.atelier()).rejects.toMatchObject({ statut: 401 });
    await expect(source.publierCompetence({ fiche, origine: v1 })).rejects.toMatchObject({ statut: 400 });
    const choix = { competence: fiche.competence, preuves: [], atelier: v1 };
    const roles: RoleAuto[] = ["recherche"];
    await expect(source.memoireOrchestre({ ...choix, source_id, role: "recherche", nom: "", consigne: "", recherche: "" }))
      .rejects.toMatchObject({ statut: 400 });
    await expect(source.modifierAutomatisation({ action: "enregistrer", version: 1, plan: {
      source_id, nom: "Rapport", roles, active: true, mode: "toutes", conditions: [], declencheur: "manuel",
      orchestre: { ...proposer(roles), memoire: { recherche: choix } },
    } })).rejects.toMatchObject({ statut: 400 });
    expect(fetch).toHaveBeenCalledTimes(5);
    for (const versions of [[v1, v2], [v1, v1], [{ ...v1, action: "exécuter" }], [{ ...v1, cree: -1 }],
      [v1, { ...v1, id: "CP-ffffffffffff" }]]) expect(atelierValide({ versions })).toBe(false);
  });
});

describe("versions de l’atelier en démo", () => {
  it("isole les projets, normalise les textes et garde toutes les versions sans modifier l’original", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const s = new SourceDemo();
    await expect(s.atelier(AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
    const premiere = await s.publierCompetence({ fiche: { ...fiche, nom: "  E\u0301tude  " } });
    expect(premiere.nom).toBe("Étude");
    const origine = ref(premiere);
    await expect(s.publierCompetence({ fiche: { ...fiche, nom: "ÉTUDE" } })).rejects.toMatchObject({ statut: 409 });
    const seconde = await s.publierCompetence({ fiche, origine });
    expect(seconde).toMatchObject({ id: premiere.id, version: 2 });
    await expect(s.publierCompetence({ fiche, origine })).rejects.toMatchObject({ statut: 409 });
    premiere.nom = "Mutation";
    (await s.atelier()).versions[1]!.nom = "Mutation";
    await s.publierCompetence({ fiche: { ...fiche, nom: "Étude" } });
    const bibliotheque = await s.atelier();
    expect(atelierValide(bibliotheque)).toBe(true);
    expect(bibliotheque.versions.map(v => v.nom)).toEqual(["Étude", fiche.nom, "Étude"]);
    await expect(new SourceDemo().atelier()).resolves.toEqual({ versions: [] });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("permet de versionner une fiche dans une bibliothèque pleine et respecte les deux quotas", async () => {
    const s = new SourceDemo();
    let version = await s.publierCompetence({ fiche });
    for (let i = 1; i < 32; i++) await s.publierCompetence({ fiche: { ...fiche, nom: "Étude " + i } });
    await expect(s.publierCompetence({ fiche: { ...fiche, nom: "Limite" } })).rejects.toMatchObject({ statut: 409 });
    for (let i = 1; i < 20; i++) version = await s.publierCompetence({ fiche, origine: ref(version) });
    await expect(s.publierCompetence({ fiche, origine: ref(version) })).rejects.toMatchObject({ statut: 409 });
    expect(atelierValide(await s.atelier())).toBe(true);
  });

  it("épingle les mots de recherche et la consigne du seul rôle concerné, sans fausser le registre natif", async () => {
    const s = new SourceDemo();
    const carte = await s.creer({ type: "note", contenu: "Indigo", x: 0, y: 0, largeur: 120, hauteur: 80 });
    const atelier = ref(await s.publierCompetence({ fiche }));
    const demande: DemandeMemoire = { source_id, nom: "Palette textile", role: "recherche", competence: "recouper",
      preuves: [], consigne: "", recherche: "" };
    expect((await s.memoireOrchestre(demande)).propositions.some(p => p.carte_id === carte)).toBe(false);
    const resultat = await s.memoireOrchestre({ ...demande, atelier });
    expect(resultat.selection).toEqual([]);
    expect(resultat.propositions.find(p => p.carte_id === carte)?.raisons).toContain("Compétence");
    await expect(s.memoireOrchestre({ ...demande, atelier, role: "qualite" })).rejects.toMatchObject({ statut: 409 });
    await expect(s.memoireOrchestre({ ...demande, atelier, competence: "auditer" })).rejects.toMatchObject({ statut: 409 });
    await expect(new SourceDemo().memoireOrchestre({ ...demande, atelier })).rejects.toMatchObject({ statut: 409 });

    const roles: RoleAuto[] = ["recherche", "conception"];
    const plan: PlanAuto = { source_id, nom: demande.nom, roles, active: true, mode: "toutes", conditions: [],
      declencheur: "manuel", orchestre: { ...proposer(roles), consignes: { recherche: "Cite les sources." },
        memoire: { recherche: { competence: "recouper", preuves: [], atelier },
          conception: { competence: "recouper", preuves: [] } } } };
    const action = { action: "enregistrer" as const, plan, version: 1 };
    await expect(new SourceDemo().modifierAutomatisation(action)).rejects.toMatchObject({ statut: 409 });
    const a = (await s.modifierAutomatisation(action)).automatisations[0]!;
    await s.publierCompetence({ fiche: { ...fiche, role: "qualite", mots: "jaune" }, origine: atelier });
    expect(await s.memoireOrchestre({ ...demande, atelier })).toEqual(resultat);
    const e = (await s.modifierAutomatisation({ action: "preparer", id: a.id, version: a.version,
      operation_id: "depart" })).executions[0]!;
    const docs = e.orchestration!.documents;
    expect(docs.recherche).toContain("Consigne · Cite les sources. | Atelier · Nuancier v1 — Relève la couleur dominante." +
      " | Maximum 50 mots | À inclure · teinte, pigment | À éviter · certitude\nCompétence · Recouper les sources");
    expect(docs.recherche).not.toMatch(/indigo|<<<MÉMOIRE/i);
    expect(docs.conception).not.toContain("Atelier ·");
    await s.modifierAutomatisation({ action: "approuver_vague", id: e.id, version: e.version, continu: false });
    expect((await s.registreCompetences()).mesures).toEqual([
      { competence: "recouper", role: "conception", simulations: 1, acceptes: 0, echecs: 0, reprises: 0 },
    ]);
  });
});
