import { AlertCircle, BookOpen, ChevronRight, CircleCheck, FileText, ListFilter } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { lettres } from "./affichage";
import { CONSTATS, type Constat } from "./analyse";
import { Methode, type Lecture } from "./Synthese";
import { COTES, type Cote } from "./types";

function Extrait({ titre, passage }: { titre: string; passage: Constat["preuve"] }) {
  if (!passage) return null;
  return <section>
    <small><BookOpen size={14}/>{titre}{passage.id && " · " + passage.titre}</small>
    <blockquote>{passage.texte}</blockquote>
    {passage.id && <code>[{passage.id}]</code>}
  </section>;
}

export function Preuves({ essai, ordre, diagnostics, initial, indice }: Lecture & { initial: Cote; indice?: number }) {
  const [i, choisir] = useState<Cote>(initial);
  const [rang, examiner] = useState(indice ?? 0);
  const [ecarts, filtrer] = useState(false);
  const liste = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const zone = liste.current;
    const selection = zone?.querySelector<HTMLElement>("button[aria-pressed=true]");
    if (!selection || !zone) return;
    const delta = selection.getBoundingClientRect().top - zone.getBoundingClientRect().top;
    if (delta < 0 || delta + selection.offsetHeight > zone.clientHeight)
      zone.scrollTop += delta - (zone.clientHeight - selection.offsetHeight) / 2;
  }, [i, rang, ecarts]);
  const n = ordre[i];
  const d = diagnostics[n], r = essai.rapports[n];
  const c = d.constats[rang];
  const filtrable = d.constats.length > 5 && d.alertes.length > 0 && d.concordants > 0;
  return <>
    <div className="rlab-grille">
      <div>
        <div className="rlab-seg" role="group" aria-label="Réponse à examiner">
          {COTES.map(k => <button key={k} type="button" data-cote={k} aria-pressed={i === k}
            onClick={() => { choisir(k); examiner(0); filtrer(false); }}>Réponse {lettres[k]}</button>)}
        </div>
        {filtrable && <div className="rlab-filtre">
          <small>{d.constats.length} phrases</small>
          <button type="button" aria-pressed={ecarts} onClick={() => {
            if (!ecarts && c?.nature === "concordance") examiner(d.constats.indexOf(d.alertes[0]!));
            filtrer(!ecarts);
          }}><ListFilter size={14}/>À vérifier · {d.alertes.length}</button>
        </div>}
        <div ref={liste} className="rlab-liste" role="group" aria-label="Phrases de la réponse">
          {d.constats.map((ligne, j) => ecarts && ligne.nature === "concordance" ? null :
            <button key={j} type="button" aria-pressed={rang === j} onClick={() => examiner(j)}>
            {ligne.nature === "concordance" ? <CircleCheck/> : <AlertCircle className="rlab-alerte"/>}
            <span>{ligne.affirmation}</span><ChevronRight/>
          </button>)}
          {!d.constats.length && <p>Aucune phrase exploitable. Ouvre le texte du rapport.</p>}
        </div>
      </div>
      <div className="rlab-detail" aria-live="polite">
        {c && <>
          <strong className={c.nature === "concordance" ? "rlab-ok" : "rlab-alerte"}>{CONSTATS[c.nature]}</strong>
          <p>{c.raison}</p>
          <section><small><FileText size={14}/>Réponse {lettres[i]}</small><blockquote>{c.affirmation}</blockquote></section>
          <Extrait titre={c.preuve?.id ? "Mémoire" : "Carte source"} passage={c.preuve}/>
          <Extrait titre={c.nature === "contradiction" ? "Ailleurs dans la réponse" : "Autre passage"} passage={c.autre}/>
        </>}
      </div>
    </div>
    {d.limite && <p role="status">Lecture partielle. Une limite de longueur a été atteinte.</p>}
    <details className="rlab-deplier"><summary>Critères de réussite · {d.limite || !d.constats.length ?
      "Lecture partielle" : d.etayes + " sur " + d.criteres.length + " étayés"}</summary>
      {d.criteres.map(k => <button type="button" className="rlab-critere" key={k.critere}
        disabled={k.indice === undefined} onClick={() => { filtrer(false); examiner(k.indice!); }}>
        <span>{k.critere}</span><b>{d.limite || !d.constats.length ? "Partiel" : k.etaye ? "Étayé" : k.traite ? "À vérifier" : "Non repéré"}</b>
      </button>)}
    </details>
    <details className="rlab-deplier"><summary>Rapport {lettres[i]} et sources</summary>
      <div className="rlab-document">{r.texte}</div>
      <h4>Carte source</h4><div className="rlab-document">{essai.source}</div>
      {essai.passages.map(p => <section key={p.id}>
        <h4>{p.citation}</h4><div className="rlab-document">{p.extrait}</div>
      </section>)}
    </details>
    <Methode/>
  </>;
}
