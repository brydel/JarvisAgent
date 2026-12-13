import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { SourceReelle, sessionValide } from "./api";
import { creerSourceDemo, sourceProjetDemo } from "./fichiers/global-demo";
import { brancherTheme } from "./etat/ui";
import { StudioNavigation, useStudioNavigation } from "./product/routing";
import { ProductStudio } from "./product/ProductStudio";
import type { Source } from "./api";

// Le graphe et les cartes ne sont chargés que lors de l'ouverture du Board.
/** Board du projet demandé (?espace=…) ; même règle que le serveur : texte imprimable, 80 caractères, « accueil ». */
function espaceDeLUrl(p: URLSearchParams): string {
  const nom = (p.get("espace") ?? "").replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S} ]/gu, "").trim();
  return Array.from(nom).slice(0, 80).join("") || "accueil";
}
const Conversations = lazy(() => import("./conversations/Conversations"));
const CentreMissions = lazy(() => import("./commandement/CentreMissions"));
const Projets = lazy(() => import("./product/ProjetsAccueil"));
const Workspace = lazy(() => import("./product/BoardWorkspace"));
// Bibliothèque de références (remplace l'ancien écran « Connaissances », dont l'adresse ?vue=connaissances reste valide).
const References = lazy(() => import("./references/References"));
const Fichiers = lazy(() => import("./fichiers/Fichiers"));
class StudioBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <main className="porte-v2" role="alert"><h1>L'espace n'a pas pu s'afficher</h1><p>Tes données enregistrées restent sur le serveur</p><button className="p-button p-primary" onClick={() => location.reload()}>Recharger</button></main> : this.props.children; }
}
function Pages({ source: origine, charge }: { source: Source; charge?: number }) {
  const { vue, parametres } = useStudioNavigation();
  const espace = espaceDeLUrl(parametres);
  const source = useMemo(() => origine.demo ? sourceProjetDemo(origine, espace)
    : espace === origine.espace ? origine : new SourceReelle(espace), [origine, espace]);
  if (vue === "conversations") return <Suspense fallback={<div className="p-loading" role="status">Ouverture des conversations</div>}><Conversations key={source.espace} source={source}/></Suspense>;
  if (vue === "missions") return <Suspense fallback={<div className="p-loading" role="status">Ouverture des missions</div>}><CentreMissions key={source.espace} source={source}/></Suspense>;
  if (vue === "projets") return <Suspense fallback={<div className="p-loading" role="status">Ouverture des projets</div>}><Projets source={source}/></Suspense>;
  if (vue === "fichiers") return <Suspense fallback={<div className="p-loading" role="status">Ouverture du graphe de mémoire</div>}><Fichiers key={source.espace} source={source}/></Suspense>;
  if (vue === "references" || vue === "connaissances") return <Suspense fallback={<div className="p-loading" role="status">Ouverture de la bibliothèque</div>}><References key={source.espace} source={source}/></Suspense>;
  return vue === "board" ? <Suspense fallback={<div className="p-loading" role="status">Ouverture du Board</div>}><Workspace key={source.espace} source={source} charge={charge}/></Suspense> : <ProductStudio key={source.espace} source={source}/>;
}
export function App() {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const demo = params.get("demo") === "1";
  const n = Number(params.get("charge") || 0);
  const charge = demo && Number.isFinite(n) ? Math.max(0, Math.min(6000, n)) : 0;
  const [session, setSession] = useState<"attente" | "ok" | "refus">(demo ? "ok" : "attente");
  const verificationSession = useRef<Promise<boolean> | null>(null);
  const source = useMemo(() => demo ? creerSourceDemo(espaceDeLUrl(params)) : new SourceReelle(espaceDeLUrl(params)), [demo, params]);
  // un seul thème (nuit, jour, automatique) pour tout le produit, mémorisé sur ce poste
  useEffect(() => brancherTheme(), []);
  useEffect(() => {
    let active = true;
    if (!demo) {
      // Une seule authentification, même lors du double effet de StrictMode en développement.
      // Le premier appel retire le fragment secret ; un second GET prématuré pourrait refuser la session.
      verificationSession.current ??= sessionValide();
      verificationSession.current.then(ok => { if (active) setSession(ok ? "ok" : "refus"); });
    }
    return () => { active = false; };
  }, [demo]);
  if (session === "attente") return <div className="p-loading" role="status">Connexion</div>;
  if (session === "refus") return <main className="porte-v2"><h1>Ouvrez Roseline depuis votre terminal</h1><p>Le lien de session est fourni par <code>jarvis mission studio</code></p><a className="p-button p-primary" href="/v2/?demo=1&vue=projets">Découvrir Roseline sans connexion</a><p className="p-caption">Démonstration uniquement. Aucun agent réel n'est lancé.</p></main>;
  return <StudioBoundary><MotionConfig reducedMotion="user"><StudioNavigation><Pages source={source} charge={charge || undefined}/></StudioNavigation></MotionConfig></StudioBoundary>;
}
