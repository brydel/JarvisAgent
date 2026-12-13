import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceDemo, SourceReelle } from "../api";
import { verifierPlan, essaiValide, historiqueValide, apercuValide } from "./contrat";
import { serviceLaboratoire } from "./service";
import { exemple, EXEMPLE_ID, local, LOCAL_ID, simulerExtraits } from "./simulation";
import type { Decision, Essai, Historique, Plan } from "./types";

const id = "MI-1234567890ab";
const empreinte = "a".repeat(64);
const signal = new AbortController().signal;
const plan: Plan = { ...exemple().plan, preuves: [], source_id: "BO-1234567890ab" };
const lancement = { plan, operation_id: "a".repeat(32), empreinte, confirmer: true } as const;
const decision: Decision = { mission_id: id, revision: 0, empreinte, choix: "a", motif: "preuves" };
const historique: Historique = { incomplet: false, connexions: [{ fournisseur: "factice", payant: false, raison: "" }],
  essais: [{ source_id: plan.source_id, variantes: plan.variantes, objectif: plan.objectif, mission_id: id, cree: 50,
    statut: "SUCCEEDED", verdict: null, simulation: true }] };
function serveur(): Essai {
  const e = local(plan, "Résumé des décisions", ["Premier rapport", "Second rapport"]);
  for (const r of e.rapports) { r.empreinte = empreinte; r.mesures.tentatives = 1; }
  return { ...e, mission_id: id, empreinte };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("Réponses du serveur", () => {
  it("refuse les identifiants d’un autre essai, les mesures fabriquées et les états impossibles", () => {
    const e = serveur();
    expect(essaiValide(e, id)).toBe(true);
    expect(essaiValide(e, "MI-1234567890aa")).toBe(false);
    for (const ajout of [
      { statut: "OPEN" }, { revue: null }, { empreinte: "invalide" }, { texte: "x".repeat(24001) },
      { mesures: { ...e.rapports[0].mesures, micro_usd: 0 } },
      { factice: false, mesures: { ...e.rapports[0].mesures, entree: 10, sortie: 4, cache_lu: 11 } },
      { mesures: { ...e.rapports[0].mesures, duree_ms: -1 } },
      { mesures: { ...e.rapports[0].mesures, tentatives: 2 } },
    ]) {
      const tentative = serveur();
      Object.assign(tentative.rapports[0], ajout);
      expect(essaiValide(tentative, id)).toBe(false);
    }
    expect(essaiValide({ ...e, plan: { ...plan, source_id: "BO-demo-local" } }, id)).toBe(false);
  });

  it("impose un ordre de révision continu et un historique borné", () => {
    const e = serveur();
    const v = { revision: 2, cree: 153, choix: "a", motif: "preuves" } as const;
    expect(essaiValide({ ...e, verdicts: [v, { ...v, revision: 1 }] }, id)).toBe(true);
    expect(essaiValide({ ...e, verdicts: [v, v] }, id)).toBe(false);
    expect(historiqueValide(historique)).toBe(true);
    expect(historiqueValide({ ...historique, essais: [...historique.essais, ...historique.essais] })).toBe(false);
    expect(historiqueValide({ ...historique, essais: Array(41).fill(historique.essais[0]) })).toBe(false);
    expect(historiqueValide({ ...historique, essais: [{ ...historique.essais[0]!, simulation: false }] })).toBe(false);
  });

  it("contrôle la paire et les conditions avant l’envoi", () => {
    const a = { documents: ["Document A", "Document B"], payants: [false, false], empreinte };
    expect(apercuValide(a)).toBe(true);
    for (const invalide of [{ payants: [true] }, { documents: [1, "b"] }, { empreinte: "a" }, { autre: true }])
      expect(apercuValide({ ...a, ...invalide })).toBe(false);
    for (const mauvais of [{ attendus: [] }, { objectif: "Test\nSuite" }, { attendus: ["Test", "test"] },
      { attendus: Array(9).fill("fait") }, { source_id: "autre" }, { variantes: [] }, { cout: 4 },
      { variantes: [plan.variantes[0], { ...plan.variantes[1], fournisseur: "codex" }] }])
      expect(() => verifierPlan({ ...plan, ...mauvais } as Plan)).toThrow();
  });

  it("accepte des textes de provenance inconnue sans inventer un fournisseur", () => {
    const v = { ...plan.variantes[0], fournisseur: "codex" } as const;
    const p: Plan = { ...plan, variantes: [v, v] };
    expect(() => verifierPlan(p)).toThrow();
    expect(() => verifierPlan(p, true)).not.toThrow();
    const e = local(p, "Budget", ["Durée", "Coût"]);
    expect(e.mission_id).toBe(LOCAL_ID);
    expect(e.plan.variantes.map(x => x.fournisseur)).toEqual(["factice", "factice"]);
    expect(p.variantes[0].fournisseur).toBe("codex");
  });

  it("utilise le seul espace actif et vérifie la réponse à l’arbitrage", async () => {
    const requete = vi.fn().mockResolvedValueOnce(Response.json(historique))
      .mockResolvedValueOnce(Response.json(serveur()))
      .mockResolvedValueOnce(Response.json({ mission_id: id, doublon: false }))
      .mockResolvedValueOnce(Response.json({ revision: 1, cree: 153, choix: "b", motif: "preuves" }));
    vi.stubGlobal("fetch", requete);
    const service = serviceLaboratoire(new SourceReelle("Équipe & suivi"));
    await service.historique(signal);
    expect(requete.mock.calls[0]![0]).toContain("espace=%C3%89quipe%20%26%20suivi");
    expect(requete.mock.calls[0]![1]).toMatchObject({ signal, cache: "no-store", credentials: "same-origin" });
    await service.ouvrir(id, signal);
    await service.lancer(lancement);
    expect(JSON.parse(requete.mock.calls[2]![1].body)).toEqual({ espace: "Équipe & suivi", action: "lancer", ...lancement });
    await expect(service.decider(decision)).rejects.toMatchObject({ statut: 502 });
    await expect(service.ouvrir(EXEMPLE_ID, signal)).rejects.toMatchObject({ statut: 502 });
    await expect(service.lancer({ ...lancement, operation_id: "invalide" })).rejects.toMatchObject({ statut: 502 });
    await expect(service.decider({ ...decision, mission_id: LOCAL_ID })).rejects.toMatchObject({ statut: 502 });
    expect(requete).toHaveBeenCalledTimes(4);
  });
});

describe("Simulation sans requête", () => {
  it("classe les extraits selon la compétence et préserve la provenance", () => {
    const e = exemple();
    expect(simulerExtraits(e.source, e.passages, "budget").split("\n")[1]).toContain("12 500 $ CA");
    expect(simulerExtraits(e.source, e.passages, "invitations").split("\n")[1]).toContain("[FR-demo-invitations]");
  });
  it("ne partage aucun essai entre les projets et ne rejoue pas une opération quand elle est répétée", async () => {
    const requete = vi.fn();
    vi.stubGlobal("fetch", requete);
    const source = new SourceDemo();
    const service = serviceLaboratoire(source);
    const p = { ...plan, source_id: "BO-demo-note" };
    const apercu = await service.preparer(p, signal);
    expect(apercu.documents.join(" ")).not.toContain(plan.attendus[0]!);
    const d = { ...lancement, empreinte: apercu.empreinte, plan: p };
    await expect(service.lancer({ ...d, empreinte })).rejects.toThrow(/changé/);
    const a = await service.lancer(d);
    const b = await service.lancer(d);
    expect(b).toEqual({ mission_id: a.mission_id, doublon: true });
    expect((await service.historique(signal)).essais).toHaveLength(2);
    const cas = await service.ouvrir(a.mission_id, signal);
    const inverse: Plan = { ...p, variantes: [p.variantes[1], p.variantes[0]] };
    const second = await service.lancer({ ...d, plan: inverse, operation_id: "d".repeat(32),
      empreinte: (await service.preparer(inverse, signal)).empreinte });
    expect((await service.ouvrir(second.mission_id, signal)).rapports).toEqual([...cas.rapports].reverse());
    expect(cas.rapports[0].mesures.entree).toBeNull();
    const avis = { ...decision, mission_id: a.mission_id, empreinte: cas.empreinte };
    const premier = await service.decider(avis);
    expect(await service.decider(avis)).toEqual(premier);
    await expect(service.decider({ ...avis, choix: "b" })).rejects.toThrow();
    const relu = await serviceLaboratoire(source).ouvrir(a.mission_id, signal);
    expect(relu.verdicts).toEqual([premier]);
    await expect(serviceLaboratoire(new SourceDemo()).ouvrir(a.mission_id, signal)).rejects.toThrow();
    await expect(service.historique(AbortSignal.abort())).rejects.toThrow();
    expect(requete).not.toHaveBeenCalled();
  });
});
