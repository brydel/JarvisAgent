import { equipe, type PlanOrchestre } from "./strategie";
import type { FicheAtelier, ReferenceAtelier, RoleAuto, VersionAtelier } from "./types";

export const EXEMPLE: FicheAtelier = {
  nom: "Synthèse de lancement", role: "redaction", competence: "synthetiser",
  consigne: "Résume les décisions en un paragraphe pour l’équipe. Termine par la prochaine étape et son responsable.",
  mots: "lancement, décision, équipe", maximum: 60, requis: "décision, responsable", interdits: "peut-être",
};
export const TEMOIN = "Décision de l’équipe — ouvrir la présentation aux premiers clients jeudi. Lina, responsable du lancement, prépare les invitations pour mardi.";

export function ficheDe({ nom, role, competence, consigne, mots, maximum, requis, interdits }: FicheAtelier): FicheAtelier {
  return { nom, role, competence, consigne, mots, maximum, requis, interdits };
}

export function reference({ id, version }: ReferenceAtelier): ReferenceAtelier {
  return { id, version };
}

export function retrouver(versions: VersionAtelier[], ref?: ReferenceAtelier) {
  return ref && versions.find(v => v.id === ref.id && v.version === ref.version);
}

export function courantes(versions: VersionAtelier[]) {
  const fiches = new Map<string, VersionAtelier>();
  for (const v of versions) if ((fiches.get(v.id)?.version ?? 0) < v.version) fiches.set(v.id, v);
  return [...fiches.values()];
}

const cle = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/gu, " ").trim();
const liste = (s: string) => s.split(",").map(t => t.trim()).filter(Boolean);
const termes = (s: string) => cle(s).match(/[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu) ?? [];

function contient(texte: string, terme: string) {
  const t = cle(terme);
  if (!t) return false;
  // Recherche littérale. Les caractères des termes ne sont jamais interprétés comme une expression régulière.
  for (let i = texte.indexOf(t); i >= 0; i = texte.indexOf(t, i + 1)) {
    const fin = i + t.length;
    if (!/[\p{L}\p{N}]$/u.test(texte.slice(Math.max(i - 2, 0), i)) &&
        !/^[\p{L}\p{N}]/u.test(texte.slice(fin, fin + 2))) return true;
  }
  return false;
}

export function verifierTexte(fiche: FicheAtelier, texte: string) {
  const extrait = cle(texte);
  const nombre = termes(extrait).length;
  const manquants = liste(fiche.requis).filter(t => !contient(extrait, t));
  const presents = liste(fiche.interdits).filter(t => contient(extrait, t));
  const tropLong = fiche.maximum > 0 && nombre > fiche.maximum;
  return { nombre, manquants, presents, tropLong, valide: !!nombre && !tropLong && !manquants.length && !presents.length };
}

// Les mots du projet déterminent l'ordre des fiches proposées. Seul un choix explicite en active une.
export function suggestions(versions: VersionAtelier[], plan: PlanOrchestre, role: RoleAuto) {
  const critere = plan.orchestre.consignes?.[role] ?? "";
  const mots = (s: string) => cle(s).match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const contexte = new Set(mots(plan.nom + " " + (/^« (.+) » — /.exec(critere)?.[1] ?? critere)));
  const actives = courantes(versions).filter(v => v.role === role);
  const retenue = retrouver(versions, plan.orchestre.memoire?.[role]?.atelier);
  if (retenue && !actives.includes(retenue)) actives.push(retenue);
  return actives.map(v => {
    const indices = [...new Set(mots(v.mots))].filter(t => contexte.has(t));
    return { v, indices };
  }).sort((a, b) => b.indices.length - a.indices.length || b.v.cree - a.v.cree);
}

export function appliquerVersion(plan: PlanOrchestre, v: VersionAtelier) {
  const cible = plan.roles.includes(v.role) ? plan : equipe(plan, v.role);
  const config = cible.orchestre;
  const memoire = { ...config.memoire, [v.role]: {
    atelier: reference(v), competence: v.competence, preuves: config.memoire?.[v.role]?.preuves ?? [],
  } };
  return { ...cible, orchestre: { ...config, memoire } };
}
