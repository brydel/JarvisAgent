import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, BrainCircuit, Check, ChevronDown, FileText, Fingerprint, LockKeyhole, SlidersHorizontal, Sparkles } from "lucide-react";
import type { ObjetBoard } from "../types";
import { ChoisirCarte } from "../relations/ChoisirCarte";
import { ROLES } from "./Parcours";
import { Schema } from "./Schema";
import { calculer } from "./ordonnancement";
import { DEFAUT, planifier, type Proposition } from "./planification";
import { EQUIPE, type PlanOrchestre } from "./strategie";
import type { PlanAuto, RoleAuto } from "./types";

const EXEMPLES = [
  ["Comparer des offres", "Comparer les offres, puis rédiger une synthèse et vérifier les chiffres"],
  ["Préparer un lancement", "Analyser les besoins et imaginer deux pistes en parallèle, puis rédiger une proposition et vérifier les chiffres."],
  ["Relire un texte", "Relire le texte et repérer les contradictions avant publication"],
] as const;

/** Les points lumineux donnent un premier aperçu des compétences sollicitées, sans lancer de tâche. */
function Fleur({ roles }: { roles: RoleAuto[] }) {
  return <div className="rp-fleur" aria-hidden>
    <svg viewBox="0 0 420 110" fill="none">
      <path d="M28 57 Q120 -2 210 56 T392 57 M28 57 Q120 116 210 56 T392 57"/>
      <path d="M28 57 Q120 58 210 56 T392 57"/>
      <g transform="translate(210,56)">
        {Array.from({ length: 10 }, (_, i) =>
          <ellipse key={i} cx="0" cy="-17" rx="12" ry="24" transform={"rotate(" + i * 36 + ")"}/>)}
        <circle r="5"/>
      </g>
    </svg>
    {EQUIPE.map(r => {
      const Icone = ROLES[r].icone;
      return <span key={r} data-actif={roles.includes(r)}><Icone size={17} strokeWidth={1.7}/></span>;
    })}
  </div>;
}

type Props = {
  base: PlanAuto; version: number; sources: ObjetBoard[]; titres: Map<string, string>; saisie?: string;
  configurees: Set<string>; blocage: string; suspendu: boolean;
  choisir(id: string): void; appliquer(p: PlanOrchestre, enrichir?: boolean): void; retour(): void; modifier(saisie?: string): void;
};

