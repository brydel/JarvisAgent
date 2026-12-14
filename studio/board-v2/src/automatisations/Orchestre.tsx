import { useRef, useState } from "react";
import { ArrowLeft, BrainCircuit, Check, ChevronRight, CircleDashed, Gauge, LibraryBig, Minus, Plus, RotateCcw, Sparkles, Split, Trash2, UsersRound } from "lucide-react";
import { COMPETENCES } from "./competences";
import { retrouver } from "./atelier-moteur";
import type { VersionAtelier } from "./types";
import { ROLES } from "./Parcours";
import { Schema } from "./Schema";
import { calculer, consigneValide } from "./ordonnancement";
import { capaciteUtile, EQUIPE, equipe, proposer, relier, type PlanOrchestre } from "./strategie";
import type { ConfigurationOrchestre, RoleAuto } from "./types";

function Compteur({ valeur, min, max, moins, plus, modifier }: {
  valeur: number; min: number; max: number; moins: string; plus: string; modifier(n: number): void;
}) {
  return <div className="ro-compteur">
    <button type="button" aria-label={moins} disabled={valeur <= min} onClick={() => modifier(valeur - 1)}><Minus size={15}/></button>
    <strong aria-live="polite">{valeur}</strong>
    <button type="button" aria-label={plus} disabled={valeur >= max} onClick={() => modifier(valeur + 1)}><Plus size={15}/></button>
  </div>;
}

type Props = { plan: PlanOrchestre; titre: string; changer(p: PlanOrchestre): void; lecture: boolean;
  diriger(): void; planifier(): void; memoire(role?: RoleAuto): void; registre(role?: RoleAuto): void; versions: VersionAtelier[] };
