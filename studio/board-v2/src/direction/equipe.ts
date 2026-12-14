import { retrouver } from "../automatisations/atelier-moteur";
import { COMPETENCES } from "../automatisations/competences";
import { calculer } from "../automatisations/ordonnancement";
import { planifier } from "../automatisations/planification";
import { attribuer, type Attribution } from "../automatisations/registre";
import { equipe, type PlanOrchestre } from "../automatisations/strategie";
import type { EtatRegistre, Memoire, RoleAuto, VersionAtelier } from "../automatisations/types";
import type { ComparaisonEquipe } from "../laboratoire/types";
import { bilan, cle, comparer, illustration, profil, type Bilan, type Observation, type Priorite, type Profil } from "./decisions";

export type Reglages = {
  laboratoire: boolean;
  missions: boolean;
  priorite: Priorite;
  budget?: number;
  parallele?: number;
};
export const DEFAUT: Reglages = { laboratoire: true, missions: true, priorite: "qualite" };
export type Choix = Partial<Record<RoleAuto, Profil>>;
export type Donnees = { registre: EtatRegistre; observations: Observation[]; versions: VersionAtelier[] };
type Requete = Donnees & { plan: PlanOrchestre; reglages: Reglages; choix: Choix; exemple: boolean };
export type PropositionRole = ReturnType<typeof recommander>;

/** Un nouvel objectif exige de relire les passages avant de les partager. Ne pas copier
 * les preuves de l’ancien objectif ni augmenter implicitement une limite existante. */
export function recomposer(base: PlanOrchestre, objectif: string, reglages: Reglages) {
  const plafond = reglages.budget ?? (base.nom ? base.orchestre.budget : undefined);
  const parallele = reglages.parallele ?? (base.nom ? base.orchestre.parallele : 4);
  const resultat = planifier(base, objectif, { parallele, reprises: true });
  if ("erreur" in resultat || plafond === undefined) return resultat;
  const { plan, avertissements } = resultat;
  plan.orchestre.budget = Math.max(plan.roles.length, Math.min(plafond, plan.orchestre.budget));
  if (plafond < plan.roles.length) avertissements.push("Il faut au moins un essai par rôle. Le budget passe de " +
    plafond + " à " + plan.roles.length + " essais.");
  return resultat;
}

export function disponible(profil: Profil, role: RoleAuto, donnees: Donnees) {
  if (!donnees.registre.competences.includes(profil.competence)) return false;
  if (!profil.atelier) return true;
  const version = retrouver(donnees.versions, profil.atelier);
  return version?.role === role && version.competence === profil.competence;
}

/** L'ajout demandé depuis un verdict ne partage aucun document avec le nouveau rôle.
 * Le graphe existant reste intact jusqu’à la relecture dans l’orchestre. */
export function completer(plan: PlanOrchestre, role: RoleAuto) {
  if (plan.roles.includes(role)) return plan;
  const suivant = equipe(plan, role);
  suivant.declencheur = "manuel";
  suivant.orchestre.autonomie = "vague";
  suivant.orchestre.budget = Math.max(suivant.roles.length, plan.orchestre.budget);
  return suivant;
}

/** Préparer deux profils comparables. Aucun fournisseur, rapport ou passage de
 * la mémoire n’est transmis au formulaire. Le protocole reste à relire. */
export function duelPour(plan: PlanOrchestre, poste: PropositionRole): ComparaisonEquipe | undefined {
  const { role, retenu, reference, essais, attribution } = poste;
  if (!retenu) return;
  const identique = cle(retenu) === cle(reference);
  const second = attribution.classement.find(c =>
    c.competence !== retenu.competence && COMPETENCES[c.competence].role === role);
  let autre: Profil | undefined;
  if (identique && essais.length) autre = essais[0]!.alternative;
  else if (retenu.atelier || reference.atelier) {
    if (!identique && retenu.competence === reference.competence && (!retenu.atelier ||
        !reference.atelier || retenu.atelier.id === reference.atelier.id)) autre = reference;
    else if (retenu.atelier) autre = { competence: retenu.competence };
  } else if (!identique) autre = reference;
  if (!autre && second) autre = { competence: second.competence };
  if (!autre || cle(retenu) === cle(autre)) return;
  return { source_id: plan.source_id, objectif: plan.nom,
    profils: [{ role, ...profil(retenu) }, { role, ...profil(autre) }] };
}

