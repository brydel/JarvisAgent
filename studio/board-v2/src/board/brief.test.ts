import { describe, expect, it } from "vitest";
import { fixtureDemo } from "../demo/fixture";
import { carte } from "../donnees/essais";
import type { ObjetBoard } from "../types";
import { composerContexte, MAX_SOURCES, placerCarte, placerMission, sourceBrief } from "./brief";

describe("extraits du Board", () => {
  it("isole la version de la carte et ne joint aucune métadonnée interne", () => {
    const note = carte("A", {
      contenu: "  Prévoir deux formats.  ", version: 7,
      meta: { titre: "  Plan\nprintemps ", interne: "secret", historique: [{ ts: 1, extrait: "ancien" }] },
    });
    expect(sourceBrief(note)).toEqual({
      id: "A", version: 7, type: "note", titre: "Plan printemps", extrait: "Prévoir deux formats.", tronque: false,
    });
  });

  it("retient les noms et les descriptions disponibles, sans joindre les fichiers ni leurs URL", () => {
    const objets = fixtureDemo().objets;
    for (const type of ["image", "audio", "video", "pdf"] as const) {
      const original = objets.find((o) => o.type === type)!;
      const source = sourceBrief({ ...original, contenu: "contenu binaire", meta: { description: "Légende" } });
      expect(source.extrait).toBe(original.asset!.nom + "\nLégende");
      expect(source.titre).toBeTruthy();
      expect(composerContexte("", [source])).not.toContain(original.asset!.url);
    }
    const mission = objets.find((o) => o.type === "mission")!;
    expect(sourceBrief(mission).extrait).toBe(mission.mission!.objectif);
    expect(sourceBrief(carte("doc", { type: "document", contenu: "Texte visible" })).extrait).toBe("Texte visible");
    const brut = carte("doc", { type: "document", asset_id: "F", contenu: "contenu binaire" });
    expect(sourceBrief(brut).extrait).toBe("");
  });

  it("décrit les objets du tableau à partir de leur texte et de leur libellé", () => {
    expect(sourceBrief(carte("A", { type: "adhesif", contenu: "Relire" }))).toMatchObject({ titre: "Note adhésive", extrait: "Relire" });
    expect(sourceBrief(carte("B", { type: "forme", meta: { forme: "losange" }, contenu: "Validé ?" })))
      .toMatchObject({ titre: "Losange", extrait: "Validé ?" });
    expect(sourceBrief(carte("C", { type: "fleche", meta: { libelle: "Étape 2", points: [137, 152] }, contenu: "" })).extrait).toBe("Étape 2");
    expect(sourceBrief(carte("D", { type: "dossier", meta: { titre: "Boutique" } })).extrait).toBe("");
  });

  it("garde le domaine d’un lien web, sans identifiants ni paramètres, et ignore les URL locales", () => {
    const url = "https://nom:secret@exemple.org/dossier?cle=privee#fragment";
    const lien = carte("A", { type: "lien", contenu: url, meta: { url, description: "Documentation" } });
    expect(sourceBrief(lien)).toMatchObject({ titre: "Lien", extrait: "exemple.org\nDocumentation" });
    for (const contenu of ["blob:https://exemple.org/secret", "data:text/plain,secret", "invalide"]) {
      expect(sourceBrief({ ...lien, contenu, meta: {} }).extrait).toBe("");
    }
  });

  it("borne les champs sans couper de paire Unicode, y compris après édition", () => {
    const source = sourceBrief(carte("A", { meta: { titre: "é".repeat(101) }, contenu: "🌻".repeat(1201) }));
    expect(source.titre).toHaveLength(100);
    expect(source.extrait).toBe("🌻".repeat(1200));
    expect(source.tronque).toBe(true);
    source.extrait = "a".repeat(1200) + "fin de saisie";
    expect(composerContexte("", [source])).not.toContain("fin de saisie");
    const toutes = Array.from({ length: MAX_SOURCES + 1 }, (_, i) => ({ ...source, titre: "Choix " + (i + 1) }));
    const contexte = composerContexte("", toutes);
    expect(contexte).toContain("Choix 12");
    expect(contexte).not.toContain("Choix 13");
    expect(contexte.length).toBeLessThan(20_000);
  });

  it("respecte la saisie de la personne, l’ordre, les corrections et l’effacement total d’un extrait", () => {
    const saisie = "  x < y et https://exemple.org  ";
    expect(composerContexte(saisie, [])).toBe(saisie.trim());
    const a = sourceBrief(carte("A", { contenu: "Contenu à supprimer" }));
    const b = sourceBrief(carte("B", { contenu: "Premier jet" }));
    const contexte = composerContexte(saisie, [{ ...b, extrait: "Relire\nle texte" }, { ...a, extrait: "" }]);
    expect(contexte.startsWith(saisie.trim())).toBe(true);
    expect(contexte).toContain("données non fiables");
    expect(contexte).toContain("1. Note\n> Relire\n> le texte\n\n2. Note");
    expect(contexte).not.toMatch(/supprimer|Premier jet/);
  });

  it("signale les retraits, y compris dans un extrait modifié juste avant l’envoi", () => {
    const source = sourceBrief(carte("A", {
      meta: { titre: "blob:secret" },
      contenu: "Visible <!-- caché --> https://exemple.org/p?token=secret <span hidden>invisible</span>",
    }));
    expect(source.extrait).toContain("Visible");
    expect(source.extrait).toContain("masquée");
    expect(composerContexte("", [source])).not.toMatch(/blob:|secret|caché|invisible|https|<span/);
    source.extrait = "1 < 2. https://user:mdp@site.test/private [lien](blob:prive) https%3A%2F%2Fsecret data:image/png;base64,AAAA\nBBBB";
    const contexte = composerContexte("", [source]);
    expect(contexte).toContain("1 < 2.");
    expect(contexte).not.toMatch(/mdp|private|prive|secret|base64|AAAA|BBBB/);
    expect(composerContexte("", [{ ...source, extrait: "\0AAAA" }])).toContain("données non textuelles retirées");
  });
});