export function Planificateur({ base, version, sources, titres, configurees, blocage, suspendu, saisie,
  choisir, appliquer, retour, modifier }: Props) {
  const demande = saisie ?? base.nom;
  const [options, regler] = useState(DEFAUT);
  const [apercu, proposer] = useState<{ resultat: Proposition; version: number }>();
  const [role, voir] = useState<RoleAuto>();
  const [soumis, signaler] = useState(false);
  const racine = useRef<HTMLDivElement>(null);
  const entree = useRef<HTMLTextAreaElement>(null);
  const analyse = useMemo(() => planifier(base, demande, options), [base, demande, options]);
  const titre = titres.get(base.source_id) ?? "Carte indisponible";
  const conflit = apercu && version !== apercu.version ? "Le parcours a changé. Ajuste ta demande avant de continuer." : "";
  const invalide = blocage || conflit;
  const taille = Array.from(demande).length;
  useLayoutEffect(() => {
    const dialogue = racine.current?.closest("dialog");
    if (dialogue) dialogue.scrollTop = 0;
    if (apercu) racine.current?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
    else entree.current?.focus({ preventScroll: true });
  }, [apercu]);
  function saisir(t: string) {
    modifier(t !== base.nom ? t : undefined);
    signaler(false);
  }
  function generer() {
    if (invalide || suspendu) return;
    signaler(true);
    if ("erreur" in analyse) return;
    voir(undefined);
    proposer({ resultat: analyse, version });
  }
  return <div ref={racine} className="rp-plan" data-apercu={!!apercu}>
    {!apercu ? <div className="rp-saisie">
      <Fleur roles={"plan" in analyse ? analyse.plan.roles : []}/>
      <label htmlFor="rp-objectif">Que veux-tu accomplir ?</label>
      <p>Roseline te propose une équipe et des étapes.</p>
      <div className="rp-compositeur">
        <textarea id="rp-objectif" aria-label="Décris ton objectif" rows={3} value={demande} ref={entree}
          aria-invalid={taille > 160 || soumis && "erreur" in analyse}
          placeholder="Décris le résultat attendu, les étapes ou les contraintes…"
          onKeyDown={e => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); generer(); }
          }} onChange={e => saisir(e.target.value)}/>
        <div className="rp-contexte">
          <ChoisirCarte nom="Carte source" valeur={base.source_id} vide="Choisir une carte" cartes={sources}
            etiquettes={titres} reglees={configurees} icone={<FileText size={15}/>}
            changer={id => { if (id !== base.source_id) choisir(id); }}/>
          <small data-limite={taille > 160}>{taille} / 160</small>
        </div>
      </div>
      {(taille > 160 || soumis && "erreur" in analyse) && <p className="rp-erreur" role="alert">
        {taille > 160 ? "Raccourcis la demande à 160 caractères. Les détails peuvent rester sur la carte." :
          "erreur" in analyse ? analyse.erreur : ""}</p>}
      <div className="rp-exemples" role="group" aria-label="Exemples de demandes">
        {EXEMPLES.map(([nom, texte]) => <button key={nom} type="button"
          onClick={() => { saisir(texte); entree.current?.focus(); }}>{nom}</button>)}
      </div>
      <details className="rp-options">
        <summary><SlidersHorizontal size={15}/>Réglages du plan<ChevronDown size={14}/></summary>
        <div><span>Rôles simultanés maximum</span>
          <div className="ra-segments" role="group" aria-label="Plafond de parallélisme">
            {[1, 2, 3, 4].map(n => <button type="button" key={n} aria-pressed={n === options.parallele}
              onClick={() => regler({ ...options, parallele: n })}>{n}</button>)}
          </div>
        </div>
        <label><input type="checkbox" checked={options.reprises}
          onChange={e => regler({ ...options, reprises: e.target.checked })}/>Prévoir des reprises en cas d’échec</label>
      </details>
    </div> : <Apercu resultat={apercu.resultat} titre={titre} role={role} voir={voir}/>}
    {apercu && Object.keys(base.orchestre?.memoire ?? {}).length > 0 &&
      <p className="rm-avertir">Ce nouveau plan repart sans les compétences et passages du plan précédent.</p>}
    {invalide && <p className="rp-erreur" role="alert">{invalide}</p>}
    {!suspendu && <footer className="cx-pied ra-pied rp-pied">
      {apercu ? <>
        <button type="button" onClick={() => proposer(undefined)}><ArrowLeft size={16}/>Ajuster la demande</button>
        <button type="button" className="rm-enrichir" disabled={!!invalide}
          onClick={() => appliquer(apercu.resultat.plan, true)}><BrainCircuit size={16}/>Choisir les sources</button>
        <button type="button" className="cx-sauver" disabled={!!invalide}
          onClick={() => appliquer(apercu.resultat.plan)}>Utiliser ce plan<ArrowRight size={16}/></button>
      </> : <>
        <button type="button" onClick={retour}><ArrowLeft size={15}/>Orchestre</button>
        <span><LockKeyhole size={13}/>Analyse locale</span>
        <button type="button" className="cx-sauver" disabled={!!invalide || !demande.trim() || taille > 160}
          onClick={generer}><Sparkles size={16}/>Proposer un plan</button>
      </>}
    </footer>}
  </div>;
}

function Apercu({ resultat, titre, role, voir }: {
  resultat: Proposition; titre: string; role?: RoleAuto; voir(r: RoleAuto | undefined): void;
}) {
  const { plan, avertissements } = resultat;
  const calcul = calculer(plan.roles, plan.orchestre);
  const panneau = useRef<HTMLDivElement>(null);
  function expliquer(r: RoleAuto) {
    voir(r === role ? undefined : r);
    if (r !== role && matchMedia("(max-width: 820px)").matches) requestAnimationFrame(() =>
      panneau.current?.querySelector("[aria-expanded=true]")?.scrollIntoView({ block: "center",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }));
  }
  return <div className="ro-corps rp-resultat">
    <Schema plan={plan} calcul={calcul} source={titre} selection={role} choisir={expliquer}/>
    <div className="ro-inspecteur rp-decisions" ref={panneau}>
      <div className="rp-bilan"><Check size={15}/>Proposition · {plan.roles.length} rôle{plan.roles.length > 1 ? "s" : ""}
        {" · "}{plan.orchestre.budget} essai{plan.orchestre.budget > 1 ? "s" : ""} max.</div>
      <h3 tabIndex={-1}>{plan.nom}</h3>
      <div className="rp-etapes">
        {calcul.vagues.flat().map(r => {
          const def = ROLES[r], Icone = def.icone, parents = plan.orchestre.dependances[r]!;
          return <div key={r}>
            <button type="button" aria-expanded={role === r} aria-label={"Détail " + def.nom} onClick={() => expliquer(r)}>
              <Icone size={17}/><span><strong>{def.nom}</strong>
                <small>{parents.length ? "Après " + parents.map(p => ROLES[p].nom).join(" et ") : "À partir de la carte"}</small>
              </span><ChevronDown size={15}/>
            </button>
            {role === r && <p>{plan.orchestre.consignes![r]}</p>}
          </div>;
        })}
      </div>
      {avertissements.map(t => <p key={t}>{t}</p>)}
      <p className="rp-garantie"><Fingerprint size={17}/>Tu pourras tout modifier avant de lancer.</p>
    </div>
  </div>;
}
