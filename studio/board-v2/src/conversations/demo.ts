import { dimensions } from "../nodes/formats";
import { ErreurApi, type Source } from "../api";
import { sourceBrief } from "../board/brief";
import type { ObjetBoard } from "../types";
import { operation, raccourcir } from "./texte";
import { ROLES, type Conversion, type Discussion, type Envoi, type Fil, type Piece, type Recu, type Role, type Tour } from "./types";

type Historique = { fil: Fil; tours: Tour[] };
type Operations<T> = Map<string, { signature: string; resultat: Promise<T> }>;
type Etat = {
  historiques: Historique[];
  envois: Operations<Recu>;
  cartes: Operations<{ objet_id: string }>;
  ecriture: Promise<void>;
};

// La clé est l’adaptateur du projet. Aucun message ne survit au rechargement de la démo.
const discussions = new WeakMap<Source, Promise<Etat>>();

function ajouter(etat: Etat, historique: Historique, question: string, role: Role, sources: Piece[],
  reponse: string, cree: number): Recu {
  const fil = historique.fil.id;
  const cle = historique.tours.length ? operation() : fil.slice(3);
  const recu = { id: "TR-" + cle, fil, mission_id: "MI-conversation-" + cle };
  historique.tours.push({ ...recu, question, role, sources, reponse, cree, statut: "SUCCEEDED", tache_id: null, decision_id: null });
  historique.fil.maj = cree;
  const index = etat.historiques.indexOf(historique);
  if (index >= 0) etat.historiques.splice(index, 1);
  etat.historiques.unshift(historique);
  return recu;
}

// Seuls les trois exemples ont une adresse stable après rechargement.
function nouveau(titre: string, cle = operation()): Historique {
  return { fil: { id: "FI-demo-" + cle, titre, maj: 0 }, tours: [] };
}

async function initialiser(source: Source): Promise<Etat> {
  const etat: Etat = { historiques: [], envois: new Map(), cartes: new Map(), ecriture: Promise.resolve() };
  if (source.espace !== "Refonte de l'accueil" && source.espace !== "accueil") return etat;
  const { objets } = await source.lire({ objets: ["BO-demo-image", "BO-demo-note"] });
  function joindre(carte: string): Piece[] {
    const objet = objets.find(o => o.id === carte);
    if (!objet) return [];
    const { id, version, titre, extrait } = sourceBrief(objet);
    return [{ id, version, titre, extrait }];
  }
  const maintenant = Date.now() / 1_000;
  ajouter(etat, nouveau("Le premier test sur mobile", "mobile"), "Comment vérifier que le projet est facile à retrouver ?",
    "qualite", joindre("BO-demo-note"), "Ferme le projet sur ordinateur, puis rouvre-le sur ton téléphone.\n" +
    "Vérifie que la mission en cours est visible dès l’arrivée et que tu peux la reprendre d’un seul geste.", maintenant - 86_400);
  ajouter(etat, nouveau("Les mots du bouton", "bouton"), "Que mettre sur le bouton quand le projet existe déjà ?",
    "redaction", [], "Je choisirais « Reprendre mon projet ». Si plusieurs projets sont ouverts, indique le nom du dernier sous le bouton.",
    maintenant - 7_200);
  ajouter(etat, nouveau("Un accueil plus humain", "accueil"), "Comment rendre la première visite plus accueillante ?",
    "conception", joindre("BO-demo-image"), "Garde la montagne en fond et pose une seule question.\n« Qu’aimerais-tu créer aujourd’hui ? »\n" +
    "Le bouton **Déposer une idée** ouvre une première carte. À la visite suivante, propose **Reprendre mon projet** au même endroit.", maintenant - 180);
  return etat;
}

function etatDemo(source: Source, espace = source.espace): Promise<Etat> {
  if (!source.demo || espace !== source.espace) throw new ErreurApi("Projet de démonstration introuvable.", 404);
  let etat = discussions.get(source);
  if (!etat) {
    etat = initialiser(source);
    discussions.set(source, etat);
  }
  return etat;
}

