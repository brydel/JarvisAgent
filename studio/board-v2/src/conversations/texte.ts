import { ROLES, type Role, type Tour } from "./types";

export const roles = Object.keys(ROLES) as Role[];
export const normaliser = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
export const operation = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
export const enAttente = (t: Tour) => !["SUCCEEDED", "CANCELLED", "FAILED", "EXPIRED"].includes(t.statut);
export const erreur = (e: unknown) => e instanceof Error && !(e instanceof TypeError) ? e.message : "Connexion interrompue. Réessaie dans un instant.";

export function raccourcir(s: string, limite: number) {
  if (s.length <= limite) return s;
  const debut = Array.from(s.slice(0, limite * 2 + 1));
  return debut.length <= limite ? s : debut.slice(0, limite - 1).join("").trimEnd() + "…";
}

// Un seul destinataire par message. Les adresses de courrier restent du texte ordinaire.
export function mention(texte: string, position: number) {
  const match = /(?:^|\s)@([\p{L}\p{M}]*)$/u.exec(texte.slice(0, position));
  if (!match || /[\p{L}\p{M}]/u.test(texte[position] ?? "")) return null;
  const fragment = normaliser(match[1]!);
  const choix = roles.filter(cle => cle.startsWith(fragment));
  return choix.length ? { choix, debut: position - match[1]!.length - 1, fin: position } : null;
}

/** Ne jamais réinjecter les sources, les erreurs ou les réponses incomplètes d'un autre tour.
 * L'aperçu des paramètres et le corps du POST partagent exactement la même chaîne. */
export function memoire(tours: Tour[]) {
  return tours.filter(t => t.statut === "SUCCEEDED" && t.reponse).slice(-4)
    .map(t => "Question\n" + raccourcir(t.question, 500) + "\n" + ROLES[t.role] + "\n" + raccourcir(t.reponse, 1400)).join("\n\n");
}
