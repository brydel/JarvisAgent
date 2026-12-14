import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Eye, EyeOff, History, PencilLine, Plus, RefreshCw, ScanText, Sparkles, Target, UsersRound } from "lucide-react";
import type { Source } from "../api";
import { retrouver } from "../automatisations/atelier-moteur";
import type { Bibliotheque } from "../automatisations/bibliotheque";
import type { VersionAtelier } from "../automatisations/types";
import type { ObjetBoard } from "../types";
import { analyser, indexer, type Diagnostic } from "./analyse";
import { cout, dateCourte, duree, jetons, lettres, nombre, statut } from "./affichage";
import { Ameliorer, Arbitrage } from "./Arbitrage";
import { Historique } from "./Historique";
import { Mesures } from "./Mesures";
import { Preparation } from "./Preparation";
import { Preuves } from "./Preuves";
import { serviceLaboratoire } from "./service";
import { EXEMPLE_ID, LOCAL_ID } from "./simulation";
import { Methode, Synthese } from "./Synthese";
import { CHOIX, COTES, MOTIFS, type Amelioration, type ComparaisonEquipe, type Cote, type Decision, type Essai, type Historique as Etat,
  type Lancement, type Paire, type Revision } from "./types";

type Vue = "synthese" | "preuves" | "mesures" | "historique" | "nouveau" | "edition" | "decision" | "ameliorer";
type Props = {
  source: Source; sources: ObjetBoard[]; initiale?: string; version?: VersionAtelier; titres: Map<string, string>;
  bibliotheque: Bibliotheque; suspendu: boolean; modifie(v: boolean): void; occuper(v: boolean): void;
  atelier?(amelioration: Amelioration, id: string, comparer: (v: VersionAtelier) => void): void;
  direction?(sourceId: string, missionId: string): void;
  equipe?: { comparaison: ComparaisonEquipe; retour(): void };
};

function message(e: unknown) {
  return e instanceof Error ? e.message : "Lecture impossible. Actualise le laboratoire.";
}

function EnCours({ essai, ordre, masque, occupe, actualiser, annuler }: {
  essai: Essai; ordre: Paire<Cote>; masque: boolean; occupe: boolean; actualiser(): void; annuler(): void;
}) {
  const [confirmation, confirmer] = useState(false);
  const ouvert = essai.statut === "OPEN";
  return <div className="rlab-attente">
    <h3>{ouvert ? "Les deux analyses sont lancées" : "Comparaison incomplète"}</h3>
    <p>{ouvert ? "Les résultats arriveront ici dès leur remise. Tu peux aussi revenir depuis l’historique." :
      "Deux réponses complètes du même type sont nécessaires pour comparer et décider."}</p>
    {essai.rapports.some(r => r.statut === "WAITING_PROVIDER") && <p>Vérifie le fournisseur, le budget et le mode de connexion approuvé avant de poursuivre.</p>}
    {essai.rapports.some(r => r.statut === "WAITING_APPROVAL") && <p>La politique du projet demande une validation dans le centre de missions.</p>}
    {COTES.map(i => {
      const r = essai.rapports[ordre[i]];
      return <details className="rlab-deplier" key={i}>
        <summary>Réponse {lettres[i]} · {statut(r.statut)}{r.revue === "refusee" && " · Format refusé"}
          {r.tronque && " · Texte tronqué"}</summary>
        {r.texte ? <div className="rlab-document">{r.texte}</div> : <p>Aucun rapport remis.</p>}
        {!masque && r.mesures.tentatives > 0 && <p>Durée · {duree(r.mesures.duree_ms)} · Jetons · {nombre(jetons(r.mesures))}
          {" "}· Coût API (USD) · {cout(r.mesures.micro_usd)}</p>}
      </details>;
    })}
    {confirmation && ouvert ? <div className="rlab-ligne"><p>Arrêter les analyses restantes ?</p>
      <button disabled={occupe} onClick={() => confirmer(false)}>Poursuivre</button>
      <button disabled={occupe} onClick={annuler}>Confirmer l’arrêt</button>
    </div> : <div className="rlab-ligne">
      {ouvert && <button onClick={() => confirmer(true)}>Arrêter l’essai</button>}
      <button disabled={occupe} onClick={actualiser}><RefreshCw size={15}/>Actualiser</button>
    </div>}
  </div>;
}

