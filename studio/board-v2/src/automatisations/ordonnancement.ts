import COMPETENCES from "../../../../lib/jarvis/competences.json" with { type: "json" };
import type { CalculOrchestre, ConfigurationOrchestre, DemandeMemoire, Memoire, MemoireRole, ReferenceAtelier, RoleAuto } from "./types";

const ROLES = new Set<RoleAuto>(["recherche", "conception", "redaction", "qualite"]);
const REQUIS = ["dependances", "parallele", "budget", "autonomie"];

/** Accepter les champs de données JSON uniquement, sans héritage personnalisé ni accesseur. */
export function champsValides(objet: unknown, admis: readonly string[]): boolean {
  if (!objet || typeof objet !== "object" || Array.isArray(objet)) return false;
  const prototype = Object.getPrototypeOf(objet);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Reflect.ownKeys(objet).every(cle => {
    if (typeof cle !== "string" || !admis.includes(cle)) return false;
    const champ = Object.getOwnPropertyDescriptor(objet, cle);
    return !!champ?.enumerable && "value" in champ;
  });
}

/** Même décompte Unicode et mêmes caractères imprimables que str.isprintable() côté serveur. */
export function consigneValide(texte: unknown): boolean {
  return typeof texte === "string" && texte.length > 0 && texte === texte.trim() &&
    Array.from(texte).length <= 360 && !/(?! )[\p{C}\p{Z}]/u.test(texte);
}

export const VERSIONS_MAX = 20;

export function referenceAtelierValide(ref: unknown): ref is ReferenceAtelier {
  if (!champsValides(ref, ["id", "version"])) return false;
  const { id, version } = ref as ReferenceAtelier;
  return typeof id === "string" && /^CP-[0-9a-f]{12}$/.test(id) &&
    Number.isInteger(version) && version >= 1 && version <= VERSIONS_MAX;
}

/** Les extraits et leur intitulé sont toujours résolus côté source, jamais envoyés par le formulaire. */
export function verifierMemoire(roles: RoleAuto[], memoire: Memoire) {
  if (!champsValides(memoire, roles)) throw new Error("La mémoire ne concerne que les rôles sélectionnés.");
  for (const choix of Object.values(memoire)) {
    if (!champsValides(choix, ["competence", "preuves", "atelier"]) || typeof choix.competence !== "string" ||
      !Object.hasOwn(COMPETENCES, choix.competence)) throw new Error("Compétence documentaire inconnue.");
    if (Object.hasOwn(choix, "atelier") && !referenceAtelierValide(choix.atelier))
      throw new Error("Référence de l’atelier invalide.");
    if (!Array.isArray(choix.preuves) || choix.preuves.length > 3)
      throw new Error("Choisissez au maximum trois passages par rôle.");
    const ids = new Set<string>();
    for (const preuve of choix.preuves) {
      if (!champsValides(preuve, ["id", "empreinte"]) || typeof preuve.id !== "string" ||
        !/^(BO|FR)-([0-9a-f]{12}|demo[A-Za-z0-9_-]{1,120})$/.test(preuve.id) ||
        typeof preuve.empreinte !== "string" || !/^[0-9a-f]{64}$/.test(preuve.empreinte))
        throw new Error("Identifiant ou empreinte du passage invalide.");
      if (ids.has(preuve.id)) throw new Error("Un même passage ne peut être joint deux fois au même rôle.");
      ids.add(preuve.id);
    }
  }
}

export function verifierDemandeMemoire(d: DemandeMemoire) {
  const texte = (s: string, max: number) => typeof s === "string" && Array.from(s).length <= max && !/(?! )[\p{C}\p{Z}]/u.test(s);
  if (!champsValides(d, ["source_id", "role", "competence", "preuves", "atelier", "nom", "consigne", "recherche"]) ||
    typeof d.source_id !== "string" || !ROLES.has(d.role) || !texte(d.nom, 160) ||
    !texte(d.consigne, 360) || !texte(d.recherche, 120)) throw new Error("Recherche documentaire invalide.");
  const choix: MemoireRole = { competence: d.competence, preuves: d.preuves };
  if (Object.hasOwn(d, "atelier")) choix.atelier = d.atelier;
  verifierMemoire([d.role], { [d.role]: choix });
}