function retrouver(etat: Etat, fil: string): Historique {
  const historique = etat.historiques.find(h => h.fil.id === fil);
  if (!historique) throw new ErreurApi("Discussion introuvable.", 404);
  return historique;
}

export async function demoLire(source: Source, fil?: string, avant?: string): Promise<Discussion> {
  const etat = await etatDemo(source);
  const fils = etat.historiques.slice(0, 100).map(h => h.fil);
  const courant = fil ?? fils[0]?.id;
  if (courant === undefined || courant === "nouveau") {
    if (avant !== undefined) throw new ErreurApi("Sélectionnez une discussion pour consulter la suite.", 400);
    return structuredClone({ fils, fil: null, tours: [], avant: null });
  }
  const historique = retrouver(etat, courant);
  if (!fils.includes(historique.fil)) fils.push(historique.fil);
  const { tours } = historique;
  const fin = avant === undefined ? tours.length : tours.findIndex(t => t.id === avant);
  if (fin < 0) throw new ErreurApi("Message introuvable dans cette discussion.", 404);
  const debut = Math.max(0, fin - 20);
  return structuredClone({ fils, fil: courant, tours: tours.slice(debut, fin), avant: debut ? tours[debut]!.id : null });
}

// Une seule écriture à la fois, même quand deux conversions partent avant le retour de source.creer.
async function appliquer<T>(etat: Etat, operations: Operations<T>, demande: Envoi | Conversion, action: () => Promise<T>): Promise<T> {
  const cle = demande.operation_id, signature = JSON.stringify(demande);
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(cle)) throw new ErreurApi("Identifiant d’opération invalide.", 400);
  const connue = operations.get(cle);
  if (connue) {
    if (connue.signature !== signature) throw new ErreurApi("Cette opération correspond à une autre demande.", 409);
    return structuredClone(await connue.resultat);
  }
  const resultat = etat.ecriture.then(action);
  operations.set(cle, { signature, resultat });
  etat.ecriture = resultat.then(() => {}, () => { operations.delete(cle); });
  return structuredClone(await resultat);
}

function court(texte: string, maximum = 80) {
  return raccourcir(texte.trim().replace(/\s+/gu, " "), maximum);
}

function simuler({ role, sources, contexte }: Envoi, question: string): string {
  const piece = sources[0], passage = piece?.extrait.trim();
  const precedente = contexte.split(/(?:^|\n\n)Question\n/u).at(-1)?.split("\n")[0]?.trim();
  const sujet = piece ? "Dans « " + court(piece.titre) + " »" + (passage ? ", je retiens « " + court(passage, 100) + " »." : ", commençons par le premier geste.")
    : precedente ? "Je reprends le fil de l’échange autour de « " + court(precedente) + " »."
    : "Pour avancer sur « " + court(question) + " », voici une piste.";
  const propositions = {
    recherche: "Demande à trois personnes ce qu’elles feraient en premier. Note leurs mots exacts et compare les premiers gestes.",
    conception: "Dessine deux versions de la première étape, l’une avec un exemple et l’autre avec un champ libre. Observe où le premier geste est le plus évident.",
    redaction: "Je proposerais « " + court(piece?.titre || "Ton projet", 40) + " » comme titre, puis « Quelle est ta première idée ? » et un bouton « Ajouter mon idée ».",
    qualite: "Essaie le parcours au clavier, puis sur téléphone. Vérifie que la première action reste visible et qu’un retour en arrière conserve le texte saisi.",
  };
  return sujet + "\n" + propositions[role];
}

function texteValide(texte: string, limite: number) {
  return Array.from(texte).length <= limite && !/(?![\r\n\t])[\p{Cc}\p{Cs}]/u.test(texte);
}