function pret(e: Essai) {
  return e.statut === "SUCCEEDED" && e.rapports.every(r => r.revue === "acceptee" && r.texte && !r.tronque)
    && e.rapports[0].factice === e.rapports[1].factice;
}

export function Laboratoire(p: Props) {
  const { source, bibliotheque, modifie, suspendu } = p;
  const service = useMemo(() => serviceLaboratoire(source), [source]);
  const [etat, poser] = useState<Etat>();
  const [essai, afficher] = useState<Essai>();
  const [vue, aller] = useState<Vue>("synthese");
  const [erreur, signaler] = useState("");
  const [occupe, bloquer] = useState(false);
  const [chargement, attendre] = useState(true);
  const [masque, masquer] = useState(false);
  const [ordre, ordonner] = useState<Paire<Cote>>([0, 1]);
  const [revelation, reveler] = useState("");
  const [preuve, examiner] = useState<{ cote: Cote; indice?: number }>({ cote: 0 });
  const [reprise, reprendre] = useState<Essai>();
  const [revision, reviser] = useState<Revision>();
  const [quitter, confirmerSortie] = useState<"historique" | "nouveau" | "equipe">();
  const debut = useRef({ id: p.initiale, version: p.version, sources: p.sources, comparaison: p.equipe?.comparaison });
  const cadre = useRef<HTMLDivElement>(null);
  const lecture = useRef<AbortController | undefined>(undefined);
  const ecriture = useRef(false);

  const melanger = useCallback((actif: boolean) => {
    reveler("");
    masquer(actif);
    ordonner(actif && crypto.getRandomValues(new Uint8Array(1))[0]! < 128 ? [1, 0] : [0, 1]);
    examiner({ cote: 0 });
  }, []);

  const utiliser = useCallback((e: Essai, aveugle = false) => {
    signaler(""); afficher(e); melanger(aveugle); aller("synthese"); modifie(e.mission_id === LOCAL_ID);
    confirmerSortie(undefined); reprendre(undefined); reviser(undefined);
  }, [melanger, modifie]);

  const charger = useCallback(async (destination: "initiale" | "historique" | "essai", mid?: string, aveugle = false) => {
    lecture.current?.abort();
    const controle = new AbortController();
    lecture.current = controle;
    attendre(true); signaler("");
    try {
      const h = await service.historique(controle.signal);
      if (controle.signal.aborted) return;
      poser(h);
      const { id, sources, version } = debut.current;
      if (destination === "initiale" && debut.current.comparaison) { aller("nouveau"); return; }
      if (destination === "historique") {
        afficher(ancien => h.essais.some(e => e.mission_id === ancien?.mission_id) ? ancien : undefined);
        modifie(false); aller("historique"); return;
      }
      const carte = sources.find(o => o.id === id);
      const mission = carte?.mission?.laboratoire ? carte.mission_id : null;
      const cible = mid ?? (!version && id ? mission ?? h.essais.find(e => e.source_id === id)?.mission_id :
        !version ? h.essais[0]?.mission_id : undefined);
      if (!cible) { aller("nouveau"); return; }
      const e = await service.ouvrir(cible, controle.signal);
      if (!controle.signal.aborted) utiliser(e, aveugle);
    } catch (e) {
      if (!controle.signal.aborted) { afficher(undefined); signaler(message(e)); aller("historique"); }
    } finally { if (!controle.signal.aborted) attendre(false); }
  }, [service, utiliser, modifie]);

  useEffect(() => {
    void charger("initiale");
    return () => lecture.current?.abort();
  }, [charger]);

  const mid = essai?.mission_id;
  useLayoutEffect(() => {
    if (suspendu) return;
    const dialogue = cadre.current?.closest("dialog");
    if (dialogue) { dialogue.scrollTop = 0; dialogue.querySelector<HTMLElement>("#ra-titre")?.focus(); }
  }, [vue, mid, suspendu, chargement]);
  useLayoutEffect(() => {
    if (erreur && !suspendu) cadre.current?.querySelector<HTMLElement>("[role=alert]")?.focus();
  }, [erreur, suspendu, chargement]);

  useEffect(() => {
    if (!mid || essai?.statut !== "OPEN" || vue !== "synthese" || suspendu || chargement || occupe) return;
    const c = new AbortController();
    let timer: number;
    const relire = async () => {
      if (!document.hidden) {
        try {
          const courant = await service.ouvrir(mid, c.signal);
          if (!c.signal.aborted) {
            afficher(courant); signaler("");
            if (courant.statut !== "OPEN") poser(h => h && {
              ...h, essais: h.essais.map(x => x.mission_id !== mid ? x : { ...x, statut: courant.statut,
                simulation: courant.rapports.some(r => r.factice), verdict: courant.verdicts[0] ?? null }),
            });
          }
          if (courant.statut !== "OPEN") return;
        } catch (e) {
          if (!c.signal.aborted) signaler(message(e));
          return;
        }
      }
      if (!c.signal.aborted) timer = window.setTimeout(relire, 3000);
    };
    timer = window.setTimeout(relire, 2500);
    return () => { c.abort(); clearTimeout(timer); };
  }, [service, mid, essai?.statut, vue, suspendu, chargement, occupe]);

  async function ecrire(action: () => Promise<void>) {
    if (ecriture.current || suspendu) return;
    ecriture.current = true; p.occuper(true); bloquer(true); signaler("");
    try { await action(); }
    catch (e) { signaler(message(e)); }
    finally { ecriture.current = false; p.occuper(false); bloquer(false); }
  }
  function lancer(d: Lancement, aveugle: boolean) {
    void ecrire(async () => {
      const r = await service.lancer(d);
      modifie(false); reprendre(undefined);
      await charger("essai", r.mission_id, aveugle);
    });
  }
  function enregistrer(d: Decision) {
    if (!essai) return;
    void ecrire(async () => {
      const precedent = essai.verdicts[0];
      const avis = mid === LOCAL_ID ? precedent && precedent.choix === d.choix && precedent.motif === d.motif ?
        precedent : { ...d, revision: d.revision + 1, cree: Date.now() / 1000 } : await service.decider(d);
      const verdicts = avis.revision === precedent?.revision ? essai.verdicts : [avis, ...essai.verdicts].slice(0, 10);
      utiliser({ ...essai, verdicts });
      if (masque && (d.choix === "a" || d.choix === "b")) {
        const variante = d.choix === "a" ? 0 : 1;
        reveler("Ta réponse " + lettres[ordre.indexOf(variante)] + " correspond à la variante " + lettres[variante] + ".");
      }
      poser(h => h && { ...h, essais: h.essais.map(x => x.mission_id === mid ? { ...x, verdict: avis } : x) });
    });
  }

  const diagnostics = useMemo(() => {
    if (!essai || !pret(essai)) return;
    const corpus = indexer(essai.source, essai.passages);
    return COTES.map(i => analyser(corpus, essai.rapports[i].texte, essai.plan.attendus,
      retrouver(bibliotheque.versions, essai.plan.variantes[i].atelier))) as Paire<Diagnostic>;
  }, [essai?.plan, essai?.rapports, essai?.source, essai?.passages, essai?.statut, bibliotheque.versions]);
  const resultat = essai && diagnostics && { essai, versions: bibliotheque.versions, diagnostics, masque, ordre };
  const historique = () => void charger("historique");
  const retour = () => { signaler(""); aller(essai ? "synthese" : "historique"); modifie(mid === LOCAL_ID); };
  const nouveau = (base?: Essai, candidate?: Revision) => {
    signaler(""); reprendre(base); reviser(candidate);
    aller(base && [LOCAL_ID, EXEMPLE_ID].includes(base.mission_id) ? "edition" : "nouveau");
  };
  const inspecter = (cote: Cote, indice?: number) => { examiner({ cote, indice }); aller("preuves"); };
  const actualiser = () => void charger("essai", mid, masque);
  const exemple = mid === EXEMPLE_ID;
  const local = mid === LOCAL_ID;
  const dernier = essai?.verdicts[0];
  const simulation = essai?.rapports.some(r => r.factice);
  function naviguer(vers: "historique" | "nouveau" | "equipe") {
    if (local && !quitter) { confirmerSortie(vers); return; }
    if (local) { afficher(undefined); modifie(false); confirmerSortie(undefined); }
    if (vers === "equipe") p.equipe?.retour();
    else if (vers === "historique") historique();
    else nouveau();
  }

  return <div className="rlab-racine" ref={cadre}>
    {p.equipe && !suspendu && !quitter && vue !== "nouveau" && vue !== "edition" &&
      vue !== "decision" && vue !== "ameliorer" &&
      <button type="button" className="rd-vers-equipe" disabled={occupe} onClick={() => naviguer("equipe")}>
        <UsersRound size={15}/>Revenir à mon équipe</button>}
    {erreur && <div role="alert" tabIndex={-1} className="cx-erreur">{erreur}
      {vue !== "nouveau" && vue !== "edition" &&
        <button type="button" onClick={historique} disabled={occupe}>Recharger l’historique</button>}</div>}
    {bibliotheque.erreur && <div role="alert" className="cx-erreur">{bibliotheque.erreur}
      <button type="button" onClick={bibliotheque.actualiser}>Relire les versions</button></div>}
    {chargement ? <p className="ra-vide" role="status">Lecture des essais…</p> :
      !etat ? null : vue === "nouveau" || vue === "edition" ?
        <Preparation source={source} service={service} historique={etat} sources={p.sources} titres={p.titres}
          initiale={p.initiale} version={p.version} versions={bibliotheque.versions} reprendre={reprise} revision={revision}
          edition={vue === "edition"} comparaison={!reprise && !essai ? p.equipe?.comparaison : undefined}
          occupe={occupe} suspendu={suspendu} modifie={modifie} retour={!reprise && !essai && p.equipe ? p.equipe.retour : retour}
          effacerErreur={() => signaler("")}
          lancer={lancer} lire={utiliser}/> :
      vue === "historique" || !essai ?
        <Historique etat={etat} ouvrir={id => void charger("essai", id)} actualiser={historique}
          nouveau={() => nouveau()} retour={essai && retour} suspendu={suspendu}/> :
      vue === "decision" && resultat ?
        <Arbitrage {...resultat} enregistrer={enregistrer} occupe={occupe} suspendu={suspendu} retour={retour}/> :
      vue === "ameliorer" && resultat ?
        <Ameliorer {...resultat} atelier={p.atelier && ((a, id, cote) =>
          p.atelier?.(a, id, version => nouveau(essai, { cote, version })))} suspendu={suspendu} retour={retour}/> :
      <>
        <section className="rlab-corps">
          <div className="rlab-outils">
            {resultat && <div className="rlab-seg" role="group" aria-label="Détail de la comparaison">
              <button type="button" aria-pressed={vue === "synthese"} onClick={retour}>{masque ? "Réponses" : "Synthèse"}</button>
              <button type="button" aria-pressed={vue === "preuves"} disabled={masque} onClick={() => inspecter(0)}>Preuves</button>
              <button type="button" aria-pressed={vue === "mesures"} disabled={masque} onClick={() => aller("mesures")}>Mesures</button>
            </div>}
            <div className="rlab-actions">
              {resultat && <button type="button" title={masque ? "Révéler les profils" : "Lecture à l’aveugle"}
                aria-label="Lecture à l’aveugle" aria-pressed={masque} onClick={() => { melanger(!masque); aller("synthese"); }}>
                {masque ? <Eye/> : <EyeOff/>}<span>{masque ? "Révéler" : "À l’aveugle"}</span>
              </button>}
              <button type="button" aria-label="Historique des essais" title="Historique des essais" onClick={() => naviguer("historique")}>
                <History/><span>Historique</span>
              </button>
              <button type="button" className="rlab-nouveau" onClick={() => naviguer("nouveau")}><Plus/>Nouvel essai</button>
            </div>
          </div>
          <details className="rlab-objectif">
            <summary><Target size={17}/><strong>{essai.plan.objectif}</strong>
              <small>{essai.plan.attendus.length} critère{essai.plan.attendus.length !== 1 && "s"} · {essai.passages.length + 1} source{!!essai.passages.length && "s"}</small>
              <ChevronDown size={16}/></summary>
            <ol>{essai.plan.attendus.map(x => <li key={x}>{x}</li>)}</ol>
            <div className="rlab-document">{essai.source}</div>
            {essai.passages.map(p => <p key={p.id}>{p.citation} · {p.extrait}</p>)}
          </details>
          {!resultat ? <EnCours essai={essai} ordre={ordre} masque={masque} occupe={occupe} actualiser={actualiser}
            annuler={() => void ecrire(async () => {
            await source.annulerMission(essai.mission_id);
            await charger("essai", essai.mission_id);
          })}/> : vue === "preuves" ?
            <Preuves {...resultat} initial={preuve.cote} indice={preuve.indice}/> : vue === "mesures" ?
            <Mesures {...resultat} essais={etat.essais} inspecter={inspecter}/> :
            <><Synthese {...resultat} inspecter={inspecter} mesurer={() => aller("mesures")}/>{!masque && <Methode/>}</>}
          {!masque && dernier && <div className="rlab-avis" role="status">
            <Check size={16}/><span>{revelation && <>{revelation} </>}Décision · {CHOIX[dernier.choix]} · {MOTIFS[dernier.motif]} · {dateCourte(dernier.cree)}</span>
            {!local && p.direction && dernier.motif !== "incertain" && ["a", "b"].includes(dernier.choix)
              && etat.essais.some(x => x.mission_id === mid)
              && (!p.equipe || p.equipe.comparaison.source_id === essai.plan.source_id)
              && p.titres.has(exemple ? "BO-demo-note" : essai.plan.source_id) &&
              <button type="button" disabled={occupe} onClick={() =>
                p.direction?.(exemple ? "BO-demo-note" : essai.plan.source_id, essai.mission_id)}>
                <UsersRound size={15}/>Composer une équipe</button>}
          </div>}
        </section>
        {!suspendu && quitter && <footer className="cx-pied rlab-pied">
          <span role="alert">Effacer les textes locaux ?</span>
          <button type="button" onClick={() => confirmerSortie(undefined)}>Garder</button>
          <button type="button" className="cx-danger" onClick={() => naviguer(quitter)}>Effacer</button>
        </footer>}
        {!suspendu && !quitter && <footer className="cx-pied rlab-pied">
          <span className="rlab-origine">{exemple ? "Exemple · mesures fictives" : local ? "Lecture locale" :
            simulation ? "Simulation" : "Essai du " + dateCourte(essai.cree)}</span>
          {!masque && <button type="button" onClick={() => nouveau(essai)} disabled={occupe}>
            {local || exemple ? <PencilLine size={15}/> : <ScanText size={15}/>}
            {local ? "Modifier" : exemple ? "Modifier l’exemple" : "Rejouer"}</button>}
          {resultat && <>{!masque && <button type="button" onClick={() => aller("ameliorer")} disabled={occupe}>
            <Sparkles size={15}/>Améliorer</button>}
            <button type="button" className="cx-sauver" onClick={() => aller("decision")} disabled={occupe}>
              <Check size={16}/>{dernier && !masque ? "Réviser" : "Décider"}</button></>}
        </footer>}
      </>}
  </div>;
}
