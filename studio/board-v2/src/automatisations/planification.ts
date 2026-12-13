import type { ConfigurationOrchestre, PlanAuto, RoleAuto } from "./types";
import { calculer } from "./ordonnancement";
import { EQUIPE, type PlanOrchestre } from "./strategie";

/** Interprétation locale du seul objectif saisi. Aucun texte de carte, outil ou fournisseur. */
type Profil = {
  action: RegExp;
  livrable: RegExp;
  critere: string;
};

const PROFILS: Record<RoleAuto, Profil> = {
  recherche: {
    action: /^(analys|etudi|recherch|recens|recueill|inventori|identifi|explor|compar|extra[iy]|collect|rassembl|document|chiffr|estim|calcul|quantifi|diagnostiqu|mesur|investigu|examin|releve|search|research|investigat|analyz|extract|assess|benchmark|find)/,
    livrable: /\b(etude|etat des lieux|analyse|donnees|faits|besoins|recherche|benchmark|concurren\w*|diagnostic|comparatif|comparaison|inventaire|marche|veille|chiffres|tendances|insights)\b/,
    critere: "Appuie chaque constat sur un extrait de la carte. Signale ce qu’il manque pour conclure.",
  },
  conception: {
    action: /^(con[cç][eo]|imagin|propos|ideati|ideer|modelis|esquiss|structur|planifi|class|prioris|prioritiz|defini|batir|elabor|organis|design|brainstorm|suggest|outline|sketch|prototyp)/,
    livrable: /\b(conception|approche\w*|strateg\w*|piste\w*|solution\w*|plan|options?|maquette\w*|architecture|prototypes?|roadmap|parcours|alternatives?|idees?|scenarios?)\b/,
    critere: "Présente les pistes compatibles avec les contraintes du projet. Justifie le choix recommandé.",
  },
  redaction: {
    action: /^(redig|ecri|reecri|reformul|resum|synthetis|tradui|present|formul|adapt|vulgaris|expliqu|simplifi|compil|condens|summari|writ|draft|rewrit|translat|synthesiz)/,
    livrable: /\b(redaction|synthese|compte rendu|textes?|rapports?|resumes?|communique|lettres?|courriels?|e?mails?|articles?|dossier|fiches?|notes?|newsletter|pitch|messages?|brochures?|presentation|contenus?|posts?|publications?|brief|page|copy|summary)\b/,
    critere: "Livre un texte directement réutilisable, adapté au public visé. Distingue les faits des hypothèses.",
  },
  qualite: {
    action: /^(verifi|valid|control|corrig|reli[rs]|relis|audit|evalu|test|inspect|detect|reper|rev[iou]|securis|critiqu|proofread|review|check|verify)/,
    livrable: /\b(qualite|relecture|risques?|erreurs?|coherence|contradictions?|fiabilite|conformite|audit|revision|validation|correction|tests?|risks?|quality)\b/,
    critere: "Relève les écarts vérifiables et leur gravité. Indique les corrections et les incertitudes restantes.",
  },
};
const LANCEMENT = /\b(lancement|lancer|campagne|mise sur le marche|commercialis\w+|launch)\b/;
const EXTERNE = /\b(publie\w*|envoi\w*|envoy\w*|deploi\w*|deploy\w*|execut\w*|install\w*|supprim\w*|programm\w*|reserv\w*|achete\w*|post[ez]\w*|contacte\w*|en ligne|sur (le web|internet)|publish|send)\b/;
const PARALLELE = /\b(en parallele|simultanement|en meme temps|conjointement|in parallel)\b/;
const SEQUENCE = /\b(un par un|l un apres l autre|successivement|a la suite|en serie|sequentiellement)\b/;
export const EXCLUSION = /\b(?:sans(?! oublier)|sauf|pas de|ni|ne (?:pas|\w+ pas)|n \w+ pas|exclure|eviter de|without|no)\b/;
const cle = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’'-]/g, " ").trim();
const uniques = <T,>(valeurs: T[]) => [...new Set(valeurs)];

export type Preferences = { parallele: number; reprises: boolean };
export const DEFAUT: Preferences = { parallele: 4, reprises: true };
export type Proposition = {
  plan: PlanOrchestre;
  motifs: Partial<Record<RoleAuto, string>>;
  avertissements: string[];
};

function reperer(texte: string, lancementComplet: boolean): RoleAuto[] {
  const mots = texte.split(/[^a-z]+/).filter(m => m.length > 2);
  // L'action précisée par la personne prime sur l'objet. « Relire un rapport » ne le réécrit pas.
  for (const mot of mots) {
    if (EXTERNE.test(mot)) return [];
    const role = EQUIPE.find(r => PROFILS[r].action.test(mot));
    if (role) return [role];
  }
  if (LANCEMENT.test(texte)) return lancementComplet ? EQUIPE : ["recherche", "conception"];
  const role = EQUIPE.find(r => PROFILS[r].livrable.test(texte));
  return role ? [role] : [];
}

