import { ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, EyeOff, FileText, FlaskConical, LockKeyhole, Plus, Search, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Source } from "../api";
import { reference } from "../automatisations/atelier-moteur";
import { COMPETENCES, PAR_ROLE, SPECIALITES } from "../automatisations/competences";
import { ROLES } from "../automatisations/Parcours";
import { EQUIPE } from "../automatisations/strategie";
import type { Competence, PassageMemoire, RoleAuto, VersionAtelier } from "../automatisations/types";
import { operation } from "../conversations/texte";
import { ChoisirCarte, SEUIL_RECHERCHE } from "../relations/ChoisirCarte";
import type { ObjetBoard } from "../types";
import { FOURNISSEURS, lettres } from "./affichage";
import { experience } from "./conseils";
import { verifierPlan } from "./contrat";
import { INITIALES, local } from "./simulation";
import { COTES, type Apercu, type Cote, type Essai, type Fournisseur, type Historique, type Lancement,
  type ComparaisonEquipe, type Paire, type Plan, type Revision, type ServiceLaboratoire, type Variante } from "./types";

type Props = {
  source: Source; service: ServiceLaboratoire; historique: Historique; sources: ObjetBoard[]; titres: Map<string, string>;
  initiale?: string; versions: VersionAtelier[]; version?: VersionAtelier; reprendre?: Essai; edition: boolean;
  comparaison?: ComparaisonEquipe;
  revision?: Revision; occupe: boolean; suspendu: boolean; modifie(v: boolean): void; retour(): void; effacerErreur(): void;
  lancer(d: Lancement, masque: boolean): void; lire(essai: Essai, masque: boolean): void;
};

function variante(v: VersionAtelier, fournisseur: Fournisseur): Variante {
  return { fournisseur, role: v.role, competence: v.competence, atelier: reference(v) };
}

function initial(p: Props): Paire<Variante> {
  if (p.reprendre) {
    if (!p.revision) return p.reprendre.plan.variantes;
    const temoin = p.reprendre.plan.variantes[p.revision.cote];
    return [temoin, variante(p.revision.version, temoin.fournisseur)];
  }
  const v = p.version;
  const disponibles = p.historique.connexions.filter(f => !f.raison).sort((a, b) =>
    Number(a.payant) - Number(b.payant) || Number(a.fournisseur === "factice") - Number(b.fournisseur === "factice"));
  const premier = disponibles[0]?.fournisseur ?? "factice";
  if (p.comparaison) {
    const fournisseur = disponibles.find(f => f.fournisseur === "factice")?.fournisseur ?? premier;
    const [a, b] = p.comparaison.profils;
    return [{ ...a, fournisseur }, { ...b, fournisseur }];
  }
  if (v) {
    const autre = p.versions.filter(x => x.id === v.id && x.version !== v.version)
      .sort((a, b) => Math.abs(v.version - a.version) - Math.abs(v.version - b.version))[0];
    const base = autre ? variante(autre, premier) : { role: v.role, competence: v.competence, fournisseur: premier };
    return [base, variante(v, premier)];
  }
  const second = disponibles.find(f => f.fournisseur !== premier && f.fournisseur !== "factice" && !f.payant);
  if (premier !== "factice" && second) return [{ ...INITIALES[0], fournisseur: premier }, { ...INITIALES[0], fournisseur: second.fournisseur }];
  return [{ ...INITIALES[0], fournisseur: premier }, { ...INITIALES[1], fournisseur: premier }];
}

