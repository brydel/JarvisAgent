import { verifierTexte } from "../automatisations/atelier-moteur";
import type { FicheAtelier, PassageMemoire } from "../automatisations/types";
import { lire, phrases, type Lecture } from "./langue";
import { changementDeSens, valeurDeplacee } from "./attribution";

export const CONSTATS = {
  concordance: "Concordance", valeur: "Valeur à vérifier", sens: "Sens à vérifier",
  identite: "Nom à vérifier", reference: "Citation à vérifier", manquante: "Citation manquante",
  divergence: "Sources divergentes", reserve: "Réserve à conserver", absent: "Appui insuffisant",
  contradiction: "Réponse contradictoire", nuance: "Portée à vérifier",
};
export type Nature = keyof typeof CONSTATS;
type Passage = { id: string; titre: string; lecture: Lecture };
type Extrait = { id: string; titre: string; texte: string };
export type Constat = { affirmation: string; nature: Nature; raison: string; preuve?: Extrait; autre?: Extrait };
export type Diagnostic = ReturnType<typeof analyser>;
/** Les incohérences concrètes précèdent les simples rapprochements de vocabulaire. */
export function priorite(nature: Nature) {
  if (nature === "contradiction" || nature === "divergence") return 0;
  if (nature === "absent" || nature === "manquante") return 2;
  return 1;
}
export const MAX_PHRASES = 120;
const MAX_SOURCES = 320;
const MAX_TAILLE = 700;
const val = (l: Lecture) => l.valeurs.map(v => v.cle);
const memeValeur = (a: Lecture, b: Lecture) => a.valeurs.every(v => b.chiffres.has(v.cle));
const nuancesDifferentes = (a: Lecture, b: Lecture) => a.nuances.size !== b.nuances.size ||
  [...a.nuances].some(n => !b.nuances.has(n));
// « En juin » distingue des périodes. Dans une date complète le mois est déjà normalisé,
// y compris quand la date est écrite au format ISO dans un seul des deux textes.
function memePeriode(a: Lecture, b: Lecture) {
  return !a.mois.size || a.valeurs.some(v => v.cle.startsWith("date:")) ||
    [...a.mois].every(m => b.mois.has(m));
}
function communs<T>(a: Set<T>, b: Set<T>) {
  let nombre = 0;
  for (const t of a) if (b.has(t)) nombre++;
  return nombre;
}

function decouper(s: string, max: number) {
  const lignes = phrases(s);
  const lectures = lignes.slice(0, max).map(l => lire(l.slice(0, MAX_TAILLE)));
  return { lectures, limite: lignes.length > max || lignes.some(t => t.length > MAX_TAILLE) };
}

export function indexer(source: string, memoire: Pick<PassageMemoire, "id" | "titre" | "extrait">[]) {
  const passages: Passage[] = [];
  const index = new Map<string, Set<Passage>>();
  let limite = false, lus = 0;
  for (const piece of [{ id: "", titre: "Carte source", extrait: source }, ...memoire]) {
    const lot = decouper(piece.extrait, MAX_SOURCES - lus);
    lus += lot.lectures.length;
    limite ||= lot.limite;
    const deja = new Set<string>();
    for (const lecture of lot.lectures) {
      // Une répétition dans une même pièce ne renforce pas la preuve. Conserver les autres provenances.
      if (deja.has(lecture.cle)) continue;
      deja.add(lecture.cle);
      const passage = { id: piece.id, titre: piece.titre, lecture };
      passages.push(passage);
      for (const mot of [...lecture.mots, ...val(lecture)]) {
        if (!index.has(mot)) index.set(mot, new Set());
        index.get(mot)!.add(passage);
      }
    }
  }
  return { passages, index, limite, references: new Set(memoire.map(p => p.id)) };
}
type Corpus = ReturnType<typeof indexer>;

function extrait(p: Passage): Extrait {
  return { id: p.id, titre: p.titre, texte: p.lecture.texte };
}

