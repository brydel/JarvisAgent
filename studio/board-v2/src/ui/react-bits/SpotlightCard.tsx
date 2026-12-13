import type { ComponentPropsWithoutRef, PointerEvent } from "react";
import "./spotlight-card.css";

type Props = ({ as?: "div" } & ComponentPropsWithoutRef<"div">)
  | ({ as: "button" } & ComponentPropsWithoutRef<"button">);

const mouvement = typeof matchMedia === "function"
  ? matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)") : null;

// Une seule mesure par carte et par image, même avec une souris haute fréquence.
const positions = new WeakMap<HTMLElement, { x: number; y: number }>();
function suivre(e: PointerEvent<HTMLElement>) {
  if (e.defaultPrevented || e.pointerType !== "mouse" || e.buttons || !mouvement?.matches) return;
  const carte = e.currentTarget;
  const point = positions.get(carte);
  if (point) {
    point.x = e.clientX;
    point.y = e.clientY;
    return;
  }
  const position = { x: e.clientX, y: e.clientY };
  positions.set(carte, position);
  requestAnimationFrame(() => {
    positions.delete(carte);
    if (!carte.isConnected || !mouvement.matches || !carte.matches(":hover")) return;
    const { left, top } = carte.getBoundingClientRect();
    carte.style.setProperty("--spot-x", (position.x - left) + "px");
    carte.style.setProperty("--spot-y", (position.y - top) + "px");
  });
}

// Spotlight Card de React Bits. Le conteneur de contenu conserve ses propres contrôles.
// https://reactbits.dev/components/spotlight-card
export function SpotlightCard(props: Props) {
  if (props.as === "button") {
    const { as: _as, className = "", ...attributs } = props;
    return <button {...attributs} className={`spotlight-card ${className}`} onPointerMove={e => { attributs.onPointerMove?.(e); suivre(e); }} />;
  }
  const { as: _as, className = "", ...attributs } = props;
  return <div {...attributs} className={`spotlight-card ${className}`} onPointerMove={e => { attributs.onPointerMove?.(e); suivre(e); }} />;
}
