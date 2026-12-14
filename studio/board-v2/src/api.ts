import { dimensions } from "./nodes/formats";
// Accès aux données. Deux sources, même interface :
// - SourceReelle : l'API authentifiée du Studio (lib/jarvis/studio_api.py), seule source de vérité ;
// - SourceDemo   : jeu de démonstration EN MÉMOIRE (src/demo/fixture.ts), signalé « DÉMO », jamais persisté,
//                  jamais présenté comme des missions ou des agents réels.
import { calculerRelations, creeraitBoucle, phraseBlocage } from "./relations/effets";
import type { Aiguillage, Approbation, Asset, DeltaBoard, EspaceBoard, EtatBoard, Evenement, LienBoard, ObjetBoard, ReglagesBoard, Relecture, StyleLien } from "./types";
import { cibleEligible, sourceEligible, testerCritere, versionsAiguillage } from "./relations/aiguillage";
import { approbationDemo, fixtureDemo, inspectionDemo } from "./demo/fixture";
import { creerEquipeDemo, profilsValides } from "./demo/equipe";
import { AutomatisationsDemo } from "./automatisations/demo";
import { atelierValide, erreurPublication, versionValide } from "./automatisations/atelier-contrat";
import { PAR_ROLE, SPECIALITES } from "./automatisations/competences";
import { champsValides, verifierDemandeMemoire, verifierMemoire } from "./automatisations/ordonnancement";
import { LIMITE_REGISTRE } from "./automatisations/types";
import type {
  DemandeAuto, DemandeMemoire, EtatAtelier, EtatAutomatisations, EtatRegistre, PublicationAtelier,
  ResultatMemoire, RoleAuto, VersionAtelier,
} from "./automatisations/types";
import type { DemandeMission } from "./components/DialogueMission";

const ENTETE = { "Content-Type": "application/json", "X-Jarvis-Studio": "1" } as const;

export class ErreurApi extends Error {
  constructor(message: string, public statut: number) {
    super(message);
  }
}

export async function json<T>(chemin: string, init?: RequestInit): Promise<T> {
  const r = await fetch(chemin, { credentials: "same-origin", ...init });
  const data = (await r.json().catch(() => ({}))) as { erreur?: string };
  if (!r.ok) throw new ErreurApi(data.erreur || `erreur ${r.status}`, r.status);
  return data as T;
}
export const poster = <T,>(chemin: string, corps: unknown, signal?: AbortSignal) =>
  json<T>(chemin, { method: "POST", headers: ENTETE, body: JSON.stringify(corps), signal });

/** Chaque exécution lance au plus une tâche par rôle, avec trois essais au maximum. */
function registreValide(donnees: unknown): donnees is EtatRegistre {
  if (!champsValides(donnees, ["competences", "mesures", "limite", "incomplet"])) return false;
  const { competences, mesures, limite, incomplet } = donnees as EtatRegistre;
  if (limite !== LIMITE_REGISTRE || typeof incomplet !== "boolean" ||
    !Array.isArray(competences) || competences.length > SPECIALITES.length ||
    !Array.isArray(mesures) || mesures.length > competences.length * Object.keys(PAR_ROLE).length) return false;
  const disponibles = new Set(competences);
  if (disponibles.size !== competences.length || competences.some(c => !SPECIALITES.includes(c))) return false;
  const couples = new Set<string>();
  const totaux = new Map<RoleAuto, number>();
  for (const ligne of mesures) {
    if (!champsValides(ligne, ["competence", "role", "acceptes", "echecs", "reprises", "simulations"])) return false;
    const { competence, role, acceptes, echecs, reprises, simulations } = ligne;
    if (!disponibles.has(competence) || typeof role !== "string" || !Object.hasOwn(PAR_ROLE, role) ||
      ![acceptes, echecs, reprises, simulations].every(n => Number.isSafeInteger(n) && n >= 0) ||
      reprises > 2 * (acceptes + echecs)) return false;
    const cle = role + ":" + competence;
    const total = (totaux.get(role) ?? 0) + acceptes + echecs + simulations;
    if (couples.has(cle) || total > limite) return false;
    couples.add(cle);
    totaux.set(role, total);
  }
  return true;
}

export interface NouvelObjet {
  type: ObjetBoard["type"];
  contenu?: string;
  x: number;
  y: number;
  largeur: number;
  hauteur: number;
  priorite?: ObjetBoard["priorite"];
  meta?: ObjetBoard["meta"];
  asset_id?: string | null;
  mission_id?: string | null;
  analyser?: boolean;
}
export interface Modification {
  id: string;
  champs: Partial<Pick<ObjetBoard, "x" | "y" | "largeur" | "hauteur" | "z" | "priorite" | "meta" | "contenu" | "parent_id">> & {
    verrouille?: boolean;
  };
  version?: number;
}
export interface VersionCarte {
  version: number;
  cree: number;
  contenu: string;
}
export interface Apercu {
  url: string;
  hote: string;
  titre: string;
  description: string;
  site: string;
  image: Asset | null;
  favicon: Asset | null;
}

export interface OptionsRelecture {
  verdict?: "pret" | "corrections";
  avis?: string;
  version?: number;
  relecture_id?: string;
}