function groupes(texte: string): string[] {
  // « Rédiger après avoir comparé » et « Comparer avant de rédiger » donnent le même ordre.
  return texte.split(/\b(?:puis|ensuite|enfin|avant de|et après|suivi(?:e)? de|then|before)\b|\bavant d[’']|[;\n]/iu)
    .flatMap(g => {
      const apres = /^\s*apr[eè]s\s+(?:avoir\s+|être\s+)?([^,]+),\s*(.+)$/iu.exec(g);
      if (apres) return [apres[1]!, apres[2]!];
      return g.split(/\s+(?:apr[eè]s (?:avoir |être )?|after )/iu).reverse();
    })
    .map(g => g.replace(/^[,.\s]+|[,.\s]+$/g, "")).filter(Boolean);
}

function sousGroupes(roles: RoleAuto[], texte: string): RoleAuto[][] {
  if (PARALLELE.test(texte)) return [roles];
  if (SEQUENCE.test(texte)) return roles.map(r => [r]);
  // Sans mot de liaison temporel, les études sont indépendantes, puis viennent le texte et sa revue.
  return [roles.filter(r => r === "recherche" || r === "conception"),
    roles.filter(r => r === "redaction"), roles.filter(r => r === "qualite")].filter(g => g.length);
}

export function planifier(base: PlanAuto, demande: string, options: Preferences = DEFAUT): Proposition | { erreur: string } {
  if (demande.length > 640) return { erreur: "Raccourcis la demande à 160 caractères." };
  const nom = demande.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (!nom || Array.from(nom).length > 160 || /\p{C}/u.test(nom))
    return { erreur: "Précise ton objectif en 160 caractères imprimables maximum." };
  const motifs: Proposition["motifs"] = {};
  const interdits = new Set<RoleAuto>();
  const actions = new Map<RoleAuto, Set<string>>();
  const exclusions: { role: RoleAuto; action?: string }[] = [];
  const avertissements: string[] = [];
  const etapes = groupes(demande.normalize("NFC"));
  const intentions = etapes.map(g => {
    const roles: RoleAuto[] = [];
    // Ne jamais déduire une permission de lancement à partir d'une instruction rédigée en langage naturel.
    const parties = g.split(/\s+(?:et|mais|and|&)\s+|[,.:!?]+|\s+(?=(?:sans|ni|sauf|pas de|without)\s)/iu);
    for (const partie of parties) {
      const segment = partie.replace(/\s+/gu, " ").trim();
      const normalise = cle(segment);
      const negatif = EXCLUSION.test(normalise);
      const detectes = reperer(normalise, etapes.length === 1);
      const action = (r: RoleAuto) => normalise.split(/[^a-z]+/).map(m => PROFILS[r].action.exec(m)?.[0]).find(Boolean);
      if (negatif) {
        detectes.forEach(role => exclusions.push({ role, action: action(role) }));
        continue;
      }
      for (const r of detectes) {
        const verbe = action(r);
        if (verbe) actions.set(r, new Set([...(actions.get(r) ?? []), verbe]));
        roles.push(r);
        motifs[r] = motifs[r] ? motifs[r] + " et " + segment : segment;
      }
    }
    return { roles: uniques(roles), texte: cle(g) };
  });

  // « Analyser sans chiffrer » conserve l'analyse. Un rôle exclu explicitement ou
  // une action contradictoire restent écartés, y compris pour un lancement générique.
  for (const { role, action } of exclusions) {
    if (!action || !actions.has(role) || actions.get(role)!.has(action)) interdits.add(role);
  }
  const roles: RoleAuto[] = [];
  const dependances: ConfigurationOrchestre["dependances"] = {};
  const consignes: NonNullable<ConfigurationOrchestre["consignes"]> = {};
  let parents: RoleAuto[] = [];
  let largeur = 1;
  for (const groupe of intentions) {
    const disponibles = groupe.roles.filter(r => !interdits.has(r));
    if (disponibles.some(r => roles.includes(r))) {
      return { erreur: "Chaque rôle intervient une fois. Regroupe ses tâches ou précise un autre livrable pour la suite." };
    }
    for (const niveau of sousGroupes(disponibles, groupe.texte)) {
      if (!niveau.length) continue;
      for (const r of niveau) {
        roles.push(r);
        dependances[r] = [...parents];
        // Les séparateurs « et » peuvent rallonger une longue énumération. Conserver alors la demande exacte.
        const cible = Array.from(motifs[r]!).length > 160 ? nom : motifs[r];
        consignes[r] = "« " + cible + " » — " + PROFILS[r].critere;
      }
      largeur = Math.max(largeur, niveau.length);
      parents = niveau;
    }
  }
  if (!roles.length) return { erreur: "Quel livrable attends-tu ? Précise par exemple « comparer les offres » ou « relire le texte »." };
  const intention = cle(nom);
  const limite = SEQUENCE.test(intention) ? 1 : options.parallele;
  const reprises = options.reprises && !/\b(sans (?:reprise|nouvel essai)|un seul essai|aucune reprise)\b/.test(intention);
  const orchestre: ConfigurationOrchestre = {
    dependances, consignes, parallele: Math.min(largeur, limite),
    budget: roles.length + (reprises ? Math.floor(roles.length / 2) : 0), autonomie: "vague",
  };
  calculer(roles, orchestre);
  if (EXTERNE.test(intention)) avertissements.push("Le plan prépare des documents. Les actions externes restent à ta charge.");
  if (largeur > limite) avertissements.push("Le plafond choisi répartit les rôles indépendants sur plusieurs vagues.");
  if (base.declencheur !== "manuel" || base.orchestre?.autonomie === "parcours")
    avertissements.push("Ce brouillon repasse en lancement manuel avec accord par vague.");
  if (interdits.size) avertissements.push("Certains rôles ont été écartés selon ta demande. Vérifie l’équipe proposée.");
  return { plan: { ...base, nom, declencheur: "manuel", roles, orchestre }, motifs, avertissements };
}