/** Le sujet passe avant les nombres. Un montant présent dans le budget d’un autre poste ne suffit pas. */
function voisins(l: Lecture, corpus: Corpus) {
  const candidats = new Set<Passage>();
  for (const mot of [...l.mots, ...val(l)]) {
    for (const p of corpus.index.get(mot) ?? []) candidats.add(p);
  }
  const termes = [...l.mots].map(m => ({ m, poids: 1 / Math.sqrt(corpus.index.get(m)?.size ?? 1) }));
  const total = termes.reduce((s, t) => s + t.poids, 0);
  type Voisin = { p: Passage; proche: boolean; note: number; sujet: number };
  let premier: Voisin | undefined;
  const liste: Voisin[] = [];
  for (const p of candidats) {
    const b = p.lecture;
    let commun = 0, somme = 0, valeurs = 0;
    for (const t of termes) if (b.mots.has(t.m)) { commun++; somme += t.poids; }
    const sujet = total ? somme / total : 0;
    const proche = commun >= 1 && commun / l.mots.size >= .6;
    for (const v of l.valeurs) if (b.chiffres.has(v.cle)) valeurs++;
    const taux = l.valeurs.length ? valeurs / l.valeurs.length : 0;
    const note = sujet * 4 + commun / Math.max(1, b.mots.size) * .45 + taux * .3 - (memePeriode(l, b) ? 0 : 1)
      + (l.references.includes(p.id) ? .12 : 0) + (l.cle === b.cle ? .1 : 0);
    const candidat = { p, proche, note, sujet };
    if (!premier || note > premier.note) premier = candidat;
    if (proche) liste.push(candidat);
  }
  return { premier, liste };
}

function comparer(lecture: Lecture, corpus: Corpus): Constat {
  const { premier, liste } = voisins(lecture, corpus);
  const p = premier?.p;
  const b = p?.lecture;
  function signal(nature: Nature, raison: string, autre?: Passage): Constat {
    return { affirmation: lecture.texte, nature, raison, preuve: p && extrait(p), autre: autre && extrait(autre) };
  }
  const faux = lecture.references.find(r => !corpus.references.has(r));
  if (faux) return signal("reference", "La référence [" + faux + "] ne figure pas dans les extraits retenus.");
  if (!p || !b || !premier || !communs(lecture.mots, b.mots))
    return signal("absent", "Aucun passage ne permet de rattacher cette phrase à son sujet.");
  if (!memePeriode(lecture, b)) return signal("nuance", "Le mois indiqué ne figure pas dans le passage proche.");
  const manquante = lecture.valeurs.find(v => !b.chiffres.has(v.cle));
  if (manquante) {
    const valeur = b.valeurs.find(v => !lecture.chiffres.has(v.cle));
    return signal("valeur", valeur ? "La réponse indique « " + manquante.texte + " ». Le passage proche indique « " + valeur.texte + " »."
      : "« " + manquante.texte + " » ne figure pas avec cette unité dans le passage proche.");
  }
  if (lecture.valeurs.length > 1 && lecture.valeurs.length === b.valeurs.length &&
      val(lecture).some((k, i) => k !== b.valeurs[i]!.cle))
    return signal("valeur", "Les mêmes valeurs apparaissent dans un ordre différent. Vérifie leur attribution.");
  const autreSujet = valeurDeplacee(lecture, b);
  if (autreSujet) return signal("valeur", "« " + autreSujet + " » semble rattaché à un autre sujet dans ce passage. Vérifie son attribution.");
  if (nuancesDifferentes(lecture, b) && lecture.valeurs.length)
    return signal("nuance", "Le seuil, la période, l’intervalle ou le sens d’évolution diffère du passage proche.");
  const sens = changementDeSens(lecture, b);
  if (sens) return signal("sens", sens);
  if (lecture.question) return signal("absent", "Une question ne suffit pas à établir un fait.");
  if (b.incertain && !lecture.incertain) return signal("reserve", "La source exprime une réserve absente de la réponse.");
  const nom = [...lecture.noms].find(m => !b.mots.has(m));
  if (nom) return signal("identite", "Un nom de la réponse ne figure pas dans le passage proche.");
  if (lecture.noms.size >= 2 && lecture.noms.size === b.noms.size &&
    communs(lecture.noms, b.noms) === b.noms.size && [...lecture.noms].join(" ") !== [...b.noms].join(" "))
    return signal("identite", "Les mêmes noms apparaissent dans un autre ordre. Vérifie qui fait quoi.");
  if (!lecture.valeurs.length && (lecture.mots.size === 1 || lecture.mots.size <= 2 && b.valeurs.length > 0))
    return signal("absent", "Le sujet est mentionné, sans assez de détails pour confirmer le fait.");
  if (!premier.proche || premier.sujet < .5)
    return signal("absent", "Le vocabulaire en commun ne suffit pas à établir un rapprochement fiable.");
  const seconde = liste.find(c => {
    const autre = c.p.lecture;
    if (c.p === p || c.sujet < premier.sujet - .08 || !memePeriode(lecture, autre)) return false;
    return autre.negatif !== b.negatif || autre.obligation !== b.obligation ||
      (lecture.valeurs.length && autre.valeurs.length &&
        (!memeValeur(lecture, autre) || nuancesDifferentes(lecture, autre) || valeurDeplacee(lecture, autre)));
  });
  if (seconde) return signal("divergence", "Deux passages proches donnent des indications différentes.", seconde.p);
  for (const ref of lecture.references) {
    if (!liste.some(c => c.p.id === ref && memeValeur(lecture, c.p.lecture) && memePeriode(lecture, c.p.lecture) &&
        !changementDeSens(lecture, c.p.lecture) && !valeurDeplacee(lecture, c.p.lecture) &&
        !(c.p.lecture.incertain && !lecture.incertain) &&
        (!lecture.valeurs.length || !nuancesDifferentes(lecture, c.p.lecture)) && c.sujet >= premier.sujet - .08))
      return signal("reference", "La référence [" + ref + "] ne contient pas cet élément dans un passage comparable.");
  }
  if (p.id && !lecture.references.length)
    return signal("manquante", "Le passage provient de la mémoire. La citation [" + p.id + "] manque.");
  return signal("concordance", "Le vocabulaire, les valeurs et le sens détectés concordent avec ce passage.");
}

