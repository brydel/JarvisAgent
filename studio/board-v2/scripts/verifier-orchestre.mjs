// Compagnon de verifier_orchestre.py. Les refus de cycles sont les seuls échecs attendus.
import { createInterface } from "node:readline";
import { calculer } from "../src/automatisations/ordonnancement.ts";

const [roles, cas] = JSON.parse(process.argv[2]);
const lignes = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const ligne of lignes) {
  const [masque, dependances] = JSON.parse(ligne);
  const resultats = cas.map(options => {
    try {
      const resultat = calculer(roles, { dependances, ...options });
      if (resultat == null) throw new Error("Calcul sans résultat pour le graphe " + masque);
      return resultat;
    } catch (erreur) {
      if (erreur instanceof Error && /cycle|lui-même/.test(erreur.message)) return null;
      throw erreur;
    }
  });
  process.stdout.write(JSON.stringify([masque, resultats]) + "\n");
}
