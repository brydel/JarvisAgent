import { ErreurApi } from "../api";
import { sourceEligible } from "../relations/aiguillage";
import type { EtatBoard, ObjetBoard } from "../types";
import { COMPETENCES, PAR_ROLE } from "./competences";
import { champsValides, verifierMemoire } from "./ordonnancement";
import type { Competence, DemandeMemoire, Memoire, PassageMemoire, ResultatMemoire, RoleAuto } from "./types";

const NOTES_MAX = 160, FRAGMENTS_MAX = 320;
type Passage = Omit<PassageMemoire, "empreinte" | "raisons">;
export type PassagesParRole = Partial<Record<RoleAuto, Passage[]>>;

// Extraits fictifs de la démo. Seuls les fichiers encore présents dans ce projet les rendent accessibles.
const FICHIERS = new Map<string, [string, string, string][]>([
  ["AS-demo-pdf", [
    ["FR-demo-besoins", "Besoins à confirmer",
      "Pour le lancement de Roseline, observer si une personne retrouve sa mission en cours sans aide. Relever le temps de reprise et les hésitations, sans annoncer de gain avant le test."],
    ["FR-demo-parcours", "Deux parcours d’accueil",
      "Comparer deux options pour la première visite de Roseline. Un exemple guidé aide à comprendre le Board. Un projet vide laisse plus de place à la création, mais exige une première action claire."],
    ["FR-demo-controles", "Critères de validation",
      "Avant le lancement, vérifier le parcours au clavier, la lisibilité des thèmes nuit et jour et la reprise après fermeture. Le risque principal reste la perte du brouillon."],
  ]],
  ["AS-demo-audio", [
    ["FR-demo-entretien", "Retour d’usage",
      "« Quand je reviens le matin, je cherche ce qui attend mon accord. » Ce retour signale un besoin, mais il reste à le recouper avec les autres entretiens."],
    ["FR-demo-equipe", "Décision de lancement",
      "Pour présenter Roseline, montrer une mission interrompue, puis sa reprise depuis l’accueil. L’équipe retient ce scénario pour le lancement. Prochaine étape, rédiger une invitation courte."],
  ]],
  ["AS-demo-video", [
    ["FR-demo-presentation", "Ouverture du Board",
      "La démonstration commence sur le Board. La personne ouvre une mission en cours, relit le livrable et choisit la prochaine étape."],
  ]],
]);

export function extraitVague(texte: string, max: number) {
  texte = texte.slice(0, 2 * (max + 1));
  for (let i = 0; i < 3; i++) texte = texte.replaceAll("<<<", "< <<").replaceAll(">>>", "> >>");
  const caracteres = Array.from(texte);
  return caracteres.length > max ? caracteres.slice(0, max - 4).join("") + " […]" : texte;
}

/** Les passages locaux sont destinés à la lecture, jamais au transport d’identifiants. */
function propre(texte: string, limite: number, lignes = false) {
  const expurge = texte.trim()
    .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}|\b(?:sk|pk|rk|whsec)_(?:live|test)_[A-Za-z0-9]{8,}/g, "[expurgé]")
    .replace(/\b(?:github_pat_|gh[pousr]_)[\w-]{20,}|\bAKIA[0-9A-Z]{16}\b|\bxox[abprs]-[\w-]{10,}/g, "[expurgé]")
    .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}|\b\d{6,}:[\w-]{30,}/g, "[expurgé]")
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, "$1[expurgé]@");
  return extraitVague((lignes ? expurge : expurge.replace(/\s+/g, " ")).replace(/(?![ \t\n])[\p{C}\p{Z}]/gu, ""), limite);
}

function passages(o: ObjetBoard): Passage[] {
  const titre = propre(o.meta.titre || o.asset?.nom || o.contenu.trim().split("\n", 1)[0]!.slice(0, 64), 100) || "Sans titre";
  function creer(id: string, nature: Passage["nature"], section: string, texte: string): Passage {
    return { id, carte_id: o.id, nature, titre, section, extrait: propre(texte, 900, true),
      citation: "[" + id + "] " + titre + (section ? " · " + section : "") };
  }
  if (o.type === "note" || o.type === "texte") {
    const contenu = o.contenu.trim();
    if (!contenu) return [];
    const id = /^BO-(?:[a-f0-9]{12}|demo)/.test(o.id) ? o.id : "BO-demo-" + o.id;
    const decision = (o.meta.origine === "conversation" && o.meta.nature === "decision") || o.id === "BO-demo-decisions";
    return [creer(id, decision ? "decision" : "note", "", contenu.replace(/\[\[BO-[\w-]+\|([^\]]+)\]\]/g, "$1"))];
  }
  if (o.type === "document" && o.meta.reference_id && o.contenu.trim())
    return [creer("FR-demo-" + o.id, "fichier", "", o.contenu.trim())];
  if (!o.asset_id || o.id !== "BO-demo-" + o.type || o.asset_id !== "AS-demo-" + o.type) return [];
  return FICHIERS.get(o.asset_id)?.map(([id, section, texte]) => creer(id, "fichier", section, texte)) ?? [];
}

