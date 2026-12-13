import { useCallback, useEffect, useRef, useState } from "react";
import { requete } from "../product/api";
import { lire } from "./service";
import { enAttente, erreur } from "./texte";
import type { Source } from "../api";
import type { Discussion, Nature } from "./types";

// Les pages plus anciennes demeurent chargées lorsqu'une réponse arrive sur la dernière page.
function actualiser(ancien: Discussion | undefined, page: Discussion): Discussion {
  if (!ancien || ancien.fil !== page.fil || !page.avant) return page;
  const i = ancien.tours.findIndex(t => t.id === page.tours[0]?.id);
  return i > 0 ? { ...page, tours: [...ancien.tours.slice(0, i), ...page.tours], avant: ancien.avant } : page;
}

/** Une instance par fil. Au retour dans l'onglet on vérifie le dernier état.
 * Seule une réponse en attente entretient un minuteur, jamais deux requêtes en parallèle. */
export function useDiscussion(source: Source, fil?: string) {
  const [discussion, definir] = useState<Discussion>();
  const [alerte, signaler] = useState("");
  const [capacite, configurer] = useState<{arret_urgence: boolean; executants_actifs: number; max_agents: number}>();
  const [chargement, charger] = useState(false);
  const [revision, changer] = useState(0);
  const relire = useCallback(() => changer(n => n + 1), []);
  const dernier = useRef<Discussion | undefined>(undefined);
  const ajouter = (tour: string, nature: Nature, id: string) => {
    const d = dernier.current;
    if (!d) return;
    const tours = d.tours.map(t => t.id !== tour ? t : { ...t, [nature + "_id"]: id });
    dernier.current = { ...d, tours };
    definir(dernier.current);
    relire();
  };
  const controle = useRef<AbortController | null>(null);
  const verrou = useRef(false);
  const chargerPage = useCallback(async (avant?: string) => {
    if (verrou.current || !controle.current) return;
    const { signal } = controle.current;
    verrou.current = true;
    charger(true);
    try {
      const ancien = dernier.current;
      const page = await lire(source, signal, ancien?.fil ?? fil, avant);
      if (signal.aborted) return;
      dernier.current = avant && ancien
        ? { ...page, tours: [...page.tours, ...ancien.tours] }
        : actualiser(ancien, page);
      definir(dernier.current);
      signaler("");
    } catch (e) {
      if (!signal.aborted) signaler(erreur(e));
    } finally {
      if (!signal.aborted) { verrou.current = false; charger(false); }
    }
  }, [source, fil]);

  useEffect(() => {
    const c = new AbortController();
    controle.current = c;
    let delai: number | undefined;
    if (!source.demo) {
      requete<typeof capacite>("/api/v2/commandement", undefined, c.signal)
        .then(v => { if (!c.signal.aborted) configurer(v); }).catch(() => undefined);
    }
    const suivre = async () => {
      await chargerPage();
      if (c.signal.aborted || source.demo || document.hidden) return;
      window.clearTimeout(delai);
      if (dernier.current?.tours.slice(-20).some(enAttente)) delai = window.setTimeout(suivre, 2200);
    };
    const visible = () => {
      window.clearTimeout(delai);
      if (!document.hidden) void suivre();
    };
    void suivre();
    if (!source.demo) document.addEventListener("visibilitychange", visible);
    return () => {
      c.abort();
      verrou.current = false;
      window.clearTimeout(delai);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [source, chargerPage, revision]);
  return { discussion, alerte, chargement, relire, chargerPage, ajouter, capacite };
}
