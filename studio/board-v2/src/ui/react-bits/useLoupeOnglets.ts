import { useEffect, type RefObject } from "react";

// Inspiration visuelle : Dock de David Haz, React Bits. Implémentation indépendante.
// https://github.com/DavidHDev/react-bits/blob/c58b18c20c0ef0e22a22b01fec3ae2ff59f5d5e3/src/ts-default/Components/Dock/Dock.tsx
const CONDITIONS = "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";
type Visuel = HTMLElement | SVGSVGElement;

/**
 * useLoupeOnglets(nav) avec la ref du <nav>. Seul le SVG ou l’élément
 * intérieur [data-loupe] grandit. Le bouton et son contour restent fixes.
 */
export function useLoupeOnglets(nav: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const barre = nav.current;
    if (!barre || !window.matchMedia || !CSS.supports("scale", "1.05")) return;
    const conditions = window.matchMedia(CONDITIONS);
    const echelles = new Map<Visuel, string>();
    let image: number | null = null;
    let x = 0;

    function retablir() {
      if (image !== null) cancelAnimationFrame(image);
      image = null;
      for (const [visuel, original] of echelles) visuel.style.scale = original;
      echelles.clear();
    }

    const dessiner = () => {
      image = null;
      if (!conditions.matches || barre.querySelector(":focus-visible")) return retablir();

      // Toutes les mesures précèdent les écritures. Les cibles de clic ne sont jamais transformées.
      const boutons = barre.querySelectorAll<HTMLElement>(":is(button:enabled, a[href]):not([aria-disabled=true])");
      const mesures = Array.from(boutons, (bouton) => {
        const visuel = bouton.querySelector<Visuel>("[data-loupe]") ?? bouton.querySelector("svg");
        const { left, width } = bouton.getBoundingClientRect();
        const distance = Math.abs(x - left - width / 2) / Math.max(88, width * 1.4);
        const poids = width ? Math.max(0, 1 - distance * distance) ** 2 : 0;
        return { visuel, poids };
      });
      for (const { visuel, poids } of mesures) {
        if (!visuel) continue;
        const gain = Math.round(60 * poids);
        if (gain > 0) {
          if (!echelles.has(visuel)) echelles.set(visuel, visuel.style.scale);
          const valeur = String(1 + gain / 1000);
          if (visuel.style.scale !== valeur) visuel.style.scale = valeur;
        } else if (echelles.has(visuel)) {
          visuel.style.scale = echelles.get(visuel)!;
          echelles.delete(visuel);
        }
      }
    };
    const suivre = (e: PointerEvent) => {
      if (!conditions.matches || e.pointerType !== "mouse" || e.buttons) return retablir();
      x = e.clientX;
      image ??= requestAnimationFrame(dessiner);
    };

    const controller = new AbortController();
    const options = { passive: true, signal: controller.signal };
    barre.addEventListener("pointermove", suivre, options);
    for (const type of ["pointerdown", "pointerleave", "pointercancel", "scroll", "focusin", "keydown"]) {
      barre.addEventListener(type, retablir, options);
    }
    window.addEventListener("blur", retablir, options);
    window.addEventListener("resize", retablir, options);
    conditions.addEventListener("change", retablir, options);
    return () => {
      controller.abort();
      retablir();
    };
  }, [nav]);
}