function Profil({ i, v, historique, versions, changer, local }: {
  i: Cote; v: Variante; historique: Historique; versions: VersionAtelier[]; changer(v: Variante): void; local: boolean;
}) {
  const version = v.atelier;
  const cle = (ref: { id: string; version: number }) => ref.id + "/" + ref.version;
  const liste = versions.filter(x => x.role === v.role).sort((a, b) => a.nom.localeCompare(b.nom, "fr") || b.version - a.version);
  return <div className="rlab-config" data-cote={i}>
    <strong><i>{lettres[i]}</i>Variante {lettres[i]}</strong>
    <div className="rlab-selecteurs">
      {!local && <label>Fournisseur
        <select aria-label={"Fournisseur " + lettres[i]} value={v.fournisseur}
          onChange={e => changer({ ...v, fournisseur: e.target.value as Fournisseur })}>
          {historique.connexions.map(f => <option key={f.fournisseur} disabled={!!f.raison} value={f.fournisseur}>
            {FOURNISSEURS[f.fournisseur]}{f.payant && " · Payant"}{f.raison && " · " + f.raison}</option>)}
        </select>
      </label>}
      <label>Rôle
        <select aria-label={"Rôle " + lettres[i]} value={v.role} onChange={e => {
          const role = e.target.value as RoleAuto;
          changer({ fournisseur: v.fournisseur, role, competence: PAR_ROLE[role] });
        }}>{EQUIPE.map(r => <option key={r} value={r}>{ROLES[r].nom}</option>)}</select>
      </label>
    </div>
    <label>Compétence et version
      <select aria-label={"Compétence " + lettres[i]} value={version ? cle(version) : v.competence}
        onChange={e => {
          const choix = liste.find(x => cle(x) === e.target.value);
          changer(choix ? variante(choix, v.fournisseur) :
            { fournisseur: v.fournisseur, role: v.role, competence: e.target.value as Competence });
        }}>
        {!!liste.length && <optgroup label="Atelier du projet">{liste.map(x =>
          <option key={cle(x)} value={cle(x)}>{x.nom} · v{x.version}</option>)}</optgroup>}
        <optgroup label="Compétences de base">{SPECIALITES.map(c =>
          <option key={c} value={c}>{COMPETENCES[c].nom}</option>)}</optgroup>
      </select>
    </label>
  </div>;
}

function Memoire({ source, plan, passages, changer }: {
  source: Source; plan: Plan; passages: PassageMemoire[]; changer(p: PassageMemoire[]): void;
}) {
  const [q, chercher] = useState("");
  const [resultats, afficher] = useState<PassageMemoire[]>();
  const [erreur, alerter] = useState("");
  const [lecture, lire] = useState(false);
  const controle = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => controle.current?.abort(), []);
  async function rechercher() {
    controle.current?.abort();
    const c = new AbortController();
    controle.current = c;
    alerter(""); lire(true);
    try {
      const a = plan.variantes[0];
      const r = await source.memoireOrchestre({ source_id: plan.source_id, role: a.role, competence: a.competence,
        ...(a.atelier && { atelier: a.atelier }), nom: plan.objectif, consigne: "", preuves: plan.preuves, recherche: q }, c.signal);
      if (!c.signal.aborted) {
        afficher(r.propositions);
        if (r.selection.length !== passages.length) alerter("Un extrait retenu a changé. Retire-le et choisis-le à nouveau.");
      }
    } catch (e) {
      if (!c.signal.aborted) alerter(e instanceof Error ? e.message : "Recherche impossible.");
    } finally { if (!c.signal.aborted) lire(false); }
  }
  const retenus = new Set(passages.map(p => p.id));
  return <details className="rlab-deplier">
    <summary><BookOpen size={15}/>Mémoire commune · {passages.length} / 3<ChevronDown size={15}/></summary>
    <p>La variante A guide la recherche. Seuls les passages cochés seront joints aux deux documents.</p>
    <div className="rlab-recherche"><input value={q} aria-label="Chercher un passage" placeholder="Chercher dans ce projet"
      maxLength={120} onChange={e => chercher(e.target.value)} onKeyDown={e => {
        if (e.key === "Enter") { e.preventDefault(); void rechercher(); }
      }}/>
      <button type="button" disabled={lecture || !plan.source_id} onClick={() => void rechercher()}><Search size={16}/>Chercher</button>
    </div>
    {erreur && <p role="alert">{erreur}</p>}
    {resultats && !resultats.length && <p>Aucun autre passage trouvé.</p>}
    {[...passages, ...(resultats ?? []).filter(p => !retenus.has(p.id))].map(p => {
      const actif = retenus.has(p.id);
      return <button type="button" key={p.id} className="rlab-passage" disabled={lecture || (!actif && passages.length === 3)}
        aria-pressed={actif} onClick={() => changer(actif ? passages.filter(t => t.id !== p.id) : [...passages, p])}>
        {actif ? <Check/> : <Plus/>}<span>{p.citation}<small>{p.extrait}</small></span>{actif && <X/>}
      </button>;
    })}
  </details>;
}

