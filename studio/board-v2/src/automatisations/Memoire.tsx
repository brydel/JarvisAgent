import { useEffect, useMemo, useState } from "react";
import { ArrowRight, AudioLines, BookmarkCheck, Check, ChevronDown, FileText, Fingerprint, FolderSearch,
  Image, LockKeyhole, Minus, Plus, RefreshCw, Search, StickyNote, Video, X } from "lucide-react";
import type { Source } from "../api";
import type { ObjetBoard } from "../types";
import { ROLES } from "./Parcours";
import { COMPETENCES, PAR_ROLE } from "./competences";
import { retrouver } from "./atelier-moteur";
import type { VersionAtelier } from "./types";
import type { PlanOrchestre } from "./strategie";
import type { Competence, DemandeMemoire, MemoireRole, PassageMemoire, ResultatMemoire, RoleAuto } from "./types";

type Props = {
  versions: VersionAtelier[];
  source: Source; objets: ObjetBoard[]; plan: PlanOrchestre; titre: string; initial?: RoleAuto; blocage: string; suspendu: boolean;
  changer(plan: PlanOrchestre): void; retour(): void;
};

const ORIGINES = {
  note: { nom: "Note", icone: StickyNote }, decision: { nom: "Décision", icone: BookmarkCheck },
  fichier: { nom: "Fichier", icone: FileText },
};

function usePassages(source: Source, demande: DemandeMemoire) {
  const [revision, relire] = useState(0);
  const [etat, recevoir] = useState<{ cle: string; resultat?: ResultatMemoire; erreur?: string }>();
  // Le plan est reconstruit à chaque sondage de l'activité. Seuls les critères de ce rôle déclenchent une lecture.
  const cle = JSON.stringify(demande);
  useEffect(() => {
    const controle = new AbortController();
    const requete: DemandeMemoire = JSON.parse(cle);
    const timer = window.setTimeout(async () => {
      try {
        const resultat = await source.memoireOrchestre(requete, controle.signal);
        if (!controle.signal.aborted) recevoir({ cle, resultat });
      } catch (e) {
        if (!controle.signal.aborted) recevoir({ cle, erreur: e instanceof Error ? e.message : "Lecture impossible." });
      }
    }, requete.recherche ? 180 : 0);
    return () => { clearTimeout(timer); controle.abort(); };
  }, [source, cle, revision]);
  return { ...(etat?.cle === cle ? etat : {}), actualiser() { recevoir(undefined); relire(n => n + 1); } };
}

function Passage({ passage, type, choisi, bloquer, action }: {
  passage: PassageMemoire; type?: ObjetBoard["type"]; choisi: boolean; bloquer: boolean; action(): void;
}) {
  const { titre, nature, raisons } = passage;
  const Icone = type === "audio" ? AudioLines : type === "video" ? Video :
    type === "image" || type === "capture" ? Image : ORIGINES[nature].icone;
  const [ouvert, ouvrir] = useState(false);
  return <article className="rm-passage" data-choisi={choisi} data-type={nature === "fichier" ? type : nature}>
    <button type="button" className="rm-lire" aria-expanded={ouvert} aria-label={"Détail " + passage.citation}
      onClick={() => ouvrir(!ouvert)}>
      <span className="rm-icone"><Icone size={18}/></span>
      <span className="rm-texte">
        <strong>{titre}<ChevronDown size={13}/></strong>
        <small>{passage.section || ORIGINES[nature].nom}</small>
        <span>{passage.extrait}</span>
      </span>
    </button>
    <button type="button" className="rm-ajouter" disabled={bloquer} onClick={action}
      aria-label={(choisi ? "Retirer " : "Ajouter ") + titre} title={choisi ? "Retirer ce passage" : "Ajouter à ce rôle"}>
      {choisi ? <Minus size={17}/> : <Plus size={17}/>}
    </button>
    {ouvert && <div className="rm-citation"><Fingerprint size={14}/><div>
      {!!raisons.length && !choisi && <strong>Correspondances · {raisons.join(" · ")}</strong>}
      <span>{passage.citation}</span>
    </div></div>}
  </article>;
}

