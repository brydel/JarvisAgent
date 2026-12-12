import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, ChevronDown, FileText, LoaderCircle, SlidersHorizontal } from "lucide-react";
import { ErreurApi, type Source } from "../api";
import type { EspaceBoard } from "../types";
import { creerProjet, erreurBrief, erreurNomProjet, trouverProjet } from "./projets";

export type BrouillonProjet = { nom: string; brief: string; livrable: string; contraintes: string };

type Props = {
  source: Source;
  projets: EspaceBoard[];
  modele?: string;
  initial?: BrouillonProjet;
  garder: (valeur: BrouillonProjet) => void;
  ouvrir: (espace: string, carte?: string) => void;
  fermer: () => void;
  attente: boolean;
  patienter: (valeur: boolean) => void;
  actualiser: () => void;
};

const vide: BrouillonProjet = { nom: "", brief: "", livrable: "", contraintes: "" };

function note({ brief, livrable, contraintes }: BrouillonProjet) {
  return [
    brief.trim(),
    livrable.trim() && "Livrable attendu\n" + livrable.trim(),
    contraintes.trim() && "Contraintes\n" + contraintes.trim(),
  ].filter(Boolean).join("\n\n");
}

export function NouveauProjet({ source, projets, modele, initial = vide, garder, ouvrir, fermer, attente, patienter, actualiser }: Props) {
  const [valeur, definir] = useState(initial);
  const [affiner, personnaliser] = useState(Boolean(initial.livrable || initial.contraintes));
  const [verification, verifier] = useState(false);
  const [erreur, signaler] = useState("");
  const envoi = useRef(false);
  const actif = useRef(false);
  const champNom = useRef<HTMLInputElement>(null);
  const champBrief = useRef<HTMLTextAreaElement>(null);
  const contenu = note(valeur);
  const taille = Array.from(contenu).length;
  const nomInvalide = erreurNomProjet(valeur.nom);
  const briefInvalide = erreurBrief(valeur.brief) || erreurBrief(contenu);
  const doublon = nomInvalide ? undefined : trouverProjet(projets, valeur.nom);
  useEffect(() => {
    actif.current = true;
    return () => { actif.current = false; };
  }, []);

  function modifier(champ: keyof BrouillonProjet, texte: string) {
    const suivant = { ...valeur, [champ]: texte };
    definir(suivant);
    garder(suivant);
    signaler("");
  }

  async function creer(e: FormEvent) {
    e.preventDefault();
    if (envoi.current) return;
    verifier(true);
    if (nomInvalide || doublon) return champNom.current?.focus();
    if (briefInvalide) return champBrief.current?.focus();
    envoi.current = true;
    patienter(true);
    signaler("");
    try {
      const { espace, objet_id } = await creerProjet(source, valeur.nom, contenu);
      if (actif.current) ouvrir(espace, objet_id);
    } catch (cause) {
      if (!actif.current) return;
      actualiser();
      signaler(cause instanceof ErreurApi ? cause.message : "Enregistrement non confirmé. Vérifiez la liste avant de réessayer.");
    } finally {
      envoi.current = false;
      if (actif.current) patienter(false);
    }
  }

  const erreurNom = (verification || valeur.nom.length > 0) && nomInvalide;
  const erreurTexte = (verification || taille > 4000) && briefInvalide;
  return <form className="rl-form" onSubmit={creer} aria-busy={attente} noValidate>
    <span className="rl-kicker">{modele ?? "Création libre"}</span>
    <h2 id="rl-titre">Nouveau projet</h2>
    <label htmlFor="rl-name">Nom du projet</label>
    <input id="rl-name" ref={champNom} required autoComplete="off" disabled={attente}
      value={valeur.nom} placeholder="Ex. Revue Hiver" onChange={e => modifier("nom", e.target.value)}
      aria-invalid={Boolean(erreurNom || doublon)} aria-describedby={erreurNom || doublon ? "rl-nom-erreur" : undefined}/>
    {(erreurNom || doublon) && <p id="rl-nom-erreur" className="rl-error" role="alert">
      {erreurNom || <>Ce projet existe déjà. <button type="button" onClick={() => ouvrir(doublon!.nom)}>Ouvrir le projet existant</button></>}
    </p>}

    <div className="rl-label">
      <label htmlFor="rl-brief">Brief du projet</label>
      <span id="rl-compte">{taille} / 4 000</span>
    </div>
    <textarea id="rl-brief" ref={champBrief} required disabled={attente} rows={4} value={valeur.brief}
      aria-invalid={Boolean(erreurTexte)} aria-describedby={erreurTexte ? "rl-brief-erreur rl-compte" : "rl-compte"}
      placeholder="Qu’aimeriez-vous réaliser ? Décrivez votre idée en quelques mots."
      onChange={e => modifier("brief", e.target.value)}/>
    {erreurTexte && <p id="rl-brief-erreur" className="rl-error" role="alert">{erreurTexte}</p>}

    <details open={affiner} onToggle={e => personnaliser(e.currentTarget.open)}>
      <summary><SlidersHorizontal/>Préciser le brief<ChevronDown/></summary>
      <label htmlFor="rl-livrable">Livrable attendu</label>
      <textarea id="rl-livrable" rows={2} value={valeur.livrable} disabled={attente} placeholder="Ex. Deux propositions de couverture"
        onChange={e => modifier("livrable", e.target.value)}/>
      <label htmlFor="rl-limites">Contraintes</label>
      <textarea id="rl-limites" rows={2} disabled={attente} value={valeur.contraintes} placeholder="Délai, format, éléments à préserver…"
        onChange={e => modifier("contraintes", e.target.value)}/>
    </details>
    <div className="rl-message"><FileText/><p>Le brief devient une carte modifiable. Aucun agent ne démarre.
      {source.demo && <strong> Démo effacée au rechargement.</strong>}</p></div>
    {erreur && !doublon && <p className="rl-error" role="alert">{erreur}</p>}
    <div className="rl-actions">
      <button type="button" className="rl-btn" disabled={attente} onClick={fermer}>Annuler</button>
      <button className="rl-btn rl-primary" type="submit" disabled={attente || Boolean(doublon)}>
        {attente ? <>Création…<LoaderCircle/></> : <>Créer le projet<ArrowRight/></>}
      </button>
    </div>
  </form>;
}
