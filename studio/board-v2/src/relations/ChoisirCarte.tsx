import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Search, X } from "lucide-react";
import type { ObjetBoard } from "../types";
import { LIBELLE_TYPE } from "../lib/format";

/** Les petits projets gardent le menu natif. Pour les grands, ne monter que la page de résultats consultée. */
export const SEUIL_RECHERCHE = 80;
const PAGE = 20;
const normaliser = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

interface Props {
  nom: string;
  valeur: string;
  vide: string;
  cartes: ObjetBoard[];
  etiquettes: Map<string, string>;
  icone: ReactNode;
  changer(v: string): void;
  desactive?: boolean;
  obligatoire?: boolean;
  indisponible?(o: ObjetBoard): string;
  reglees?: Set<string>;
}

export function ChoisirCarte(props: Props) {
  const [ouvert, ouvrir] = useState(false);
  const { nom, valeur, icone, etiquettes, vide, desactive } = props;
  return <div className="cx-champ">
    <span>{nom}</span>
    <span className="cx-valeur">{icone}
      <button type="button" className="cx-choisir" aria-haspopup="dialog" disabled={desactive}
        aria-label={nom} title={etiquettes.get(valeur) ?? vide} onClick={() => ouvrir(true)}>
        <span>{etiquettes.get(valeur) ?? vide}</span><ChevronDown size={16} aria-hidden/>
      </button>
    </span>
    {ouvert && <Recherche {...props} fermer={() => ouvrir(false)}/>}
  </div>;
}

function Recherche({ cartes, etiquettes, reglees, obligatoire, indisponible, changer, fermer, nom, valeur, vide }: Props & { fermer(): void }) {
  const dialogue = useRef<HTMLDialogElement>(null);
  const champ = useRef<HTMLInputElement>(null);
  const liste = useRef<HTMLDivElement>(null);
  const [texte, rechercher] = useState("");
  const [page, tourner] = useState(0);
  const index = useMemo(() => {
    const items = cartes.map(o => {
      const titre = normaliser(etiquettes.get(o.id) ?? "").replace(/\s+/g, " "), id = normaliser(o.id);
      const cle = [titre, id, normaliser(LIBELLE_TYPE[o.type] ?? ""), reglees?.has(o.id) ? "avec regle" : ""].join(" ");
      return { o, titre, id, cle };
    });
    return reglees ? items.sort((a, b) => Number(reglees.has(b.o.id)) - Number(reglees.has(a.o.id))) : items;
  }, [cartes, etiquettes, reglees]);
  const resultats = useMemo(() => {
    const requete = normaliser(texte).replace(/\s+/g, " ");
    if (!requete) return index;
    const mots = requete.split(" ");
    // Entrée retient le premier résultat. « Carte 996 » doit précéder « Carte 2996 »,
    // en conservant l’ordre du projet entre les correspondances de même qualité.
    const exacts: typeof index = [], debuts: typeof index = [], autres: typeof index = [];
    for (const item of index) {
      if (item.id === requete || item.titre === requete) exacts.push(item);
      else if (item.titre.startsWith(requete) || item.id.startsWith(requete)) debuts.push(item);
      else if (mots.every(mot => item.cle.includes(mot))) autres.push(item);
    }
    return [...exacts, ...debuts, ...autres];
  }, [texte, index]);
  const pages = Math.ceil(resultats.length / PAGE);
  const position = Math.max(0, Math.min(page, pages - 1));
  const debut = position * PAGE;
  useLayoutEffect(() => {
    const d = dialogue.current!;
    d.showModal();
    champ.current?.focus();
    return () => d.close();
  }, []);
  useLayoutEffect(() => { if (liste.current) liste.current.scrollTop = 0; }, [position, texte]);

  function choisir(id: string) {
    fermer();
    changer(id);
  }
  return <dialog className="cx-recherche" ref={dialogue} aria-label={nom}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); fermer(); }}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      // Le champ de recherche natif consomme Échap quand il contient du texte.
      if (e.key === "Escape") { e.preventDefault(); fermer(); return; }
      if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
      const choix = Array.from(liste.current!.querySelectorAll<HTMLButtonElement>("button:enabled"));
      if (e.key === "Enter") {
        if (e.target === champ.current && texte.trim()) {
          e.preventDefault();
          // Si le premier résultat est verrouillé, ne pas choisir une autre carte à sa place.
          liste.current!.querySelector<HTMLButtonElement>("button")?.click();
        }
        return;
      }
      e.preventDefault();
      const i = choix.indexOf(e.target as HTMLButtonElement);
      const suivant = e.key === "ArrowDown" ? Math.min(i + 1, choix.length - 1) : i - 1;
      (choix[suivant] ?? champ.current)?.focus();
    }}>
    <header><strong>{nom}</strong><button type="button" aria-label="Fermer la recherche" onClick={fermer}><X size={17}/></button></header>
    <label><Search size={16} aria-hidden/><input type="search" ref={champ} placeholder="Titre, type ou identifiant"
      aria-label="Rechercher une carte" value={texte} onChange={e => { rechercher(e.target.value); tourner(0); }}/></label>
    <div ref={liste} className="cx-liste">
      {!texte && position === 0 && !reglees && !obligatoire && <button type="button" onClick={() => choisir("")}>{vide}</button>}
      {!resultats.length && <p>Aucune carte trouvée.</p>}
      {resultats.slice(debut, debut + PAGE).map(({ o }) => {
        const motif = indisponible?.(o);
        return <button type="button" key={o.id} onClick={() => choisir(o.id)} disabled={!!motif} aria-pressed={valeur === o.id}>
          <span>{etiquettes.get(o.id)}</span>
          <small>{motif || (reglees?.has(o.id) ? "Avec règle" : LIBELLE_TYPE[o.type])}</small>
          {valeur === o.id && <Check size={15} aria-hidden/>}
        </button>;
      })}
    </div>
    <footer>
      <span role="status">{resultats.length ? `${debut + 1}–${Math.min(debut + PAGE, resultats.length)} sur ${resultats.length}` : "0 résultat"}</span>
      <button type="button" aria-label="Page précédente" disabled={!position} onClick={() => tourner(position - 1)}><ArrowLeft size={16}/></button>
      <button type="button" aria-label="Page suivante" disabled={position + 1 >= pages} onClick={() => tourner(position + 1)}><ArrowRight size={16}/></button>
    </footer>
  </dialog>;
}