function Empreinte({ role, nombre }: { role: RoleAuto; nombre: number }) {
  const Icone = ROLES[role].icone;
  return <div className="rm-fleur" aria-hidden="true">
    <svg viewBox="-150 -60 300 120" fill="none">
      {[-1, 1].map(cote => <g key={cote} transform={"scale(" + cote + " 1)"}>
        <path d="M 22,0 Q 62,-1 77,-23 T 139,-32 M 22,0 C 78,0 66,26 101,26 H 141 M 45,0 H 121"/>
        <circle cx="102" cy="26" r="2.6"/><circle cx="121" cy="0" r="2"/><circle cx="79" cy="-25" r="2"/>
      </g>)}
      {Array.from({ length: 12 }, (_, i) => <ellipse key={i} rx="25" ry="41" cy="-13" transform={"rotate(" + 30 * i + ")"}/>)}
    </svg>
    <span><Icone size={23}/></span>
    <div>{[1, 2, 3].map(i => <i key={i} data-actif={nombre >= i}/>)}</div>
  </div>;
}

function Dossier({ source, objets, plan, titre, role, blocage, changer, versions }: Props & { role: RoleAuto }) {
  const [recherche, chercher] = useState("");
  const types = useMemo(() => new Map(objets.map(o => [o.id, o.type])), [objets]);
  const config = plan.orchestre;
  const choix = config.memoire?.[role];
  const competence = choix?.competence ?? PAR_ROLE[role], preuves = choix?.preuves ?? [];
  const consigne = config.consignes?.[role] ?? "";
  const reference = choix?.atelier ? { atelier: choix.atelier } : {};
  const version = retrouver(versions, choix?.atelier);
  const { resultat, erreur, actualiser } = usePassages(source, { source_id: plan.source_id, nom: plan.nom,
    role, competence, preuves, consigne, recherche: recherche.trim(), ...reference });
  const suivants = plan.roles.filter(r => config.dependances[r]?.includes(role));
  const complet = preuves.length >= 3;
  const lecture = !!blocage;
  function regler(valeur?: MemoireRole) {
    if (lecture) return;
    const memoire = { ...config.memoire };
    if (valeur) memoire[role] = valeur;
    else delete memoire[role];
    const orchestre: PlanOrchestre["orchestre"] = { ...config, memoire };
    if (!Object.keys(memoire).length) delete orchestre.memoire;
    changer({ ...plan, orchestre });
  }
  function retirer(id: string) { regler({ ...reference, competence, preuves: preuves.filter(p => p.id !== id) }); }
  return <div className="rm-corps">
    <section className="rm-profil" aria-label={"Contexte de " + ROLES[role].nom}>
      <Empreinte role={role} nombre={preuves.length}/>
      <div className="rm-objectif">
        <small>{titre}</small>
        <h3>{plan.nom.trim() || ROLES[role].texte}</h3>
      </div>
      <div className="rm-competence">
        <div><span>Compétence</span>
          <button type="button" role="switch" aria-checked={!!choix} aria-label="Activer la compétence"
            disabled={lecture || !!preuves.length}
            onClick={() => regler(choix ? undefined : { competence, preuves })}>
            {choix ? "Active" : "Suggérée"}<i/>
          </button>
        </div>
        <label>
          <select aria-label="Compétence" value={competence} disabled={lecture}
            onChange={e => regler({ competence: e.target.value as Competence, preuves })}>
            {Object.entries(COMPETENCES).map(([id, c]) => <option key={id} value={id}>{c.nom}</option>)}
          </select><ChevronDown size={16}/>
        </label>
        <p>{COMPETENCES[competence].consigne}</p>
        {choix?.atelier && <p>{version?.nom ?? "Atelier"} · v{choix.atelier.version}. Changer de base retire cette spécialisation.</p>}
      </div>
      <details className="rm-portee">
        <summary><LockKeyhole size={14}/>Qui reçoit quoi ?<ChevronDown size={14}/></summary>
        {consigne && <p>Consigne de {ROLES[role].nom} · {consigne}</p>}
        <p>La carte source est toujours transmise. Ajouter un passage active la compétence pour {ROLES[role].nom}.
          Retire les passages pour pouvoir la désactiver.</p>
        <p>{suivants.length ? "Le rapport peut reprendre ces informations. Destinataires directs du rapport · " +
          suivants.map(r => ROLES[r].nom).join(", ") + "." : "Aucun autre rôle ne reçoit son rapport."}</p>
      </details>
    </section>
    <section className="rm-sources" aria-label="Sources du projet">
      <div className="rm-barre">
        <label><Search size={17}/>
          <input type="search" aria-label="Rechercher dans la mémoire" value={recherche} maxLength={120}
            placeholder="Rechercher dans le projet" onChange={e => chercher(e.target.value)}/>
        </label>
        <button type="button" onClick={actualiser} aria-label="Actualiser la mémoire" title="Actualiser la mémoire">
          <RefreshCw size={16}/></button>
      </div>
      <div className="rm-liste" aria-busy={!erreur && !resultat}>
        {preuves.length > 0 && <h4><Check size={15}/>Pour {ROLES[role].nom}<small>{preuves.length} / 3</small></h4>}
        {preuves.map(preuve => {
          const p = resultat?.selection.find(s => s.id === preuve.id && s.empreinte === preuve.empreinte);
          return p ? <Passage key={p.id} passage={p} type={types.get(p.carte_id)} choisi bloquer={lecture} action={() => retirer(p.id)}/> :
            <div className="rm-perime" key={preuve.id}>
              <span>{resultat ? "Passage à revoir" : "Passage"} · {preuve.id}</span>
              <button type="button" disabled={lecture} aria-label={"Retirer " + preuve.id}
                onClick={() => retirer(preuve.id)}><X size={16}/></button>
            </div>;
        })}
        <h4>{recherche.trim() ? "Résultats" : "Suggestions du projet"}
          <small>{complet ? "Limite atteinte" : preuves.length ? "Autres passages" : "3 passages max."}</small>
        </h4>
        {erreur ? <p role="alert">{erreur}</p> : !resultat ? <p role="status">Recherche en cours…</p> :
          !resultat.propositions.length ? <div className="rm-vide"><FolderSearch size={25}/>
            <strong>Aucun autre passage trouvé</strong>
            <p>{recherche.trim() ? "Essaie un autre terme ou efface la recherche." :
              "Cherche dans les notes et les décisions du projet. Pour inclure un fichier, indexe-le depuis Fichiers."}</p>
          </div> : resultat.propositions.map(p => <Passage key={p.id + p.empreinte} passage={p} type={types.get(p.carte_id)} choisi={false}
            bloquer={lecture || complet || preuves.some(preuve => preuve.id === p.id)}
            action={() => regler({ ...reference, competence, preuves: [...preuves, { id: p.id, empreinte: p.empreinte }] })}/>)}
        {resultat?.incomplets && <p>Seule une partie des sources du projet a été parcourue.</p>}
      </div>
    </section>
  </div>;
}

