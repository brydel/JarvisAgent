// Ingestion : ce qui arrive de l'extérieur (fichiers déposés, presse-papiers, adresse saisie) devient des cartes.
// Tout texte reste du texte ; une adresse n'est acceptée que si lib/ingestion.ts la reconnaît (http/https).
import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { Apercu, Source } from "../api";
import type { ServicesBoard } from "../commandes/contexte";
import { dansChamp } from "../commandes/raccourcis";
import type { FileEcritures } from "../donnees/ecritures";
import { cascade, depuisTexte, depuisTransfert, familleFichier, type Element } from "../lib/ingestion";
import { FORMATS, TAILLES } from "../nodes/contexte";
import type { Point } from "../outils/geometrie";
import { MARQUEUR_PRESSE_PAPIERS } from "./useServices";

export interface Ingestion {
  ingerer(elements: Element[], ou?: Point): Promise<void>;
  collerPressePapiers(): Promise<void>;
  choisirFichiers(accept: string): void;
  champFichier: RefObject<HTMLInputElement | null>;
}

/** L’aperçu peut arriver après un changement de titre, de couleur ou de format. Ne compléter que
 * les champs encore intacts, à partir de la carte courante (écritures optimistes comprises). */
async function completerLien(source: Source, file: FileEcritures, s: ServicesBoard, id: string, url: string, hote: string) {
  let apercu: Apercu | undefined, erreur: string | undefined;
  try {
    apercu = await source.apercu(url);
  } catch (e) {
    erreur = e instanceof Error ? e.message : "Aperçu indisponible";
  }
  // Une modification en attente peut encore être refusée. Son contenu ne doit pas être réintroduit par l’aperçu.
  await file.repos();
  const o = s.objet(id);
  if (o?.type !== "lien" || o.meta.url !== url || o.contenu !== url) return;
  const meta = { ...o.meta };
  if (apercu) {
    meta.url = apercu.url;
    if (meta.hote === hote) meta.hote = apercu.hote;
    if (meta.titre === hote) meta.titre = apercu.titre || apercu.hote;
    meta.description ??= apercu.description;
    meta.site ??= apercu.site;
    meta.apercu_image ??= apercu.image;
    meta.favicon ??= apercu.favicon;
  } else {
    meta.apercu_erreur = erreur;
  }
  await file.modifier([{ id, champs: { meta } }]);
}

export function useIngestion(source: Source, file: FileEcritures, b: () => ServicesBoard): Ingestion {
  const champFichier = useRef<HTMLInputElement>(null);

  const ingerer = useCallback(async (elements: Element[], ou?: Point) => {
    if (!elements.length) return;
    const s = b();
    const base = ou ?? s.centreVue();
    let i = 0;
    const fichiers = elements.filter((e) => e.sorte === "fichier").length;
    if (fichiers) s.toast(`Téléversement de ${fichiers} fichier${fichiers > 1 ? "s" : ""}…`);
    for (const e of elements) {
      const p = cascade(base.x, base.y, i++);
      try {
        if (e.sorte === "texte") {
          const [largeur, hauteur] = FORMATS.note!;
          await s.creer({ type: "note", contenu: e.texte, ...p, largeur, hauteur, meta: { titre: e.texte.split("\n")[0]?.slice(0, 60) || "Note" } });
        } else if (e.sorte === "url") {
          let hote = e.url;
          try { hote = new URL(e.url).hostname; } catch { /* adresse brute */ }
          const [largeur, hauteur] = FORMATS.lien!;
          const id = await s.creer({ type: "lien", contenu: e.url, ...p, largeur, hauteur, meta: { url: e.url, hote, titre: hote } });
          void completerLien(source, file, s, id, e.url, hote);
        } else {
          const famille = familleFichier(e.fichier);
          if (!famille) {
            s.toast(`« ${e.fichier.name} » : type non pris en charge (image, audio, vidéo, PDF)`, { erreur: true });
            continue;
          }
          const a = await source.televerser(e.fichier);
          const [largeur, hauteurMax] = FORMATS[famille]!;
          const ratio = a.meta.largeur && a.meta.hauteur ? a.meta.hauteur / a.meta.largeur : 0;
          // Le visuel garde une place sous la barre de titre, même pour un panorama ou un portrait très long.
          const hauteur = famille === "image" && ratio > 0
            ? Math.min(hauteurMax, Math.max(TAILLES.image!.min[1], Math.round(largeur * ratio) + 56)) : hauteurMax;
          await s.creer({ type: famille, ...p, largeur, hauteur,
            asset_id: a.id, meta: { titre: e.fichier.name.replace(/\.[^.]+$/, "") } });
        }
      } catch (x) {
        s.toast(x instanceof Error ? x.message : "ajout impossible", { erreur: true });
      }
    }
  }, [source, file, b]);

  // Coller (Ctrl+V) : les objets copiés dans le Board, sinon fichiers et images du presse-papiers, adresse, texte
  useEffect(() => {
    const surColler = (e: ClipboardEvent) => {
      if (dansChamp(e.target)) return;
      const texte = e.clipboardData?.getData("text/plain") ?? "";
      if (texte.startsWith(MARQUEUR_PRESSE_PAPIERS) && b().peutColler()) {
        e.preventDefault();
        void b().coller();
        return;
      }
      const elements = depuisTransfert(e.clipboardData);
      if (elements.length) {
        e.preventDefault();
        void ingerer(elements);
      }
    };
    window.addEventListener("paste", surColler);
    return () => window.removeEventListener("paste", surColler);
  }, [ingerer, b]);

  const collerPressePapiers = useCallback(async () => {
    const s = b();
    try {
      const items = await navigator.clipboard.read();
      const elements: Element[] = [];
      for (const it of items) {
        const typeImage = it.types.find((t) => t.startsWith("image/"));
        if (typeImage) {
          const blob = await it.getType(typeImage);
          elements.push({ sorte: "fichier", fichier: new File([blob], `presse-papiers.${typeImage.split("/")[1]}`, { type: typeImage }) });
        } else if (it.types.includes("text/plain")) {
          elements.push(...depuisTexte(await (await it.getType("text/plain")).text()));
        }
      }
      if (elements.length) void ingerer(elements, s.centreVue());
      else s.toast("Presse-papiers vide");
    } catch {
      s.toast("Accès au presse-papiers refusé : utilise Ctrl+V sur le Board", { erreur: true });
    }
  }, [ingerer, b]);

  const choisirFichiers = useCallback((accept: string) => {
    if (!champFichier.current) return;
    champFichier.current.accept = accept;
    champFichier.current.click();
  }, []);

  return { ingerer, collerPressePapiers, choisirFichiers, champFichier };
}