export interface Source {
  demo: boolean;
  /** Board courant : un par projet */
  espace: string;
  espaces(): Promise<EspaceBoard[]>;
  regler(valeurs: Partial<ReglagesBoard>): Promise<ReglagesBoard>;
  /** Board entier + curseur du journal. Réservé au démarrage et au filet de sécurité (trou, reconnexion). */
  charger(): Promise<EtatBoard>;
  /** Lecture ciblée : quelques objets (et les relations qui les touchent), quelques relations. */
  lire(demande: { objets?: string[]; liens?: string[] }): Promise<DeltaBoard>;
  /** Derniers événements du Board (activité récente), du plus ancien au plus récent. */
  historique(dernier: number): Promise<Evenement[]>;
  creer(o: NouvelObjet): Promise<string>;
  /** Chaque modification porte la version connue ; `code: "conflit"` si elle est périmée. */
  modifier(mods: Modification[]): Promise<{ id: string; ok: boolean; erreur?: string; code?: string; version?: number }[]>;
  /** Contenus précédents uniquement, du plus récent au plus ancien. */
  versions(objetId: string, signal?: AbortSignal): Promise<VersionCarte[]>;
  enregistrerTexte(objetId: string, version: number, contenu: string): Promise<{ version: number }>;
  restaurerVersion(objetId: string, version: number, cible: number): Promise<{ version: number }>;
  /** `versions` : version connue de chaque objet ; rejet 409 (ErreurApi) si l'un d'eux a changé ailleurs. */
  supprimer(ids: string[], restaurer?: boolean, versions?: Record<string, number>): Promise<{ versions?: Record<string, number> }>;
  lier(source: string, cible: string, libelle: string, style: StyleLien): Promise<string>;
  aiguiller(a: Aiguillage): Promise<{ liens: string[] }>;
  automatisations(signal?: AbortSignal): Promise<EtatAutomatisations>;
  registreCompetences(signal?: AbortSignal): Promise<EtatRegistre>;
  atelier(signal?: AbortSignal): Promise<EtatAtelier>;
  publierCompetence(demande: PublicationAtelier): Promise<VersionAtelier>;
  memoireOrchestre(demande: DemandeMemoire, signal?: AbortSignal): Promise<ResultatMemoire>;
  modifierAutomatisation(demande: DemandeAuto): Promise<EtatAutomatisations>;
  modifierLien(id: string, champs: { libelle?: string; style?: StyleLien; supprime?: boolean }, version?: number): Promise<{ version?: number }>;
  televerser(fichier: File): Promise<Asset>;
  apercu(url: string): Promise<Apercu>;
  inspection(missionId: string, signal?: AbortSignal): Promise<Inspection>;
  approbations(): Promise<Approbation[]>;
  decider(id: string, accord: boolean): Promise<void>;
  commentaires(objetId: string): Promise<{ id: string; auteur: string; texte: string; cree: number }[]>;
  commenter(objetId: string, texte: string): Promise<void>;
  lancerMission(demande: DemandeMission, x: number, y: number): Promise<string>;
  annulerMission(id: string): Promise<void>;
  contextualiser(objetId: string): Promise<void>;
  deciderProposition(objetId: string, index: number, decision: "lancer" | "ecarter"): Promise<{ carte_id?: string }>;
  /** « Faire relire » : demande suivie côté serveur (file lisible par le chef). Aucun agent n'est lancé. */
  relecture(objetId: string, action: "demander" | "annuler" | "rendre", options?: OptionsRelecture): Promise<Relecture>;
}

export interface Inspection {
  id: string;
  objectif: string;
  statut: string;
  source: string;
  demandeur: string;
  cree: number;
  taches: {
    id: string; type: string; niveau: string; statut: string; essais: number; essais_max: number;
    fournisseur_choisi: string | null; raison: string; libelle?: string;
    fournisseur?: string;
    travail?: { role_documentaire?: string; document?: string };
    tentatives: { id: string; executant_nom: string | null; fournisseur: string; issue: string | null; debut: number; fin: number | null }[];
    approbations: { id: string; statut: string; demandeur: string; decide_par: string | null; cree: number }[];
  }[];
  artefacts: NonNullable<ObjetBoard["artefacts"]>;
  chronologie: { seq: number; type: string; ts: number; tache_id: string | null; donnees: Record<string, unknown> }[];
  description?: string;
  tags?: string[];
}