/** Une phrase correcte ne doit pas compenser sa contradiction ailleurs dans le même rapport. */
function recouper(lectures: Lecture[], constats: Constat[]) {
  const groupes = new Map<string, number[]>();
  for (const [i, l] of lectures.entries()) {
    const theme = [...l.mots].sort().join(" ");
    if (!theme) continue;
    if (!groupes.has(theme)) groupes.set(theme, []);
    groupes.get(theme)!.push(i);
  }
  for (const indices of groupes.values()) {
    if (indices.length < 2) continue;
    for (const i of indices) {
      const l = lectures[i]!, c = constats[i]!;
      if (c.nature !== "concordance") continue;
      const j = indices.find(k => {
        if (i === k) return false;
        const autre = lectures[k]!;
        if (!memePeriode(l, autre) || !memePeriode(autre, l)) return false;
        return l.negatif !== autre.negatif || (l.valeurs.length && autre.valeurs.length &&
          (!memeValeur(l, autre) || !memeValeur(autre, l) || nuancesDifferentes(l, autre)));
      });
      if (j !== undefined) {
        c.nature = "contradiction";
        c.raison = "Une autre phrase de la réponse donne une indication différente pour le même sujet.";
        c.autre = { id: "", titre: "Même réponse", texte: lectures[j]!.texte };
      }
    }
  }
}

function couvre(critere: Lecture, phrase: Lecture) {
  if (!critere.mots.size) return !!critere.valeurs.length && memeValeur(critere, phrase);
  return communs(critere.mots, phrase.mots) / critere.mots.size >= .6;
}

export function analyser(corpus: Corpus, texte: string, attendus: string[], version?: FicheAtelier) {
  const lot = decouper(texte, MAX_PHRASES);
  const lectures = [...new Map(lot.lectures.filter(l => l.mots.size || l.valeurs.length || l.references.length)
    .map(l => [l.cle, l])).values()];
  const constats = lectures.map(l => comparer(l, corpus));
  recouper(lectures, constats);
  const criteres = attendus.map(critere => {
    const cle = lire(critere);
    const indices = lectures.flatMap((l, i) => couvre(cle, l) ? [i] : []);
    const etaye = indices.find(i => constats[i]!.nature === "concordance" && memeValeur(cle, lectures[i]!) &&
      memePeriode(cle, lectures[i]!) && !valeurDeplacee(cle, lectures[i]!) &&
      (!cle.negatif || lectures[i]!.negatif) && (!cle.nuances.size || !nuancesDifferentes(cle, lectures[i]!)) &&
      [...cle.noms].every(n => lectures[i]!.mots.has(n)));
    return { critere, traite: indices.length > 0, etaye: etaye !== undefined, indice: etaye ?? indices[0] };
  });
  const alertes = constats.filter(c => c.nature !== "concordance");
  return {
    constats, criteres, alertes, limite: lot.limite || corpus.limite,
    traites: criteres.filter(c => c.traite).length, etayes: criteres.filter(c => c.etaye).length,
    concordants: constats.length - alertes.length,
    contraintes: version ? verifierTexte(version, texte) : null,
  };
}
