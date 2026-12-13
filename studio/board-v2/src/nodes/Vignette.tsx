import { useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Avatar } from "../components/Avatar";
import { duree, extension, LIBELLE_TYPE, taille } from "../lib/format";
import type { ObjetBoard } from "../types";
import "./vignette.css";

interface Portrait { id: string; role: string }
interface Apercu {
  titre: string;
  signal: string;
  image?: string;
  portraits?: Portrait[];
}

/** Une adresse de site ou une URL fournie par le texte d’une note ne sert jamais de source d’image. */
function imageLocale(url: unknown) {
  if (typeof url !== "string") return;
  if (/^\/api\/v2\/fichiers\/AS-[\w-]{1,64}$/.test(url) ||
      /^\/v2\/demo\/[\w.-]+\.(?:jpe?g|png|webp|avif)$/i.test(url) ||
      /^data:image\/(?:jpeg|png|webp);base64,/i.test(url)) return url;
}

function chaine(valeur: unknown) {
  return typeof valeur === "string" ? valeur.slice(0, 256).trim() : "";
}

function domaine(url: string) {
  try {
    const lien = new URL(url);
    if (lien.protocol === "http:" || lien.protocol === "https:") return lien.hostname;
  } catch { /* Le site peut être absent ou incomplet. */ }
  return "";
}

function equipe(o: ObjetBoard, titre: string): Apercu {
  const membres = o.mission?.agents ?? (Array.isArray(o.meta.membres) ? o.meta.membres : []);
  const portraits: Portrait[] = [];
  let actifs = 0;
  for (const membre of membres) {
    if (!membre || typeof membre !== "object") continue;
    const actif = o.mission ? !membre.fin && !membre.issue : membre.actif === true;
    if (actif) actifs++;
    if (portraits.length === 2 && !actif) continue;
    const role = chaine(membre.nom) || chaine(membre.titre) || chaine(membre.role);
    if (!role) continue;
    const portrait = { id: chaine(membre.id) || role, role };
    if (actif) portraits.unshift(portrait);
    else portraits.push(portrait);
    if (portraits.length > 2) portraits.pop();
  }
  const signal = actifs ? `${actifs} en activité` : membres.length ? "Au repos" : "Aucun agent";
  return { titre, signal, portraits };
}

/** Une seule information de lecture rapide par type, sans ouvrir le fichier ni démarrer un lecteur. */
export function apercuVignette(o: ObjetBoard, nombreEnfants?: number): Apercu {
  const { meta, asset, mission, type } = o;
  const nature = LIBELLE_TYPE[type] || "Carte";
  const nom = chaine(meta.titre);
  const titre = nom || (type === "mission" && chaine(mission?.objectif)) || chaine(asset?.nom) || nature;
  const poids = asset ? taille(asset.taille) : "";
  switch (type) {
    case "image":
    case "capture": {
      const { largeur, hauteur } = asset?.meta ?? {};
      return { titre, image: imageLocale(asset?.vignette_url) || imageLocale(asset?.url) || imageLocale(meta.demo_src),
        signal: largeur && hauteur ? `${largeur} × ${hauteur}` : poids || nature };
    }
    case "lien": {
      const hote = domaine(chaine(meta.url) || chaine(o.contenu)) || domaine("https://" + chaine(meta.hote));
      const libelle = domaine(nom) || nom || hote || nature;
      return { titre: libelle, signal: hote && hote !== libelle ? hote : "Lien web", image: imageLocale(meta.favicon?.url) };
    }
    case "pdf":
    case "document": {
      const format = asset ? extension(asset.mime, asset.nom) : nature;
      return { titre, signal: [format, poids].filter(Boolean).join(" · ") };
    }
    case "audio":
    case "video":
      return { titre, image: type === "video" ? imageLocale(asset?.vignette_url) || imageLocale(meta.demo_vignette) : undefined,
        signal: asset?.meta.duree ? duree(asset.meta.duree) : poids || nature };
    case "dossier":
      return { titre, signal: nombreEnfants === undefined ? nature : `${nombreEnfants} élément${nombreEnfants > 1 ? "s" : ""}` };
    case "agents":
      return equipe(o, titre);
    case "mission": {
      if (!mission) return { titre, signal: "Indisponible" };
      const fin: Record<string, string> = { FAILED: "Échouée", EXPIRED: "Expirée", CANCELLED: "Annulée" };
      return { titre, signal: mission.approbations_en_attente ? "À valider" :
        fin[mission.statut] || `${mission.faites} / ${mission.total} tâche${mission.total > 1 ? "s" : ""}` };
    }
    case "tache":
    case "plan": {
      const statut = chaine(meta.statut);
      const etats: Record<string, string> = { en_attente: "À valider", approuve: "Approuvé", refuse: "Refusé",
        "à faire": "À faire", "terminé": "Terminée" };
      return { titre: nom || chaine(meta.issue) || nature, signal: meta.actif ? "En cours" :
        Object.hasOwn(etats, statut) ? etats[statut]! : statut || chaine(meta.role_titre) || nature };
    }
    default: {
      const texte = chaine(o.contenu).replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, "$1")
        .replace(/\*\*|__|^[-#]+\s+/g, "").replace(/\s+/g, " ").trim();
      const extrait = texte.startsWith(nom) ? texte.slice(nom.length).trim() : texte;
      return { titre: nom || texte || nature,
        signal: !texte ? "Aucun texte" : (nom && extrait) || (meta.nature === "decision" ? "Décision" : nature) };
    }
  }
}

interface Props {
  objet: ObjetBoard;
  classe: string;
  icone: LucideIcon;
  nombreEnfants?: number;
  children: ReactNode;
}

export function Vignette({ objet, classe, icone: Icone, nombreEnfants, children }: Props) {
  const { titre, signal, image, portraits } = apercuVignette(objet, nombreEnfants);
  const [illisible, echec] = useState<string>();
  const photo = image && illisible !== image;
  const nom = [titre + " (vignette)", signal, objet.priorite, objet.verrouille ? "Verrouillée" : ""].filter(Boolean).join(" · ");
  return <article className={`carte carte-compacte ${classe}`} aria-label={nom} data-type={objet.type}
    data-accord={objet.type === "mission" && !!objet.mission?.approbations_en_attente}>
    <div className="vignette-interieur">
      <span className={photo ? "vignette-image" : portraits?.length ? "vignette-equipe" : "vignette-icone"} aria-hidden>
        {photo ? <img src={image} loading="lazy" decoding="async" alt="" referrerPolicy="no-referrer"
          draggable={false} onError={() => echec(image)}/> : portraits?.length ?
          portraits.map((p, i) => <Avatar key={p.id + i} id={p.id} role={p.role} taille={30}/>) : <Icone size={20}/>}
      </span>
      <span className="vignette-texte" title={titre}>
        <span className="titre-compact" dir="auto">{titre}</span>
        <span className="vignette-signal" dir="auto">{signal}</span>
      </span>
      <div className="vignette-actions">
        {children}
        {objet.priorite && <span className={`badge-p ${objet.priorite}`}>{objet.priorite}</span>}
      </div>
    </div>
  </article>;
}