export function Preparation(p: Props) {
  const base = p.reprendre, numero = base?.plan.source_id ?? p.initiale;
  const [id, selectionner] = useState(numero ?? p.sources.find(o => o.type === "note" && !o.verrouille)?.id
    ?? p.sources.find(o => !o.verrouille)?.id ?? "");
  // Garder les champs saisis hors ligne indépendants du formulaire qui peut partir au serveur.
  const [commun, decrire] = useState({ objectif: base?.plan.objectif ?? p.comparaison?.objectif ?? "",
    attendus: base?.plan.attendus.join("\n") ?? "" });
  const [prive, editer] = useState(p.edition || p.comparaison ? commun : { objectif: "", attendus: "" });
  const [variantes, configurer] = useState<Paire<Variante>>(() => initial(p));
  const [selection, choisir] = useState<PassageMemoire[]>(() => base?.passages ?? []);
  const [textes, saisir] = useState<Paire<string>>(() => p.revision && p.edition ?
    [base?.rapports[p.revision.cote].texte ?? "", ""] : p.edition ?
    [base?.rapports[0].texte ?? "", base?.rapports[1].texte ?? ""] : ["", ""]);
  const [source, coller] = useState(p.edition ? base?.source ?? "" : "");
  const [masque, masquer] = useState(false);
  const [bilan, montrer] = useState<{ apercu: Apercu; envoi: Lancement }>();
  const [erreur, alerter] = useState("");
  const [lecture, attendre] = useState(false);
  const [accord, accepter] = useState(false);
  const [abandon, confirmer] = useState(false);
  const [change, marquer] = useState(false);
  const controle = useRef<AbortController | undefined>(undefined);
  const cadre = useRef<HTMLElement>(null);
  const connecte = p.historique.connexions.some(f => !f.raison);
  const [horsLigne, basculer] = useState(p.edition || !connecte || !p.sources.length);
  const { objectif, attendus } = horsLigne ? prive : commun;
  const rediger = horsLigne ? editer : decrire;
  const passages = horsLigne && !p.edition ? [] : selection;
  const plan: Plan = { source_id: horsLigne ? "BO-demo-local" : id, objectif: objectif.trim().normalize("NFC"),
    attendus: attendus.split("\n").map(t => t.trim().normalize("NFC")).filter(Boolean),
    preuves: passages.map(({ id, empreinte }) => ({ id, empreinte })), variantes };
  useEffect(() => () => controle.current?.abort(), []);
  useLayoutEffect(() => {
    const dialogue = cadre.current?.closest("dialog");
    if (dialogue) { dialogue.scrollTop = 0; dialogue.querySelector<HTMLElement>("#ra-titre")?.focus(); }
  }, [!!bilan]);
  const enCours = p.occupe || lecture;
  const actuelle = p.sources.find(o => o.id === id);
  const v = p.revision?.version;
  const versions = v && !p.versions.some(x => x.id === v.id && x.version === v.version) ? [v, ...p.versions] : p.versions;
  const bloquee = !horsLigne && (!actuelle || !!actuelle.verrouille || variantes.some(v =>
    !p.historique.connexions.some(f => f.fournisseur === v.fournisseur && !f.raison)));
  function modifier() {
    confirmer(false); marquer(true); p.modifie(true); alerter("");
  }
  function changerSource(nouvelle: string) {
    if (nouvelle === id) return;
    selectionner(nouvelle); choisir([]); modifier();
  }
  function retour() {
    p.effacerErreur();
    if (bilan) { montrer(undefined); accepter(false); alerter(""); return; }
    if (change && !abandon) { confirmer(true); return; }
    p.modifie(false); p.retour();
  }

  async function preparer() {
    if (enCours) return;
    alerter("");
    try {
      verifierPlan(plan, horsLigne);
      if (horsLigne) {
        if (!source.trim() || textes.some(s => !s.trim())) throw new Error("Ajoute un texte de référence et les deux réponses à comparer.");
        p.lire(local(plan, source, textes, passages), masque);
        return;
      }
      const c = new AbortController();
      controle.current?.abort();
      controle.current = c;
      attendre(true);
      const apercu = await p.service.preparer(plan, c.signal);
      if (!c.signal.aborted) montrer({ apercu, envoi: { operation_id: operation(), empreinte: apercu.empreinte, plan, confirmer: true } });
    } catch (err) {
      if (!controle.current?.signal.aborted) alerter(err instanceof Error ? err.message : "Préparation impossible.");
    } finally {
      if (!controle.current?.signal.aborted) attendre(false);
    }
  }

  return <>
    <section className="rlab-corps rlab-preparation" ref={cadre}>
      {bilan ? <>
        <h3>Relire les deux documents</h3>
        <p>{p.source.demo ? "La démo sélectionne des extraits selon les mots-clés de chaque compétence. Aucun modèle ne sera appelé." :
          "Une mission apparaîtra sur le Board. Chaque variante dispose d’un essai, sans outil."}
          {" "}Les critères de réussite restent dans le laboratoire.</p>
        <div className="rlab-paire">
          {COTES.map(i => <section key={i} className="rlab-config" data-cote={i}>
            <strong><i>{lettres[i]}</i>{FOURNISSEURS[variantes[i].fournisseur]}{bilan.apercu.payants[i] && " · Payant"}</strong>
            <div tabIndex={0} className="rlab-document">{bilan.apercu.documents[i]}</div>
          </section>)}
        </div>
        {bilan.apercu.payants.some(Boolean) && <p role="alert">Une connexion payante est sélectionnée. Cet essai peut entraîner des frais.</p>}
        <label className="rlab-case">
          <input type="checkbox" checked={accord} disabled={enCours} onChange={e => accepter(e.target.checked)}/>
          {p.source.demo || variantes[0].fournisseur === "factice" ? "Je confirme cette simulation." :
            "J’autorise l’envoi de ces documents aux fournisseurs indiqués."}
        </label>
      </> : <>
        <div className="rlab-ligne">
          <h3>{p.comparaison ? "Comparer deux spécialités" : p.revision ? "Tester la nouvelle version" :
            p.edition ? "Modifier le cas local" : "Nouvel essai"}</h3>
          {!p.edition && <div className="rlab-seg" role="group" aria-label="Mode de comparaison">
            <button type="button" aria-pressed={!horsLigne} disabled={!connecte || enCours || !p.sources.length}
              onClick={() => { basculer(false); alerter(""); }}>Sur le Board</button>
            <button type="button" aria-pressed={horsLigne} disabled={enCours} onClick={() => {
              basculer(true); alerter("");
            }}>Coller deux réponses</button>
          </div>}
        </div>
        {p.revision && <p>Le profil de référence est en A et la nouvelle version en B. {p.edition ?
          "Colle la nouvelle réponse pour les comparer." : "Relis les documents avant de lancer un nouvel essai."}</p>}
        {horsLigne && <p className="rlab-prive"><LockKeyhole size={15}/>
          {!connecte ? "Aucune connexion disponible. " : !p.sources.length ? "Aucune carte source. " : ""}
          Les textes restent dans cet onglet. Fermer le laboratoire les efface.</p>}
        <fieldset disabled={enCours} className="at-champs rlab-formulaire"
          onChange={e => {
            // La simple recherche dans le sélecteur de cartes ne modifie pas l’essai.
            if (e.target instanceof Element && !e.target.closest(".cx-recherche")) modifier();
          }}
          onPaste={e => {
            const champ = e.target;
            if (!(champ instanceof HTMLTextAreaElement || champ instanceof HTMLInputElement) || champ.maxLength < 0) return;
            const disponible = champ.maxLength - champ.value.length + (champ.selectionEnd ?? 0) - (champ.selectionStart ?? 0);
            if (e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").length > disponible) {
              e.preventDefault();
              alerter("Texte trop long. Aucun contenu collé. Ce champ accepte jusqu’à " +
                champ.maxLength.toLocaleString("fr-FR") + " caractères.");
            }
          }}>
          <div className="rlab-grille">
            <div className="at-champs">
              {!horsLigne && (p.sources.length > SEUIL_RECHERCHE ?
                <ChoisirCarte nom="Carte source" valeur={id} vide={id ? "Carte indisponible" : "Choisir une carte"}
                  cartes={p.sources} etiquettes={p.titres} obligatoire desactive={enCours} icone={<FileText size={16}/>}
                  indisponible={o => o.verrouille ? "Verrouillée" : ""} changer={changerSource}/> :
                <label>Carte source<select aria-label="Carte source" value={id} onChange={e => changerSource(e.target.value)}>
                {!actuelle && <option value={id} disabled>Carte indisponible</option>}
                {p.sources.map(o => <option key={o.id} value={o.id} disabled={!!o.verrouille}>
                  {p.titres.get(o.id)}{o.verrouille ? " · Verrouillée" : ""}</option>)}
              </select></label>)}
              <label>Objectif commun<input aria-label="Objectif commun" value={objectif} maxLength={160}
                placeholder="Ex. Résumer les décisions de lancement" onChange={e => rediger({ objectif: e.target.value, attendus })}/></label>
              <label><span>Critères de réussite<small>{plan.attendus.length} / 8</small></span>
                <textarea aria-label="Critères de réussite" rows={4} maxLength={1287} placeholder={"Un sujet par ligne\nBudget du pilote\nDate de lancement"}
                  value={attendus} onChange={e => rediger({ objectif, attendus: e.target.value })}/>
              </label>
              <small>Un point par ligne. Ces critères servent à la relecture et restent invisibles pour les agents.</small>
            </div>
            <div className="at-champs">
              {COTES.map(i => <Profil key={i} i={i} v={variantes[i]} historique={p.historique} versions={versions} local={horsLigne}
                changer={v => configurer(i === 0 ? [v, variantes[1]] : [variantes[0], v])}/>)}
            </div>
          </div>
          {horsLigne ? <>
            <label>Texte de référence<textarea rows={3} maxLength={8000} value={source} onChange={e => coller(e.target.value)}/></label>
            {!!passages.length && <details className="rlab-deplier"><summary>Extraits du cas · {passages.length}</summary>
              {passages.map(p => <p key={p.id}>{p.citation} · {p.extrait}</p>)}</details>}
            <div className="rlab-paire">{COTES.map(i => <label key={i}>Réponse {lettres[i]}
              <textarea aria-label={"Réponse " + lettres[i]} rows={5} maxLength={24000} value={textes[i]}
                onChange={e => saisir(i === 0 ? [e.target.value, textes[1]] : [textes[0], e.target.value])}/></label>)}</div>
          </> : <Memoire key={id} source={p.source} plan={plan} passages={passages} changer={x => { modifier(); choisir(x); }}/> }
          <label className="rlab-case"><input type="checkbox" checked={masque} onChange={e => masquer(e.target.checked)}/>
            <EyeOff size={15}/>Mélanger et masquer les profils au moment de lire les réponses</label>
        </fieldset>
        {!horsLigne && <p>{experience(variantes)}</p>}
        {bloquee && <p role="alert">Vérifie la disponibilité de la carte et des fournisseurs avant l’essai.</p>}
      </>}
      {erreur && <p role="alert">{erreur}</p>}
    </section>
    {!p.suspendu && <footer className="cx-pied rlab-pied">
      {abandon ? <>
        <span>Abandonner cet essai ?</span>
        <button type="button" onClick={() => confirmer(false)}>Garder</button>
        <button type="button" className="cx-danger" onClick={retour}>Abandonner</button>
      </> : <>
        <button type="button" disabled={enCours} onClick={retour}><ArrowLeft size={15}/>
          {bilan ? "Modifier" : p.comparaison ? "Mon équipe" : "Retour"}</button>
        {bilan ? <button type="button" className="cx-sauver" disabled={enCours || !accord}
          onClick={() => p.lancer(bilan.envoi, masque)}><FlaskConical size={16}/>
          {p.source.demo || variantes[0].fournisseur === "factice" ? "Lancer la simulation" : "Lancer les deux analyses"}
        </button> : <button type="button" className="cx-sauver" disabled={enCours || bloquee}
          onClick={() => void preparer()}>{horsLigne ? "Comparer localement" : "Relire avant envoi"}<ArrowRight size={15}/></button>}
      </>}
    </footer>}
  </>;
}
