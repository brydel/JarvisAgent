import { ArrowRight, Check, ChevronRight, GitCompareArrows, PenLine } from "lucide-react";
import { useState } from "react";
import { erreurFiche } from "../automatisations/atelier-contrat";
import { retrouver } from "../automatisations/atelier-moteur";
import { competence, dateCourte, lettres, libelle } from "./affichage";
import { ameliorer, recommandations } from "./conseils";
import { LOCAL_ID } from "./simulation";
import type { Lecture } from "./Synthese";
import { CHOIX, COTES, MOTIFS, type Amelioration, type Choix, type Cote, type Decision, type Motif } from "./types";

export function Arbitrage({ essai, versions, masque, ordre, enregistrer, occupe, suspendu, retour }: Lecture & {
  enregistrer(d: Decision): void; occupe: boolean; suspendu: boolean; retour(): void;
}) {
  const [choix, retenir] = useState<Choix>();
  const [motif, justifier] = useState<Motif>("preuves");
  const dernier = essai.verdicts[0];
  const valide = choix && (masque || choix !== dernier?.choix || motif !== dernier.motif);
  function soumettre() {
    if (choix) enregistrer({ mission_id: essai.mission_id, empreinte: essai.empreinte,
      revision: dernier?.revision ?? 0, choix, motif });
  }
  return <>
    <section className="rlab-corps rlab-arbitrage">
      <h3>{dernier && !masque ? "Réviser la décision" : "Quelle réponse retiens-tu ?"}</h3>
      <p>{essai.mission_id === LOCAL_ID ? "Ton choix reste dans cette lecture locale." :
        "Le choix et son motif seront conservés dans l’historique de cet essai."} Aucune compétence ne sera modifiée.</p>
      <div className="rlab-choix" role="group" aria-label="Décision">
        {COTES.map(i => {
          const n = ordre[i], v = essai.plan.variantes[n];
          const cle = n === 0 ? "a" : "b";
          const profil = libelle(v, versions, i, masque);
          return <button type="button" key={n} data-cote={i} aria-pressed={choix === cle} onClick={() => retenir(cle)}>
            <i>{lettres[i]}</i><span>{profil.nom}<small>{profil.expertise}</small></span>
            {choix === cle && <Check size={18}/>}
          </button>;
        })}
        {(["egalite", "aucun"] as const).map(c => <button type="button" key={c} aria-pressed={choix === c}
          onClick={() => retenir(c)}>{CHOIX[c]}{choix === c && <Check size={16}/>}</button>)}
      </div>
      <label className="rlab-motif">Motif
        <select aria-label="Motif" value={motif} onChange={e => justifier(e.target.value as Motif)}>
          {(Object.keys(MOTIFS) as Motif[]).map(k => <option key={k} value={k} disabled={
            k === "cout" && (masque || essai.rapports.some(r => r.mesures.micro_usd === null)) ||
            k === "delai" && (masque || essai.rapports.some(r => r.mesures.duree_ms === null))}>{MOTIFS[k]}</option>)}
        </select>
      </label>
      {!masque && dernier && <details className="rlab-deplier"><summary>Décisions précédentes</summary>
        {essai.verdicts.map(v => <p key={v.revision}>{dateCourte(v.cree)} · {CHOIX[v.choix]} · {MOTIFS[v.motif]}</p>)}
      </details>}
      {masque && <p>Les identités seront révélées après confirmation.</p>}
    </section>
    {!suspendu && <footer className="cx-pied rlab-pied">
      <button type="button" disabled={occupe} onClick={retour}>Retour</button>
      <button type="button" className="cx-sauver" disabled={occupe || !valide} onClick={soumettre}>
        <Check size={16}/>Confirmer le choix</button>
    </footer>}
  </>;
}

export function Ameliorer({ essai, diagnostics, versions, atelier, suspendu, retour }: Lecture & {
  atelier?(amelioration: Amelioration, id: string, cote: Cote): void; suspendu: boolean; retour(): void;
}) {
  const [i, choisir] = useState<Cote>(diagnostics[1].alertes.length > diagnostics[0].alertes.length ? 1 : 0);
  const [rang, selection] = useState(0);
  const [correction, rediger] = useState<string>();
  const v = essai.plan.variantes[i], d = diagnostics[i];
  const version = retrouver(versions, v.atelier);
  const conseils = recommandations(d);
  const action = conseils[rang] ?? conseils[0]!;
  const suggestion = ameliorer(essai, i, versions, action.type);
  const tropLong = Array.from(suggestion.fiche.consigne).length > 240;
  const consigne = correction ?? suggestion.fiche.consigne;
  const fiche = { ...suggestion.fiche, consigne };
  const erreur = erreurFiche(fiche);
  const preuve = d.alertes.find(c => c.nature === action.type);
  return <>
    <section className="rlab-corps">
      <div className="rlab-grille">
        <div>
          <div className="rlab-seg" role="group" aria-label="Profil à améliorer">
            {COTES.map(k => <button key={k} type="button" data-cote={k} aria-pressed={i === k}
              onClick={() => { choisir(k); selection(0); rediger(undefined); }}>Variante {lettres[k]}</button>)}
          </div>
          <h3>{competence(v, versions)}</h3>
          <div className="rlab-liste">
            {conseils.map((a, j) => <button key={a.type} aria-pressed={rang === j}
              onClick={() => { selection(j); rediger(undefined); }}>
              <PenLine/><span>{a.conseil}</span><ChevronRight/>
            </button>)}
          </div>
          {action.nombre ? <p>{action.nombre === 1 ? "Un point motive cette proposition." : action.nombre + " points motivent cette proposition."}</p> :
            <p>Aucun écart prioritaire. Teste un autre cas avant de changer la consigne.</p>}
          {preuve && <details className="rlab-deplier"><summary>Voir le constat</summary>
            <p>{preuve.raison}</p><blockquote>{preuve.affirmation}</blockquote>
            {preuve.preuve && <small>{preuve.preuve.titre} · {preuve.preuve.texte}</small>}
          </details>}
        </div>
        <div className="rlab-detail">
          <strong><GitCompareArrows size={16}/>{suggestion.origine ? "Brouillon de la version " + (suggestion.origine.version + 1) :
            "Nouvelle compétence en brouillon"}</strong>
          {version && <><h4>Consigne actuelle</h4><p>{version.consigne}</p></>}
          <h4>Consigne proposée</h4>
          {tropLong ? <div className="at-champs">
            <label>Raccourcir la consigne · {Array.from(consigne).length} / 240
              <textarea aria-label="Raccourcir la consigne" rows={5} value={consigne} onChange={e => rediger(e.target.value)}/>
            </label>
          </div> : <blockquote>{consigne}</blockquote>}
          {erreur && <p role="alert">{erreur}</p>}
          <p>Tu pourras l’éditer et vérifier les contraintes dans l’Atelier. Le texte d’essai restera local.</p>
          {version && !suggestion.origine && <small>Cette version sera copiée. La compétence d’origine restera intacte.</small>}
        </div>
      </div>
    </section>
    {!suspendu && <footer className="cx-pied rlab-pied">
      <button type="button" onClick={retour}>Retour</button>
      <button type="button" className="cx-sauver" disabled={!atelier || !!erreur || !!v.atelier && !version}
        onClick={() => atelier?.({ ...suggestion, fiche }, essai.plan.source_id, i)}>Ouvrir le brouillon<ArrowRight size={15}/></button>
    </footer>}
  </>;
}
