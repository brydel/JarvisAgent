import { useId } from "react";
import { Check } from "lucide-react";
import { Avatar } from "../components/Avatar";
import "./equipe-mission.css";

const ROLES = [
  { id: "recherche", nom: "Recherche", tache: "Repère les faits clés" },
  { id: "conception", nom: "Conception", tache: "Propose une approche" },
  { id: "redaction", nom: "Rédaction", tache: "Rédige une synthèse" },
  { id: "qualite", nom: "Qualité", tache: "Relève les incohérences" },
] as const;

interface Props {
  maximum: number;
  selection: string[];
  modifier: (selection: string[]) => void;
}

export function EquipeMission({ maximum, selection, modifier }: Props) {
  const id = useId();
  const nombre = selection.length;
  const limite = nombre >= maximum;
  const conseil = maximum === 0 ? "Aucune place disponible pour lancer une mission."
    : nombre === 0 ? "Choisis au moins un rôle."
    : nombre > maximum ? "La capacité a changé. Retire des rôles pour continuer."
    : limite && maximum < ROLES.length ? "Retire un rôle pour en choisir un autre." : "";

  function basculer(role: string) {
    if (selection.includes(role)) modifier(selection.filter(cle => cle !== role));
    else if (!limite) {
      // Une même équipe garde le même ordre, même si on retire puis rétablit un rôle.
      modifier(ROLES.map(r => r.id).filter(cle => cle === role || selection.includes(cle)));
    }
  }

  return <section className="brief-equipe" role="group" aria-labelledby={id} aria-describedby={id + "-mode"}>
    <header>
      <h3 id={id}>Équipe</h3>
      <span role="status" aria-atomic="true">
        {maximum === 0 ? "Équipe indisponible" : `${nombre} ${nombre > 1 ? "tâches" : "tâche"} sur ${maximum}`}
      </span>
    </header>
    <div className="brief-roles">
      {ROLES.map(({ id: cle, nom, tache }) => {
        const actif = selection.includes(cle);
        return <button key={cle} type="button" aria-label={nom} aria-pressed={actif}
          aria-describedby={id + cle} disabled={!actif && limite} onClick={() => basculer(cle)}>
          <span className="brief-visage" aria-hidden><Avatar id={cle} role={cle} taille={34}/></span>
          <span><strong>{nom}</strong><small id={id + cle}>{tache}</small></span>
          <span className="brief-coche" aria-hidden>{actif && <Check size={13} strokeWidth={3}/>}</span>
        </button>;
      })}
    </div>
    <p id={id + "-mode"}>Une tâche d’analyse documentaire sans outils (L1) par rôle. Tous reçoivent le même objectif et le même contexte.</p>
    <p className="brief-limite" role="status">{conseil}</p>
  </section>;
}
