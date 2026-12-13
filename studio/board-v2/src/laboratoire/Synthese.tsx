import { AlertCircle, ArrowUpRight, Check, ChevronRight, CircleCheck, Clock3, Coins, EyeOff, Layers3, Scale } from "lucide-react";
import type { VersionAtelier } from "../automatisations/types";
import { cout, duree, jetons, lettres, libelle, nombre } from "./affichage";
import { CONSTATS, priorite, type Diagnostic } from "./analyse";
import { COTES, type Cote, type Essai, type Paire } from "./types";

export type Lecture = {
  essai: Essai; versions: VersionAtelier[]; diagnostics: Paire<Diagnostic>; masque: boolean; ordre: Paire<Cote>;
};

function Rosace({ valides, total }: { valides: number; total: number }) {
  return <div className="rlab-rosace" role="img"
    aria-label={total ? valides + " critères étayés sur " + total : "Lecture insuffisante"}>
    <svg viewBox="-72 -72 144 144" fill="none" aria-hidden>
      {Array.from({ length: 22 }, (_, n) => <ellipse key={n} rx="42" ry="65" stroke="currentColor"
        transform={"rotate(" + (n * 180 / 22) + ")"} strokeWidth=".7" opacity=".42"/>)}
      <circle r="40" stroke="currentColor" strokeWidth="2.5" opacity=".15"/>
      <circle className="rlab-courbe" r="40" pathLength="100" transform="rotate(-90)" stroke="currentColor"
        strokeWidth="2.5" strokeDasharray={(total ? valides / total * 100 : 0) + " 100"} strokeLinecap="round"/>
    </svg>
    <span aria-hidden>{total ? <><b>{valides}</b><i>/</i>{total}</> : <b>—</b>}</span>
  </div>;
}

function Indice({ nom, valeur, total }: { nom: string; valeur: number; total: number }) {
  return <div className="rlab-indice">
    <span>{nom}</span><i aria-hidden><i style={{ width: (total ? 100 * valeur / total : 0) + "%" }}/></i>
    <b>{total ? Math.round(100 * valeur / total) + " %" : "—"}</b>
  </div>;
}

interface Props extends Lecture {
  inspecter(cote: Cote, indice?: number): void;
  mesurer(): void;
}

export function Synthese({ essai, versions, ordre, diagnostics, masque, inspecter, mesurer }: Props) {
  if (masque) return <>
    <p className="rlab-prive"><EyeOff size={16}/>Les profils, les scores et les coûts restent masqués pour ta première lecture.</p>
    <div className="rlab-grille">
      {COTES.map(i => <section className="rlab-config" key={i} data-cote={i}>
        <strong><i>{lettres[i]}</i>Réponse {lettres[i]}</strong>
        <div className="rlab-document" tabIndex={0}>{essai.rapports[ordre[i]].texte}</div>
      </section>)}
    </div>
  </>;
  const points = COTES.flatMap(i => {
    const d = diagnostics[ordre[i]];
    return d.alertes.map(c => ({ c, i, indice: d.constats.indexOf(c) }));
  });
  const premier = points.sort((a, b) => priorite(a.c.nature) - priorite(b.c.nature))[0];
  const partiel = diagnostics.some(d => d.limite || !d.constats.length);
  const lacune = COTES.find(i => diagnostics[ordre[i]].etayes < essai.plan.attendus.length);
  return <>
    <div className="rlab-paire">
      {COTES.map(i => {
        const n = ordre[i];
        const d = diagnostics[n], m = essai.rapports[n].mesures;
        const incomplete = d.limite || !d.constats.length;
        const profil = libelle(essai.plan.variantes[n], versions, i, masque);
        const alerte = d.alertes.length;
        return <article key={i} className="rlab-variante" data-cote={i}>
          <button type="button" className="rlab-identite" onClick={() => inspecter(i)} aria-label={"Examiner la réponse " + lettres[i]}>
            <span className="rlab-profil">
              <b><i>{lettres[i]}</i>{incomplete ? "Analyse partielle" : alerte ?
                alerte + (alerte === 1 ? " point à vérifier" : " points à vérifier") :
                d.etayes < d.criteres.length ? "Critère à vérifier" : "Aucun écart repéré"}</b>
              <strong>{profil.nom}</strong>
              <small>{profil.expertise}</small>
            </span>
            <span className="rlab-score"><Rosace valides={d.etayes} total={incomplete ? 0 : d.criteres.length}/>Critères étayés</span>
          </button>
          <div className="rlab-indices">
            <Indice nom="Pertinence" valeur={d.traites} total={incomplete ? 0 : d.criteres.length}/>
            <Indice nom="Précision" valeur={d.concordants} total={incomplete ? 0 : d.constats.length}/>
          </div>
          <button type="button" className="rlab-couts" onClick={mesurer} aria-label={"Détail des mesures de la réponse " + lettres[i]}>
              <span><Clock3/>{duree(m.duree_ms)}</span><span><Layers3/>{nombre(jetons(m))} jetons</span>
              <span><Coins/>{cout(m.micro_usd)}</span><ArrowUpRight aria-hidden/>
          </button>
        </article>;
      })}
    </div>
    <button type="button" className="rlab-signal" onClick={() => inspecter(premier?.i ?? lacune ?? 0, premier?.indice)}>
      <span>{partiel || premier ? <AlertCircle/> : lacune !== undefined ? <Scale/> : <CircleCheck/>}</span>
      <span>{partiel ? <><strong>Lecture partielle</strong>Consulte les rapports complets avant de conclure.</> :
        premier ? <><strong>{CONSTATS[premier.c.nature]} · Réponse {lettres[premier.i]}</strong>{premier.c.raison}</> :
        lacune !== undefined ? <><strong>Un critère reste à examiner</strong>
          {diagnostics[ordre[lacune]].criteres.find(c => !c.etaye)?.critere}</> :
        <><strong>Les critères ont un appui dans les sources</strong>Relis les formulations avant de décider.</>}
      </span>
      <b>Voir les preuves<ChevronRight size={16}/></b>
    </button>
  </>;
}

export function Methode() {
  return <details className="rlab-methode">
    <summary><Check size={14}/>Comment lire ces résultats ?</summary>
    <p><b>Pertinence</b> · Part des critères abordés. Un sujet compte quand une phrase reprend au moins 60 % de ses termes significatifs. Les chiffres sont vérifiés séparément.</p>
    <p><b>Précision</b> · Part des phrases distinctes rapprochées d’un passage sans alerte. Un critère est étayé lorsqu’une telle phrase le traite et reprend ses valeurs attendues.</p>
    <p>La lecture compare localement les termes, les noms, les chiffres, les seuils, les unités, les réserves et les citations. Elle peut manquer une contradiction ou mal interpréter une reformulation. Elle ne vérifie pas les sources sur Internet.</p>
    <p>Limites de lecture automatique par rapport · 120 phrases, 700 caractères par phrase, 320 phrases de référence. Les scores sont masqués lorsque la lecture est partielle.</p>
  </details>;
}