const MOTS: Partial<Record<Competence, string>> = {
  recouper: "faits besoins confirmer recouper entretiens chiffres preuves test observer",
  comparer: "options avantages contraintes compromis pistes comparer parcours exemple",
  synthetiser: "décisions motifs prochaines étapes résumer rédiger invitation messages",
  auditer: "risques exigences vérifier validation contrôles tests clavier perte",
};
const SPECIALITES: Record<RoleAuto, string> = {
  recherche: "analyse chiffres recherche référence résultats méthode",
  conception: "architecture parcours maquette conception expérience solution",
  redaction: "message public rédaction ton publication annonce",
  qualite: "qualité validation incident vérification accessibilité",
};
const VIDES = new Set("les des aux une dans par sur pour qui que ses son avec sans est cette ces leur plus".split(" "));
function termes(texte: string): string[] {
  const normalise = texte.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("œ", "oe");
  const mots = (normalise.match(/[a-z0-9]{2,}/g) ?? []).filter(m => !VIDES.has(m) && (m.length > 2 || /\d/.test(m)));
  return [...new Set(mots.map(m => m.length >= 5 ? m.replace(/[sx]$/, "") : m))];
}

function classement(d: DemandeMemoire, o: ObjetBoard) {
  const criteres = [
    { raison: "Recherche", termes: termes(d.recherche), poids: 16 },
    { raison: "Objectif", termes: termes(d.nom), poids: 5 },
    { raison: "Consigne", termes: termes(d.consigne), poids: 4 },
    { raison: "Compétence", termes: termes(MOTS[d.competence] ?? COMPETENCES[d.competence].mots), poids: 3 },
    { raison: "Carte source", termes: termes((o.mission?.objectif || (o.meta.titre ?? "") + " " + o.contenu).slice(0, 500)).slice(0, 32), poids: 2 },
    { raison: "Rôle", termes: termes(SPECIALITES[d.role]), poids: 1 },
  ];
  return (p: Passage) => {
    const mots = termes(p.titre + " " + p.section + " " + p.extrait);
    const correspondances = criteres.map(c => ({
      raison: c.raison, score: c.poids * c.termes.filter(t => mots.some(m => m.startsWith(t))).length,
    })).filter(c => c.score).sort((a, b) => b.score - a.score);
    const pertinent = !d.recherche.trim() || correspondances.some(c => c.raison === "Recherche");
    const raisons = correspondances.map(c => c.raison).sort((a, b) => Number(b === "Recherche") - Number(a === "Recherche"));
    return { p, raisons: raisons.slice(0, 3),
      score: pertinent ? correspondances.reduce((s, c) => s + c.score, 0) : 0 };
  };
}

function verifier(d: DemandeMemoire) {
  const texte = (s: string, max: number) => typeof s === "string" && Array.from(s).length <= max && !/(?! )[\p{C}\p{Z}]/u.test(s);
  if (!champsValides(d, ["source_id", "role", "competence", "preuves", "nom", "consigne", "recherche"]) ||
    typeof d.role !== "string" || !Object.hasOwn(PAR_ROLE, d.role) || !texte(d.nom, 160) ||
    !texte(d.consigne, 360) || !texte(d.recherche, 120)) throw new ErreurApi("Recherche documentaire invalide.", 400);
  try { verifierMemoire([d.role], { [d.role]: { competence: d.competence, preuves: d.preuves } }); }
  catch (err) { throw new ErreurApi((err as Error).message, 400); }
}

/** Chaque projet possède son propre index. Les empreintes ne sont calculées que pour les passages proposés. */
export class MemoireDemo {
  private empreintes = new Map<string, { carte: string; signature: string; empreinte: string }>();
  constructor(private board: EtatBoard) {}

  private signature(p: Passage, o: ObjetBoard) {
    // Le texte entier engage la preuve, y compris après la coupure de l’extrait. La position n’en fait pas partie.
    return JSON.stringify([this.board.espace, p, o.type, o.asset_id, o.contenu, o.meta.titre, o.meta.description, o.meta.reference_id]);
  }

