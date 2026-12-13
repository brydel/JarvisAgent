import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, CircleCheck, CircleX, FlaskConical, History,
  LockKeyhole, PenLine, Plus, RotateCcw, UsersRound } from "lucide-react";
import type { Source } from "../api";
import type { Amelioration } from "../laboratoire/types";
import { ROLES } from "./Parcours";
import { COMPETENCES, PAR_ROLE, SPECIALITES } from "./competences";
import { erreurFiche, normaliserFiche } from "./atelier-contrat";
import { courantes, EXEMPLE, ficheDe, reference, retrouver, TEMOIN, verifierTexte } from "./atelier-moteur";
import type { Bibliotheque } from "./bibliotheque";
import { EQUIPE } from "./strategie";
import type { Competence, FicheAtelier, ReferenceAtelier, RoleAuto, VersionAtelier } from "./types";

type Etape = "creation" | "essai" | "partage" | "publie" | "bibliotheque";
type Props = {
  source: Source; bibliotheque: Bibliotheque; blocage: string; suspendu: boolean; titre: string;
  roles: RoleAuto[]; modifie: boolean; modifier(v: boolean): void; occuper(v: boolean): void;
  registre(): void; appliquer(v: VersionAtelier): void;
  proposition?: Amelioration; comparer?(v: VersionAtelier): void;
};

function Sceau({ role }: { role: RoleAuto }) {
  const Icone = ROLES[role].icone;
  return <div className="at-sceau" aria-hidden>
    <svg viewBox="-170 -60 340 120" fill="none">
      {[-1, 1].map(sens => <g key={sens} transform={"scale(" + sens + " 1)"}>
        {Array.from({ length: 9 }, (_, i) => <path key={i} d={"M 20 0 C 48 " + (i * 9 - 34) + " 93 " +
          (30 - i * 8) + " 161 0"} opacity={.24 + .055 * i}/>)}
        <circle cx="127" cy="-4" r="2"/><circle cx="161" cy="0" r="1.7"/>
      </g>)}
      {Array.from({ length: 16 }, (_, i) => <path key={i} transform={"rotate(" + i * 22.5 + ")"}
        d="M-4 -19 C-16 -31 -11 -49 0 -55 C12 -47 20 -34 6 -18 Q-4 -13 -4 -19Z"/>)}
    </svg>
    <span><Icone size={22}/></span>
  </div>;
}

function Apercu({ fiche, version, confirmation }: { fiche: FicheAtelier; version?: number; confirmation: boolean }) {
  return <section className="at-apercu" aria-label="Aperçu de la compétence">
    <Sceau key={fiche.role} role={fiche.role}/>
    <small>{ROLES[fiche.role].nom} · {COMPETENCES[fiche.competence].nom}</small>
    <h3>{fiche.nom.trim() || "Ta nouvelle compétence"}</h3>
    <p>{fiche.consigne.trim() || "La consigne apparaîtra ici pendant la rédaction."}</p>
    <div className="at-tags">
      {!!fiche.maximum && <span>{fiche.maximum} mots max.</span>}
      {fiche.requis && <span>Inclure · {fiche.requis}</span>}
      {fiche.interdits && <span>Éviter · {fiche.interdits}</span>}
    </div>
    {(version || confirmation) && fiche.mots && <p>Mots-clés · {fiche.mots}</p>}
    <small className="at-confidentiel">{version ? <><UsersRound size={14}/>Partagée · Version {version}</> :
      <><LockKeyhole size={14}/>Brouillon local</>}</small>
  </section>;
}