export class SourceReelle implements Source {
  demo = false;
  constructor(public readonly espace = "accueil") {}
  async espaces() {
    return (await json<{ espaces: EspaceBoard[] }>("/api/v2/espaces")).espaces;
  }
  regler(valeurs: Partial<ReglagesBoard>) {
    return poster<ReglagesBoard>("/api/v2/reglages", valeurs);
  }
  charger() {
    return json<EtatBoard>(`/api/v2/board?espace=${encodeURIComponent(this.espace)}`);
  }
  async creer(o: NouvelObjet) {
    const r = await poster<{ objet_id: string }>("/api/v2/objets", { ...o, espace: this.espace });
    return r.objet_id;
  }
  lire(demande: { objets?: string[]; liens?: string[] }) {
    const p = new URLSearchParams({ espace: this.espace });
    if (demande.objets?.length) p.set("ids", demande.objets.join(","));
    if (demande.liens?.length) p.set("liens", demande.liens.join(","));
    return json<DeltaBoard>(`/api/v2/objets?${p}`);
  }
  async historique(dernier: number) {
    return (await json<{ evenements: Evenement[] }>(`/api/evenements?dernier=${dernier}&espace=${encodeURIComponent(this.espace)}`)).evenements;
  }
  async modifier(mods: Modification[]) {
    const r = await poster<{ resultats: { id: string; ok: boolean; erreur?: string; code?: string; version?: number }[] }>(
      "/api/v2/objets/lot", { modifications: mods });
    return r.resultats;
  }
  async versions(objetId: string, signal?: AbortSignal) {
    const chemin = "/api/v2/objets/" + encodeURIComponent(objetId) + "/versions?espace=" + encodeURIComponent(this.espace);
    return (await json<{ versions: VersionCarte[] }>(chemin, { signal })).versions;
  }
  enregistrerTexte(objetId: string, version: number, contenu: string) {
    return poster<{ version: number }>("/api/v2/objets/" + encodeURIComponent(objetId) + "/texte",
      { espace: this.espace, version, contenu });
  }
  restaurerVersion(objetId: string, version: number, cible: number) {
    return poster<{ version: number }>("/api/v2/objets/" + encodeURIComponent(objetId) + "/restaurer-version",
      { espace: this.espace, version, cible });
  }
  supprimer(ids: string[], restaurer = false, versions?: Record<string, number>) {
    return poster<{ versions?: Record<string, number> }>("/api/v2/objets/supprimer", { ids, restaurer, ...(versions ? { versions } : {}) });
  }
  async lier(source: string, cible: string, libelle: string, style: StyleLien) {
    const r = await poster<{ id: string }>("/api/v2/liens", { source_id: source, cible_id: cible, libelle, style, espace: this.espace });
    return r.id;
  }
  aiguiller(a: Aiguillage) {
    return poster<{ liens: string[] }>("/api/v2/aiguillages", { ...a, espace: this.espace });
  }
  automatisations(signal?: AbortSignal) {
    return json<EtatAutomatisations>("/api/v2/automatisations?espace=" + encodeURIComponent(this.espace),
      { signal, cache: "no-store" });
  }
  async registreCompetences(signal?: AbortSignal) {
    const chemin = "/api/v2/automatisations/registre?espace=" + encodeURIComponent(this.espace);
    const registre = await json<unknown>(chemin, { signal, cache: "no-store" });
    signal?.throwIfAborted();
    if (!registreValide(registre)) throw new ErreurApi("Registre des compétences invalide.", 502);
    return registre;
  }
  async atelier(signal?: AbortSignal) {
    const chemin = "/api/v2/automatisations/atelier?espace=" + encodeURIComponent(this.espace);
    const etat = await json<unknown>(chemin, { signal, cache: "no-store" });
    signal?.throwIfAborted();
    if (!atelierValide(etat)) throw new ErreurApi("Bibliothèque de compétences invalide.", 502);
    return etat;
  }
  async publierCompetence(demande: PublicationAtelier) {
    const erreur = erreurPublication(demande);
    if (erreur) throw new ErreurApi(erreur, 400);
    const envoi = structuredClone(demande);
    const version = await poster<unknown>("/api/v2/automatisations/atelier", { ...envoi, espace: this.espace });
    if (!versionValide(version, envoi)) throw new ErreurApi("Version partagée invalide.", 502);
    return version;
  }
  async memoireOrchestre(demande: DemandeMemoire, signal?: AbortSignal) {
    try { verifierDemandeMemoire(demande); }
    catch (err) { throw new ErreurApi((err as Error).message, 400); }
    return poster<ResultatMemoire>("/api/v2/automatisations/memoire", { ...demande, espace: this.espace }, signal);
  }
  async modifierAutomatisation(demande: DemandeAuto) {
    if (demande.action === "enregistrer" && demande.plan.orchestre?.memoire) {
      try { verifierMemoire(demande.plan.roles, demande.plan.orchestre.memoire); }
      catch (err) { throw new ErreurApi((err as Error).message, 400); }
    }
    return poster<EtatAutomatisations>("/api/v2/automatisations", { ...demande, espace: this.espace });
  }
  modifierLien(id: string, champs: { libelle?: string; style?: StyleLien; supprime?: boolean }, version?: number) {
    return poster<{ version?: number }>(`/api/v2/liens/${id}`, version === undefined ? champs : { ...champs, version });
  }
  async televerser(fichier: File) {
    const r = await fetch("/api/v2/fichiers", {
      method: "POST", credentials: "same-origin", body: fichier,
      headers: { "X-Jarvis-Studio": "1", "X-Nom-Fichier": encodeURIComponent(fichier.name), "Content-Type": "application/octet-stream" },
    });
    const data = (await r.json().catch(() => ({}))) as Asset & { erreur?: string };
    if (!r.ok) throw new ErreurApi(data.erreur || `erreur ${r.status}`, r.status);
    return data;
  }
  apercu(url: string) {
    return poster<Apercu>("/api/v2/apercu", { url });
  }
  inspection(missionId: string, signal?: AbortSignal) {
    return json<Inspection>(`/api/missions/${encodeURIComponent(missionId)}/inspection`, { signal });
  }
  async approbations() {
    return (await json<{ approbations: Approbation[] }>("/api/approbations")).approbations;
  }
  async decider(id: string, accord: boolean) {
    await poster(`/api/approbations/${id}`, { accord });
  }
  async commentaires(objetId: string) {
    return (await json<{ commentaires: { id: string; auteur: string; texte: string; cree: number }[] }>(
      `/api/v2/objets/${objetId}/commentaires`)).commentaires;
  }
  async commenter(objetId: string, texte: string) {
    await poster(`/api/v2/objets/${objetId}/commentaires`, { texte });
  }
  async lancerMission(demande: DemandeMission, x: number, y: number) {
    const r = await poster<{ objet_id: string }>("/api/v2/missions", { ...demande, x, y, espace: this.espace });
    return r.objet_id;
  }
  async annulerMission(id: string) {
    await poster("/api/missions/" + encodeURIComponent(id) + "/annuler", { espace: this.espace });
  }
  async contextualiser(objetId: string) {
    await poster(`/api/v2/objets/${objetId}/contextualiser`, {});
  }
  relecture(objetId: string, action: "demander" | "annuler" | "rendre", options: OptionsRelecture = {}) {
    return poster<Relecture>(`/api/v2/objets/${objetId}/relecture`, { action, ...options });
  }
  deciderProposition(objetId: string, index: number, decision: "lancer" | "ecarter") {
    return poster<{ carte_id?: string }>(`/api/v2/objets/${objetId}/propositions`, { index, decision });
  }
}

