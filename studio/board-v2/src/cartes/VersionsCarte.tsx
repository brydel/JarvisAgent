import { useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, History, RotateCcw } from "lucide-react";
import type { Source, VersionCarte } from "../api";
import { dateHeure } from "../lib/format";
import type { ObjetBoard } from "../types";
import { comparerTextes } from "./differences";

export function VersionsCarte({ source, objet, choix, choisir }: {
  source: Source; objet: ObjetBoard; choix: VersionCarte | null; choisir: (v: VersionCarte | null) => void;
}) {
  const [versions, charger] = useState<VersionCarte[]>();
  const [erreur, echec] = useState(false);
  const [essai, relire] = useState(0);
  useEffect(() => {
    const controle = new AbortController();
    echec(false);
    charger(undefined);
    source.versions(objet.id, controle.signal).then(v => {
      if (!controle.signal.aborted) charger(v);
    }).catch(() => { if (!controle.signal.aborted) echec(true); });
    return () => controle.abort();
  }, [source, objet.id, objet.version, essai]);

  return <div className="rc-versions rc-defile">
    <h3>Historique du texte</h3>
    <p>Les dix versions précédentes sont conservées. Sélectionne une date pour comparer.</p>
    <div className="rc-dates">
      <button type="button" aria-pressed={!choix} onClick={() => choisir(null)}>
        <i/><span><strong>Version actuelle</strong><small>{dateHeure(objet.maj)}</small></span>
        {!choix && <Check size={16} aria-hidden/>}
      </button>
      {versions?.map(v => <button type="button" key={v.version} aria-label={"Version " + v.version}
        aria-pressed={choix?.version === v.version} onClick={() => choisir(v)}>
        <i/><span><strong>{dateHeure(v.cree)}</strong>
          <small>Version {v.version} · {v.contenu.length.toLocaleString("fr-FR")} caractères</small></span>
        <ChevronRight size={16} aria-hidden/>
      </button>)}
    </div>
    {erreur ? <p role="alert">Historique indisponible. <button className="rc-lien" onClick={() => relire(n => n + 1)}>Réessayer</button></p>
      : !versions ? <p role="status">Chargement des versions…</p> : !versions.length &&
        <p className="rc-sans-version"><History size={22}/>La prochaine modification du texte apparaîtra ici.</p>}
  </div>;
}

export function Comparaison({ objet, choix, retour, restaurer, attente }: {
  objet: ObjetBoard; choix: VersionCarte; retour: () => void; restaurer: () => void; attente: boolean;
}) {
  const [confirmation, confirmer] = useState(false);
  const [original, montrer] = useState(false);
  const segments = useMemo(() => comparerTextes(choix.contenu, objet.contenu), [choix, objet.contenu]);
  const identiques = objet.contenu === choix.contenu;
  return <>
    <div className="rc-legende">
      <button type="button" className="rc-lien" onClick={retour} disabled={attente}>Toutes les versions</button>
      <button type="button" className="rc-bouton" onClick={() => montrer(!original)}>
        {original ? "Comparer" : "Voir l’original"}
      </button>
    </div>
    <h3 className="rc-comparaison-titre">{original ? "Version " + choix.version : "De la version " + choix.version + " à la version " + objet.version}</h3>
    {!original && !identiques && <div className="rc-reperes"><span>+ Ajouts</span><span>− Retraits</span></div>}
    <div tabIndex={0} className="rc-diff rc-defile" aria-label="Comparaison du texte">
      {original ? choix.contenu || "Texte vide" : identiques ? "Les deux textes sont identiques." :
        segments.map(({ type, texte }, i) => type === "egal" ? texte : type === "ajout"
          ? <ins key={i}>{texte}</ins> : <del key={i}>{texte}</del>)}
    </div>
    {objet.verrouille ? <p className="rc-aide">Déverrouille la carte pour restaurer le texte.</p> : !identiques &&
      <div className="rc-restaurer">
        {confirmation && <p>Remplacer le texte actuel par la version {choix.version} ? Le texte actuel restera disponible dans l’historique.</p>}
        <div className="rc-actions">
          {confirmation && <button type="button" className="rc-bouton" disabled={attente} onClick={() => confirmer(false)}>Annuler</button>}
          <button type="button" className="rc-bouton rc-accent" disabled={attente}
            onClick={() => confirmation ? restaurer() : confirmer(true)}>
            <RotateCcw size={15}/>{confirmation ? "Confirmer la restauration" : "Restaurer cette version"}
          </button>
        </div>
      </div>}
  </>;
}
