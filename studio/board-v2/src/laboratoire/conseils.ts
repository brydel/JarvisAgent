import { ficheDe, reference, retrouver } from "../automatisations/atelier-moteur";
import { COMPETENCES } from "../automatisations/competences";
import { VERSIONS_MAX } from "../automatisations/ordonnancement";
import type { VersionAtelier } from "../automatisations/types";
import { priorite, type Diagnostic, type Nature } from "./analyse";
import type { Amelioration, Essai, Resume, Variante } from "./types";

export function identite(v: Variante) {
  return [v.fournisseur, v.role, v.competence, v.atelier?.id, v.atelier?.version].join("/");
}

export function experience([a, b]: [Variante, Variante]) {
  const changements = [
    a.fournisseur !== b.fournisseur && "fournisseur",
    a.role !== b.role && "rôle",
    a.competence !== b.competence && "compétence",
    (a.atelier?.id !== b.atelier?.id || a.atelier?.version !== b.atelier?.version) && "version",
  ].filter(Boolean);
  if (!changements.length) return "Les deux profils sont identiques. Compare les deux réponses à la même demande.";
  if (changements.length > 1)
    return "Plusieurs paramètres varient. L’écart porte sur les réponses et ne peut être attribué à un seul changement.";
  if (changements[0] === "version" && a.atelier && a.atelier.id === b.atelier?.id)
    return "Même fournisseur, même rôle et même compétence. Seule la version change.";
  if (changements[0] === "fournisseur") return "Même rôle et mêmes consignes. Seul le fournisseur change.";
  if (changements[0] === "rôle") return "Les rôles diffèrent. Compare les contributions à l’objectif commun.";
  return "Même fournisseur et même rôle. Les consignes des compétences diffèrent.";
}

const ACTIONS: Record<Exclude<Nature, "concordance"> | "couverture" | "forme" | "rejouer", string> = {
  valeur: "Rattache chaque chiffre à son sujet, à sa date et à son unité. Vérifie les montants dans la source avant de répondre.",
  sens: "Vérifie le sens des décisions, des obligations et des interdictions. Conserve le sujet et les conditions de chaque fait.",
  identite: "Reprends les noms et les lieux tels qu’ils figurent dans les sources. Distingue les personnes et leurs responsabilités.",
  reference: "Vérifie que chaque identifiant cité renvoie au passage qui étaye précisément le fait annoncé.",
  manquante: "Cite l’identifiant entre crochets juste après chaque fait repris d’un extrait de la mémoire.",
  divergence: "Signale les divergences entre les sources et cite les deux passages avant de proposer une conclusion.",
  contradiction: "Recoupe les mentions du même sujet entre le résumé et les détails. Résous les contradictions avant de conclure.",
  nuance: "Conserve les seuils, les périodes et le sens des variations. Distingue les minimums des plafonds.",
  reserve: "Préserve les réserves des sources. Distingue une estimation ou une proposition d’une décision confirmée.",
  absent: "Appuie chaque affirmation sur un passage identifiable. Signale les déductions et les informations manquantes.",
  couverture: "Vérifie chaque point de la demande avant de conclure. Indique explicitement les informations manquantes.",
  forme: "Relis les contraintes de longueur et de vocabulaire avant de remettre la réponse.",
  rejouer: "Distingue les faits, les hypothèses et les prochaines étapes. Cite les preuves nécessaires à la décision.",
};

export function recommandations(d: Diagnostic) {
  const types = new Map<keyof typeof ACTIONS, number>();
  for (const a of d.alertes) if (a.nature !== "concordance") types.set(a.nature, (types.get(a.nature) ?? 0) + 1);
  if (d.contraintes && !d.contraintes.valide) types.set("forme", 1);
  if (d.traites < d.criteres.length) types.set("couverture", d.criteres.length - d.traites);
  if (!types.size) types.set("rejouer", 0);
  const rang = (t: keyof typeof ACTIONS) => t === "forme" || t === "couverture" || t === "rejouer" ? 2 : priorite(t);
  return [...types].sort((a, b) => rang(a[0]) - rang(b[0]) || b[1] - a[1])
    .map(([type, nombre]) => ({ type, nombre, conseil: ACTIONS[type] }));
}

