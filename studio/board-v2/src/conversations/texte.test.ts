import { expect, it } from "vitest";
import { memoire, mention, raccourcir } from "./texte";
import type { Tour } from "./types";

it("reconnaît une mention au curseur, avec ou sans accents, et ignore les adresses", () => {
  expect(mention("@réd", 4)?.choix).toEqual(["redaction"]);
  expect(mention("à @re", 5)?.choix).toEqual(["recherche", "redaction"]);
  expect(mention("contact@re", 10)).toBeNull();
  expect(mention("à @qualité", 6)).toBeNull();
  expect(mention("à @qualité", 10)).toEqual({ choix: ["qualite"], debut: 2, fin: 10 });
});

it("garde quatre réponses abouties, sans leurs extraits ni les tentatives échouées", () => {
  const tours = Array.from({ length: 7 }, (_, i): Tour => ({
    id: String(i), fil: "fil", role: "recherche", cree: i, statut: i === 6 ? "FAILED" : "SUCCEEDED",
    question: "question " + i, reponse: "résultat " + i + "a".repeat(3000),
    sources: [{ id: "autre", version: 1, titre: "exclu", extrait: "hors contexte" }],
    tache_id: null, decision_id: null, mission_id: String(i),
  }));
  const sortie = memoire(tours);
  expect(sortie).toContain("question 2");
  expect(sortie).toContain("résultat 5");
  expect(sortie).not.toMatch(/exclu|hors contexte|question [016]/);
  expect(sortie.length).toBeLessThan(8000);
  expect(raccourcir("🌷🌷🌷", 2)).toBe("🌷…");
});
