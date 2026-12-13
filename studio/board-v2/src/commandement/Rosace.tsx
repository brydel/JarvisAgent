import { memo, useId } from "react";

// Un fil par pétale. Le motif est partagé par tous les états, seul l'arc intérieur indique le travail terminé.
const rayons = Array.from({ length: 52 }, (_, i) => i * 360 / 52);
const fils = Array.from({ length: 26 }, (_, i) => {
  const t = i / 25;
  return "M-650 " + (34 + t * 78) + " C-410 " + (240 - t * 330) + " -377 " + (-305 + t * 388) +
    " -162 " + (-63 + t * 102) + " S94 " + (156 - t * 138) + " 355 " + (-137 + t * 94);
});

export const Rosace = memo(function Rosace({ faites, total }: { faites: number; total: number }) {
  const id = useId();
  const taux = total ? Math.min(100, Math.round(100 * faites / total)) : 0;
  return <div className="mc-rosace" role="img" aria-label={taux + " %, " + faites + " tâches terminées sur " + total}>
    <svg viewBox="-128 -128 256 256" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={id + "v"} x1="0" x2="1" y1="0" y2="0">
          <stop stopColor="var(--rl-glace)" stopOpacity="0"/>
          <stop offset=".34" stopColor="var(--rl-glace)" stopOpacity=".08"/>
          <stop offset=".68" stopColor="var(--rl-petale)" stopOpacity=".46"/>
          <stop offset="1" stopColor="var(--rl-glace)" stopOpacity=".12"/>
        </linearGradient>
        <linearGradient id={id + "p"} x1=".16" x2=".77" y1="0" y2="1">
          <stop stopColor="var(--rl-glace)"/><stop offset=".48" stopColor="var(--rl-petale)"/>
          <stop offset="1" stopColor="var(--rl-petale)" stopOpacity=".33"/>
        </linearGradient>
        <mask id={id + "m"} maskUnits="userSpaceOnUse" x="-660" y="-200" width="1100" height="400">
          <rect width="1100" height="400" x="-660" y="-200" fill="white"/><circle r="70" fill="black"/>
        </mask>
      </defs>
      <g className="mc-ondes" stroke={"url(#" + id + "v)"} strokeWidth=".66" mask={"url(#" + id + "m)"}>
        {fils.map(d => <path key={d} d={d}/>)}
      </g>
      <g className="mc-petales" stroke={"url(#" + id + "p)"} strokeWidth=".93">
        {rayons.map(a => <path key={a} transform={"rotate(" + a + ")"} d="M0 -71 C40 -81 75 -89 47 -104 C18 -119 -10 -96 0 -71Z"/>)}
      </g>
      <circle r="69" stroke="var(--rl-filet)" strokeWidth="3"/>
      <circle className="mc-arc" r="69" pathLength="100" transform="rotate(-90)" stroke="var(--rl-petale)"
        strokeWidth="3" strokeLinecap="round" strokeDasharray={taux + " 100"}/>
    </svg>
    <span><strong>{taux}<small> %</small></strong>{faites} sur {total}</span>
  </div>;
});
