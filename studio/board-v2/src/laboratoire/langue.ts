/** Lecture française, déterministe et locale. Les rapprochements restent des indices pour la relecture. */
const VIDE = new Set(("le la les un une des du et en ou que qui pour sur est sont ont aux au ce ces cette " +
  "par avec leur leurs ses nos votre vos son sa dans il elle ils elles nous vous peut etre se sera seront " +
  "bien aussi entre ainsi donc voici dont comme plus mais alors cela pas ni ne pour tout tous tres de a ce " +
  "fait faits note source sources selon document cles points resume projet the and of is are to for").split(" "));
const GROUPES = [
  "ouvrir ouvre ouvertes ouvert ouverte ouverture ouvrira ouverts ouvriront",
  "inscription inscriptions inscrire inscrit inscrite inscrites inscrits inscrivent",
  "limite limites limitee limitees plafonne plafond maximum capacite places",
  "budget enveloppe", "validation valide validee valident valider validera validees",
  "autorisation autorise autorisee autorisees autorises autoriser", "lancement lance lancer lancera",
  "debut debute commence commencera demarre debutera demarrage", "invitation invitations", "frais cout couts",
  "equipes equipe", "duree dure", "publication publier publie publiee", "confirme confirmee confirmees confirmation",
  "jour jours", "mois mensuel mensuels mensuelle", "annee annees an ans annuel annuelle",
  "utilisateur utilisateurs utilisatrices utilisatrice", "personne personnes", "livre livraison livrer livrera livree",
  "disponibles disponible disponibilite", "prevoit prevu prevue prevues",
  "approbation approuve approuver approuvee approuves approuvees",
  "revision revise reviser revisee revises revisees", "signe signer signent signature",
  "client clients cliente clientes", "salarie salaries salariee salariees",
  "heure heures", "minute minutes min", "seconde secondes", "milliseconde millisecondes ms",
  "semaine semaines hebdomadaire", "journee quotidien quotidienne quotidiennement",
  "kilometre kilometres km", "octet octets", "megaoctet megaoctets mo", "gigaoctet gigaoctets go",
  "gratuit gratuite gratuits gratuites gratuitement", "payant payante payants payantes",
  "interne internes", "externe externes", "public publics publique publiques", "prive prives privee privees",
  "activation active activee activer actives activees", "desactivation desactive desactivee desactiver desactives desactivees",
  "fermeture fermetures ferme fermee fermer fermees fermes", "facultatif facultative facultatives facultatifs",
  "obligatoire obligatoires", "hausse augmentent augmentation augmente", "baisse baissent diminution diminue",
];
const formes = new Map(GROUPES.flatMap(g => {
  const mots = g.split(" ");
  return mots.map(m => [m, mots[0]!] as const);
}));
const MOIS = "janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre".split(" ");
const codes = /\[(?:BO|FR)-[^\]\r\n]{1,128}\]/giu;
const normaliser = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/[’‘]/g, "'").replace(/\s+/gu, " ").trim();

