import type { Source } from "../api";
import { requete } from "../product/api";
import { demoCreer, demoEnvoyer, demoLire } from "./demo";
import type { Conversion, Discussion, Envoi, Recu } from "./types";

const chemin = "/api/v2/conversations";

export async function lire(source: Source, signal: AbortSignal, fil?: string, avant?: string) {
  if (source.demo) return demoLire(source, fil, avant);
  const params = new URLSearchParams({ espace: source.espace });
  if (fil) params.set("fil", fil);
  if (avant) params.set("avant", avant);
  return requete<Discussion>(chemin + "?" + params, undefined, signal);
}

export function envoyer(source: Source, demande: Envoi) {
  return source.demo ? demoEnvoyer(source, demande) : requete<Recu>(chemin, demande);
}

export function creer(source: Source, demande: Conversion) {
  return source.demo ? demoCreer(source, demande) : requete<{ objet_id: string }>(chemin + "/carte", demande);
}
