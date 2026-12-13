// Un geste déplace une boîte rigide. Les positions restent exprimées dans le repère du canevas.
import { accrocher, type Guide } from "../outils/espace";
import type { Boite, Point } from "../outils/geometrie";

export interface Translation extends Point {
  guides: Guide[];
}

const SEUIL_ECRAN = 6;
const SANS_GUIDES: Guide[] = [];
// Une fraction binaire de l'unité du canevas garde les écarts exacts, y compris à un zoom de 90 %.
// On limite la précision du mouvement libre une seule fois pour le groupe, jamais celle d'un bord aimanté.
const libre = (d: number) => Math.round(d * 1024) / 1024 || 0;
// Éliminer seulement les résidus du calcul flottant en revenant au point de départ.
const net = (d: number) => Math.abs(d) < 1e-8 ? 0 : d;

/** La translation brute reste disponible pendant l'accroche, même si Alt change sans que la souris bouge. */
export function projection(origine: Boite, brut: Point, voisines: readonly Boite[], zoom: number, suspendre: boolean): Translation {
  const x = net(brut.x), y = net(brut.y);
  if ((!x && !y) || suspendre || !voisines.length) return { x: libre(x), y: libre(y), guides: SANS_GUIDES };
  const mobile = { ...origine, x: origine.x + x, y: origine.y + y };
  const cible = accrocher(mobile, voisines, SEUIL_ECRAN / zoom);
  // L'accroche calcule les deux axes séparément. Si une ligne part du bord mobile,
  // son extrémité doit suivre le bord corrigé sur l'autre axe, même pointeur en mouvement.
  for (const guide of cible.guides) {
    const vertical = guide.axe === "x";
    const correction = vertical ? cible.dy : cible.dx;
    if (!correction) continue;
    const debut = vertical ? mobile.y : mobile.x;
    const fin = debut + (vertical ? mobile.hauteur : mobile.largeur);
    if (guide.debut === debut) guide.debut = debut + correction;
    if (net(guide.fin - fin) === 0) guide.fin = fin + correction;
  }
  return {
    x: cible.guides.some(g => g.axe === "x") ? net(x + cible.dx) : libre(x),
    y: cible.guides.some(g => g.axe === "y") ? net(y + cible.dy) : libre(y),
    guides: cible.guides,
  };
}

/** Les cartes sélectionnées et le contenu des cadres reçoivent exactement la même translation, sans arrondi par carte. */
export function positions(departs: ReadonlyMap<string, Point>, delta: Point, dragging: boolean) {
  return Array.from(departs, ([id, p]) => ({
    id, type: "position" as const, dragging, position: { x: p.x + delta.x, y: p.y + delta.y },
  }));
}

export function memesGuides(a: Guide[], b: Guide[]): boolean {
  return a === b || (a.length === b.length && a.every((g, i) => {
    const autre = b[i]!;
    return g.axe === autre.axe && g.position === autre.position && g.debut === autre.debut && g.fin === autre.fin;
  }));
}
