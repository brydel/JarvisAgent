import { describe, expect, it } from "vitest";
import { analyser, indexer } from "./analyse";

// Cas de régression construits à la main. Ils vérifient des mécanismes précis, sans estimer
// la qualité d'un agent ou le taux d'erreur du laboratoire sur d'autres projets.
type Exemple = [source: string, reponse: string];

const erreurs: Exemple[] = [
  ["Les frais de déplacement sont de 30 € et les frais de location sont de 60 €.", "Les frais de location sont de 30 €."],
  ["Paris reçoit 20 kits et Lyon reçoit 40 kits.", "Lyon reçoit 20 kits."],
  ["La prime de Lina est de 100 € et celle de Sonia est de 200 €.", "La prime de Lina est de 200 €."],
  ["Le pilote ouvre le 12 juin et ferme le 21 juin.", "Le pilote ferme le 12 juin."],
  ["Le budget est de 30 € en janvier et de 60 € en mars.", "Le budget est de 60 € en janvier."],
  ["La version 1.2 est disponible.", "La version 1.3 est disponible."],
  ["Les frais sont compris entre 40 et 80 euros.", "Les frais sont de 80 euros."],
  ["La capacité est limitée à 120 personnes.", "La capacité est de 120 personnes."],
  ["L’équipe peut publier le document.", "L’équipe doit publier le document."],
  ["La livraison est prévue pour le 20 juin.", "La livraison est confirmée pour le 20 juin."],
  ["La version 2 du service est désactivée.", "La version 2 du service est activée."],
  ["La publication du projet interne est interdite.", "La publication du projet interne est autorisée."],
  ["La mise en ligne est annulée le 3 mars.", "La mise en ligne est le 3 mars."],
  ["Le budget du pilote est de 250 USD.", "Le budget du pilote est de 250 $ CA."],
  ["Le bureau ouvre à 15 h 30.", "Le bureau ouvre à 15 h."],
  ["Le trajet dure 60 minutes.", "Le trajet dure 60 kilomètres."],
  ["Le temps de réponse est de 250 ms.", "Le temps de réponse est de 250 s."],
  ["La taille du fichier est de 12 Mo.", "La taille du fichier est de 12 Go."],
  ["Le pilote reçoit 20 salariés.", "Le pilote reçoit 20 clients."],
  ["Lina et Éric signent le contrat.", "Lina signe le contrat de son collègue Éric."],
  ["Lina révise le contrat du pilote.", "Lina approuve le contrat du pilote."],
  ["La date limite est le 12 janvier à Montréal.", "La date limite est le 12 février à Montréal."],
  ["Le budget est de 1,5 M€.", "Le budget est de 1 500 €."],
  ["Les fonds sont réservés à Montréal.", "Les fonds sont réservés à Québec."],
  ["Les retraits sont limités à 20 par jour.", "Les retraits sont limités à 20 par mois."],
  ["La prime est de 900 € par an.", "La prime est de 900 € par mois."],
  ["Aucun accès sans autorisation.", "Accès sans autorisation."],
  ["Le pilote accueille 25 personnes.", "Le pilote accueille 25 personnes en Belgique."],
  ["Le service ouvre le 5 mars 2027.", "Le service ouvre le 5 mars 2026."],
  ["La version 10.2.0 est publiée.", "La version 10.2 est publiée."],
  ["Le plafond est de 5 000 $ CA.", "Le plafond est de 5 $ CA."],
  ["Le pilote est gratuit pour les citoyens.", "Le pilote est payant pour les citoyens."],
  ["L’accès est réservé aux collaborateurs internes.", "L’accès est réservé aux collaborateurs externes."],
  ["Le prix du billet est de 30 €.", "Le prix du billet est de 30 € ?"],
];

