export { FORMATS } from "./formats";
import { createContext, useContext } from "react";
import type { ObjetBoard, Priorite } from "../types";

/** Actions du Board accessibles aux cartes. Références stables (créées une fois) : aucun re-rendu en cascade. */
export interface ActionsBoard {
  modifier(id: string, champs: Partial<Pick<ObjetBoard, "contenu" | "meta" | "priorite" | "largeur" | "hauteur" | "x" | "y">> & { verrouille?: boolean }): void;
  priorite(id: string, p: Priorite): void;
  supprimer(ids: string[]): void;
  dupliquer(ids: string[]): void;
  devant(ids: string[]): void;
  inspecter(id: string): void;
  laboratoire(id: string): void;
  agrandir(src: string, titre: string): void;
  sortirDuDossier(id: string): void;
  enfants(dossierId: string): ObjetBoard[];
  contextualiser(id: string): void;
  objet(id: string): ObjetBoard | undefined;
  /** objet le plus haut sous un point du canevas (ancrage d'une flèche) */
  sousLePoint(p: { x: number; y: number }, sauf?: string): ObjetBoard | undefined;
  /** ouvre l'édition du texte d'un objet de tableau blanc (surcouche non transformée) */
  editer(id: string): void;
}

/** Types qu'un exécutant sait lire (texte, page, image, PDF) ou décrire (métadonnées audio / vidéo). */
export const CONTEXTUALISABLES = new Set(["note", "texte", "lien", "image", "capture", "pdf", "document", "audio", "video"]);

export const ContexteActions = createContext<ActionsBoard | null>(null);

export function useActions(): ActionsBoard {
  const a = useContext(ContexteActions);
  if (!a) throw new Error("ContexteActions manquant");
  return a;
}

export const TAILLES: Record<string, { min: [number, number]; defaut: [number, number]; ratio?: boolean }> = {
  image: { min: [204, 138], defaut: [491, 309] },
  lien: { min: [228, 138], defaut: [434, 356] },
  pdf: { min: [236, 148], defaut: [348, 318] },
  document: { min: [236, 132], defaut: [348, 240] },
  note: { min: [246, 158], defaut: [408, 391] },
  texte: { min: [246, 150], defaut: [408, 300] },
  mission: { min: [328, 200], defaut: [452, 362] },
  agents: { min: [274, 180], defaut: [331, 342] },
  audio: { min: [312, 140], defaut: [462, 178] },
  video: { min: [280, 146], defaut: [378, 178] },
  dossier: { min: [268, 118], defaut: [378, 152] },
  capture: { min: [204, 138], defaut: [491, 309] },
  plan: { min: [320, 220], defaut: [440, 320] },
  tache: { min: [288, 166], defaut: [400, 260] },
  // tableau blanc
  adhesif: { min: [96, 72], defaut: [220, 220] },
  texte_libre: { min: [40, 40], defaut: [280, 56] },
  forme: { min: [40, 40], defaut: [180, 130] },
  trait: { min: [40, 40], defaut: [120, 120] },
  cadre: { min: [120, 80], defaut: [720, 460] },
  fleche: { min: [40, 40], defaut: [200, 120] },
};
