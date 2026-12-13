import type { Source } from "../api";
import type { ObjetBoard } from "../types";

function identifiant(valeur: unknown): valeur is string {
  return typeof valeur === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(valeur);
}

/** Les cartes d’agent ont elles aussi un statut. Seule une tâche manuelle peut être cochée. */
export function origineConversation({ type, meta }: Pick<ObjetBoard, "type" | "meta">) {
  const { origine, conversation_id: fil, tour_id: tour, nature, statut } = meta;
  if (origine !== "conversation" || !identifiant(fil) || fil === "nouveau" || !identifiant(tour)) return;
  if (type === "note" && nature === "decision") return { fil, tour, nature } as const;
  if (type === "tache" && nature === "tache" && (statut === "à faire" || statut === "terminé")) {
    return { fil, tour, nature, statut } as const;
  }
}

/** Le serveur arbitre sur la version affichée, même si une écriture se termine pendant l’attente. */
export async function changerStatut(objet: ObjetBoard, source: Pick<Source, "modifier" | "espace">,
  repos: () => Promise<void>, actualiser: (id: string) => Promise<void>) {
  const { id, version, meta } = objet;
  const origine = origineConversation(objet);
  if (origine?.nature !== "tache" || objet.espace !== source.espace || objet.verrouille ||
      !Number.isSafeInteger(version) || version < 1) return "Le statut de cette carte ne peut pas être modifié.";
  const statut = origine.statut === "terminé" ? "à faire" : "terminé";
  let erreur = "";
  try {
    await repos();
    const [r] = await source.modifier([{ id, version, champs: { meta: { ...meta, statut } } }]);
    if (r?.id !== id || r.ok !== true) {
      erreur = r?.code === "conflit" ? "La tâche a changé ailleurs. Vérifie son état avant de réessayer."
        : r?.code === "verrouille" ? "La carte est verrouillée."
        : r?.code === "inconnue" ? "Cette tâche n’est plus disponible." : "Le changement de statut a été refusé.";
    }
  } catch {
    erreur = "Mise à jour non confirmée. Vérifie le statut avant de réessayer.";
  }
  // Même si la réponse s’est perdue, la tâche peut avoir débloqué d’autres cartes.
  try {
    const ids = new Set([id, ...(objet.relations?.debloque.map(c => c.id) ?? [])]);
    await Promise.all([...ids].map(cle => actualiser(cle)));
  } catch {
    return "Impossible de vérifier le statut. Actualise le Board avant de réessayer.";
  }
  return erreur;
}
