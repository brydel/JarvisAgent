import { lire, type Lecture } from "./langue";

/** Une même phrase peut mettre en regard deux villes, postes ou périodes.
 * Comparer aussi les indices propres à chaque proposition, indépendamment du nombre.
 * En cas d’égalité, ne pas déduire d’attribution du seul ordre des mots.
 */
function decouper(l: Lecture) {
  const morceaux = l.texte.split(/\s+(?:et|ou|puis|contre|tandis que|au lieu de)\s+|[,–—]\s+/iu);
  if (morceaux.length === 1) return [l];
  const groupes = morceaux.filter(s => /\d/.test(s)).map(lire).filter(m => m.valeurs.length);
  return groupes.length >= 2 ? groupes : [l];
}

function proximite(a: Lecture, b: Lecture) {
  let score = 0;
  const fin = [...a.mots].at(-1);
  for (const mot of a.mots) {
    if (!b.mots.has(mot)) continue;
    score += a.noms.has(mot) ? 4 : mot === fin ? 2 : 1;
  }
  for (const mois of a.mois) if (b.mois.has(mois)) score += 4;
  return score;
}

export function valeurDeplacee(affirmation: Lecture, preuve: Lecture) {
  if (!affirmation.valeurs.length || preuve.chiffres.size < 2 || affirmation.cle === preuve.cle) return;
  const morceaux = decouper(preuve);
  if (morceaux.length === 1) return;
  for (const phrase of decouper(affirmation)) {
    if (phrase.chiffres.size !== 1) continue;
    const valeur = phrase.valeurs[0]!;
    let meme = 0, autre = 0;
    for (const bloc of morceaux) {
      const score = proximite(phrase, bloc);
      if (bloc.chiffres.has(valeur.cle)) meme = Math.max(meme, score);
      else autre = Math.max(autre, score);
    }
    if (autre > meme) return valeur.texte;
  }
}

const contrastes = [
  ["gratuit", "payant"], ["interne", "externe"], ["public", "prive"],
  ["activation", "desactivation"], ["ouvrir", "fermeture"],
  ["hausse", "baisse"], ["minimum", "limite"], ["obligatoire", "facultatif"],
  ["revision", "approbation"], ["revision", "validation"],
] as const;

export function changementDeSens(a: Lecture, b: Lecture) {
  if (a.negatif !== b.negatif || a.restriction !== b.restriction)
    return "Une négation ou une interdiction apparaît d’un seul côté.";
  if (a.obligation !== b.obligation)
    return "Une obligation est exprimée d’un seul côté. Vérifie ce qui est exigé ou simplement possible.";
  for (const [x, y] of contrastes) {
    if (a.mots.has(x) && !b.mots.has(x) && b.mots.has(y) ||
        a.mots.has(y) && !b.mots.has(y) && b.mots.has(x))
      return "Les deux passages donnent des indications différentes sur le même sujet.";
  }
  if (a.noms.size >= 2 && a.noms.size === b.noms.size && a.nomsLies !== b.nomsLies)
    return "Vérifie si les personnes ont la même responsabilité dans les deux phrases.";
  if ([...a.complements].some(m => !b.mots.has(m)))
    return "Ce nombre qualifie un élément absent du passage. Vérifie ce qui est compté.";
}
