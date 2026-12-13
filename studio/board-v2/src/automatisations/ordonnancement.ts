import type { CalculOrchestre, ConfigurationOrchestre, RoleAuto } from "./types";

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
export function consigneValide(texte: unknown): texte is string {
  return typeof texte === "string" && texte.length > 0 && texte === texte.trim() &&
    Array.from(texte).length <= 360 && !/(?! )[\p{C}\p{Z}]/u.test(texte);
}

function verifier(roles: RoleAuto[], config: ConfigurationOrchestre) {
  if (!Array.isArray(roles) || roles.length < 1 || roles.length > 4 ||
    new Set(roles).size !== roles.length || [...roles].some(r => !ROLES.has(r)))
    throw new Error("Sélectionnez un à quatre rôles distincts.");
  if (!champsValides(config, [...REQUIS, "consignes"]) || !REQUIS.every(c => Object.hasOwn(config, c)))
    throw new Error("Configuration de l’orchestre invalide.");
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