export function Orchestre({ plan, titre, changer, lecture, planifier, memoire, registre, versions, diriger }: Props) {
  const [selection, choisir] = useState<RoleAuto>();
  const panneau = useRef<HTMLDivElement>(null);
  const { roles, orchestre: config } = plan;
  const calcul = calculer(roles, config);
  const { minimum, capacite } = capaciteUtile(plan);
  const gain = calcul.vagues.length - minimum;
  const absents = EQUIPE.filter(r => !roles.includes(r));
  const role = selection && roles.includes(selection) ? selection : undefined;
  const competence = role && config.memoire?.[role]?.competence;
  const specialisees = (role ? [role] : roles).flatMap(r => {
    const ref = config.memoire?.[r]?.atelier;
    return ref ? [(retrouver(versions, ref)?.nom ?? "Atelier") + " · v" + ref.version] : [];
  });
  const nombre = Object.keys(config.memoire ?? {}).length;
  const passages = (role ? [role] : roles).reduce((n, r) => n + (config.memoire?.[r]?.preuves.length ?? 0), 0);
  function regler(modif: Partial<ConfigurationOrchestre>) {
    changer({ ...plan, orchestre: { ...config, ...modif } });
  }
  function ouvrir(r: RoleAuto) {
    choisir(r);
    if (matchMedia("(max-width: 820px)").matches) requestAnimationFrame(() =>
      panneau.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }));
  }
  return <div className="ro-corps">
    <Schema plan={plan} source={titre} calcul={calcul} selection={role} choisir={ouvrir}/>
    <div className="ro-inspecteur" ref={panneau}>
      <div className="ro-tete">
        {role ? <button type="button" onClick={() => choisir(undefined)}><ArrowLeft size={16}/>Pilotage</button> :
          <strong><Gauge size={18}/>Pilotage</strong>}
        <div className="rm-actions">
          <button type="button" className="rm-ouvrir" aria-label="Mémoire contextuelle" onClick={() => memoire(role)}>
            <BrainCircuit size={16}/>Mémoire{passages > 0 && <b>{passages}</b>}</button>
          {!role && !lecture && <button type="button" className="rp-ouvrir" onClick={planifier}><Sparkles size={15}/>Planifier</button>}
        </div>
      </div>
      {!role && !lecture && <button type="button" className="rd-ouvrir" onClick={diriger}>
        <UsersRound size={16}/>Composer une équipe<ChevronRight size={15}/>
      </button>}
      <button type="button" className="rg-ouvrir" aria-label="Registre de compétences" onClick={() => registre(role)}>
        <LibraryBig size={16}/>{specialisees.length ? <strong>{specialisees.join(", ")}</strong> :
          competence ? COMPETENCES[competence].nom : "Registre de compétences"}
        <span>{!role && nombre > 0 && nombre + " / " + roles.length}<ChevronRight size={15}/></span>
      </button>
      <fieldset disabled={lecture} className="ro-reglages ra-editeur" key={role ?? "pilotage"}>
        {role ? <>
          <div className="ro-role">
            <h3>{ROLES[role].nom}</h3>
            <p>{ROLES[role].texte} · {calcul.essais[role]} essai{calcul.essais[role] === 1 ? "" : "s"} maximum</p>
          </div>
          <Consigne nom={ROLES[role].nom} valeur={config.consignes?.[role] ?? ""} modifier={texte => {
            const consignes = { ...config.consignes };
            if (texte) consignes[role] = texte;
            else delete consignes[role];
            regler({ consignes });
          }}/>
          <div className="ro-liens">
            <strong>Livrables à recevoir</strong>
            <p>La carte source est toujours transmise.</p>
            {roles.filter(p => p !== role).map(p => {
              const suivant = relier(plan, role, p);
              const delta = suivant ? calculer(roles, suivant).vagues.length - calcul.vagues.length : 0;
              const actif = config.dependances[role]!.includes(p);
              const Icone = ROLES[p].icone;
              return <button type="button" key={p} aria-label={"Recevoir " + ROLES[p].nom} aria-pressed={actif}
                disabled={!suivant} onClick={() => suivant && regler(suivant)}>
                <Icone size={17}/>{ROLES[p].nom}
                {delta !== 0 && <small>{delta > 0 ? "+" : "−"}{Math.abs(delta)} vague{Math.abs(delta) > 1 ? "s" : ""}</small>}
                {!suivant ? <small>Créerait une boucle</small> : actif ? <Check size={17}/> : <CircleDashed size={16}/>}
              </button>;
            })}
          </div>
          <button className="ro-retirer" type="button" disabled={roles.length === 1}
            onClick={() => { changer(equipe(plan, role)); choisir(undefined); }}>
            <Trash2 size={15}/>Retirer {ROLES[role].nom}</button>
        </> : <>
          <label className="cx-champ"><span>Objectif</span>
            <input type="text" value={plan.nom} maxLength={160} placeholder="Quel résultat souhaites-tu obtenir ?"
              onChange={e => changer({ ...plan, nom: e.target.value })}/>
          </label>
          <div className="ro-mesures">
            <div><Split size={16}/><strong>Parallélisme</strong>
              <Compteur valeur={config.parallele} min={1} max={EQUIPE.length} moins="Réduire le parallélisme"
                plus="Augmenter le parallélisme" modifier={parallele => regler({ parallele })}/></div>
            <div><RotateCcw size={16}/><strong>Budget d’essais</strong>
              <Compteur valeur={config.budget} min={roles.length} max={roles.length * 3} moins="Retirer un essai"
                plus="Ajouter un essai" modifier={budget => regler({ budget })}/></div>
            <p>{config.budget === roles.length ? "Un essai par rôle, sans reprise." :
              (roles.length > 1 ? roles.length + " essais initiaux" : "Un essai initial") + " · " +
              (config.budget - roles.length) + (config.budget - roles.length > 1 ? " reprises possibles" : " reprise possible")}</p>
          </div>
          {capacite !== config.parallele && <button type="button" className="ro-conseil" onClick={() => regler({ parallele: capacite })}>
            <Sparkles size={16}/>{gain > 0 ? "Passer à " + capacite + " pour gagner " + gain + (gain > 1 ? " vagues" : " vague") :
              "Limiter à " + capacite + " sans ajouter de vague"}</button>}
          <div className="ro-accord">
            <strong>Validation humaine</strong>
            <div className="ra-segments" role="group" aria-label="Validation humaine">
              <button type="button" aria-pressed={config.autonomie === "vague"} onClick={() => regler({ autonomie: "vague" })}>Par vague</button>
              <button type="button" aria-pressed={config.autonomie === "parcours"} onClick={() => regler({ autonomie: "parcours" })}>Parcours entier</button>
            </div>
            <p>{config.autonomie === "vague" ? "Tu valides chaque groupe avant son départ." :
              "Après ton accord, les vagues s’enchaînent. Tu peux suspendre la suite."}</p>
          </div>
          <details className="ro-equipe">
            <summary>Équipe et dépendances</summary>
            <p>Choisis un rôle pour modifier les livrables qu’il reçoit. Le moteur réserve les reprises en priorité aux chaînes les plus longues.</p>
            <div className="ra-pastilles">
              {roles.map(r => <button type="button" key={r} onClick={() => ouvrir(r)}>{ROLES[r].nom}</button>)}
              {absents.map(r => <button type="button" key={r} aria-label={"Ajouter " + ROLES[r].nom}
                onClick={() => changer(equipe(plan, r))}><Plus size={14}/>{ROLES[r].nom}</button>)}
            </div>
            <button type="button" onClick={() => regler({ dependances: proposer(roles).dependances })}>
              <RotateCcw size={14}/>Rétablir les liens suggérés</button>
          </details>
        </>}
      </fieldset>
    </div>
  </div>;
}

function Consigne({ nom, valeur, modifier }: { nom: string; valeur: string; modifier(texte: string): void }) {
  const [saisie, saisir] = useState<string>();
  const texte = saisie ?? valeur;
  return <label className="cx-champ rp-consigne">
    <span>Consigne de {nom}</span>
    <textarea rows={3} value={texte} maxLength={360} placeholder="Précise le livrable attendu…"
      onBlur={() => saisir(undefined)} onChange={e => {
        const t = e.target.value.replace(/\s+/gu, " ");
        if (!t.trim() || consigneValide(t.trim())) {
          saisir(t);
          modifier(t.trim());
        }
      }}/>
  </label>;
}
