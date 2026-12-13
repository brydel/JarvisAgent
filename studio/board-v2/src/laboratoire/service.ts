import { ErreurApi, json, poster, type Source } from "../api";
import { apercuValide, essaiValide, historiqueValide, idMission, verifierPlan, verdictValide } from "./contrat";
import { Simulation } from "./simulation";
import type { Apercu, Essai, Historique, ServiceLaboratoire, Verdict } from "./types";

const ROUTE = "/api/v2/automatisations/laboratoire";
const simulations = new WeakMap<Source, Simulation>();

/** La session et le projet viennent de la source active. Toujours contrôler la réponse avant affichage. */
export function serviceLaboratoire(source: Source): ServiceLaboratoire {
  if (source.demo) {
    const courant = simulations.get(source);
    if (courant) return courant;
    const simulation = new Simulation(source);
    simulations.set(source, simulation);
    return simulation;
  }
  const espace = source.espace;
  const invalide = () => new ErreurApi("Le laboratoire a reçu une réponse incohérente. Actualise l’essai.", 502);
  return {
    async historique(signal) {
      const h = await json<Historique>(ROUTE + "?espace=" + encodeURIComponent(espace), { signal, cache: "no-store" });
      if (!historiqueValide(h)) throw invalide();
      return h;
    },
    async ouvrir(mission_id, signal) {
      if (!idMission(mission_id)) throw invalide();
      const e = await poster<Essai>(ROUTE, { espace, action: "ouvrir", mission_id }, signal);
      if (!essaiValide(e, mission_id)) throw invalide();
      return e;
    },
    async preparer(plan, signal) {
      verifierPlan(plan);
      const a = await poster<Apercu>(ROUTE, { espace, action: "preparer", plan }, signal);
      if (!apercuValide(a)) throw invalide();
      return a;
    },
    async lancer({ plan, operation_id, empreinte, confirmer }) {
      verifierPlan(plan);
      if (confirmer !== true || !/^[a-f0-9]{32}$/.test(operation_id) || !/^[a-f0-9]{64}$/.test(empreinte)) throw invalide();
      const r = await poster<{ mission_id: string; doublon: boolean }>(ROUTE,
        { espace, action: "lancer", plan, operation_id, empreinte, confirmer });
      if (!r || !idMission(r.mission_id) || typeof r.doublon !== "boolean") throw invalide();
      return r;
    },
    async decider({ mission_id, empreinte, revision, choix, motif }) {
      if (!idMission(mission_id) || !/^[a-f0-9]{64}$/.test(empreinte) || !Number.isSafeInteger(revision) || revision < 0 ||
          !verdictValide({ revision: revision + 1, choix, motif, cree: 0 })) throw invalide();
      const verdict = await poster<Verdict>(ROUTE, { espace, action: "decider", mission_id, empreinte, revision, choix, motif });
      if (!verdictValide(verdict) || verdict.choix !== choix || verdict.motif !== motif ||
          (verdict.revision !== revision && verdict.revision !== revision + 1)) throw invalide();
      return verdict;
    },
  };
}
