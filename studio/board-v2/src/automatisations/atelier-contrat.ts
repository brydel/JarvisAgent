import { COMPETENCES, PAR_ROLE } from "./competences";
import { champsValides, referenceAtelierValide, VERSIONS_MAX } from "./ordonnancement";
import type { EtatAtelier, FicheAtelier, PublicationAtelier, VersionAtelier } from "./types";

export const FICHES_MAX = 32;
const TEXTES = ["nom", "consigne", "mots", "requis", "interdits"] as const;
const CHAMPS = [...TEXTES, "role", "competence", "maximum"] as const;

/** Motifs publics du filtre de la mémoire. Le serveur vérifie aussi les secrets connus du projet. */
export function expurgerSecrets(texte: string) {
  return texte
    .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}|\b(?:sk|pk|rk|whsec)_(?:live|test)_[A-Za-z0-9]{8,}/g, "[expurgé]")
    .replace(/\b(?:github_pat_|gh[pousr]_)[\w-]{20,}|\bAKIA[0-9A-Z]{16}\b|\bxox[abprs]-[\w-]{10,}/g, "[expurgé]")
    .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}|\b\d{6,}:[\w-]{30,}/g, "[expurgé]")
    .replace(/(?<![A-Za-z0-9+/=])(?=[A-Za-z0-9+/=]*[A-Z])(?=[A-Za-z0-9+/=]*[a-z])(?=[A-Za-z0-9+/=]*\d)[A-Za-z0-9+/=]{32,}/g, "[expurgé]")
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, "$1[expurgé]@");
}

export function normaliserFiche(fiche: FicheAtelier): FicheAtelier {
  const copie = { ...fiche };
  for (const cle of TEXTES) copie[cle] = fiche[cle].normalize("NFC").trim();
  return copie;
}

export function erreurFiche(fiche: FicheAtelier): string {
  if (!champsValides(fiche, CHAMPS) || !CHAMPS.every(c => Object.hasOwn(fiche, c)))
    return "La fiche doit contenir uniquement les champs prévus.";
  if (typeof fiche.role !== "string" || !Object.hasOwn(PAR_ROLE, fiche.role)) return "Choisissez un rôle.";
  if (typeof fiche.competence !== "string" || !Object.hasOwn(COMPETENCES, fiche.competence))
    return "Choisissez une compétence de base.";
  if (!Number.isInteger(fiche.maximum) || fiche.maximum < 0 || fiche.maximum > 1000)
    return "Le maximum de mots doit être un entier entre 0 et 1 000.";
  for (const cle of TEXTES) {
    const texte = fiche[cle];
    if (typeof texte !== "string" || /(?! )[<>\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u.test(texte))
      return "Utilisez du texte sur une ligne, sans chevrons ni caractères invisibles.";
  }
  const f = normaliserFiche(fiche);
  const longueur = (texte: string) => Array.from(texte).length;
  if (longueur(f.nom) < 3 || longueur(f.nom) > 56) return "Choisissez un nom de 3 à 56 caractères.";
  if (Object.values(COMPETENCES).some(c => c.nom.toLowerCase() === f.nom.toLowerCase()))
    return "Ce nom est réservé à une compétence de base.";
  if (longueur(f.consigne) < 8 || longueur(f.consigne) > 240) return "Écrivez une consigne de 8 à 240 caractères.";
  if (longueur(f.mots) > 100) return "Limitez les mots-clés à 100 caractères.";
  const vus = new Set<string>();
  for (const liste of [f.requis, f.interdits]) {
    if (!liste) continue;
    const termes = liste.split(",");
    if (longueur(liste) > 100 || termes.length > 6) return "Limitez chaque liste à 6 termes et 100 caractères.";
    for (const terme of termes) {
      const cle = terme.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
      if (!cle) return "Renseignez un terme entre chaque virgule.";
      if (vus.has(cle)) return "Chaque terme doit apparaître une seule fois dans les deux listes.";
      vus.add(cle);
    }
  }
  if (TEXTES.some(c => expurgerSecrets(f[c]) !== f[c])) return "Retirez les identifiants secrets avant de partager.";
  return "";
}

export function erreurPublication(demande: PublicationAtelier) {
  if (!champsValides(demande, ["fiche", "origine"]) ||
    (Object.hasOwn(demande, "origine") && !referenceAtelierValide(demande.origine)))
    return "Référence de publication invalide.";
  return erreurFiche(demande.fiche);
}

export function consigneAtelier(consigne: string, v: VersionAtelier) {
  return [
    consigne, "Atelier · " + v.nom + " v" + v.version + " — " + v.consigne,
    v.maximum && "Maximum " + v.maximum + " mots", v.requis && "À inclure · " + v.requis,
    v.interdits && "À éviter · " + v.interdits,
  ].filter(Boolean).join(" | ");
}

export function versionValide(donnee: unknown, demande?: PublicationAtelier): donnee is VersionAtelier {
  if (!champsValides(donnee, [...CHAMPS, "id", "version", "cree"])) return false;
  const { id, version, cree, ...fiche } = donnee as VersionAtelier;
  if (!referenceAtelierValide({ id, version }) || !Number.isFinite(cree) || cree < 0 || erreurFiche(fiche))
    return false;
  if (demande && (version !== (demande.origine?.version ?? 0) + 1 ||
    (demande.origine && id !== demande.origine.id))) return false;
  const attendue = normaliserFiche(demande?.fiche ?? fiche);
  return CHAMPS.every(c => fiche[c] === attendue[c]);
}

export function atelierValide(donnee: unknown): donnee is EtatAtelier {
  if (!champsValides(donnee, ["versions"])) return false;
  const { versions } = donnee as EtatAtelier;
  if (!Array.isArray(versions) || versions.length > FICHES_MAX * VERSIONS_MAX) return false;
  const noms = new Set<string>(), suivantes = new Map<string, number>();
  let precedente: VersionAtelier | undefined;
  for (const v of versions) {
    if (!versionValide(v)) return false;
    if (precedente && (v.cree > precedente.cree || (v.cree === precedente.cree && v.id < precedente.id))) return false;
    precedente = v;
    if (!suivantes.has(v.id)) {
      if (noms.has(v.nom.toLowerCase()) || noms.size >= FICHES_MAX) return false;
      noms.add(v.nom.toLowerCase());
    } else if (suivantes.get(v.id) !== v.version) return false;
    suivantes.set(v.id, v.version - 1);
  }
  return [...suivantes.values()].every(n => n === 0);
}
