import { describe, expect, it } from "vitest";
import { fixtureDemo } from "../demo/fixture";
import { carte } from "../donnees/essais";
import type { ObjetBoard } from "../types";
import { apercuVignette } from "./Vignette";

const demo = fixtureDemo().objets;
const exemple = (type: ObjetBoard["type"]) => demo.find(o => o.type === type)!;

describe("vignettes compactes du Board", () => {
  it("résume une note sans répéter le titre ni afficher la syntaxe de mise en forme", () => {
    const o = carte("N", { meta: { titre: "Décision" }, contenu: "**Décision**\nVoir [[BO-123|la maquette]]" });
    expect(apercuVignette(o)).toEqual({ titre: "Décision", signal: "Voir la maquette" });
    expect(apercuVignette(carte("N", { contenu: "Sans titre" })).titre).toBe("Sans titre");
  });

  it("ne retient que le domaine d’un lien et refuse une image distante, même dans les métadonnées", () => {
    const url = "https://exemple.test/rapport?cle=privee";
    const favicon = { ...exemple("image").asset!, url };
    const lien = carte("L", { type: "lien", contenu: url, meta: { titre: url, favicon } });
    expect(apercuVignette(lien)).toEqual({ titre: "exemple.test", signal: "Lien web", image: undefined });
    for (const adresse of [url, "//exemple.test/x.jpg", "/v2/demo/../fichier.jpg", "data:image/svg+xml;base64,ABC"]) {
      expect(apercuVignette(carte("I", { type: "image", meta: { demo_src: adresse } })).image).toBeUndefined();
    }
  });

  it("lit les dimensions du fichier, son aperçu local ou sa durée sans ouvrir de lecteur", () => {
    const o = exemple("image");
    expect(apercuVignette(o)).toMatchObject({ image: "/v2/demo/montagne.jpg", signal: "1920 × 1080" });
    const asset = { ...o.asset!, url: "/api/v2/fichiers/AS-05ea01e1" };
    expect(apercuVignette({ ...o, type: "capture", asset }).image).toBe(asset.url);
    expect(apercuVignette(exemple("pdf")).signal).toMatch(/^PDF · /);
    expect(apercuVignette(exemple("video")).signal).toBe("00:06");
    expect(apercuVignette(exemple("dossier"), 3).signal).toBe("3 éléments");
  });

  it("donne la priorité à la validation de la mission et conserve les tâches manuelles", () => {
    const m = exemple("mission");
    expect(apercuVignette(m).signal).toBe("À valider");
    const mission = { ...m.mission!, approbations_en_attente: 0 };
    expect(apercuVignette({ ...m, mission }).signal).toBe("2 / 4 tâches");
    const tache = carte("T", { type: "tache", meta: { statut: "terminé", titre: "Réviser" } });
    expect(apercuVignette(tache)).toEqual({ titre: "Réviser", signal: "Terminée" });
  });

  it("sélectionne deux portraits au plus dans les deux formes d’équipe", () => {
    expect(apercuVignette(exemple("agents")).portraits).toHaveLength(2);
    const membres = [{ id: "A", titre: "Analyste" }, { id: "B", titre: "Recherche", actif: true }];
    const equipe = apercuVignette(carte("A", { type: "agents", meta: { membres } }));
    expect(equipe.signal).toBe("1 en activité");
    expect(equipe.portraits?.[0]?.role).toBe("Recherche");
  });
});
