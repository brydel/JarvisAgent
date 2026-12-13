/** Exemple éditorial et essais locaux. Aucune requête de modèle, aucune persistance dans le navigateur. */
import type { Source } from "../api";
import { retrouver } from "../automatisations/atelier-moteur";
import { expurgerSecrets } from "../automatisations/atelier-contrat";
import { COMPETENCES } from "../automatisations/competences";
import { extraitVague } from "../automatisations/memoire-demo";
import type { PassageMemoire } from "../automatisations/types";
import { operation } from "../conversations/texte";
import { verifierPlan } from "./contrat";
import { lire, phrases } from "./langue";
import { COTES, type Apercu, type Decision, type Essai, type Historique, type Lancement, type Mesures,
  type Paire, type Plan, type Rapport, type ServiceLaboratoire, type Variante } from "./types";

export const EXEMPLE_ID = "MI-demo-laboratoire";
export const LOCAL_ID = "MI-demo-lecture";
export const INITIALES: Paire<Variante> = [
  { fournisseur: "factice", role: "redaction", competence: "synthetiser" },
  { fournisseur: "factice", role: "recherche", competence: "recouper" },
];

function rapport(texte: string, mesures?: Partial<Mesures>): Rapport {
  return { statut: "SUCCEEDED", revue: "acceptee", factice: true, texte, tronque: false, empreinte: null,
    mesures: { tentatives: 0, duree_ms: null, micro_usd: null, entree: null, sortie: null,
      cache_lu: null, cache_ecrit: null, ...mesures } };
}

export function local(plan: Plan, source: string, textes: Paire<string>, passages: PassageMemoire[] = []): Essai {
  const variantes = plan.variantes.map(v => ({ ...v, fournisseur: "factice" })) as Paire<Variante>;
  return { mission_id: LOCAL_ID, plan: { ...plan, variantes }, source, passages, statut: "SUCCEEDED",
    rapports: [rapport(textes[0]), rapport(textes[1])],
    empreinte: "", verdicts: [], cree: Date.now() / 1000 };
}

export function exemple(): Essai {
  const source = "Le pilote de Roseline ouvre à Montréal le 18 juin.\nLes inscriptions sont limitées à 80 équipes.\nLe budget du pilote est de 12 500 $ CA.";
  const extrait = "Lina valide les invitations le 12 juin.";
  const passage: PassageMemoire = { id: "FR-demo-invitations", carte_id: "BO-demo-exemple", titre: "Compte rendu du 3 juin",
    nature: "fichier", extrait, empreinte: "0".repeat(64), raisons: [], section: "Décisions",
    citation: "[FR-demo-invitations] Compte rendu du 3 juin" };
  const plan: Plan = { objectif: "Résumer le lancement du pilote à Montréal", source_id: "BO-demo-exemple",
    preuves: [{ id: passage.id, empreinte: passage.empreinte }], variantes: structuredClone(INITIALES),
    attendus: ["Ouverture du pilote à Montréal", "Limite des inscriptions", "Budget du pilote", "Validation des invitations"] };
  const a = "## Résumé\nLe pilote de Roseline ouvre à Montréal le 18 juin.\n## Points clés\n- Les inscriptions sont limitées à 80 équipes.\n- Le budget du pilote est de 15 000 $ CA.\n- Lina valide les invitations le 12 juin [FR-demo-invitations].";
  const b = "## Résumé\nRoseline ouvre son pilote le 18 juin à Montréal.\n## Points clés\n- Le budget du pilote est de 12 500 $ CA.\n- Les inscriptions sont limitées à 80 équipes.\n- Lina valide les invitations le 12 juin [FR-demo-invitations].";
  return { ...local(plan, source, [a, b], [passage]), mission_id: EXEMPLE_ID, empreinte: "exemple",
    rapports: [rapport(a, { duree_ms: 3800, entree: 920, sortie: 204, micro_usd: 12400 }),
      rapport(b, { duree_ms: 5100, entree: 1034, sortie: 324, micro_usd: 16800 })] };
}

async function empreinte(valeur: unknown) {
  const octets = new TextEncoder().encode(JSON.stringify(valeur));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", octets)), n => n.toString(16).padStart(2, "0")).join("");
}

/** Extraits illustratifs. Le rang A ou B n’intervient jamais dans la sélection. */
export function simulerExtraits(source: string, passages: PassageMemoire[], mots: string) {
  const termes = lire(mots).mots;
  const candidats = [{ extrait: source, id: "" }, ...passages].flatMap(p =>
    phrases(p.extrait).slice(0, 80).map(phrase => {
      const courants = lire(phrase.slice(0, 700)).mots;
      const rang = [...termes].filter(t => courants.has(t)).length;
      return { phrase, rang, citation: p.id ? " [" + p.id + "]" : "" };
    }));
  const selection = candidats.sort((a, b) => b.rang - a.rang).slice(0, 4);
  if (!selection.length) return source;
  const [resume, ...points] = selection.map(p => p.phrase + p.citation);
  return ["## Résumé", resume, ...(points.length ? ["## Points clés", ...points.map(t => "- " + t)] : [])].join("\n");
}

export class Simulation implements ServiceLaboratoire {
  private essais = new Map<string, Essai>([[EXEMPLE_ID, exemple()]]);
  private operations = new Map<string, { mission_id: string; action: string }>();
  constructor(private source: Source) {}

