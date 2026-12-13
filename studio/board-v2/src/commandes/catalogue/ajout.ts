import { dimensions } from "../../nodes/formats";
// Ajouter au Board : note, lien, fichiers, dossier, presse-papiers, mission. Mêmes actions que la barre d'ajout.
import { ClipboardPaste, File, Folder, Image as IconeImage, Link2, Mic, NotebookPen, Orbit, Target, Upload, Video } from "lucide-react";
import { MAX_SOURCES, placerCarte } from "../../board/brief";
import { enLecture, raisonLecture, type ContexteBoard } from "../contexte";
import type { Commande, Icone } from "../types";

const FICHIERS: [string, string, Icone, string][] = [
  ["importer", "Importer des fichiers", Upload, "image/*,audio/*,video/*,application/pdf"],
  ["image", "Ajouter une image", IconeImage, "image/png,image/jpeg,image/webp,image/gif"],
  ["video", "Ajouter une vidéo", Video, "video/*"],
  ["audio", "Ajouter un audio", Mic, "audio/*"],
  ["document", "Ajouter un document PDF", File, "application/pdf"],
];

function emplacement(c: ContexteBoard, type: "note" | "dossier") {
  const taille = dimensions(type);
  if (c.point) return { x: Math.round(c.point.x), y: Math.round(c.point.y), ...taille };
  const point = placerCarte(c.b.objets(), { ...c.b.centreVue(taille), ...taille });
  return { ...point, ...taille };
}

export const commandesAjout: Commande<ContexteBoard>[] = [
  { id: "ajouter.note", libelle: "Ajouter une note", icone: NotebookPen, raccourci: "shift+n", categorie: "Ajouter", niveau: "ecriture", emplacements: ["menu"],
    motsCles: "carte texte markdown",
    disponible: (c) => !enLecture(c) && !c.lien && c.selection.length === 0, raison: raisonLecture,
    executer: async (c) => {
      await c.b.creer({ type: "note", contenu: "Nouvelle note", ...emplacement(c, "note"), meta: { titre: "Note" }, analyser: false });
    } },
  { id: "ajouter.lien", libelle: "Ajouter un lien", icone: Link2, categorie: "Ajouter", niveau: "ecriture", motsCles: "url adresse site",
    disponible: (c) => !enLecture(c), raison: raisonLecture, executer: (c) => c.b.saisirLien() },
  ...FICHIERS.map(([cle, libelle, icone, accept]): Commande<ContexteBoard> => ({
    id: `ajouter.${cle}`, libelle, icone, categorie: "Ajouter", niveau: "ecriture", motsCles: "fichier téléverser",
    disponible: (c) => !enLecture(c), raison: raisonLecture, executer: (c) => c.b.choisirFichiers(accept),
  })),
  { id: "ajouter.dossier", libelle: "Ajouter un dossier", icone: Folder, categorie: "Ajouter", niveau: "ecriture", motsCles: "ranger",
    disponible: (c) => !enLecture(c), raison: raisonLecture,
    executer: async (c) => {
      await c.b.creer({ type: "dossier", ...emplacement(c, "dossier"), meta: { titre: "Nouveau dossier" } });
      c.b.toast("Dossier créé : glisse des cartes dessus pour les y ranger");
    } },
  { id: "ajouter.pressePapiers", libelle: "Coller le presse-papiers", icone: ClipboardPaste, categorie: "Ajouter", niveau: "ecriture",
    motsCles: "image texte lien", disponible: (c) => !enLecture(c), raison: raisonLecture, executer: (c) => c.b.collerPressePapiers() },
  { id: "mission.selection", libelle: "Préparer une mission avec la sélection", icone: Orbit, categorie: "Carte",
    niveau: "lecture", emplacements: ["menu", "flottante"], motsCles: "agent brief sources contexte synthèse",
    concerne: (c) => !c.lien && c.selection.length > 0,
    disponible: (c) => !enLecture(c) && !c.lien && c.selection.length > 0 && c.selection.length <= MAX_SOURCES,
    raison: (c) => raisonLecture(c) ?? (c.selection.length > MAX_SOURCES
      ? "Choisis au maximum " + MAX_SOURCES + " sources pour une mission" : "Sélectionne au moins une carte du Board"),
    executer: (c) => c.b.ouvrirMission(c.selection) },
  { id: "mission.lancer", libelle: "Lancer une mission…", icone: Target, raccourci: "mod+shift+m", categorie: "Ajouter", niveau: "ecriture",
    motsCles: "agent objectif travail", disponible: (c) => !enLecture(c), raison: raisonLecture, executer: (c) => c.b.ouvrirMission(c.selection) },
];