  private async empreinte(p: Passage, carte: ObjetBoard, signal?: AbortSignal) {
    const signature = this.signature(p, carte);
    const cache = this.empreintes.get(p.id);
    if (cache?.signature === signature) return cache.empreinte;
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(signature));
    signal?.throwIfAborted();
    const empreinte = Array.from(new Uint8Array(hash), octet => octet.toString(16).padStart(2, "0")).join("");
    if (signature === this.signature(p, carte)) this.empreintes.set(p.id, { carte: carte.id, signature, empreinte });
    return empreinte;
  }

  async chercher(d: DemandeMemoire, signal?: AbortSignal): Promise<ResultatMemoire> {
    signal?.throwIfAborted();
    verifier(d);
    const o = this.board.objets.find(c => c.id === d.source_id);
    if (!o || !sourceEligible(o)) throw new ErreurApi("Carte source introuvable.", 404);
    const demandes = new Set(d.preuves.map(p => this.empreintes.get(p.id)?.carte));
    const cartes = new Map<string, ObjetBoard>();
    const index = new Map<string, Passage>();
    const directs = new Map<string, Passage>();
    const candidats = this.board.objets.filter(c => c.id !== o.id && (
      (c.type === "note" || c.type === "texte") && c.contenu.trim() ||
      c.type === "document" && c.meta.reference_id && c.contenu.trim() || c.asset_id && FICHIERS.has(c.asset_id)
    )).sort((a, b) => b.maj - a.maj || a.id.localeCompare(b.id));
    let notes = 0, fragments = 0;
    for (const carte of candidats) {
      const note = carte.type === "note" || carte.type === "texte";
      const horsLimite = note ? ++notes > NOTES_MAX : fragments > FRAGMENTS_MAX;
      if (horsLimite && !demandes.has(carte.id)) continue;
      cartes.set(carte.id, carte);
      for (const p of passages(carte)) {
        if (!horsLimite && (note || ++fragments <= FRAGMENTS_MAX)) index.set(p.id, p);
        if (demandes.has(carte.id)) directs.set(p.id, p);
      }
    }
    const noter = classement(d, o);
    const selection: PassageMemoire[] = [];
    const choisir = (p: Passage, raisons: string[]) => this.empreinte(p, cartes.get(p.carte_id)!, signal)
      .then(empreinte => ({ ...p, raisons, empreinte }));
    const choix = await Promise.all(d.preuves.map(async preuve => {
      const p = index.get(preuve.id) ?? directs.get(preuve.id);
      if (!p) return;
      const { raisons } = noter(p);
      const passage = await choisir(p, raisons.length ? raisons : ["Sélection"]);
      if (passage.empreinte === preuve.empreinte) return passage;
    }));
    for (const passage of choix) if (passage) selection.push(passage);
    signal?.throwIfAborted();
    const retenus = new Set(selection.map(p => p.id));
    const classes = [...index.values()].filter(p => !retenus.has(p.id)).map(noter).filter(c => c.score > 0)
      .sort((a, b) => b.score - a.score);
    // Présenter un passage par document avant de compléter avec les suivants.
    const vus = new Set<string>(), extraits = new Set<string>();
    const premiers: typeof classes = [], autres: typeof classes = [];
    for (const c of classes) {
      if (extraits.has(c.p.extrait)) continue;
      extraits.add(c.p.extrait);
      (vus.has(c.p.carte_id) ? autres : premiers).push(c);
      vus.add(c.p.carte_id);
    }
    const propositions = await Promise.all([...premiers, ...autres].slice(0, 6).map(({ p, raisons }) => choisir(p, raisons)));
    signal?.throwIfAborted();
    return { propositions, selection, incomplets: notes > NOTES_MAX || fragments > FRAGMENTS_MAX };
  }

  /** Relire les passages choisis avant chaque validation, même si aucune nouvelle recherche n’a eu lieu. */
  resoudre(sourceId: string, memoire?: Memoire): PassagesParRole {
    const resultat: PassagesParRole = {};
    if (!memoire || !Object.values(memoire).some(m => m.preuves.length)) return resultat;
    const cartes = new Map(this.board.objets.map(o => [o.id, o]));
    for (const role of Object.keys(memoire) as RoleAuto[]) {
      resultat[role] = memoire[role]!.preuves.map(preuve => {
        const cache = this.empreintes.get(preuve.id);
        const carte = cache && cartes.get(cache.carte);
        const p = carte && carte.id !== sourceId && passages(carte).find(p => p.id === preuve.id);
        if (!p || !carte || !cache || cache.empreinte !== preuve.empreinte || cache.signature !== this.signature(p, carte))
          throw new ErreurApi("Un passage de la mémoire a changé ou a été supprimé. Revoyez la sélection.", 409);
        return p;
      });
    }
    return resultat;
  }
}