function arbitrer(b: Bilan, bilans: Bilan[], a: Attribution, reference: Profil):
  "peu" | "incertain" | "divergence" | "version" | "objectif" | "preference" | "confirmation" | "concurrence" {
  if (!b.plage) return "peu";
  if (!b.preference && !b.confirmation) return "incertain";
  // L’orchestre choisit lui-même le fournisseur. Ne pas transférer une préférence
  // quand les décisions sur la même paire divergent selon le fournisseur.
  if (bilans.some(x => cle(x.alternative) === cle(b.alternative) && x.fournisseur !== b.fournisseur
      && (b.preference ? x.total.reference > x.total.alternative : x.total.alternative > x.total.reference))) return "divergence";
  if (b.confirmation) return "confirmation";
  if (b.alternative.atelier || reference.atelier) return "version";
  // Deux victoires face à la même référence ne départagent pas les alternatives.
  if (bilans.some(x => x.preference && !x.alternative.atelier && cle(x.alternative) !== cle(b.alternative)))
    return "concurrence";
  const autre = a.classement.find(c => c.competence === b.alternative.competence)!;
  // L’historique départage des compétences proches. Une exigence explicite reste prioritaire.
  if (a.choix.score - autre.score > 1.5 || a.choix.indices.length > autre.indices.length) return "objectif";
  return "preference";
}

function recommander(d: Requete, a: Attribution) {
  const { plan, choix, reglages } = d;
  const { role } = a;
  const affectation = plan.orchestre.memoire?.[role];
  const protege = !!Object.keys(plan.orchestre.memoire ?? {}).length;
  const reference = affectation ? profil(affectation) : { competence: a.choix.competence };
  const duels = d.exemple ? illustration(role, reference, reglages.priorite) :
    comparer(d.observations, role, reference, plan.nom, plan.orchestre.consignes?.[role] ?? "", reglages.priorite);
  const bilans = duels.filter(b => disponible(b.alternative, role, d)).map(bilan);
  const essais = bilans.map(b => ({ ...b, raison: arbitrer(b, bilans, a, reference) }))
    .sort((x, y) => Number(y.raison === "preference") - Number(x.raison === "preference")
      || (y.plage?.bas ?? 0) - (x.plage?.bas ?? 0) || y.votes.length - x.votes.length
      || cle(x.alternative).localeCompare(cle(y.alternative)));
  const duel = essais[0];
  const ajustement = duel?.raison === "preference" ? duel.alternative : undefined;
  const automatique = reglages.laboratoire && ajustement ? ajustement : reference;
  const initial = protege ? affectation ? reference : null : automatique;
  const manuel = choix[role] !== undefined;
  const retenu = choix[role] ?? initial;
  return { role, attribution: a, reference, essais, initial, protege, manuel, retenu,
    influence: !manuel && !protege && reglages.laboratoire && !!ajustement };
}

export function composer(d: Requete) {
  const { plan, reglages } = d;
  const postes = attribuer(plan, d.registre, {}, reglages.missions).map(a => recommander(d, a));
  if (postes.length !== plan.roles.length) throw new Error("Aucune compétence n’est disponible dans ce projet.");
  const memoire: Memoire = { ...plan.orchestre.memoire };
  for (const { role, retenu } of postes) {
    if (!retenu) continue;
    if (!disponible(retenu, role, d)) throw new Error("Une version ou une compétence est indisponible. Revois la sélection.");
    const conserve = memoire[role];
    if (!conserve || cle(conserve) !== cle(retenu))
      memoire[role] = { ...profil(retenu), preuves: conserve?.preuves ?? [] };
  }
  const budget = reglages.budget ?? plan.orchestre.budget;
  const parallele = reglages.parallele ?? plan.orchestre.parallele;
  const orchestre = { ...plan.orchestre, budget, parallele };
  if (Object.keys(memoire).length) orchestre.memoire = memoire;
  else delete orchestre.memoire;
  const calcul = calculer(plan.roles, orchestre);
  return { plan: { ...plan, orchestre }, calcul, postes };
}
