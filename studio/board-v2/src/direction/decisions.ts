import { derniersDuels, intervalle } from "../laboratoire/conseils";
import { lire } from "../laboratoire/langue";
import { EXCLUSION } from "../automatisations/planification";
import type { Fournisseur, Motif, Resume, Variante } from "../laboratoire/types";
import type { RoleAuto } from "../automatisations/types";

export type Profil = Pick<Variante, "competence" | "atelier">;
export type Priorite = "qualite" | "cout" | "delai";
export type Vote = {
  choix: "reference" | "alternative" | "egalite" | "aucun";
  motif: Motif;
  date?: number;
};
export type Confrontation = {
  alternative: Profil;
  fournisseur: Exclude<Fournisseur, "factice"> | "exemple";
  votes: Vote[];
};
export type Bilan = ReturnType<typeof bilan>;
export type Observation = {
  role: RoleAuto;
  fournisseur: Exclude<Fournisseur, "factice">;
  gauche: Profil;
  droite: Profil;
  decision: NonNullable<Resume["verdict"]>;
  termes: Set<string>;
};

export function cle(p: Profil) {
  return [p.competence, p.atelier?.id, p.atelier?.version].join("/");
}

// Ne jamais transmettre le fournisseur, l’objectif historique ou un texte de rapport à l’orchestre.
export function profil(v: Profil): Profil {
  return v.atelier ? { competence: v.competence, atelier: { id: v.atelier.id, version: v.atelier.version } }
    : { competence: v.competence };
}

const LIAISONS = new Set(["puis", "ensuite", "avant", "apres", "enfin", "faire", "preparer", "partir"]);

function termes(texte: string) {
  const sujet = lire(texte);
  // Deux objectifs de sens contraire peuvent partager exactement les mêmes noms.
  // Laisser la décision à la personne quand la portée d’une exclusion est incertaine.
  if (sujet.negatif || EXCLUSION.test(sujet.cle.replace(/[’'-]/g, " "))) return new Set<string>();
  return new Set([...sujet.mots].filter(t => t.length > 2 && !LIAISONS.has(t)));
}

export function observations(essais: Resume[]): Observation[] {
  return derniersDuels(essais).flatMap(e => {
    const [a, b] = e.variantes;
    // Un duel entre deux modèles ou deux rôles ne permet pas d'isoler l'effet de la compétence.
    if (a.fournisseur === "factice" || a.fournisseur !== b.fournisseur || a.role !== b.role ||
        cle(a) === cle(b) || !e.verdict || e.verdict.motif === "incertain") return [];
    if ((a.atelier || b.atelier) && (a.competence !== b.competence ||
        a.atelier && b.atelier && a.atelier.id !== b.atelier.id)) return [];
    const sujet = termes(e.objectif);
    return sujet.size ? [{ role: a.role, fournisseur: a.fournisseur, gauche: profil(a), droite: profil(b),
      decision: e.verdict, termes: sujet }] : [];
  });
}

function proche(a: Set<string>, b: Set<string>) {
  const communs = [...a].filter(t => b.has(t)).length;
  // Deux mots utiles communs et la moitié du sujet le plus court. Pour un objectif
  // réduit à un mot, exiger l'égalité des deux ensembles.
  return communs >= 2 && communs * 2 >= Math.min(a.size, b.size)
    || communs === 1 && a.size === 1 && b.size === 1;
}

export function comparer(cas: Observation[], role: RoleAuto, reference: Profil, objectif: string,
  consigne: string, priorite: Priorite) {
  const groupe = new Map<string, Confrontation>();
  const demande = termes(objectif);
  const action = termes(/^« (.+) » — /.exec(consigne)?.[1] ?? consigne);
  if (!demande.size || (consigne && !action.size)) return [];
  for (const o of cas) {
    const { decision: { motif, choix, cree }, fournisseur } = o;
    const categorie = motif === "cout" || motif === "delai" ? motif : "qualite";
    if (o.role !== role || priorite !== categorie || !(proche(demande, o.termes) || proche(action, o.termes))) continue;
    const gauche = cle(reference) === cle(o.gauche);
    if (!gauche && cle(reference) !== cle(o.droite)) continue;
    const alternative = gauche ? o.droite : o.gauche;
    const id = fournisseur + "/" + cle(alternative);
    const duel = groupe.get(id) ?? { alternative, fournisseur, votes: [] as Vote[] };
    duel.votes.push({ motif, date: cree, choix: choix === "egalite" || choix === "aucun" ? choix :
      (choix === "a") === gauche ? "reference" : "alternative" });
    groupe.set(id, duel);
  }
  return [...groupe.values()];
}

export function bilan(duel: Confrontation) {
  const total = { reference: 0, alternative: 0, egalite: 0, aucun: 0 };
  for (const v of duel.votes) total[v.choix]++;
  const plage = intervalle(total.alternative, total.reference);
  const preference = plage && total.alternative * 2 > duel.votes.length && plage.bas > 50;
  const confirmation = plage && total.reference * 2 > duel.votes.length && plage.haut < 50;
  return { ...duel, total, plage, preference: !!preference, confirmation: !!confirmation };
}

// L’exemple n’est ni un essai du projet ni une série de décisions réelles. Il n’est
// disponible que dans la scène guidée de la démo, sans écrire dans l’historique.
export function illustration(role: RoleAuto, reference: Profil, priorite: Priorite): Confrontation[] {
  if (reference.atelier || priorite !== "qualite") return [];
  const alternative = role === "qualite" && reference.competence === "auditer" ? "coherence" :
    role === "redaction" && reference.competence === "synthetiser" ? "vulgariser" : null;
  if (!alternative) return [];
  return [{ alternative: { competence: alternative }, fournisseur: "exemple",
    votes: Array.from({ length: 10 }, (_, i) => ({
      motif: role === "qualite" ? "preuves" : "pertinence",
      choix: i < (role === "qualite" ? 9 : 6) ? "alternative" : "reference",
    })) }];
}