async function verifierSources(source: Source, pieces: Piece[]) {
  if (!pieces.length) return;
  const ids = pieces.map(p => p.id);
  if (ids.length > 4 || new Set(ids).size !== ids.length) throw new ErreurApi("Joignez au maximum quatre cartes distinctes.", 400);
  if (pieces.some(p => !texteValide(p.titre, 100) || !texteValide(p.extrait, 1200)))
    throw new ErreurApi("Vérifiez les titres et extraits des cartes.", 400);
  const { objets } = await source.lire({ objets: ids });
  if (objets.length !== ids.length) throw new ErreurApi("Une carte est introuvable dans ce projet.", 404);
  if (pieces.some(p => objets.find(o => o.id === p.id)?.version !== p.version))
    throw new ErreurApi("Une carte a changé. Vérifiez le contexte avant de relancer.", 409);
}

export async function demoEnvoyer(source: Source, demande: Envoi): Promise<Recu> {
  const envoi = structuredClone(demande);
  const etat = await etatDemo(source, envoi.espace);
  return appliquer(etat, etat.envois, envoi, async () => {
    const { role, sources, fil } = envoi;
    if (!Object.hasOwn(ROLES, role)) throw new ErreurApi("Choisissez un rôle.", 400);
    if (!texteValide(envoi.question, 3000) || !texteValide(envoi.contexte, 8000))
      throw new ErreurApi("Vérifiez la question et le contexte de la discussion.", 400);
    const question = envoi.question.trim().replace(new RegExp("^@" + ROLES[role] + "\\s+", "iu"), "");
    if (!question) throw new ErreurApi("Écrivez votre question.", 400);
    await verifierSources(source, sources);
    const historique = fil === null ? nouveau(court(question)) : retrouver(etat, fil);
    return ajouter(etat, historique, question, role, sources, simuler(envoi, question), Date.now() / 1_000);
  });
}

/** Même parcours par colonnes que missions.place_libre. */
function placer(objets: ObjetBoard[], x: number, y: number, largeur: number, hauteur: number) {
  const marge = 60;
  for (let colonne = 0; colonne < 6; colonne++) {
    for (let ligne = 0; ligne < 8; ligne++) {
      const px = x + colonne * (largeur + marge), py = y + ligne * (hauteur / 2 + marge);
      if (objets.every(o => o.parent_id || px + largeur + marge <= o.x || o.x + (o.largeur || 400) + marge <= px
        || py + hauteur + marge <= o.y || o.y + (o.hauteur || 300) + marge <= py)) return { x: px, y: py };
    }
  }
  return { x, y };
}

export async function demoCreer(source: Source, demande: Conversion): Promise<{ objet_id: string }> {
  const carte = { ...demande };
  const etat = await etatDemo(source, carte.espace);
  return appliquer(etat, etat.cartes, carte, async () => {
    const { nature, titre, contenu, x, y } = carte;
    const tour = etat.historiques.flatMap(h => h.tours).find(t => t.id === carte.tour);
    if (!tour) throw new ErreurApi("Réponse introuvable.", 404);
    if (nature !== "tache" && nature !== "decision") throw new ErreurApi("Choisissez une tâche ou une décision.", 400);
    if (!titre.trim() || Array.from(titre).length > 100 || /[\p{Cc}\p{Cs}]/u.test(titre) || !contenu.trim() || !texteValide(contenu, 5000))
      throw new ErreurApi("Vérifiez le titre et le contenu de la carte.", 400);
    if (![x, y].every(v => Number.isFinite(v) && Math.abs(v) <= 100_000)) throw new ErreurApi("Position invalide.", 400);
    const tache = nature === "tache", colonne = tache ? "tache_id" : "decision_id";
    if (tour[colonne]) throw new ErreurApi("Cette carte existe déjà sur le Board.", 409);
    const { largeur, hauteur } = dimensions(tache ? "tache" : "note");
    const position = placer((await source.charger()).objets, x, y, largeur, hauteur);
    const objet_id = await source.creer({
      type: tache ? "tache" : "note", contenu, ...position, largeur, hauteur, analyser: false,
      meta: { origine: "conversation", conversation_id: tour.fil, tour_id: tour.id, nature, titre: titre.trim(),
        ...(tache ? { statut: "à faire" } : {}) },
    });
    tour[colonne] = objet_id;
    return { objet_id };
  });
}