function Creation({ fiche, modifier }: { fiche: FicheAtelier; modifier(f: FicheAtelier): void }) {
  const changer = (champs: Partial<FicheAtelier>) => modifier({ ...fiche, ...champs });
  return <div className="at-champs">
    <label>Nom de la compétence<input value={fiche.nom} maxLength={56} placeholder="Ex. Synthèse de lancement"
      onChange={e => changer({ nom: e.target.value })}/></label>
    <div className="at-bases">
      <label>Rôle<select aria-label="Rôle" value={fiche.role} onChange={e => {
        const role = e.target.value as RoleAuto;
        changer({ role, competence: PAR_ROLE[role] });
      }}>{EQUIPE.map(r => <option value={r} key={r}>{ROLES[r].nom}</option>)}</select></label>
      <label>Compétence de base<select aria-label="Compétence de base" value={fiche.competence}
        onChange={e => changer({ competence: e.target.value as Competence })}>
        {SPECIALITES.map(c => <option value={c} key={c}>{COMPETENCES[c].nom}</option>)}
      </select></label>
    </div>
    <label><span>Consigne<small>{Array.from(fiche.consigne).length} / 240</small></span>
      <textarea rows={3} value={fiche.consigne} aria-label="Consigne" maxLength={240}
        placeholder="Quel résultat attends-tu de ce rôle ?"
        onChange={e => changer({ consigne: e.target.value.replace(/[\r\n]+/g, " ") })}/></label>
    <label>Mots-clés<input aria-label="Mots-clés" value={fiche.mots} maxLength={100}
      placeholder="Ex. lancement, décision, équipe" onChange={e => changer({ mots: e.target.value })}/></label>
    <details className="at-contraintes">
      <summary>Contraintes<ChevronDown size={15}/></summary>
      <div>
        <label>Maximum de mots<input aria-label="Maximum de mots" type="number" min={0} max={1000} step={1}
          value={fiche.maximum || ""} placeholder="Sans limite" onChange={e => changer({ maximum: Number(e.target.value) })}/></label>
        <label>Termes requis<input aria-label="Termes requis" value={fiche.requis} maxLength={100}
          onChange={e => changer({ requis: e.target.value })}/></label>
        <label>Termes interdits<input aria-label="Termes interdits" value={fiche.interdits} maxLength={100}
          onChange={e => changer({ interdits: e.target.value })}/></label>
        <p>Jusqu’à six expressions par liste, séparées par des virgules. L’essai ignore la casse et les accents.</p>
      </div>
    </details>
  </div>;
}

function Essai({ fiche, texte, modifier, verifie }: {
  fiche: FicheAtelier; texte: string; modifier(t: string): void; verifie: boolean;
}) {
  const { nombre, tropLong, manquants, presents, valide } = verifierTexte(fiche, texte);
  const controles: [boolean, string][] = [
    [!!nombre && !tropLong, !nombre ? "Saisis une réponse à vérifier." : nombre + (nombre === 1 ? " mot" : " mots") +
      (fiche.maximum ? " sur " + fiche.maximum : " · Longueur libre")],
  ];
  if (fiche.requis) controles.push([!manquants.length, manquants.length ? "Manque · " + manquants.join(", ") : "Termes requis présents"]);
  if (fiche.interdits) controles.push([!presents.length, presents.length ? "À retirer · " + presents.join(", ") : "Aucun terme interdit"]);
  return <div className="at-champs">
    <label>Texte d’essai<textarea aria-label="Texte d’essai" value={texte} maxLength={10000} rows={5}
      onChange={e => modifier(e.target.value)} placeholder="Colle un exemple de réponse à vérifier."/></label>
    <div className="at-controles" aria-live="polite">
      <strong>{verifie ? valide ? "Essai réussi" : "À corriger" : "Contrôles en direct"}</strong>
      {controles.map(([ok, label], index) => <span key={index} data-ok={ok}>
        {ok ? <CircleCheck size={16}/> : <CircleX size={16}/>}{label}</span>)}
    </div>
    <p>Ce test local vérifie la forme du texte. Il ne juge pas le fond et ne lance aucun agent.
      L’exemple reste dans cet onglet.</p>
  </div>;
}