export function MemoireContextuelle(props: Props) {
  const { plan, initial, blocage, suspendu, retour } = props;
  const [selection, choisir] = useState(initial);
  const role = selection && plan.roles.includes(selection) ? selection : plan.roles[0]!;
  const nombre = plan.roles.reduce((n, r) => n + (plan.orchestre.memoire?.[r]?.preuves.length ?? 0), 0);
  return <div className="rm-memoire">
    <div role="group" aria-label="Rôle à enrichir" className="rm-roles">
      {plan.roles.map(r => {
        const { nom, icone: Icone } = ROLES[r], valeur = plan.orchestre.memoire?.[r];
        return <button key={r} type="button" aria-pressed={role === r} aria-label={nom} onClick={() => choisir(r)}>
          <Icone size={17}/>{nom}{valeur && <b>{valeur.preuves.length || <Check size={12}/>}</b>}
        </button>;
      })}
    </div>
    <Dossier key={role} {...props} role={role}/>
    {blocage && <p className="rm-avertir">{blocage}</p>}
    {!suspendu && <footer className="cx-pied ra-pied rm-pied">
      <span aria-live="polite"><LockKeyhole size={15}/>{nombre ? nombre + (nombre > 1 ? " passages" : " passage") : "Aucun passage"}
        <span> · {blocage ? "Lecture seule" : "Validation avant envoi"}</span></span>
      <button type="button" className="cx-sauver" onClick={retour}>Voir l’orchestre<ArrowRight size={16}/></button>
    </footer>}
  </div>;
}