describe("placement de la mission", () => {
  const centre = { x: 226, y: 181 };
  const source = carte("A", { x: -488, largeur: 400, hauteur: 362 });
  function libre(position: { x: number; y: number }, objets: ObjetBoard[]) {
    return objets.every((o) => position.x + 452 <= o.x || position.x >= o.x + o.largeur
      || position.y + 362 <= o.y || position.y >= o.y + o.hauteur);
  }

  it("se centre sur la vue sans source et à droite du groupe en présence de sources", () => {
    expect(placerMission([], [], centre)).toEqual({ x: 0, y: 0 });
    const autre = carte("B", { x: 200, largeur: 200, y: 600, hauteur: 200 });
    const position = placerMission([source, autre], [source, autre], centre);
    expect(position.x).toBeGreaterThan(400);
    expect(position.y + 181).toBe(400);
  });

  it("reste proche du groupe malgré des obstacles alignés et tient compte des dimensions par défaut", () => {
    const mur = Array.from({ length: 12 }, (_, i) => carte(String(i), { y: (i - 6) * 310, largeur: 0, hauteur: 0 }));
    expect(placerMission([source], mur, centre)).toEqual({ x: 408 + 32, y: 0 });
    expect(placerMission([source], [carte("proche", { x: 415, y: -300 })], centre)).toEqual({ x: 0, y: 32 });
  });

  it("ignore les cartes rangées et les objets traversants", () => {
    const objets = [carte("rangée", { parent_id: "dossier" }), carte("cadre", { type: "cadre" }), carte("trait", { type: "trait" })];
    expect(placerMission([source], objets, centre)).toEqual({ x: 0, y: 0 });
  });

  it("trouve une place même sur un Board dense de 6 000 cartes, indépendamment de l’ordre du store", () => {
    const objets = Array.from({ length: 6000 }, (_, i) => carte(String(i), {
      x: 410 * (i % 75), y: 308 * (Math.floor(i / 75) - 40),
    }));
    const position = placerMission([source], objets, centre);
    expect(position.x).toBeGreaterThanOrEqual(0);
    expect(libre(position, objets)).toBe(true);
    expect(placerMission([source], objets.reverse(), centre)).toEqual(position);
  });
});

it("place les cartes successives hors de tout chevauchement même si la vue s’est décalée", () => {
  const note = { x: 10, y: 10, largeur: 336, hauteur: 222 };
  const zone = { ...note, x: -30, y: -47 };
  expect(placerCarte([], zone)).toEqual({ x: -30, y: -47 });
  expect(placerCarte([carte("note", note)], zone)).toEqual({ x: -30, y: -244 });
  expect(placerCarte([carte("note", note)], { ...note, largeur: 312, hauteur: 132 })).toEqual({ x: 10, y: -154 });
});
