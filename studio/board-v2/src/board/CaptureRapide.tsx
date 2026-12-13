import { useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, FileText, StickyNote, Type, X } from "lucide-react";
import type { NouvelObjet } from "../api";
import type { ServicesBoard } from "../commandes/contexte";
import { afficher } from "../commandes/raccourcis";
import { FORMATS as GABARITS, TAILLES } from "../nodes/contexte";
import type { Point } from "../outils/geometrie";
import "./capture-rapide.css";

const FORMATS = [
  { type: "note", nom: "Note", icone: FileText },
  { type: "adhesif", nom: "Pense-bête", icone: StickyNote },
  { type: "texte_libre", nom: "Texte libre", icone: Type },
] as const;
type Format = typeof FORMATS[number];
const LIMITE = 1000;

function carte(type: Format["type"], contenu: string, point: Point): NouvelObjet {
  let [largeur, hauteur] = type === "note" ? GABARITS.note : TAILLES[type]!.defaut;
  const lignes = contenu.split("\n");
  let meta: NouvelObjet["meta"];
  if (type === "note") {
    meta = { titre: Array.from(lignes[0]!).slice(0, 60).join("") };
  } else if (type === "adhesif") {
    // L’adhésif adapte sa police à la surface, avec un minimum de 13 px.
    largeur = hauteur = Math.max(largeur, 32 + Math.ceil(16 * Math.sqrt(contenu.length)));
    meta = { couleur: "jaune" };
  } else {
    const police = 28;
    largeur = Math.max(largeur, Math.min(560, Math.max(...lignes.map((l) => l.length)) * 16));
    const nombre = lignes.reduce((n, l) => n + Math.max(1, Math.ceil(l.length * 16 / largeur)), 0);
    hauteur = Math.max(hauteur, Math.min(4000, Math.ceil(nombre * police * 1.25) + 4));
    meta = { couleur: "neutre", taille_police: police };
  }
  return { type, contenu, largeur, hauteur, meta, analyser: false,
    x: Math.round(point.x - largeur / 2), y: Math.round(point.y - hauteur / 2) };
}

interface Props {
  b: ServicesBoard;
  point: Point;
  ancre: Point;
  fermer: () => void;
}

export function CaptureRapide({ b, point, ancre, fermer }: Props) {
  const id = useId();
  const dialogue = useRef<HTMLDialogElement>(null);
  const champ = useRef<HTMLTextAreaElement>(null);
  const [format, setFormat] = useState<Format>(FORMATS[0]);
  const [texte, setTexte] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState(false);
  const contenu = texte.trim();

  useLayoutEffect(() => {
    const d = dialogue.current!;
    const vue = window.visualViewport;
    // Le clavier tactile peut réduire la zone visible sans changer la taille de la fenêtre.
    const placer = () => {
      const marge = 12;
      const gauche = (vue?.offsetLeft ?? 0) + marge, haut = (vue?.offsetTop ?? 0) + marge;
      const largeur = (vue?.width ?? window.innerWidth) - 2 * marge;
      const hauteur = (vue?.height ?? window.innerHeight) - 2 * marge;
      d.style.maxWidth = largeur + "px";
      d.style.maxHeight = hauteur + "px";
      d.style.left = Math.max(gauche, Math.min(ancre.x - 28, gauche + largeur - d.offsetWidth)) + "px";
      d.style.top = Math.max(haut, Math.min(ancre.y + marge, haut + hauteur - d.offsetHeight)) + "px";
    };
    d.showModal();
    placer();
    champ.current?.focus({ preventScroll: true });
    const taille = new ResizeObserver(placer);
    taille.observe(d);
    window.addEventListener("resize", placer);
    vue?.addEventListener("resize", placer);
    vue?.addEventListener("scroll", placer);
    return () => {
      taille.disconnect();
      window.removeEventListener("resize", placer);
      vue?.removeEventListener("resize", placer);
      vue?.removeEventListener("scroll", placer);
      d.close();
    };
  }, [ancre.x, ancre.y]);

  async function poser() {
    if (!contenu || envoi || texte.length > LIMITE) return;
    // Le focus reste dans le dialogue quand les boutons passent en lecture seule.
    champ.current?.focus({ preventScroll: true });
    setEnvoi(true);
    setErreur(false);
    let identifiant: string;
    try {
      identifiant = await b.creer(carte(format.type, contenu, point), format.nom);
    } catch {
      setErreur(true);
      setEnvoi(false);
      champ.current?.focus();
      return;
    }
    if (!dialogue.current?.open) return;
    fermer();
    b.allerA(identifiant);
  }

  return <dialog className="rl-capture nodrag nopan nowheel" ref={dialogue} aria-labelledby={id}
    onCancel={(e) => { e.preventDefault(); if (!envoi) fermer(); }}
    onPaste={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
    onDragOver={(e) => { e.stopPropagation(); if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
    onDrop={(e) => { e.stopPropagation(); if (e.dataTransfer.files.length) e.preventDefault(); }}
    onKeyDown={(e) => {
      e.stopPropagation();
      if (e.nativeEvent.isComposing || e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      if (!e.repeat) void poser();
    }}>
    <form onSubmit={(e) => { e.preventDefault(); void poser(); }} aria-busy={envoi}>
      <header>
        <h2 id={id}>Saisie rapide</h2>
        <button type="button" aria-label="Fermer" disabled={envoi} onClick={fermer}><X aria-hidden /></button>
      </header>
      <div role="radiogroup" aria-label="Format">
        {FORMATS.map((f) => <label key={f.type}>
          <input type="radio" name={id} value={f.type} checked={format === f} disabled={envoi} onChange={() => setFormat(f)} />
          <span><f.icone aria-hidden />{f.nom}</span>
        </label>)}
      </div>
      <textarea ref={champ} aria-label="Contenu" aria-describedby={id + "-compte"} rows={4}
        placeholder="Une idée, une question…" maxLength={LIMITE} value={texte} readOnly={envoi}
        onChange={(e) => { setTexte(e.target.value); setErreur(false); }} />
      {erreur && <p role="alert">Ajout impossible. Ton texte est conservé ici. Réessaie.</p>}
      <footer>
        <span id={id + "-compte"}>{texte.length} / {LIMITE}</span>
        <kbd aria-hidden>{afficher("mod+entree")}</kbd>
        <button type="submit" disabled={!contenu || envoi} aria-keyshortcuts="Control+Enter Meta+Enter">
          {envoi ? "Ajout…" : "Poser"}<ArrowUp aria-hidden />
        </button>
      </footer>
    </form>
  </dialog>;
}
