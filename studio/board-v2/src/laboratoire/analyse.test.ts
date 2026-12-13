import { describe, expect, it } from "vitest";
import { EXEMPLE } from "../automatisations/atelier-moteur";
import { analyser, indexer, MAX_PHRASES, type Nature } from "./analyse";
import { lire } from "./langue";

function verifier(source: string, rapport: string) {
  return analyser(indexer(source, []), rapport, ["Budget du pilote"]).constats[0]?.nature;
}
const cas: [string, string, Nature][] = [
  ["Le pilote ouvre le 18 juin 2026.", "Ouverture du pilote le 2026-06-18.", "concordance"],
  ["Le pilote ouvre le 18 juin.", "Le pilote ouvre le 19 juin.", "valeur"],
  ["Le budget est de 12 500,50 €.", "Budget de 12500.5 EUR.", "concordance"],
  ["Le budget est de 1,2 million €.", "Le budget est de 1 200 000 euros.", "concordance"],
  ["Le budget est de 12 500 $ CA.", "Budget de 12 500 USD.", "valeur"],
  ["Budget de 240 euros.", "Budget de 240.", "valeur"],
  ["La marge est de 17 %.", "La marge est de 17 pour cent.", "concordance"],
  ["La marge est de −17 %.", "La marge est de 17 %.", "valeur"],
  ["La livraison prend 12 jours.", "La livraison prend 12 semaines.", "valeur"],
  ["Les frais de déplacement sont de 30 €. Les frais de location sont de 60 €.", "Les frais de location sont de 30 €.", "valeur"],
  ["Lyon reçoit 4 et Paris reçoit 8.", "Lyon reçoit 8 et Paris reçoit 4.", "valeur"],
  ["Le pilote commence à Paris.", "Le pilote commence à Ottawa.", "identite"],
  ["La diffusion publique n’est pas autorisée.", "La diffusion publique est autorisée.", "sens"],
  ["La diffusion publique est autorisée.", "La diffusion publique n’est plus autorisée.", "sens"],
  ["La livraison est envisagée le 15 juin.", "La livraison est le 15 juin.", "reserve"],
  ["Budget de 12 €. Budget de 15 €.", "Budget de 12 €.", "divergence"],
  ["Le budget est confirmé.", "Des ateliers seront ouverts aux enfants.", "absent"],
  ["Le pilote ouvre le 18 juin.", "Le pilote ouvre le 18 juin [FR-000000000000].", "reference"],
  ["Le budget est de 1,25 million d’euros.", "Le budget est de 1 250 000 euros.", "concordance"],
  ["Le budget sera au moins de 900 €.", "Le budget sera au plus de 900 €.", "nuance"],
  ["Il faut livrer avant le 12 juin.", "Il faut livrer après le 12 juin.", "nuance"],
  ["La marge est en hausse de 8 %.", "La marge est en baisse de 8 %.", "nuance"],
  ["Lina signe le contrat de Sonia.", "Sonia signe le contrat de Lina.", "identite"],
  ["Le budget du pilote atteint 73 euros.", "Budget du pilote.", "absent"],
  ["Lina confirme la réservation.", "Lina.", "absent"],
];

describe("Concordances du laboratoire", () => {
  it.each(cas)("%s / %s → %s", (source, reponse, nature) => {
    expect(verifier(source, reponse)).toBe(nature);
  });

  it("relie une citation à son passage et vérifie le sens, au-delà de l’existence de l’identifiant", () => {
    const corpus = indexer("Le budget est de 30 €.", [
      { id: "FR-1234567890ab", titre: "Compte rendu", extrait: "Sonia valide les invitations." },
      { id: "BO-abcdef123456", titre: "Autre note", extrait: "Le pilote se termine le 12 juin." },
    ]);
    const avis = (texte: string) => analyser(corpus, texte, ["Invitations"]).constats[0]!;
    expect(avis("Sonia valide les invitations.").nature).toBe("manquante");
    expect(avis("Sonia valide les invitations [BO-abcdef123456].").nature).toBe("reference");
    expect(avis("Sonia valide les invitations. [FR-1234567890ab]")).toMatchObject({
      nature: "concordance", preuve: { id: "FR-1234567890ab", titre: "Compte rendu" },
    });
    expect(avis("Sonia valide les invitations [FR-1234567890ab] [BO-abcdef123456].").nature).toBe("reference");
  });

  it("distingue un sujet traité d’un fait concordant sans récompenser les répétitions", () => {
    const doc = "Le budget du pilote est de 12 €. La responsable est Lina.";
    const reponse = "## Résumé\nLe budget du pilote est de 18 €.\n## Points clés\n- Le budget du pilote est de 18 €.\n- La responsable est Lina.";
    const diagnostic = analyser(indexer(doc, []), reponse, ["Budget du pilote", "Responsable", "Date de livraison"], EXEMPLE);
    expect(diagnostic).toMatchObject({ traites: 2, etayes: 1, concordants: 1, contraintes: { valide: false } });
    expect(diagnostic.constats).toHaveLength(2);
    expect(diagnostic.alertes[0]?.preuve?.texte).toBe("Le budget du pilote est de 12 €.");
  });

  it("ne transforme pas un critère chiffré non respecté en succès", () => {
    const d = analyser(indexer("Budget de 20 €.", []), "Budget de 20 €.", ["Budget de 22 €"]);
    expect(d).toMatchObject({ traites: 1, etayes: 0 });
  });

  it("ne retient pas la bonne valeur si le résumé contredit les détails", () => {
    const doc = "Le budget du pilote est de 12 €.";
    const d = analyser(indexer(doc, []), doc + " Le budget du pilote est de 18 €.", ["Budget du pilote"]);
    expect(d).toMatchObject({ traites: 1, etayes: 0, concordants: 0 });
    expect(d.constats.map(c => c.nature)).toEqual(["contradiction", "valeur"]);
    expect(d.constats[0]?.autre?.texte).toContain("18 €");
  });

  it("garde les questions distinctes et vérifie les noms et seuils d’un critère", () => {
    const doc = "Lina accompagne les équipes du pilote. Au moins 12 équipes sont prévues.";
    const d = analyser(indexer(doc, []), doc, ["Sonia accompagne les équipes du pilote", "Au plus 12 équipes"]);
    expect(d.etayes).toBe(0);
    expect(lire("Budget validé ?").cle).not.toBe(lire("Budget validé.").cle);
  });

  it("borne le nombre de comparaisons et signale une analyse partielle", () => {
    const vide = analyser(indexer("", []), "## Résumé\n## Points clés", ["Budget"]);
    expect(vide.constats).toHaveLength(0);
    const d = analyser(indexer("Budget de 20 €. ".repeat(600), []), "Budget de 20 €. ".repeat(600), ["Budget"]);
    expect(d.limite).toBe(true);
    expect(d.constats.length).toBeLessThanOrEqual(MAX_PHRASES);
    expect(lire("1 234 567 890 123 456 789 €").valeurs[0]?.cle).toBe("1234567890123456789|eur");
    expect(analyser(indexer("Budget.", []), "A".repeat(710), ["Budget"]).limite).toBe(true);
  });
});
