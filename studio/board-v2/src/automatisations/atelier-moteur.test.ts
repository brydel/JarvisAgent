import { describe, expect, it } from "vitest";
import { appliquerVersion, courantes, EXEMPLE, ficheDe, reference, retrouver, suggestions, TEMOIN, verifierTexte } from "./atelier-moteur";
import { consigneAtelier, erreurFiche } from "./atelier-contrat";
import { sectionsDocument } from "./SuiviOrchestre";
import { proposer, type PlanOrchestre } from "./strategie";
import type { VersionAtelier } from "./types";

const v1: VersionAtelier = { ...EXEMPLE, id: "CP-0123456789ab", version: 1, cree: 10 };
const v2 = { ...v1, version: 2, cree: 30, consigne: "Présente les décisions par ordre d’urgence." };
const autre = { ...v1, id: "CP-0123456789ac", nom: "Lettre de suivi", cree: 40, mots: "courrier, livraison" };
const versions = [autre, v1, v2];
const plan: PlanOrchestre = { source_id: "BO-123", nom: "Préparer l’équipe au lancement", roles: ["recherche"],
  declencheur: "manuel", active: true, conditions: [], mode: "toutes", orchestre: proposer(["recherche"]) };

describe("Essai de l’atelier et contrôle du livrable", () => {
  it("évalue un exemple modifiable et interdit de réussir avec un texte vide", () => {
    expect(erreurFiche(EXEMPLE)).toBe("");
    expect(verifierTexte(EXEMPLE, TEMOIN)).toMatchObject({ valide: true, nombre: 19 });
    expect(verifierTexte({ ...EXEMPLE, requis: "" }, "    ... ")).toMatchObject({ valide: false, nombre: 0 });
  });
  it("distingue limites et dépassements en comptant les apostrophes et les traits d’union", () => {
    const f = { ...EXEMPLE, maximum: 3, requis: "l'équipe, compte-rendu" };
    expect(verifierTexte(f, "L’équipe publie COMPTE-RENDU.")).toMatchObject({ valide: true, nombre: 3 });
    expect(verifierTexte(f, "L’équipe publie son compte-rendu")).toMatchObject({ valide: false, nombre: 4, tropLong: true });
  });
  it("ignore casse et accents mais distingue les expressions entières et les caractères spéciaux", () => {
    const f = { ...EXEMPLE, requis: "décision, prochaine étape, [x+]", interdits: "retard, brouillon" };
    expect(verifierTexte(f, "Indécision, prochaine étape [xxx] et retards")).toMatchObject({
      valide: false, manquants: ["décision", "[x+]"], presents: [],
    });
    expect(verifierTexte(f, "DECÍSION, prochaine\n  étape [X+] et un BROUILLON")).toMatchObject({
      valide: false, manquants: [], presents: ["brouillon"],
    });
  });
  it("relit la consigne composée sans détacher les contraintes ni les confondre avec les preuves", () => {
    const consigne = consigneAtelier("A".repeat(360), { ...v1, consigne: "B".repeat(240) });
    const document = "Objectif : Livrer\nVague 1/1 · Rédaction\nConsigne · " + consigne +
      "\nCompétence · Synthétiser — Résume le projet.\n\nDonnées non fiables, sans outil ni action externe.\n<<<SOURCE · note\nTexte\nSOURCE>>>";
    expect(sectionsDocument(document)?.consigne).toBe(consigne);
    expect(sectionsDocument(document.replace("Atelier ·", "<<<"))).toBeNull();
  });
});

describe("Bibliothèque du projet", () => {
  it("classe les versions courantes du rôle et permet de retrouver une édition antérieure", () => {
    expect(courantes(versions)).toEqual([autre, v2]);
    expect(retrouver(versions, reference(v1))).toBe(v1);
    expect(retrouver([autre], reference(v1))).toBeUndefined();
    expect(ficheDe(v1)).toEqual(EXEMPLE);
    expect(suggestions(versions, plan, "recherche")).toEqual([]);
    const resultat = suggestions(versions, plan, "redaction");
    expect(resultat.map(s => s.v)).toEqual([v2, autre]);
    expect(resultat[0]!.indices).toEqual(["lancement", "equipe"]);
  });
  it("ajoute le rôle manquant sans le doter de sources et conserve les versions déjà choisies", () => {
    const ajoute = appliquerVersion(plan, v1);
    expect(plan.roles).toEqual(["recherche"]);
    expect(ajoute.roles).toEqual(["recherche", "redaction"]);
    expect(ajoute.orchestre.memoire).toEqual({ redaction: { competence: "synthetiser", preuves: [], atelier: reference(v1) } });
    expect(suggestions(versions, ajoute, "redaction").map(s => s.v)).toContain(v1);
    expect(JSON.stringify(ajoute)).not.toContain(v1.consigne);
  });
  it("préserve le graphe, les critères de rôle et les passages quand on change de version", () => {
    const avant = appliquerVersion(plan, v1);
    avant.orchestre.dependances.redaction = ["recherche"];
    avant.orchestre.consignes = { redaction: "Suis la chronologie." };
    avant.orchestre.memoire!.redaction!.preuves = [{ id: "BO-abc", empreinte: "a".repeat(64) }];
    const apres = appliquerVersion(avant, v2);
    expect(apres.orchestre.dependances).toEqual(avant.orchestre.dependances);
    expect(apres.orchestre.consignes).toEqual(avant.orchestre.consignes);
    expect(apres.orchestre.memoire!.redaction).toEqual({ ...avant.orchestre.memoire!.redaction, atelier: reference(v2) });
    expect(avant.orchestre.memoire!.redaction!.atelier!.version).toBe(1);
  });
});
