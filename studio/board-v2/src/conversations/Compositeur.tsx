import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, AtSign, Check, ChevronDown, FileText, Paperclip, SlidersHorizontal, X } from "lucide-react";
import { Avatar } from "../components/Avatar";
import type { Source } from "../api";
import type { ObjetBoard } from "../types";
import { Dialogue, Pieces, piece } from "./Dialogues";
import { envoyer } from "./service";
import { erreur, memoire, mention, normaliser, operation, roles } from "./texte";
import { ROLES, type Discussion, type Envoi, type Piece, type Recu, type Role } from "./types";

const aide = { recherche: "Dégager les faits", conception: "Comparer des approches", redaction: "Travailler le texte", qualite: "Repérer les incohérences" };
const fournisseurs = { auto: "Automatique", claude: "Claude", codex: "Codex" };
type Props = {
  source: Source; fil: Discussion; objets: ObjetBoard[]; initiale?: string;
  transmis: (r: Recu) => void; actualiser: () => void;
};
type Brouillon = {
  texte: string; cartes: Piece[]; agent: Role; historique: boolean; fournisseur: Envoi["fournisseur"];
};

// Les brouillons ne quittent pas l'onglet et restent cloisonnés par projet et fil.
const brouillons = new WeakMap<Source, Map<string, Brouillon>>();
function conserver(source: Source, cle: string, b?: Brouillon) {
  const cache = brouillons.get(source) ?? new Map<string, Brouillon>();
  if (b) cache.set(cle, b);
  else cache.delete(cle);
  brouillons.set(source, cache);
}