export function Atelier({ source, bibliotheque, blocage, suspendu, titre, roles, modifie, modifier, occuper, registre, appliquer,
  proposition, comparer }: Props) {
  const { versions, erreur: panne, actualiser, prete } = bibliotheque;
  const [etape, aller] = useState<Etape>("creation");
  const [origine, partir] = useState<ReferenceAtelier | undefined>(proposition?.origine);
  const [selection, choisir] = useState<VersionAtelier>();
  const [fiche, remplir] = useState(proposition?.fiche ?? EXEMPLE);
  const [texte, saisir] = useState(proposition?.temoignage ?? TEMOIN);
  const [verifie, verifier] = useState(false);
  const [erreur, signaler] = useState("");
  const [occupe, bloquer] = useState(false);
  const [attente, confirmer] = useState<"registre" | "nouvelle" | "edition">();
  const envoi = useRef(false);
  const cadre = useRef<HTMLDivElement>(null);
  const catalogue = courantes(versions);
  const publie = etape === "publie", liste = etape === "bibliotheque", essai = etape === "essai";
  const active = publie ? selection : liste ? retrouver(versions, selection) ?? catalogue[0] : undefined;
  const derniere = catalogue.find(v => v.id === active?.id);
  const ancienne = !!active && !!derniere && derniere.version > active.version;
  const historique = versions.filter(v => v.id === active?.id);
  const conflit = origine && prete && catalogue.find(v => v.id === origine.id)?.version !== origine.version;
  const doublon = catalogue.some(v => v.id !== origine?.id && v.nom.toLowerCase() === fiche.nom.trim().toLowerCase());
  const probleme = erreurFiche(fiche) || (doublon ? "Ce nom est déjà utilisé dans ce projet." :
    conflit ? "Une autre version a été partagée. Repars de la bibliothèque." : "");
  const pret = verifie && verifierTexte(fiche, texte).valide && !probleme;
  const repart = origine ? "Version " + (origine.version + 1) : "Nouvelle compétence";
  useLayoutEffect(() => {
    const dialogue = cadre.current?.closest("dialog");
    if (dialogue) { dialogue.scrollTop = 0; dialogue.querySelector<HTMLElement>("#ra-titre")?.focus(); }
  }, [etape]);

  function changer(f: FicheAtelier) {
    remplir(f); modifier(true); verifier(false); signaler("");
  }

  function quitter(vers: "registre" | "nouvelle" | "edition") {
    if (modifie && !publie && !attente) { confirmer(vers); return; }
    confirmer(undefined);
    if (vers === "registre") { registre(); return; }
    const origine = vers === "edition" ? derniere : undefined;
    partir(origine && reference(origine));
    remplir(origine && active ? ficheDe(active) : { ...EXEMPLE, nom: "", consigne: "", requis: "", interdits: "", maximum: 0, mots: "" });
    saisir(""); verifier(false); modifier(!!origine); signaler(""); aller("creation");
  }

  async function partager() {
    if (envoi.current || !prete || !pret || etape !== "partage") return;
    envoi.current = true;
    occuper(true); bloquer(true); signaler("");
    try {
      const version = await source.publierCompetence({ fiche: normaliserFiche(fiche), ...(origine && { origine }) });
      choisir(version); actualiser(); modifier(false); aller("publie");
    } catch (e) {
      signaler(e instanceof Error ? e.message : "Partage impossible. Réessaie.");
      actualiser();
    } finally {
      envoi.current = false; occuper(false); bloquer(false);
    }
  }

  return <>
    <div className="at-atelier" data-etape={etape} ref={cadre} inert={suspendu || occupe || !!attente}>
      <nav className="at-nav" aria-label="Étapes de création">
        {liste || publie ? <strong>{publie ? "Compétence partagée" : "Compétences du projet"}</strong> :
          <ol>{["Créer", "Essayer", "Partager"].map((libelle, i) => {
            const index = etape === "creation" ? 0 : essai ? 1 : 2;
            return <li key={libelle} aria-current={i === index ? "step" : undefined} data-fait={i < index}>
              <i>{i < index ? <Check size={13}/> : i + 1}</i>{libelle}</li>;
          })}</ol>}
        {liste ? <button onClick={() => quitter("nouvelle")}><Plus size={15}/>Nouvelle compétence</button> :
          <button onClick={() => { aller("bibliotheque"); actualiser(); signaler(""); }}>
            <BookOpen size={16}/>Bibliothèque</button>}
      </nav>
      {panne && <div role="alert" className="at-message">{panne}<button onClick={actualiser}>Réessayer</button></div>}
      <div className="at-corps">
        <div className="at-gauche">
          {etape === "creation" && <Creation fiche={fiche} modifier={changer}/>}
          {essai && <Essai fiche={fiche} texte={texte} verifie={verifie}
            modifier={valeur => { saisir(valeur); verifier(false); modifier(true); }}/>}
          {etape === "partage" && <div className="at-texte">
            <UsersRound size={26}/><h3>Partager avec l’équipe ?</h3>
            <p>{source.demo ? "Dans la démo, cette compétence restera dans cet onglet jusqu’au rechargement." :
              "Les personnes qui accèdent au projet « " + source.espace + " » pourront utiliser et faire évoluer cette compétence."}</p>
            <p>La version {(origine?.version ?? 0) + 1} sera conservée dans l’historique. Les missions existantes garderont leurs réglages.</p>
            <p>Le texte d’essai reste privé. Aucun agent ne sera lancé.</p>
          </div>}
          {publie && active && <div className="at-texte">
            <CircleCheck size={28}/><h3 role="status">Version {active.version} partagée</h3>
            <p>{active.nom} est disponible dans le registre du projet pour le rôle {ROLES[active.role].nom}.</p>
            {proposition ? <p>Retrouve la mission, les critères et les preuves du laboratoire pour mesurer l’effet de cette version.</p> :
            !blocage && <p>Ajoute-la au brouillon de la carte « {titre} ». {roles.includes(active.role) ?
              "Les passages du rôle seront conservés." : "Ce rôle sera ajouté à ton équipe."} Tu pourras relire le plan avant de l’enregistrer.</p>}
          </div>}
          {liste && <div className="at-champs">
            {!prete && !panne && <p role="status">Chargement des compétences…</p>}
            {prete && !catalogue.length && <div className="at-texte">
              <BookOpen size={26}/><h3>Ta bibliothèque est prête</h3>
              <p>Les compétences partagées dans ce projet apparaîtront ici avec leur historique.</p>
            </div>}
            <div className="at-liste">{catalogue.map(v => {
              const Icone = ROLES[v.role].icone;
              return <button key={v.id} aria-pressed={active?.id === v.id} aria-label={v.nom} onClick={() => choisir(v)}>
                <Icone size={18}/><span>{v.nom}<small>{ROLES[v.role].nom} · Version {v.version}</small></span>
              </button>;
            })}</div>
            {active && <><strong className="at-historique"><History size={16}/>Historique</strong>
              <div className="at-versions">{historique.map(v => <button key={v.version} aria-pressed={v.version === active.version}
                onClick={() => choisir(v)}>Version {v.version}</button>)}</div>
              <p>Partagée le {new Date(active.cree * 1000).toLocaleString("fr-CA", { dateStyle: "long", timeStyle: "short" })}.
                {ancienne && " Restaurer prépare un brouillon sans effacer les autres versions."}</p>
              <button className="at-editer" onClick={() => quitter("edition")}>
                {ancienne ? <RotateCcw size={16}/> : <PenLine size={16}/>}{ancienne ? "Restaurer cette version" : "Créer une version"}
              </button>
              {comparer && !proposition && !modifie && <button className="at-editer" onClick={() => comparer(active)}>
                <FlaskConical size={16}/>Comparer au laboratoire
              </button>}</>}
          </div>}
          {((!liste && !publie && (erreur || probleme)) || (!proposition && active && blocage)) &&
            <p role="alert" className="at-message">{active ? blocage : erreur || probleme}</p>}
        </div>
        {(!liste || active) && <Apercu fiche={active ?? fiche} version={active?.version} confirmation={etape === "partage"}/>}
      </div>
    </div>
    {!suspendu && <footer className="cx-pied at-pied">
      {attente ? <><span>Abandonner les modifications du brouillon ?</span>
        <button onClick={() => confirmer(undefined)}>Garder</button>
        <button className="cx-danger" onClick={() => quitter(attente)}>Abandonner</button></> :
        <>
          {liste ? <button onClick={() => aller("creation")}><ArrowLeft size={15}/>{modifie ? "Reprendre le brouillon" : "Retour"}</button> :
            etape === "creation" || publie ? <button onClick={() => quitter("registre")}><ArrowLeft size={15}/>{proposition ? "Retour au laboratoire" : "Voir le registre"}</button> :
            <button disabled={occupe} onClick={() => { signaler(""); aller(essai ? "creation" : "essai"); }}>
              <ArrowLeft size={15}/>{essai ? "Modifier" : "Retour"}</button>}
          {etape === "creation" && <><span>{origine ? repart : "Essai sans agent"}</span>
            <button className="cx-sauver" disabled={!!probleme} onClick={() => aller("essai")}><FlaskConical size={16}/>Tester</button></>}
          {essai && <>
            <button onClick={() => verifier(true)}><Check size={15}/>Vérifier le texte</button>
            <button className="cx-sauver" disabled={!pret || !prete} onClick={() => aller("partage")}>
              Partager au projet<ArrowRight size={16}/></button>
          </>}
          {etape === "partage" && <button className="cx-sauver" disabled={occupe || !pret || !prete} onClick={partager}>
            <UsersRound size={16}/>{occupe ? "Partage…" : "Confirmer le partage"}</button>}
          {active && proposition && comparer && publie && <button className="cx-sauver" onClick={() => comparer(active)}>
            Comparer cette version<ArrowRight size={16}/></button>}
          {active && !proposition && <button className="cx-sauver" disabled={!!blocage || (modifie && liste)}
            onClick={() => appliquer(active)}>Utiliser dans l’orchestre<ArrowRight size={16}/></button>}
        </>}
    </footer>}
  </>;
}