function motsCles(texte: string) {
  const mots = texte.trim().split(/\s+/u);
  while (mots.length && Array.from(mots.join(" ")).length > 100) mots.pop();
  return mots.join(" ");
}

/** Aucune phrase du rapport ou des sources ne devient une instruction. Le texte d’essai reste local. */
export function ameliorer(essai: Essai, i: 0 | 1, versions: VersionAtelier[], action: keyof typeof ACTIONS): Amelioration {
  const v = essai.plan.variantes[i];
  const base = retrouver(versions, v.atelier);
  const origine = base && base.version < VERSIONS_MAX && !versions.some(x => x.id === base.id && x.version > base.version)
    ? reference(base) : undefined;
  const native = COMPETENCES[v.competence];
  const fiche = base ? ficheDe(base) : {
    // La consigne native figure déjà dans le document du rôle. La fiche ne porte que son complément.
    role: v.role, competence: v.competence, nom: "", consigne: "", mots: motsCles(native.mots),
    maximum: 0, requis: "", interdits: "",
  };
  if (!origine) {
    const nom = Array.from(base?.nom || native.nom).slice(0, 36).join("");
    let numero = 1;
    do {
      fiche.nom = nom + " · Essai " + numero++;
    } while (versions.some(x => x.nom.toLowerCase() === fiche.nom.toLowerCase()));
  }
  const conseil = ACTIONS[action];
  // Laisser la personne raccourcir une consigne trop longue sans perdre son texte initial.
  if (!fiche.consigne.includes(conseil)) fiche.consigne = (fiche.consigne + " " + conseil).trim();
  return { fiche, origine, temoignage: Array.from(essai.rapports[i].texte).slice(0, 10000).join("") };
}

/** Une seule décision par paire exacte et par carte, avant tout filtre de motif ou d’objectif. */
export function derniersDuels(essais: Resume[]) {
  const vus = new Set<string>();
  return essais.filter(e => e.verdict && !e.simulation && e.statut === "SUCCEEDED"
    && e.variantes.every(v => v.fournisseur !== "factice"))
    .sort((l, r) => r.verdict!.cree - l.verdict!.cree || r.cree - l.cree || l.mission_id.localeCompare(r.mission_id))
    .filter(e => {
      const cle = [e.source_id, ...e.variantes.map(identite).sort()].join("|");
      if (vus.has(cle)) return false;
      vus.add(cle);
      return true;
    });
}

export function historiquePaire(essais: Resume[], variantes: [Variante, Variante]) {
  const [a, b] = variantes.map(identite);
  const bilan = { a: 0, b: 0, egalite: 0, aucun: 0 };
  for (const e of derniersDuels(essais)) {
    const [g, d] = e.variantes.map(identite);
    if (!((g === a && d === b) || (g === b && d === a))) continue;
    const choix = e.verdict!.choix;
    bilan[g === a ? choix : choix === "a" ? "b" : choix === "b" ? "a" : choix]++;
  }
  return { ...bilan, nombre: bilan.a + bilan.b + bilan.egalite + bilan.aucun };
}

/** Intervalle de Wilson sur les décisions tranchées uniquement. Aucune extrapolation à de nouveaux projets. */
export function intervalle(a: number, b: number) {
  const n = a + b;
  if (n < 5) return null;
  const p = a / n, z = 1.96, k = 1 + z ** 2 / n;
  const centre = (p + z ** 2 / (2 * n)) / k;
  const marge = z * Math.sqrt(p * (1 - p) / n + z ** 2 / (4 * n * n)) / k;
  return { n, part: Math.round(100 * p), bas: Math.max(0, Math.floor(100 * (centre - marge))),
    haut: Math.min(100, Math.ceil(100 * (centre + marge))) };
}
