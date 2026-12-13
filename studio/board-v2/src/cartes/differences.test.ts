import { describe, expect, it } from "vitest";
import { comparerTextes } from "./differences";

function verifier(avant: string, apres: string) {
  const segments = comparerTextes(avant, apres);
  expect(segments.filter(s => s.type !== "ajout").map(s => s.texte).join("")).toBe(avant);
  expect(segments.filter(s => s.type !== "retrait").map(s => s.texte).join("")).toBe(apres);
  expect(segments.every((s, i) => s.texte.length > 0 && s.type !== segments[i - 1]?.type)).toBe(true);
  return segments;
}

describe("comparaison des versions d’une note", () => {
  it("traite les textes identiques, vides, ajoutés et supprimés", () => {
    expect(verifier("", "")).toEqual([]);
    expect(verifier(" \n", " \n")).toEqual([{ type: "egal", texte: " \n" }]);
    expect(verifier("", "Idée")).toEqual([{ type: "ajout", texte: "Idée" }]);
    expect(verifier("Idée", "")).toEqual([{ type: "retrait", texte: "Idée" }]);
  });

  it("isole les mots modifiés et la ponctuation sans couper les accents composés", () => {
    expect(verifier("Un cafe\u0301 à Paris.", "Un thé à Paris…")).toEqual([
      { type: "egal", texte: "Un " },
      { type: "retrait", texte: "cafe\u0301" },
      { type: "ajout", texte: "thé" },
      { type: "egal", texte: " à Paris" },
      { type: "retrait", texte: "." },
      { type: "ajout", texte: "…" },
    ]);
  });

  it("garde chaque emoji avec ses modificateurs et ses caractères de liaison", () => {
    expect(verifier("Ici 👩🏾‍💻 🇫🇷", "Ici 👩🏽‍💻 🇫🇷")).toEqual([
      { type: "egal", texte: "Ici " },
      { type: "retrait", texte: "👩🏾‍💻" },
      { type: "ajout", texte: "👩🏽‍💻" },
      { type: "egal", texte: " 🇫🇷" },
    ]);
  });

  it("regroupe une expression remplacée même si les espaces se ressemblent", () => {
    expect(verifier("Voir le lac bleu.", "Voir la mer verte.")).toEqual([
      { type: "egal", texte: "Voir " },
      { type: "retrait", texte: "le lac bleu" },
      { type: "ajout", texte: "la mer verte" },
      { type: "egal", texte: "." },
    ]);
  });

  it("préserve les mots répétés, espaces insécables, tabulations et retours à la ligne dans les deux sens", () => {
    const textes = [
      "ici ici ou là", "là ici ici", "ici ou ici ou là", "ici\tici\n", "ici\r\n ici\u202flà",
      "à\u00a0l’école", "a\u0300 l’école", "多言語と句読点。", "🎨\n\nTitre", "🎨\nUn titre",
    ];
    for (const avant of textes) for (const apres of textes) verifier(avant, apres);
  });

  it("retrouve un long passage inchangé entre deux petites retouches éloignées", () => {
    const commun = " " + "mot ".repeat(12_497);
    const resultat = verifier("Avant" + commun + "fin", "Après" + commun + "suite");
    expect(resultat).toHaveLength(5);
    expect(resultat[2]).toEqual({ type: "egal", texte: commun });
  });

  it("borne la sortie de deux versions de 50 000 signes entièrement différents", () => {
    const resultat = verifier("!".repeat(50_000), "?".repeat(50_000));
    expect(resultat.map(s => s.type)).toEqual(["retrait", "ajout"]);
  });

  it("conserve les extrémités communes lors du repli sur un remplacement massif", () => {
    const avant = "Titre\n" + "ab ".repeat(12_000) + "ici\nFin";
    const apres = "Titre\n" + "cd ".repeat(12_000) + "là\nFin";
    const resultat = verifier(avant, apres);
    expect(resultat.map(s => s.type)).toEqual(["egal", "retrait", "ajout", "egal"]);
    expect(resultat[0]?.texte).toBe("Titre\n");
    expect(resultat.at(-1)?.texte).toBe("\nFin");
  });
});
