import { COMPETENCES, PAR_ROLE, SPECIALITES } from "./competences";
import { EXCLUSION } from "./planification";
import type { PlanOrchestre } from "./strategie";
import type { Competence, EtatRegistre, Memoire, MesureCompetence, RoleAuto } from "./types";

export const SEUIL = 3;
export type Choix = Partial<Record<RoleAuto, Competence | null>>;
type Candidat = {
  competence: Competence; indices: string[]; mesure?: MesureCompetence; ajustement: number; score: number;
};
export interface Attribution {
  role: RoleAuto; classement: Candidat[]; choix: Candidat; active: boolean; imposee: boolean;
}

function normaliser(texte: string) {
  return texte.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’'-]/g, " ");
}
function racine(mot: string) {
  const cle = normaliser(mot).replace(/s$/, "");
  return cle.length > 5 ? cle.replace(/(?:er|ez|ee|e|ons|ent)$/, "") : cle;
}

const lexique = new Map(SPECIALITES.map(c => [c, new Set(COMPETENCES[c].indices.split(" ").map(racine))]));
const GENERIQUES = new Set(["vérifier", "analyser", "contrôler", "recherche"].map(racine));

function termes(texte: string) {
  const mots = new Map<string, string>();
  for (const partie of texte.split(/\s+(?:et|mais|puis|ensuite|and)\s+|[,.:;!?]+|\s+(?=(?:sans|ni|sauf|pas de|without)\s)/iu)) {
    if (EXCLUSION.test(normaliser(partie))) continue;
    for (const mot of partie.match(/\p{L}{3,}/gu) ?? []) {
      const cle = racine(mot);
      if (!mots.has(cle)) mots.set(cle, mot);
    }
  }
  return mots;
}

// Lissage vers une issue neutre. Même avec cent observations, l'historique ne vaut
// jamais un mot de la consigne. Aucune simulation ne participe au calcul.
function historique(m?: MesureCompetence) {
  if (!m || m.acceptes + m.echecs < SEUIL) return 0;
  return (m.acceptes - m.echecs - m.reprises / 4) / (m.acceptes + m.echecs + m.reprises / 4 + 4);
}

export function attribuer(plan: PlanOrchestre, registre: EtatRegistre, choix: Choix, apprendre: boolean): Attribution[] {
  const disponibles = SPECIALITES.filter(c => registre.competences.includes(c));
  if (!disponibles.length) return [];
  const objectif = termes(plan.nom);
  return plan.roles.map(role => {
    const consigne = plan.orchestre.consignes?.[role] ?? "";
    // Le critère générique ajouté par le planificateur ne décrit pas la demande.
    const extrait = /^« (.+) » — /.exec(consigne)?.[1] ?? consigne;
    const locaux = extrait ? termes(extrait) : plan.roles.length === 1 ? objectif : undefined;
    const mots = locaux ?? objectif;
    const classement = disponibles.map(competence => {
      const fiche = COMPETENCES[competence];
      const correspondances = [...mots].filter(([cle]) => lexique.get(competence)!.has(cle));
      const indices = correspondances.map(([, mot]) => mot);
      const mesure = registre.mesures.find(m => m.role === role && m.competence === competence);
      const ajustement = apprendre ? historique(mesure) : 0;
      const affinite = (fiche.role === role ? 3 : 0) + (PAR_ROLE[role] === competence ? .35 : 0);
      // L'action demandée au rôle prime. Un objectif partagé ne doit pas spécialiser toute l'équipe à l'identique.
      const precis = correspondances.filter(([cle]) => !GENERIQUES.has(cle)).length;
      const poids = precis + .3 * (indices.length - precis);
      const premier = indices.length && indices[0] === mots.values().next().value;
      const pertinence = locaux ? 4 * Math.min(3, poids) + (premier ? .5 : 0) : 1.3 * Math.min(2, poids);
      return { competence, indices, mesure, ajustement, score: affinite + pertinence + ajustement };
    }).sort((a, b) => b.score - a.score);
    const explicite = choix[role];
    const selection = classement.find(c => c.competence === explicite);
    return { role, classement, choix: selection ?? classement[0]!,
      active: explicite === undefined || !!selection, imposee: !!selection };
  });
}

// Un réglage existant, y compris l'absence d'une compétence sur les autres rôles,
// reste prioritaire tant que la personne ne demande pas une nouvelle équipe.
export function choixInitiaux(plan: PlanOrchestre): Choix {
  const { memoire } = plan.orchestre;
  return memoire && Object.keys(memoire).length ?
    Object.fromEntries(plan.roles.map(r => [r, memoire[r]?.competence ?? null])) : {};
}

export function specialiser(plan: PlanOrchestre, equipe: Attribution[]): PlanOrchestre {
  const memoire: Memoire = {};
  for (const { role, choix, active } of equipe) {
    if (active) memoire[role] = { competence: choix.competence, preuves: plan.orchestre.memoire?.[role]?.preuves ?? [] };
  }
  const orchestre = { ...plan.orchestre };
  if (Object.keys(memoire).length) orchestre.memoire = memoire;
  else delete orchestre.memoire;
  return { ...plan, orchestre };
}