const TYPES_TEXTE = new Set<ObjetBoard["type"]>(["note", "texte", "adhesif", "texte_libre"]);

/** Démo en mémoire : chaque modification vit le temps de l'onglet. */
export class SourceDemo implements Source {
  demo = true;
  espace: string;
  private versionsDemo = new Map<string, VersionCarte[]>();
  private inspectionsDemo = new Map<string, Inspection>();
  private readonly automates: AutomatisationsDemo;
  private operationsEquipe = new Map<string, { demande: string; carte: string }>();
  private sequence = 0;
  constructor(etat: EtatBoard = fixtureDemo(), espace = "Refonte de l'accueil") {
    this.etat = structuredClone(etat);
    this.espace = espace;
    this.automates = new AutomatisationsDemo(this.etat, p => this.id(p), this.inspectionsDemo);
    const mission = this.etat.objets.find(o => o.type === "mission" && o.mission_id === approbationDemo.mission_id);
    if (mission) {
      const detail = inspectionDemo();
      this.inspectionsDemo.set(detail.id, detail);
      this.sequence = Math.max(...detail.chronologie.map(e => e.seq));
      mission.artefacts = detail.artefacts;
    }
    const note = this.etat.objets.find(o => o.id === "BO-demo-note" && o.type === "note" && o.version === 1);
    if (note) {
      note.version = 3;
      note.cree = note.maj - 7200;
      this.versionsDemo.set(note.id, [
        { version: 2, cree: note.maj - 3600, contenu: "**Objectif** : un accueil qui montre le vrai Board dès l'ouverture.\n\n" +
          "- Reprendre les missions en cours\n- Aucune donnée inventée\n- Tester sur mobile" },
        { version: 1, cree: note.cree, contenu: "**Objectif** : retrouver ses projets dès l’ouverture du Studio.\n\n" +
          "- Afficher les projets récents\n- Pouvoir reprendre une mission" },
      ]);
    }
  }
  private reglagesDemo: ReglagesBoard = { auto_analyse: true, actions_auto: true };
  async automatisations(signal?: AbortSignal) {
    signal?.throwIfAborted();
    return this.automates.lire();
  }
  async registreCompetences(signal?: AbortSignal) {
    signal?.throwIfAborted();
    return this.automates.registre();
  }
  async atelier(signal?: AbortSignal) {
    signal?.throwIfAborted();
    return this.automates.atelier();
  }
  async publierCompetence(demande: PublicationAtelier) {
    return this.automates.publierCompetence(demande);
  }
  memoireOrchestre(demande: DemandeMemoire, signal?: AbortSignal) {
    return this.automates.memoire.chercher(demande, signal);
  }
  async modifierAutomatisation(demande: DemandeAuto) {
    return this.automates.modifier(demande);
  }
  async espaces() {
    return [{ nom: this.espace, objets: this.etat.objets.length, projet: true, description: "Démonstration" }];
  }
  async regler(valeurs: Partial<ReglagesBoard>) {
    this.reglagesDemo = { ...this.reglagesDemo, ...valeurs };
    return this.reglagesDemo;
  }
  private etat: EtatBoard;
  // Le graphe global indexe les cartes de tous les projets par leur seul identifiant.
  private static compteur = 0;
  private commentairesDemo = new Map<string, { id: string; auteur: string; texte: string; cree: number }[]>();
  private id(p: string) {
    return `${p}-demo${String(++SourceDemo.compteur).padStart(7, "0")}`;
  }
  /** Le résumé des relations est calculé ici comme le fait le serveur (relations/effets.ts) : la démo n'a pas de serveur. */
  private avecRelations(objets: ObjetBoard[]): ObjetBoard[] {
    const resumes = calculerRelations(this.etat.objets, this.etat.liens);
    return objets.map((o) => {
      const { relations: _r, relecture: _l, ...reste } = o;
      const relations = resumes.get(o.id), relecture = this.relecturesDemo.get(o.id);
      return { ...reste, ...(relations ? { relations } : {}), ...(relecture ? { relecture } : {}) };
    });
  }
  private relecturesDemo = new Map<string, Relecture>();
  async charger() {
    return structuredClone({ ...this.etat, objets: this.avecRelations(this.etat.objets) });
  }
  async lire(demande: { objets?: string[]; liens?: string[] }): Promise<DeltaBoard> {
    const ids = new Set(demande.objets ?? []), idsLiens = new Set(demande.liens ?? []);
    const objets = this.avecRelations(this.etat.objets.filter((o) => ids.has(o.id)));
    const liens = this.etat.liens.filter((l) => idsLiens.has(l.id) || ids.has(l.source_id) || ids.has(l.cible_id));
    return structuredClone({
      espace: this.espace, objets, liens, reglages: this.reglagesDemo,
      absents: { objets: [...ids].filter((id) => !objets.some((o) => o.id === id)), liens: [...idsLiens].filter((id) => !liens.some((l) => l.id === id)) },
    });
  }
  async historique(dernier = 200): Promise<Evenement[]> {
    if (dernier <= 0) return [];
    const evenements = [...this.inspectionsDemo.values()].flatMap(m =>
      m.chronologie.map(e => ({ ...e, mission_id: m.id })));
    return structuredClone(evenements.sort((a, b) => a.seq - b.seq).slice(-dernier));
  }
  async creer(o: NouvelObjet) {
    const id = this.id("BO");
    const z = Math.max(0, ...this.etat.objets.map((x) => x.z)) + 1;
    this.etat.objets.push({
      id, type: o.type, espace: this.espace, contenu: o.contenu ?? "", x: o.x, y: o.y, largeur: o.largeur, hauteur: o.hauteur,
      z, priorite: o.priorite ?? "", meta: o.meta ?? {}, asset_id: o.asset_id ?? null, asset: o.asset_id ? this.assets.get(o.asset_id) ?? null : null,
      mission_id: null, parent_id: null, verrouille: 0, version: 1, cree: Date.now() / 1000, maj: Date.now() / 1000,
    });
    return id;
  }
  async versions(objetId: string, signal?: AbortSignal): Promise<VersionCarte[]> {
    signal?.throwIfAborted();
    if (!this.etat.objets.some(o => o.id === objetId)) throw new ErreurApi("Carte introuvable.", 404);
    return structuredClone(this.versionsDemo.get(objetId) ?? []);
  }
  private appliquerModification(o: ObjetBoard, champs: Modification["champs"]) {
    const { verrouille, ...reste } = champs;
    const surveiller = champs.priorite !== undefined || champs.meta !== undefined;
    const priorite = o.priorite, termine = surveiller && testerCritere(o, "termine") === true;
    if (typeof champs.contenu === "string" && champs.contenu !== o.contenu && TYPES_TEXTE.has(o.type)) {
      const precedente = { version: o.version, cree: o.maj, contenu: o.contenu };
      this.versionsDemo.set(o.id, [precedente, ...(this.versionsDemo.get(o.id) ?? [])].slice(0, 10));
    }
    Object.assign(o, reste);
    if (verrouille !== undefined) o.verrouille = verrouille ? 1 : 0;
    o.maj = Date.now() / 1000;
    o.version += 1;
    if (surveiller) this.automates.changement(o, priorite, termine);
  }
  private texteModifiable(objetId: string, version: number) {
    const o = this.etat.objets.find(o => o.id === objetId);
    if (!o) throw new ErreurApi("Carte introuvable.", 404);
    if (!TYPES_TEXTE.has(o.type)) throw new ErreurApi("Cette carte ne contient pas de texte modifiable.", 400);
    if (o.version !== version) throw new ErreurApi("La carte a changé depuis son ouverture.", 409);
    if (o.verrouille) throw new ErreurApi("La carte est verrouillée.", 409);
    return o;
  }
  async enregistrerTexte(objetId: string, version: number, contenu: string) {
    const o = this.texteModifiable(objetId, version);
    if (o.contenu !== contenu) this.appliquerModification(o, { contenu });
    return { version: o.version };
  }
  async restaurerVersion(objetId: string, version: number, cible: number) {
    const o = this.texteModifiable(objetId, version);
    const archive = this.versionsDemo.get(objetId)?.find(v => v.version === cible);
    if (!archive) throw new ErreurApi("Cette version n’est plus disponible.", 404);
    if (o.contenu !== archive.contenu) this.appliquerModification(o, { contenu: archive.contenu });
    return { version: o.version };
  }
  async modifier(mods: Modification[]) {
    return mods.map((m) => {
      const o = this.etat.objets.find((x) => x.id === m.id);
      if (!o) return { id: m.id, ok: false, erreur: "objet inconnu" };
      if (m.version !== undefined && m.version !== o.version) return { id: m.id, ok: false, code: "conflit", erreur: "La carte a changé." };
      if (o.verrouille && m.champs.contenu !== undefined) return { id: m.id, ok: false, code: "verrouille", erreur: "La carte est verrouillée." };
      this.appliquerModification(o, m.champs);
      return { id: m.id, ok: true, version: o.version };
    });
  }
  private supprimes = new Map<string, ObjetBoard>();
  private liensSupprimes = new Map<string, LienBoard>();
  /** Un Board visité par URL reste vierge tant qu’aucune carte n’y a été déposée. */
  get vierge(): boolean {
    return this.etat.objets.length === 0 && this.supprimes.size === 0;
  }
  async supprimer(ids: string[], restaurer = false) {
    if (restaurer) {
      for (const id of ids) {
        const o = this.supprimes.get(id);
        if (o) this.etat.objets.push(o);
        this.supprimes.delete(id);
      }
      for (const [id, l] of this.liensSupprimes) {
        if ((ids.includes(l.source_id) || ids.includes(l.cible_id)) &&
          !this.supprimes.has(l.source_id) && !this.supprimes.has(l.cible_id)) {
          l.version = (l.version ?? 1) + 1;
          this.etat.liens.push(l);
          this.liensSupprimes.delete(id);
        }
      }
      return {};
    }
    for (const id of ids) {
      const o = this.etat.objets.find((x) => x.id === id);
      if (o) {
        this.automates.retirerSource(id);
        this.supprimes.set(id, o);
      }
    }
    this.etat.objets = this.etat.objets.filter((o) => !ids.includes(o.id));
    const touches = this.etat.liens.filter(l => ids.includes(l.source_id) || ids.includes(l.cible_id));
    // Retirer une seule cible désactive aussi l’autre branche. Une restauration ne réactivera rien.
    const groupes = new Set(touches.filter(l => l.regle).map(l => l.source_id));
    for (const l of this.etat.liens) if (l.regle && groupes.has(l.source_id)) {
      l.style = "defaut";
      l.regle = "";
      if (!ids.includes(l.source_id) && !ids.includes(l.cible_id)) l.version = (l.version ?? 1) + 1;
    }
    for (const l of touches) {
      l.version = (l.version ?? 1) + 1;
      this.liensSupprimes.set(l.id, l);
    }
    this.etat.liens = this.etat.liens.filter((l) => !this.liensSupprimes.has(l.id));
    return {};
  }
  private refuserBoucle(source: string, cible: string, sauf?: string) {
    const boucle = creeraitBoucle(this.etat.liens, source, cible, sauf);
    if (!boucle) return;
    const nom = (id: string) => `« ${(this.etat.objets.find((o) => o.id === id)?.meta.titre ?? id)} »`;
    throw new ErreurApi(`dépendance refusée : elle fermerait une boucle (${boucle.map(nom).join(" → ")})`, 409);
  }
  async lier(source: string, cible: string, libelle: string, style: StyleLien) {
    const existant = this.etat.liens.find(l => l.source_id === source && l.cible_id === cible);
    if (existant) return existant.id;
    if (style === "depend") this.refuserBoucle(source, cible);
    const id = this.id("BL");
    this.etat.liens.push({ id, source_id: source, cible_id: cible, libelle, style, version: 1 });
    return id;
  }
  async aiguiller(a: Aiguillage) {
    const { source_id, critere, oui_id, non_id, versions } = a;
    const cibles = [oui_id, non_id].filter((id): id is string => id !== null);
    if (critere === null ? cibles.length !== 0 : !oui_id) throw new ErreurApi("Vérifie la destination de la branche Oui.", 400);
    if (cibles.includes(source_id) || new Set(cibles).size !== cibles.length)
      throw new ErreurApi("Choisis des destinations distinctes de la source.", 400);
    if (!versions || typeof versions !== "object" || Array.isArray(versions) ||
      Object.values(versions).some(v => !Number.isInteger(v) || v < 1)) throw new ErreurApi("Versions de connexions invalides.", 400);
    const carte = (id: string) => {
      const o = this.etat.objets.find(o => o.id === id);
      if (!o) throw new ErreurApi("Carte introuvable dans ce projet.", 404);
      if (o.verrouille) throw new ErreurApi("Déverrouille la carte avant de modifier l’aiguillage.", 409);
      return o;
    };
    const source = carte(source_id);
    if (!sourceEligible(source) || (critere !== null && testerCritere(source, critere) === null))
      throw new ErreurApi("Ce critère ne s’applique pas à la carte source.", 400);
    if (cibles.some(id => !cibleEligible(carte(id)))) throw new ErreurApi("Destination incompatible.", 400);

    // Valider le groupe entier avant d’écrire la première branche.
    const attendues = versionsAiguillage(this.etat.liens, source_id, oui_id, non_id);
    const ids = Object.keys(attendues).sort();
    if (Object.keys(versions).length !== ids.length || ids.some(id => versions[id] !== attendues[id]))
      throw new ErreurApi("Les connexions ont changé. Actualise l’aiguillage.", 409);
    const existants = this.etat.liens.filter(l => Object.hasOwn(attendues, l.id));
    if (existants.some(l => l.style !== "alimente" && l.style !== "defaut") ||
      new Set(existants.map(l => l.cible_id)).size !== existants.length)
      throw new ErreurApi("Une connexion existante empêche cet aiguillage.", 409);
    const regle = (id: string) => id === oui_id ? critere + ":oui" : id === non_id ? critere + ":non" : "";
    for (const l of existants) {
      l.regle = regle(l.cible_id);
      l.style = l.regle ? "alimente" : "defaut";
      l.version = (l.version ?? 1) + 1;
    }
    for (const cible_id of cibles) {
      if (existants.some(l => l.cible_id === cible_id)) continue;
      const id = this.id("BL");
      this.etat.liens.push({ id, source_id, cible_id, style: "alimente", regle: regle(cible_id), libelle: "", version: 1 });
      ids.push(id);
    }
    return { liens: ids };
  }
  async modifierLien(id: string, champs: { libelle?: string; style?: StyleLien; supprime?: boolean }, version?: number) {
    const l = this.etat.liens.find((x) => x.id === id) ?? this.liensSupprimes.get(id);
    if (!l) throw new ErreurApi("Connexion introuvable.", 404);
    if (version !== undefined && version !== (l.version ?? 1)) throw new ErreurApi("La connexion a changé.", 409);
    if (l.regle && ((champs.style !== undefined && champs.style !== l.style) || champs.supprime === true))
      throw new ErreurApi("Retire l’aiguillage avant de modifier cette connexion.", 409);
    if (champs.supprime === false && this.liensSupprimes.has(id) &&
      this.etat.liens.some(x => x.source_id === l.source_id && x.cible_id === l.cible_id))
      throw new ErreurApi("Une connexion existe déjà entre ces cartes.", 409);
    if ((champs.style ?? l.style) === "depend" && champs.supprime !== true && (l.style !== "depend" || this.liensSupprimes.has(id))) {
      this.refuserBoucle(l.source_id, l.cible_id, id);
    }
    if (champs.libelle !== undefined) l.libelle = champs.libelle;
    if (champs.style !== undefined) l.style = champs.style;
    if (champs.supprime === true) {
      this.etat.liens = this.etat.liens.filter((x) => x.id !== id);
      this.liensSupprimes.set(id, l);
    } else if (champs.supprime === false && this.liensSupprimes.has(id)) {
      this.liensSupprimes.delete(id);
      this.etat.liens.push(l);
    }
    l.version = (l.version ?? 1) + 1;
    return { version: l.version };
  }
  private assets = new Map<string, Asset>();
  async televerser(fichier: File) {
    // en démo, le fichier reste dans le navigateur (URL blob), rien n'est envoyé ni stocké
    const famille = fichier.type.startsWith("image/") ? "image" : fichier.type.startsWith("audio/") ? "audio"
      : fichier.type.startsWith("video/") ? "video" : fichier.type === "application/pdf" ? "pdf" : null;
    if (!famille) throw new ErreurApi("type de fichier non pris en charge", 415);
    const url = URL.createObjectURL(fichier);
    const a: Asset = { id: this.id("AS"), mime: fichier.type, taille: fichier.size, nom: fichier.name, famille, meta: {}, url, vignette_url: null };
    this.assets.set(a.id, a);
    return a;
  }
  async apercu(url: string): Promise<Apercu> {
    const hote = (() => { try { return new URL(url).hostname; } catch { return url; } })();
    return { url, hote, titre: hote, description: "Aperçu indisponible en mode démo (aucune requête réseau).", site: "", image: null, favicon: null };
  }
  private journaliser(m: Inspection, type: string, tache_id: string | null, donnees: Record<string, unknown>) {
    m.chronologie.push({ seq: ++this.sequence, type, tache_id, ts: Date.now() / 1000, donnees: { ...donnees, factice: true } });
  }
  async inspection(missionId: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const detail = this.inspectionsDemo.get(missionId);
    if (detail) return structuredClone(detail);
    // Les preuves du journal global restent consultables depuis un autre projet de démonstration.
    if (missionId === approbationDemo.mission_id) return inspectionDemo();
    throw new ErreurApi("Mission introuvable dans cette démonstration.", 404);
  }
  private actualiserMission(m: Inspection) {
    const attente = m.taches.flatMap(t => t.approbations).filter(a => a.statut === "en_attente").length;
    for (const o of this.etat.objets) {
      if (o.mission?.id !== m.id) continue;
      const termine = o.mission.statut === "SUCCEEDED";
      o.mission.statut = m.statut;
      this.automates.changement(o, o.priorite, termine);
      o.mission.approbations_en_attente = attente;
      for (const t of o.mission.taches) {
        const etape = m.taches.find(e => e.id === t.id);
        if (!etape) continue;
        t.statut = etape.statut;
        t.raison = etape.raison;
        for (const agent of o.mission.agents.filter(a => a.tache_id === t.id)) {
          agent.statut_tache = t.statut;
          if (m.statut === "CANCELLED" && agent.fin === null) {
            agent.fin = Date.now() / 1000;
            agent.issue = t.statut === "SUCCEEDED" ? "reussi" : "annule";
          }
        }
      }
    }
  }
  async annulerMission(id: string) {
    const m = this.inspectionsDemo.get(id);
    if (!m || !this.etat.objets.some(o => o.type === "mission" && o.mission_id === id)) {
      throw new ErreurApi("Mission introuvable dans ce projet.", 404);
    }
    if (m.statut !== "OPEN") return;
    for (const t of m.taches) {
      if (["SUCCEEDED", "FAILED", "EXPIRED", "CANCELLED"].includes(t.statut)) continue;
      const de = t.statut;
      t.statut = "CANCELLED";
      t.raison = "Mission annulée en démonstration.";
      for (const tentative of t.tentatives) {
        if (tentative.fin !== null) continue;
        tentative.fin = Date.now() / 1000;
        tentative.issue = "annule";
      }
      for (const a of t.approbations) if (a.statut === "en_attente") a.statut = "caduque";
      this.journaliser(m, "tache_etat", t.id, { de, vers: t.statut, raison: t.raison });
    }
    m.statut = "CANCELLED";
    this.journaliser(m, "mission_etat", null, { vers: m.statut });
    this.actualiserMission(m);
  }
  async approbations() {
    const m = this.inspectionsDemo.get(approbationDemo.mission_id);
    const attente = m?.taches.some(t => t.approbations.some(a => a.id === approbationDemo.id && a.statut === "en_attente"));
    return attente && this.etat.objets.some(o => o.mission_id === approbationDemo.mission_id) ? [{ ...approbationDemo }] : [];
  }
  async decider(id: string, accord: boolean) {
    const m = this.inspectionsDemo.get(approbationDemo.mission_id);
    const t = m?.taches.find(t => t.id === approbationDemo.tache_id);
    const a = t?.approbations.find(a => a.id === id);
    if (!m || !t || !a) throw new ErreurApi("Demande introuvable.", 404);
    if (a.statut !== "en_attente") throw new ErreurApi("Cette demande est déjà close.", 409);
    a.statut = accord ? "accordee" : "refusee";
    a.decide_par = "Vous (démo)";
    this.journaliser(m, "approbation", t.id, { approbation_id: id, decision: a.statut, par: a.decide_par });
    const de = t.statut;
    t.statut = accord ? "QUEUED" : "CANCELLED";
    t.raison = accord ? "Autorisation accordée en démonstration." : "Autorisation refusée en démonstration.";
    this.journaliser(m, "tache_etat", t.id, { de, vers: t.statut, raison: t.raison });
    this.actualiserMission(m);
  }
  async commentaires(objetId: string) {
    return structuredClone(this.commentairesDemo.get(objetId) ?? []);
  }
  async commenter(objetId: string, texte: string) {
    const o = this.etat.objets.find(o => o.id === objetId);
    if (!o) throw new ErreurApi("Carte introuvable.", 404);
    const commentaire = { id: this.id("CM"), auteur: "vous (démo)", texte, cree: Date.now() / 1000 };
    const suite = [...(this.commentairesDemo.get(objetId) ?? []), commentaire];
    this.commentairesDemo.set(objetId, suite);
    o.commentaires = suite.length;
  }
  async relecture(objetId: string, action: "demander" | "annuler" | "rendre", options: OptionsRelecture = {}) {
    const carte = this.etat.objets.find(o => o.id === objetId);
    if (!carte) throw new ErreurApi("Carte introuvable.", 404);
    if (!carte.meta.livrable_de && !carte.artefacts?.length) throw new ErreurApi("Cette carte ne porte aucun livrable.", 400);
    const maintenant = Date.now() / 1000;
    const ouverte = this.relecturesDemo.get(objetId);
    if (options.version !== undefined && options.version !== carte.version) throw new ErreurApi("Le livrable a changé.", 409);
    if (options.relecture_id !== undefined && (options.relecture_id !== ouverte?.id || ouverte.statut !== "demandee")) {
      throw new ErreurApi("Cette relecture a changé.", 409);
    }
    let r: Relecture;
    if (action === "demander") {
      if (ouverte?.statut === "demandee") return { ...ouverte };
      r = { id: this.id("RL"), objet_id: objetId, espace: this.espace, statut: "demandee", demande_par: "vous (démo)", note: "",
        verdict: "", avis: "", rendu_par: "", cree: maintenant, maj: maintenant };
    } else {
      if (ouverte?.statut !== "demandee") throw new ErreurApi("aucune demande de relecture ouverte", 404);
      if (action === "rendre" && options.verdict !== "pret" && options.verdict !== "corrections") {
        throw new ErreurApi("Choisissez un verdict de relecture.", 400);
      }
      r = { ...ouverte, statut: action === "annuler" ? "annulee" : "rendue", verdict: action === "rendre" ? options.verdict! : "",
        avis: action === "rendre" ? options.avis?.trim() ?? "" : "", rendu_par: "vous (démo)", maj: maintenant };
    }
    this.relecturesDemo.set(objetId, r);
    const mission = this.inspectionsDemo.get(carte.meta.livrable_de || carte.mission_id || "");
    const tache = carte.meta.tache_livrable ?? (carte.artefacts?.length === 1 ? carte.artefacts[0]?.tache_id : null);
    if (mission) this.journaliser(mission, "board_relecture", tache ?? null,
      { objet_id: objetId, relecture_id: r.id, statut: r.statut, verdict: r.verdict, espace: this.espace });
    return { ...r };
  }
  async contextualiser(objetId: string) {
    // même refus que le serveur : une carte bloquée par une dépendance ne se lance pas
    const blocage = phraseBlocage(calculerRelations(this.etat.objets, this.etat.liens).get(objetId));
    if (blocage) throw new ErreurApi(`carte ${blocage.charAt(0).toLowerCase()}${blocage.slice(1)} : termine d'abord ce dont elle dépend`, 409);
    // démo : aucun modèle n'est appelé ; la carte le dit
    const o = this.etat.objets.find((x) => x.id === objetId);
    if (o) o.meta = { ...o.meta, jarvis_resume: "Mode démo : aucune IA n'a lu cet élément.", propositions: [] };
  }
  async deciderProposition(objetId: string, index: number, decision: "lancer" | "ecarter") {
    const p = this.etat.objets.find((x) => x.id === objetId)?.meta.propositions?.[index];
    if (p) p.statut = decision === "lancer" ? "lancee" : "ecartee";
    return {};
  }
  async lancerMission(demande: DemandeMission, x: number, y: number) {
    const sources = demande.sources ?? [];
    const signature = demande.equipe !== undefined && demande.operation_id ? JSON.stringify([demande, x, y]) : "";
    const precedente = signature && this.operationsEquipe.get(demande.operation_id);
    if (precedente) {
      if (precedente.demande !== signature) throw new ErreurApi("Cette opération correspond à une autre mission.", 409);
      return precedente.carte;
    }
    const objets = new Map(this.etat.objets.map(o => [o.id, o]));
    if (sources.some(s => objets.get(s.id)?.version !== s.version)) {
      throw new ErreurApi("Une source a changé. Rouvre la sélection pour la relire.", 409);
    }
    if (demande.equipe !== undefined) {
      if (!profilsValides(demande.equipe)) throw new ErreurApi("Choisissez un à trois rôles documentaires distincts.", 400);
      if (!demande.objectif.trim() || Array.from(demande.objectif).length > 500 || Array.from(demande.contexte).length > 20_000) {
        throw new ErreurApi("L’objectif ou le contexte de la mission est invalide.", 400);
      }
      if (sources.length > 12 || new Set(sources.map(s => s.id)).size !== sources.length) {
        throw new ErreurApi("Sélectionnez au maximum 12 cartes sources distinctes.", 400);
      }
      const { carte, detail, livrables, liens } = creerEquipeDemo(demande, demande.equipe, this.espace,
        this.etat.objets, x, y, p => this.id(p));
      this.etat.objets.push(carte, ...livrables);
      this.etat.liens.push(...liens);
      this.inspectionsDemo.set(detail.id, detail);
      if (signature) this.operationsEquipe.set(demande.operation_id, { demande: signature, carte: carte.id });
      this.journaliser(detail, "mission_creee", null, { objet_id: carte.id });
      for (const [i, t] of detail.taches.entries()) {
        this.journaliser(detail, "tache_creee", t.id, { role_documentaire: t.travail?.role_documentaire });
        this.journaliser(detail, "tache_etat", t.id, { vers: "RUNNING", tentative_id: t.tentatives[0]!.id });
        this.journaliser(detail, "artefact", t.id, { artefact_id: detail.artefacts[i]!.id });
        this.journaliser(detail, "tache_etat", t.id, { de: "RUNNING", vers: t.statut });
        this.journaliser(detail, "board_objet", t.id, { livrable: true, objet_id: livrables[i]!.id, espace: this.espace });
      }
      this.journaliser(detail, "mission_etat", null, { vers: detail.statut });
      return carte.id;
    }
    const id = await this.creer({ type: "note", contenu: [demande.objectif, demande.contexte].filter(Boolean).join("\n\n"),
      x, y, ...dimensions("mission"), priorite: demande.priorite,
      meta: { titre: "Mission (démo)", description: demande.objectif }, analyser: false });
    for (const source of sources) await this.lier(source.id, id, "Source du brief", "defaut");
    return id;
  }
}

export async function sessionValide(): Promise<boolean> {
  const jeton = location.hash.slice(1);
  if (jeton) {
    history.replaceState(null, "", location.pathname.replace(/connexion$/, "") + location.search);
    try {
      await poster("/api/session", { jeton });
    } catch {
      return false;
    }
  }
  try {
    const r = await json<{ authentifie: boolean }>("/api/session");
    return r.authentifie;
  } catch {
    return false;
  }
}