function verifier(roles: RoleAuto[], config: ConfigurationOrchestre) {
  if (!Array.isArray(roles) || roles.length < 1 || roles.length > 4 ||
    new Set(roles).size !== roles.length || [...roles].some(r => !ROLES.has(r)))
    throw new Error("Sélectionnez un à quatre rôles distincts.");
  if (!champsValides(config, [...REQUIS, "consignes", "memoire"]) || !REQUIS.every(c => Object.hasOwn(config, c)))
    throw new Error("Configuration de l’orchestre invalide.");
  if (Object.hasOwn(config, "memoire")) verifierMemoire(roles, config.memoire!);
  if (Object.hasOwn(config, "consignes")) {
    if (!champsValides(config.consignes, roles))
      throw new Error("Seuls les rôles sélectionnés peuvent recevoir une consigne.");
    if (!Object.values(config.consignes!).every(consigneValide))
      throw new Error("Une consigne doit comporter de 1 à 360 caractères imprimables sur une ligne, sans espace au début ni à la fin.");
  }
  const { parallele, budget, autonomie, dependances } = config;
  if (!Number.isInteger(parallele) || parallele < 1 || parallele > 4)
    throw new Error("Le nombre de rôles en parallèle doit être compris entre 1 et 4.");
  if (!Number.isInteger(budget) || budget < roles.length || budget > 3 * roles.length)
    throw new Error("Le budget doit prévoir entre " + roles.length + " et " + (3 * roles.length) + " essais.");
  if (autonomie !== "vague" && autonomie !== "parcours") throw new Error("Mode de validation inconnu.");
  if (!champsValides(dependances, roles) || roles.some(r => !Object.hasOwn(dependances, r)))
    throw new Error("Renseignez les dépendances de chaque rôle sélectionné.");
  for (const role of roles) {
    const precedents = dependances[role];
    if (!Array.isArray(precedents) || new Set(precedents).size !== precedents.length ||
      [...precedents].some(r => !roles.includes(r)))
      throw new Error("Chaque dépendance doit désigner un rôle sélectionné, une seule fois.");
    if (precedents.includes(role)) throw new Error("Un rôle ne peut pas dépendre de lui-même.");
  }
}

/** Même ordre que jarvis.orchestre. L’ordre de sélection départage les chemins de même longueur. */
export function calculer(roles: RoleAuto[], config: ConfigurationOrchestre): CalculOrchestre {
  verifier(roles, config);
  const { dependances, parallele, budget } = config;
  const longueurs = new Map<RoleAuto, number>();
  const chemin = new Set<RoleAuto>();
  function longueur(role: RoleAuto): number {
    const connue = longueurs.get(role);
    if (connue !== undefined) return connue;
    if (chemin.has(role)) throw new Error("Les dépendances forment un cycle. Retirez une dépendance pour poursuivre.");
    chemin.add(role);
    const enfants = roles.filter(r => dependances[r]!.includes(role));
    const taille = 1 + Math.max(0, ...enfants.map(longueur));
    chemin.delete(role);
    longueurs.set(role, taille);
    return taille;
  }
  roles.forEach(longueur);
  const ordre = [...roles].sort((a, b) => longueurs.get(b)! - longueurs.get(a)!);
  const critique: RoleAuto[] = [];
  let courant: RoleAuto | undefined = ordre[0];
  while (courant) {
    const parent: RoleAuto = courant;
    critique.push(parent);
    courant = ordre.find(r => dependances[r]!.includes(parent));
  }

  const vagues: RoleAuto[][] = [];
  const acheves = new Set<RoleAuto>();
  while (acheves.size < ordre.length) {
    const prets = ordre.filter(r => !acheves.has(r) && dependances[r]!.every(p => acheves.has(p)));
    const vague = prets.slice(0, parallele);
    vagues.push(vague);
    for (const role of vague) acheves.add(role);
  }
  // Un tour complet par rôle, puis le reliquat aux rôles les plus prioritaires.
  const essais: CalculOrchestre["essais"] = {};
  ordre.forEach((r, i) => { essais[r] = Math.floor(budget / ordre.length) + Number(i < budget % ordre.length); });
  return { vagues, critique, essais };
}