  async historique(signal: AbortSignal): Promise<Historique> {
    signal.throwIfAborted();
    return { connexions: [{ fournisseur: "factice", payant: false, raison: "" }], incomplet: this.essais.size > 40,
      essais: [...this.essais.values()].reverse().slice(0, 40).map(e => ({
        mission_id: e.mission_id, statut: e.statut, cree: e.cree, objectif: e.plan.objectif, source_id: e.plan.source_id,
        variantes: structuredClone(e.plan.variantes), simulation: true, verdict: e.verdicts[0] ? { ...e.verdicts[0] } : null,
      })) };
  }

  async ouvrir(id: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const essai = this.essais.get(id);
    if (!essai) throw new Error("Cet essai de démonstration n’est plus disponible.");
    return structuredClone(essai);
  }

  private async materiel(plan: Plan, signal: AbortSignal) {
    signal.throwIfAborted();
    verifierPlan(plan);
    if (plan.variantes.some(v => v.fournisseur !== "factice")) throw new Error("Seules les simulations sont disponibles.");
    const carte = (await this.source.lire({ objets: [plan.source_id] })).objets.find(o => o.id === plan.source_id);
    if (!carte || carte.verrouille) throw new Error("La carte est verrouillée ou indisponible.");
    const source = extraitVague(expurgerSecrets([carte.meta.titre, carte.mission?.objectif || carte.contenu]
      .filter(t => typeof t === "string" && t.trim()).join("\n")), 8000);
    if (!source.trim()) throw new Error("Choisis une carte avec du texte.");
    const { versions } = await this.source.atelier(signal);
    const a = plan.variantes[0];
    const { selection } = await this.source.memoireOrchestre({ source_id: plan.source_id, nom: plan.objectif,
      role: a.role, competence: a.competence, ...(a.atelier && { atelier: a.atelier }),
      preuves: plan.preuves, consigne: "", recherche: "" }, signal);
    signal.throwIfAborted();
    if (selection.length !== plan.preuves.length) throw new Error("Une preuve a changé. Revois la sélection.");
    const documents = plan.variantes.map(v => {
      const fiche = retrouver(versions, v.atelier);
      if (v.atelier && (!fiche || fiche.role !== v.role || fiche.competence !== v.competence))
        throw new Error("Version de compétence indisponible.");
      return ["Objectif · " + plan.objectif, "Rôle · " + v.role, "Compétence · " + COMPETENCES[v.competence].consigne,
        fiche && fiche.nom + " v" + fiche.version + " · " + fiche.consigne, fiche?.requis && "À inclure · " + fiche.requis,
        fiche?.interdits && "À éviter · " + fiche.interdits, fiche?.maximum && "Maximum " + fiche.maximum + " mots",
        "\nCarte source\n" + source, ...selection.map(p => "\n" + p.citation + "\n" + p.extrait)].filter(Boolean).join("\n");
    }) as Paire<string>;
    const apercu: Apercu = { documents, payants: [false, false], empreinte: await empreinte([plan, documents]) };
    return { source, selection, apercu, versions };
  }

  async preparer(plan: Plan, signal: AbortSignal) {
    return (await this.materiel(plan, signal)).apercu;
  }
  async lancer(d: Lancement) {
    const { plan } = d;
    if (d.confirmer !== true || !/^[a-f0-9]{32}$/.test(d.operation_id)) throw new Error("Confirme les deux variantes.");
    const { source, selection, apercu, versions } = await this.materiel(plan, new AbortController().signal);
    if (apercu.empreinte !== d.empreinte) throw new Error("Les documents ont changé. Relis le protocole.");
    const ancien = this.operations.get(d.operation_id);
    if (ancien) {
      if (ancien.action !== d.empreinte) throw new Error("Opération déjà utilisée.");
      return { mission_id: ancien.mission_id, doublon: true };
    }
    const textes = COTES.map(i => {
      const v = plan.variantes[i], fiche = retrouver(versions, v.atelier);
      return simulerExtraits(source, selection, [COMPETENCES[v.competence].mots, fiche?.mots, fiche?.consigne].join(" "));
    }) as Paire<string>;
    const mission_id = "MI-demo-" + operation().slice(0, 12);
    this.essais.set(mission_id, { ...local(structuredClone(plan), source, textes, selection),
      mission_id, empreinte: apercu.empreinte });
    this.operations.set(d.operation_id, { mission_id, action: d.empreinte });
    return { mission_id, doublon: false };
  }
  async decider(d: Decision) {
    const essai = this.essais.get(d.mission_id);
    const dernier = essai?.verdicts[0];
    if (essai?.empreinte === d.empreinte && dernier && dernier.choix === d.choix && dernier.motif === d.motif &&
      (d.revision === dernier.revision || d.revision === dernier.revision - 1)) return { ...dernier };
    if (!essai || essai.empreinte !== d.empreinte || (dernier?.revision ?? 0) !== d.revision)
      throw new Error("La comparaison a changé. Actualise l’essai.");
    const avis = { revision: d.revision + 1, choix: d.choix, motif: d.motif, cree: Date.now() / 1000 };
    essai.verdicts = [avis, ...essai.verdicts].slice(0, 10);
    return { ...avis };
  }
}
