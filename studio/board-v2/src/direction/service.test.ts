import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceDemo, SourceReelle } from "../api";
import { EXEMPLE } from "../automatisations/atelier-moteur";
import type { Automatisation, ExecutionAuto } from "../automatisations/types";
import { serviceLaboratoire } from "../laboratoire/service";
import { EXEMPLE_ID } from "../laboratoire/simulation";
import type { Resume } from "../laboratoire/types";
import { controler, lire } from "./service";

const source_id = "BO-0123456789ab";
const mission_id = "MI-0123456789ab";
const signal = new AbortController().signal;
const plan: Automatisation = { source_id, id: "AU-1234567890ab", version: 3, maj: 5, declencheur: "manuel",
  nom: "Bilan des inscriptions", mode: "toutes", conditions: [], roles: ["redaction"], active: true };
const origine = { id: plan.id, version: plan.version, versions: [] };
const essai: Resume = {
  source_id, mission_id, objectif: "Résumer les inscriptions du pilote", cree: 7, simulation: false,
  variantes: [{ role: "redaction", competence: "vulgariser", fournisseur: "codex" },
    { role: "redaction", competence: "synthetiser", fournisseur: "codex" }],
  statut: "SUCCEEDED", verdict: { revision: 1, choix: "b", motif: "preuves", cree: 8 },
};

function serveur(resume = essai) {
  const source = new SourceReelle("Équipe & projet");
  const requete = vi.fn(async (url: string, _options: RequestInit) => Response.json(url.includes("laboratoire") ?
    { essais: [resume], incomplet: false, connexions: [] } :
    { competences: ["synthetiser", "vulgariser"], mesures: [], limite: 100, incomplet: false }));
  vi.stubGlobal("fetch", requete);
  const etat = { automatisations: [plan], executions: [] as ExecutionAuto[] };
  vi.spyOn(source, "automatisations").mockResolvedValue(etat);
  return { requete, source, etat };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Lecture des recommandations", () => {
  it("se limite aux deux résumés de l’espace actif et au choix de la bonne carte", async () => {
    const { requete, source } = serveur();
    const equipe = await lire(source, source_id, signal, mission_id);
    expect(equipe.decision).toEqual({ role: "redaction", profil: { competence: "synthetiser" },
      revision: 1, simulation: false, objectif: essai.objectif });
    expect(equipe.observations).toHaveLength(1);
    expect(requete).toHaveBeenCalledTimes(2);
    for (const [url, options] of requete.mock.calls) {
      expect(url).toMatch(/^\/api\/v2\/automatisations\/(registre|laboratoire)\?espace=%C3%89quipe%20%26%20projet$/);
      expect(options).toMatchObject({ signal, cache: "no-store", credentials: "same-origin" });
      expect(options.body).toBeUndefined();
    }
    expect((await lire(source, source_id, signal)).decision).toBeUndefined();
    expect((await lire(source, "BO-0123456789ac", signal, mission_id)).decision).toBeUndefined();
  });

  it("ne reprend ni un refus ni un vote incertain et ignore les réponses tardives", async () => {
    for (const verdict of [null, { ...essai.verdict!, choix: "aucun" as const },
      { ...essai.verdict!, motif: "incertain" as const }]) {
      const { source } = serveur({ ...essai, verdict });
      expect((await lire(source, source_id, signal, mission_id)).decision).toBeUndefined();
    }
    const { source } = serveur();
    const c = new AbortController();
    const resultat = lire(source, source_id, c.signal, mission_id);
    c.abort();
    await expect(resultat).rejects.toMatchObject({ name: "AbortError" });
  });

  it("bloque une nouvelle version du parcours, son remplacement et une exécution en attente", async () => {
    const { source, etat } = serveur();
    await expect(controler(source, source_id, origine, signal)).resolves.toMatchObject({ incomplet: false });
    for (const modif of [{ id: undefined, version: 0 }, { id: "AU-111111111111" }, { version: 4 }])
      await expect(controler(source, source_id, { ...origine, ...modif }, signal)).rejects.toThrow(/parcours a changé/);
    const actif: ExecutionAuto = { id: "EX-0123456789ab", automatisation_id: plan.id, version: 1, plan, etape: 0,
      statut: "validation", missions: [], cree: 0, maj: 0, motif: "", document: "" };
    etat.executions.push(actif);
    await expect(controler(source, source_id, origine, signal)).rejects.toThrow(/exécution/);
    actif.statut = "en_cours";
    await expect(controler(source, source_id, origine, signal)).rejects.toThrow(/exécution/);
    actif.statut = "terminee";
    await expect(controler(source, source_id, origine, signal)).resolves.toBeDefined();
  });

  it("refuse un changement de contenu sous la même référence de l’Atelier", async () => {
    const { source } = serveur();
    const version = { ...EXEMPLE, id: "CP-0123456789ab", version: 1, cree: 1 };
    const e = { ...origine, versions: [version] };
    const lireAtelier = vi.spyOn(source, "atelier").mockResolvedValue({ versions: [version] });
    await expect(controler(source, source_id, e, signal)).resolves.toBeDefined();
    lireAtelier.mockResolvedValue({ versions: [{ ...version, consigne: "Nouvelle consigne" }] });
    await expect(controler(source, source_id, e, signal)).rejects.toThrow(/Atelier a changé/);
    lireAtelier.mockResolvedValue({ versions: [] });
    await expect(controler(source, source_id, e, signal)).rejects.toThrow(/Atelier a changé/);
  });

  it("sépare le verdict de démonstration de l’apprentissage et de toute autre session", async () => {
    const requete = vi.fn();
    vi.stubGlobal("fetch", requete);
    const source = new SourceDemo();
    const labo = serviceLaboratoire(source);
    const e = await labo.ouvrir(EXEMPLE_ID, signal);
    await labo.decider({ mission_id: EXEMPLE_ID, empreinte: e.empreinte, choix: "a", motif: "preuves", revision: 0 });
    const resultat = await lire(source, "BO-demo-note", signal, EXEMPLE_ID);
    expect(resultat.observations).toEqual([]);
    expect(resultat.decision).toMatchObject({ simulation: true, role: "redaction" });
    expect((await lire(source, source_id, signal, EXEMPLE_ID)).decision).toBeUndefined();
    expect((await lire(new SourceDemo(), "BO-demo-note", signal, EXEMPLE_ID)).decision).toBeUndefined();
    expect(requete).not.toHaveBeenCalled();
  });
});
