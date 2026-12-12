import jour from "../../../roseline/public/assets/Roseline-jour.svg";
import nuit from "../../../roseline/public/assets/Roseline-nuit.svg";
import "./signature.css";

/** Les deux tracés originaux de la marque suivent le thème, y compris en mode automatique. */
export function Signature() {
  return <span className="roseline-signature" aria-hidden="true">
    <img src={nuit} alt=""/><img src={jour} alt=""/>
  </span>;
}