export function phrases(texte: string) {
  return texte.replace(/\r/g, "\n").split(/\n+/).flatMap(ligne => {
    const t = ligne.trim().replace(/\s{2,}/gu, " ").replace(/^(?:#{1,6}\s+|[-*•]\s+|\d{1,3}[.)]\s+)/, "")
      .replace(/[*_]{2}/g, "").trim();
    if (!t || /^(?:résumé|points? clés?|livrable|conclusion|synthèse|sources?|références?)\s*:?$/iu.test(t)
      || /^\[FACTICE —/.test(t)) return [];
    return t.replace(/([.!?])\s+(\[(?:BO|FR)-[^\]\r\n]{1,128}\])/giu, " $2$1")
      .split(/(?<=[.!?;])\s+|\s+(?:mais|tandis que|alors que)\s+/i).filter(Boolean);
  });
}

type Valeur = { cle: string; texte: string };
const devise = (s: string) => {
  const cle = s.replace(/\s/g, "");
  if (/^(€|euros?|eur)$/.test(cle)) return "eur";
  if (/^(\$ca|ca\$|cad|dollars?canadiens?)$/.test(cle)) return "cad";
  if (/^(\$us|us\$|usd|dollars?americains?)$/.test(cle)) return "usd";
  if (/^(\$|dollars?)$/.test(cle)) return "$";
  if (/^(%|pourcent)$/.test(cle)) return "%";
  if (/^(h|heures?)$/.test(cle)) return "h";
  if (/^(min|minutes?)$/.test(cle)) return "min";
  if (/^(s|sec|secondes?)$/.test(cle)) return "s";
  if (/^(ms|millisecondes?)$/.test(cle)) return "ms";
  if (/^(ko|kilooctets?)$/.test(cle)) return "ko";
  if (/^(mo|megaoctets?)$/.test(cle)) return "mo";
  if (/^(go|gigaoctets?)$/.test(cle)) return "go";
  if (/^(to|teraoctets?)$/.test(cle)) return "to";
  if (/^(km|kilometres?)$/.test(cle)) return "km";
  return cle.replace(/s$/, "");
};

const NOMBRE = /(?<![\p{L}\d])([−+-]?)(ca\$|us\$|\$|€)?\s*(\d{1,3}(?: \d{3})+(?:[.,]\d+)?|\d{1,3}(?:,\d{3})+\.\d+|\d+(?:[.,]\d+)?)\s*(?:(millions?|milliards?|milliers?|[km](?=\s*[€$]))\s*(?:d'|de )?)?(\$ ?ca\b|ca\$|\$ ?us\b|us\$|\$|€|%|(?:euros?|eur|dollars?(?: canadiens?| americains?)?|cad|usd|pour cent|jours?|heures?|h|minutes?|min|ms|s|sec|(?:milli)?secondes?|semaines?|mois|ans?|kg|km|kilometres?|tonnes?|[kmgt]o|(?:kilo|mega|giga|tera)?octets?)\b)?/gu;

function valeurs(texte: string) {
  const liste: Valeur[] = [];
  function date(brut: string, j: string, m: number, a?: string) {
    liste.push({ cle: "date:" + Number(j) + "/" + m + (a ? "/" + a : ""), texte: brut });
    return " ";
  }
  const reste = normaliser(texte)
    .replace(/\b(?:v(?:ersion)? ?)(\d+(?:\.\d+){1,3})\b/g, (s, version) => {
      liste.push({ cle: "version:" + version, texte: s });
      return " ";
    })
    .replace(/\b([01]?\d|2[0-3])\s*(?:h|:)\s*([0-5]\d)\b/g, (s, h, m) => {
      liste.push({ cle: Number(h) + (m === "00" ? "|h" : "h" + m), texte: s });
      return " ";
    })
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (s, a, m, j) => date(s, j, Number(m), a))
    .replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (s, j, m, a) => date(s, j, Number(m), a))
    .replace(/\b(\d{1,2})(?:er)? (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: (\d{4}))?\b/g,
      (s, j, m, a) => date(s, j, MOIS.indexOf(m) + 1, a));
  for (const correspondance of reste.matchAll(NOMBRE)) {
    const [brut, signe, avant, valeur, echelle, apres] = correspondance;
    const unite = devise(apres || avant || "");
    const nombre = valeur!.replace(/ /g, "").replace(/,(?=\d{3}(?:,|\.)\d)/g, "").replace(",", ".");
    const multiplicateur = echelle?.startsWith("milliard") ? 9 : echelle?.startsWith("million") || echelle === "m" ? 6 : echelle ? 3 : 0;
    // Garder les chiffres sous forme de texte, y compris au-delà de la précision des flottants.
    const [entier, fraction = ""] = nombre.split(".");
    const chiffres = (entier! + fraction.padEnd(multiplicateur, "0")).slice(0, entier!.length + multiplicateur)
      .replace(/^0+(?=\d)/, "");
    const decimales = fraction.slice(multiplicateur).replace(/0+$/, "");
    const cle = (signe === "-" || signe === "−" ? "-" : "") + chiffres + (decimales ? "." + decimales : "") + "|" + unite;
    liste.push({ cle, texte: brut.trim().replace(/\b(cad|usd|eur|ca|us)\b/g, m => m.toUpperCase()) });
  }
  return liste;
}

// Une valeur identique peut désigner un minimum, un maximum ou une évolution contraire.
const NUANCES = [
  ["minimum", /\b(?:au moins|minimum|pas moins de|a minima|superieur\w* a|(?<!au |pas )plus de)\b/],
  ["maximum", /\b(?:au plus|maximum|plafond|pas plus de|inferieur\w* a|(?<!au |pas )moins de|limite\w* a)\b/],
  ["avant", /\b(?:avant|au plus tard|d'ici)\b/],
  ["apres", /\b(?:apres|au plus tot|a partir)\b/],
  ["hausse", /\b(?:hausse|augment\w*|progress\w*|croissance|accru\w*)\b/],
  ["baisse", /\b(?:baisse|diminu\w*|recul\w*|reduct\w*|chute\w*)\b/],
  ["intervalle", /\bentre \d[^.!?;]* et \d|\bde \d[^.!?;]* a \d/],
  ["par jour", /\b(?:par jour|chaque jour|quotidien\w*)\b/],
  ["par semaine", /\b(?:par semaine|chaque semaine|hebdomadaire\w*)\b/],
  ["par mois", /\b(?:par mois|chaque mois|mensuel\w*)\b/],
  ["par an", /\b(?:par an|chaque annee|annuel\w*)\b/],
] as const;

function termes(sansCodes: string) {
  const mots = new Set<string>();
  const noms = new Set<string>();
  for (const m of sansCodes.matchAll(/\p{L}[\p{L}\p{M}]*/gu)) {
    const mot = normaliser(m[0]);
    if (mot.length < 2 || VIDE.has(mot) || MOIS.includes(mot) ||
        /^(?:eur|euros?|dollars?|cad|usd|ca|us|canadiens?|americains?|millions?|milliards?|pourcent|cent)$/.test(mot)) continue;
    const forme = formes.get(mot) ?? mot;
    mots.add(forme);
    if (/^\p{Lu}/u.test(m[0]) && !formes.has(mot) && !/^(date|montant|tarif|prix|plafond|pilote|objectif|decision|total|site|client|echeance|planning|selon|contact)$/.test(mot))
      noms.add(forme);
  }
  return { mots, noms };
}

export type Lecture = ReturnType<typeof lire>;
export function lire(phrase: string) {
  const references = [...new Set((phrase.match(codes) ?? []).map(r => r.slice(1, -1)))];
  const sansCodes = phrase.replace(codes, "").replace(/https?:\/\/\S+/gi, " ");
  const brut = normaliser(sansCodes);
  const { mots, noms } = termes(sansCodes);
  const negatif = /\b(?:pas|aucun[e]?s?|jamais|sans|ni|non|interdit\w*|refus\w*|impossible\w*|annul\w*|desactiv\w*|suspendu\w*|rejete\w*)\b|\bn(?:e\b|')\s*\w+\s+plus\b/.test(brut);
  const question = brut.includes("?");
  const incertain = question || /\b(?:pourrait|devrait|probable\w*|possible\w*|hypothese|envisag\w*|estim\w*|provisoire\w*|environ|a confirmer|sous reserve|a valider|peut-etre|propos\w*)\b/.test(brut);
  const nombres = valeurs(sansCodes);
  const nuances = new Set(NUANCES.filter(([, test]) => test.test(brut)).map(([nom]) => nom));
  const mois = new Set<string>(), complements = new Set<string>();
  for (const terme of brut.split(/[^a-z]+/)) if (MOIS.includes(terme)) mois.add(terme);
  for (const [, nom] of brut.matchAll(/\d\s+([a-z]{2,})\b/g)) {
    const forme = formes.get(nom!) ?? nom!;
    if (mots.has(forme) && !/^(?:heure|minute|seconde|milliseconde|kilometre|gigaoctet|megaoctet|sec)$/.test(forme))
      complements.add(forme);
  }
  return { texte: phrase, mots, noms, valeurs: nombres, chiffres: new Set(nombres.map(n => n.cle)),
    negatif, incertain, question, nuances, references, mois, complements,
    nomsLies: /\b\p{Lu}\p{L}*\s+et\s+\p{Lu}/u.test(sansCodes),
    obligation: /\b(?:doit|doivent|obligatoire\w*|obligation|exig\w*|imperatif\w*|faut)\b/.test(brut),
    restriction: /\b(?:aucun\w*|pas|jamais|interdit\w*)\b.*\bsans\b/.test(brut),
    cle: brut.replace(/[.!;]$/, "") + "|" + references.join(",") };
}