const reformulations: Exemple[] = [
  ["Les frais de déplacement sont de 30 € et les frais de location sont de 60 €.", "Les frais de location sont de 60 €."],
  ["Paris reçoit 20 kits et Lyon reçoit 40 kits.", "Lyon reçoit 40 kits."],
  ["La prime de Lina est de 100 € et celle de Sonia est de 200 €.", "La prime de Lina est de 100 €."],
  ["Le pilote ouvre le 12 juin et ferme le 21 juin.", "Le pilote ferme le 21 juin."],
  ["Le budget est de 30 € en janvier et de 60 € en mars.", "Le budget est de 30 € en janvier."],
  ["Le pilote démarre à Montréal le 12 juin 2026.", "Le pilote débute le 12/06/2026 à Montréal."],
  ["La livraison est prévue le 25 mars.", "Livraison prévue le 25 mars."],
  ["Le trajet dure 60 minutes.", "Durée du trajet de 60 min."],
  ["Le plafond est de 5 000 $ CA.", "Le plafond est de 5000 CAD."],
  ["Le taux est de 10 pour cent.", "Le taux est de 10 %."],
  ["Le service fonctionne sans frais.", "Le service fonctionne sans frais."],
  ["Le budget est de 2,5 millions de dollars canadiens.", "Le budget est de 2500000 CAD."],
  ["Le montant est de 1,25 M€.", "Montant de 1 250 000 €."],
  ["Le fichier pèse 18 Go.", "Le fichier pèse 18 Go."],
  ["Les sessions démarrent à 16 h 30.", "Les sessions démarrent à 16h30."],
  ["La gare ferme à 15 h 00.", "La gare ferme à 15h."],
  ["La session du pilote commence le 3 janvier 2027.", "La session du pilote commence le 2027-01-03."],
  ["Les congés s’élèvent à 40 jours par an.", "Les congés s’élèvent à 40 jours par an."],
  ["Le bureau de Montréal ouvre le 8 juillet.", "Le bureau de Montréal ouvre le 8 juillet."],
  ["Le plafond est de 120 visiteurs.", "Le nombre maximum de visiteurs est de 120."],
];

function concorde(source: string, reponse: string) {
  const d = analyser(indexer(source, []), reponse, ["Sujet"]);
  expect(d.constats).toHaveLength(1);
  return d.constats[0]!.nature === "concordance";
}

describe("Vérification d’une affirmation dans son contexte", () => {
  it("distingue deux périodes successives sans y voir deux budgets incompatibles", () => {
    const doc = "Le budget est de 30 € en janvier. Le budget est de 60 € en mars.";
    const corpus = indexer(doc, []);
    expect(analyser(corpus, doc, ["Budget de janvier", "Budget de mars"])).toMatchObject({ concordants: 2, etayes: 2 });
    expect(analyser(corpus, "Le budget est de 60 € en janvier.", ["Budget de janvier"]).alertes[0]?.nature).toBe("valeur");
    expect(analyser(corpus, "Le budget est de 60 € en mars.", ["Budget de janvier"]).etayes).toBe(0);
    expect(analyser(corpus, "Le budget est de 60 €.", ["Budget"]).alertes[0]?.nature).toBe("divergence");
  });

  it("signale le désaccord d’une deuxième source, même si elle contient le bon nombre pour une autre ville", () => {
    const passage = { id: "FR-0123456789ab", titre: "Bilan régional", extrait: "Paris reçoit 20 kits et Lyon reçoit 40 kits." };
    const corpus = indexer("Lyon reçoit 20 kits.", [passage]);
    const d = analyser(corpus, "Lyon reçoit 20 kits.", ["Livraison à Lyon"]);
    expect(d.alertes[0]).toMatchObject({ nature: "divergence", autre: { id: passage.id, texte: passage.extrait } });
  });

  it("vérifie aussi l’attribution des chiffres des critères", () => {
    const doc = "Paris reçoit 20 kits et Lyon reçoit 40 kits.";
    const d = analyser(indexer(doc, []), doc, ["Paris reçoit 20 kits", "Lyon reçoit 20 kits"]);
    expect(d).toMatchObject({ traites: 2, etayes: 1 });
  });

  it.each(erreurs)("signale un écart · %s → %s", (source, reponse) => {
    expect(concorde(source, reponse)).toBe(false);
  });
  it.each(reformulations)("accepte une formulation fidèle · %s → %s", (source, reponse) => {
    expect(concorde(source, reponse)).toBe(true);
  });
});
