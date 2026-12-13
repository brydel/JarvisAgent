import { useEffect, useState } from "react";
import type { Source } from "../api";
import type { VersionAtelier } from "./types";

export function useBibliotheque(source: Source, ouverte: boolean) {
  const [revision, relire] = useState(0);
  const [etat, poser] = useState<{ source: Source; versions?: VersionAtelier[]; erreur?: string }>();
  useEffect(() => {
    if (!ouverte) return;
    const controle = new AbortController();
    source.atelier(controle.signal).then(({ versions }) => {
      if (!controle.signal.aborted) poser({ source, versions });
    }).catch(e => {
      if (!controle.signal.aborted) poser({ source, erreur: e instanceof Error ? e.message : "Bibliothèque indisponible." });
    });
    return () => controle.abort();
  }, [ouverte, source, revision]);
  const courant = etat?.source === source ? etat : undefined;
  function actualiser() { poser(undefined); relire(n => n + 1); }
  return { versions: courant?.versions ?? [], erreur: courant?.erreur, prete: !!courant?.versions, actualiser };
}
export type Bibliotheque = ReturnType<typeof useBibliotheque>;
