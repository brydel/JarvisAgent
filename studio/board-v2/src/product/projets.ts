import { dimensions } from "../nodes/formats";
import { ErreurApi, poster, type Source } from "../api";
import { listerSourcesDemo, sourceProjetDemo } from "../fichiers/global-demo";
import type { EspaceBoard } from "../types";

export function normaliserNomProjet(nom: string): string {
  return nom.trim().normalize("NFC");
}

function cleProjet(nom: string): string {
  // Comme casefold côté serveur, rapprocher ß et SS, mais distinguer le i sans point du i.
  return normaliserNomProjet(nom).toLowerCase().replace(/[^ı]+/gu, (s) => s.toUpperCase());
}

export function trouverProjet(projets: readonly EspaceBoard[], nom: string): EspaceBoard | undefined {
  const cle = cleProjet(nom);
  return projets.find((p) => cleProjet(p.nom) === cle);
}

// Mêmes caractères imprimables et même comptage en points de code que le serveur.
export function erreurNomProjet(nom: string): string {
  if (/[^\p{L}\p{M}\p{N}\p{P}\p{S} ]/u.test(nom)) return "Indiquez un nom de projet sans caractère de contrôle.";
  const propre = normaliserNomProjet(nom);
  if (!propre || Array.from(propre).length > 80) return "Le nom du projet doit contenir entre 1 et 80 caractères.";
  return propre.toLowerCase() === "accueil" ? "Le nom « accueil » est réservé." : "";
}

export function erreurBrief(brief: string): string {
  if (!brief.trim() || Array.from(brief).length > 4000) return "Le brief du projet doit contenir entre 1 et 4 000 caractères.";
  return /(?![\r\n\t])[\p{Cc}\p{Cs}]/u.test(brief) ? "Le brief doit être du texte brut." : "";
}

export async function listerProjets(source: Source): Promise<EspaceBoard[]> {
  if (!source.demo) return source.espaces();
  const espaces = await Promise.all(listerSourcesDemo(source).map((s) => s.espaces()));
  return espaces.flat();
}

type ProjetCree = { espace: string; objet_id: string };

export async function creerProjet(source: Source, nom: string, brief: string): Promise<ProjetCree> {
  const erreur = erreurNomProjet(nom) || erreurBrief(brief);
  if (erreur) throw new ErreurApi(erreur, 400);
  const espace = normaliserNomProjet(nom);
  if (!source.demo) return poster<ProjetCree>("/api/v2/espaces", { nom: espace, brief });

  // SourceDemo.creer insère la carte immédiatement. Ne pas intercaler d'attente après la vérification du nom.
  const cle = cleProjet(espace);
  if (listerSourcesDemo(source).some((s) => cleProjet(s.espace) === cle)) {
    throw new ErreurApi("Un projet porte déjà ce nom. Ouvrez-le ou choisissez un autre nom.", 409);
  }
  const cible = sourceProjetDemo(source, espace);
  const objet_id = await cible.creer({
    type: "note", meta: { titre: "Brief du projet" }, contenu: brief.trim(),
    x: 180, y: 160, ...dimensions("note"), analyser: false,
  });
  return { espace, objet_id };
}