export function Compositeur({ source, fil, objets, initiale, transmis, actualiser }: Props) {
  const cle = fil.fil ?? "nouveau:" + (initiale ?? "");
  const [b, changer] = useState<Brouillon>(() => {
    const debut = initiale && objets.find(o => o.id === initiale);
    return brouillons.get(source)?.get(cle) ?? {
      texte: "", cartes: debut ? [piece(debut)] : [], agent: fil.tours.at(-1)?.role ?? "recherche",
      historique: true, fournisseur: "auto",
    };
  });
  const [alerte, signaler] = useState(initiale && !objets.some(o => o.id === initiale) ? "Cette carte est introuvable dans ce projet." : "");
  const [attente, patienter] = useState(false);
  const [menu, afficher] = useState<"cartes" | "options" | "roles" | null>(null);
  const [cible, cibler] = useState<ReturnType<typeof mention>>(null);
  const [index, pointer] = useState(0);
  const zone = useRef<HTMLDivElement>(null);
  const champ = useRef<HTMLTextAreaElement>(null);
  const tentative = useRef<Envoi | null>(null);
  const actif = useRef(true);
  const contexte = tentative.current?.contexte ?? memoire(fil.tours);
  const ouverts = menu === "roles";
  const choix = cible?.choix ?? roles;
  const { texte, agent, cartes, historique, fournisseur } = b;
  const perimees = cartes.some(s => !objets.some(o => o.id === s.id && o.version === s.version));
  const modifier = (patch: Partial<Brouillon>) => {
    const suivant = { ...b, ...patch };
    changer(suivant);
    conserver(source, cle, suivant);
    tentative.current = null;
    signaler("");
  };
  useEffect(() => {
    actif.current = true;
    return () => { actif.current = false; };
  }, []);
  useLayoutEffect(() => {
    const t = champ.current!;
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 144) + "px";
  }, [texte]);
  useEffect(() => {
    if (!ouverts) return;
    const sortir = (e: Event) => { if (!zone.current?.contains(e.target as Node)) afficher(null); };
    document.addEventListener("pointerdown", sortir);
    document.addEventListener("focusin", sortir);
    return () => {
      document.removeEventListener("pointerdown", sortir);
      document.removeEventListener("focusin", sortir);
    };
  }, [ouverts]);

  function choisir(role: Role) {
    const suite = cible ? texte.slice(0, cible.debut) + texte.slice(cible.fin).trimStart() : texte;
    modifier({ agent: role, texte: suite });
    afficher(null);
    const position = cible?.debut ?? texte.length;
    requestAnimationFrame(() => { champ.current?.focus(); champ.current?.setSelectionRange(position, position); });
  }
  function ecrire(valeur: string, position: number) {
    modifier({ texte: valeur });
    const dest = mention(valeur, position);
    cibler(dest);
    pointer(0);
    afficher(dest ? "roles" : null);
  }
  async function soumettre() {
    if (attente || !texte.trim() || (perimees && !tentative.current)) return;
    // Un rôle explicitement collé en tête prime sur la sélection, même sans passer par le menu.
    const prefixe = /^\s*@([\p{L}\p{M}]+)\s+/u.exec(texte);
    const role = prefixe && roles.find(r => r === normaliser(prefixe[1]!));
    const question = (role ? texte.slice(prefixe![0].length) : texte).trim();
    if (!question) { signaler("Ajoute une question pour ton agent."); return; }
    const demande = tentative.current ??= {
      espace: source.espace, fil: fil.fil, operation_id: operation(), question, role: role || agent,
      sources: cartes, contexte: historique ? contexte : "", fournisseur,
    };
    signaler(""); patienter(true); afficher(null);
    try {
      const recu = await envoyer(source, demande);
      if (!actif.current) return;
      const suite = { ...b, cartes: [], agent: demande.role, texte: "" };
      conserver(source, cle);
      conserver(source, recu.fil, suite);
      changer(suite);
      tentative.current = null;
      transmis(recu);
    } catch (e) {
      signaler(erreur(e));
      actualiser();
    } finally { if (actif.current) patienter(false); }
  }
  function clavier(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    if (ouverts && ["ArrowUp", "ArrowDown", "Enter", "Escape"].includes(e.key)) {
      e.preventDefault();
      if (e.key === "Escape") afficher(null);
      else if (e.key === "Enter") choisir(choix[index]!);
      else pointer((index + (e.key === "ArrowDown" ? 1 : -1) + choix.length) % choix.length);
    } else if (e.key === "Enter" && !e.shiftKey && !matchMedia("(pointer: coarse)").matches) {
      e.preventDefault();
      void soumettre();
    }
  }
  const fermer = () => { afficher(null); champ.current?.focus(); };
  return <div className="cv-pied">
    {alerte && <p role="alert">{alerte}</p>}
    {perimees && <p role="alert">Une carte jointe a changé. Retire-la puis joins sa nouvelle version.</p>}
    <div className="cv-saisie" ref={zone} onKeyDown={e => { if (ouverts && e.key === "Escape") fermer(); }}>
      {!!cartes.length && <div className="cv-pieces">{cartes.map(s => <div key={s.id}>
        <button disabled={attente} onClick={() => afficher("options")} title="Modifier l’extrait"><FileText/><span>{s.titre}</span></button>
        <button disabled={attente} aria-label={"Retirer " + s.titre} onClick={() => modifier({ cartes: cartes.filter(v => v.id !== s.id) })}><X/></button>
      </div>)}</div>}
      <textarea rows={1} maxLength={3000} ref={champ} aria-label="Message" disabled={attente}
        aria-controls={ouverts ? "cv-roles" : undefined} aria-activedescendant={ouverts ? "cv-" + choix[index] : undefined}
        placeholder="Écris un message ou utilise @" value={texte}
        onChange={e => ecrire(e.target.value, e.target.selectionStart)} onKeyDown={clavier}
        onClick={() => { if (ouverts) afficher(null); }}/>
      <div className="cv-barre">
        <button className="cv-agent" title={"Mentionner un agent · " + ROLES[agent]} aria-label="Mentionner un agent"
          aria-expanded={ouverts} onClick={() => { cibler(null); pointer(roles.indexOf(agent)); afficher(ouverts ? null : "roles"); }} disabled={attente}>
          <Avatar id={agent} role={agent} taille={24}/><AtSign/><span>{ROLES[agent]}</span><ChevronDown/>
        </button>
        <button className="cv-rond" aria-label="Joindre une carte" title="Joindre une carte" disabled={attente || cartes.length >= 4} onClick={() => afficher("cartes")}><Paperclip/></button>
        <button className="cv-reglages" aria-label="Contexte et réglages" title="Contexte et réglages" disabled={attente} onClick={() => afficher("options")}>
          <SlidersHorizontal/><span>{fournisseur === "auto" ? "Contexte" : fournisseurs[fournisseur]}</span>
        </button>
        <button className="cv-action cv-envoi" aria-label="Envoyer" title={source.demo ? "Simuler une réponse" : "Envoyer à " + ROLES[agent]}
          disabled={attente || !texte.trim() || (perimees && !tentative.current)} onClick={soumettre}><ArrowUp/></button>
      </div>
      {ouverts && <div id="cv-roles" className="cv-choix cv-roles" aria-label="Choisir un rôle" role="group">
        {choix.map((r, i) => <button key={r} id={"cv-" + r} aria-label={ROLES[r]} aria-pressed={r === agent} data-actif={i === index}
          onClick={() => choisir(r)}>
          <Avatar id={r} role={r} taille={34}/><span><strong>{ROLES[r]}</strong><small>{aide[r]}</small></span>{agent === r && <Check/>}
        </button>)}
      </div>}
    </div>
    <p className="cv-discretion">{source.demo ? "Démonstration · réponses simulées, aucun envoi" :
      "Analyse sans outils · " + fournisseurs[fournisseur] + " · un appel potentiellement facturé"}</p>
    {menu === "cartes" && <Pieces objets={objets} pieces={cartes} fermer={fermer}
      joindre={s => { modifier({ cartes: [...cartes, s] }); fermer(); }}/>}
    {menu === "options" && <Dialogue titre="Contexte et réglages" fermer={fermer}>
      <label>Fournisseur<select value={fournisseur} onChange={e => modifier({ fournisseur: e.target.value as Envoi["fournisseur"] })}>
        {Object.entries(fournisseurs).map(([id, nom]) => <option key={id} value={id}>{nom}</option>)}
      </select></label>
      <label className="cv-case"><input type="checkbox" checked={historique} onChange={e => modifier({ historique: e.target.checked })}/>
        Inclure les quatre derniers échanges aboutis</label>
      {historique && contexte && <details><summary>Lire l’historique transmis</summary><pre>{contexte}</pre></details>}
      {cartes.map((s, i) => {
        const corriger = (v: Partial<Piece>) => modifier({ cartes: cartes.map((c, j) => i === j ? { ...s, ...v } : c) });
        return <fieldset key={s.id}><legend>Carte {i + 1}</legend>
          <label>Titre transmis<input value={s.titre} maxLength={100} onChange={e => corriger({ titre: e.target.value })}/></label>
          <label>Extrait transmis<textarea rows={3} maxLength={1200} value={s.extrait} onChange={e => corriger({ extrait: e.target.value })}/></label>
        </fieldset>;
      })}
      <p>Le rôle choisi reçoit ton message, les extraits affichés et l’historique sélectionné. Les fichiers d’origine restent sur le Board.</p>
      <footer><button className="cv-action" onClick={fermer}><Check/>Terminé</button></footer>
    </Dialogue>}
  </div>;
}
