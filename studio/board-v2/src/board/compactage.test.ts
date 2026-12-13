import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { SourceDemo, type Apercu, type NouvelObjet } from "../api";
import { creerRegistreBoard } from "../commandes";
import type { ServicesBoard } from "../commandes/contexte";
import { JournalUsage } from "../commandes/journal";
import { libelleDe } from "../commandes/types";
import { FileEcritures } from "../donnees/ecritures";
import { carte, souffler } from "../donnees/essais";
import { StoreBoard } from "../donnees/store";
import { Synchroniseur } from "../donnees/synchro";
import { TAILLES } from "../nodes/contexte";
import { dimensions } from "../nodes/formats";
import type { ObjetBoard } from "../types";
import { useIngestion, type Ingestion } from "./useIngestion";
import { useServices, type Entrees } from "./useServices";

// Instancie les vrais services, la file optimiste et l’historique sans monter le canevas.
async function monter(objets: ObjetBoard[] = []) {
  const source = new SourceDemo({ espace: "accueil", objets, liens: [] }, "accueil");
  const store = new StoreBoard();
  store.remplacer(await source.charger());
  const file = new FileEcritures(source, store);
  const sync = new Synchroniseur(source, store, { espace: source.espace });
  const registre = creerRegistreBoard({ journal: new JournalUsage(null) });
  const creerObjet = async (o: NouvelObjet) => {
    const id = await source.creer(o);
    await sync.lireMaintenant([id]);
    return id;
  };
  let b!: ServicesBoard, ingestion!: Ingestion;
  function Services() {
    const absent = () => { throw new Error("Interaction avec le canevas inattendue"); };
    b = useServices({ source, store, file, sync, creerObjet, toast: () => {}, historique: registre.historique,
      rf: {} as Entrees["rf"], ouvrirAiguillage: absent, ouvrirAutomatisations: absent, ouvrirFiche: absent, ouvrirMission: absent, saisirLien: absent, choisirFichiers: absent,
      collerPressePapiers: absent, viserSelection: absent });
    ingestion = useIngestion(source, file, () => b);
    return null;
  }
  renderToStaticMarkup(createElement(Services));
  const contexte = (ids: string[]) => ({ b, ui: b.ui.lire(), selection: ids.map(id => b.objet(id)!) });
  const basculer = (...ids: string[]) => registre.executer("carte.compacte", contexte(ids), "menu");
  const libelle = (...ids: string[]) => libelleDe(registre.obtenir("carte.compacte")!, contexte(ids));
  return { b, source, file, ingestion, basculer, libelle };
}

it("restaure les dimensions choisies même après redimensionnement de la vignette et rechargement", async () => {
  const photo = carte("A", { type: "image", largeur: 751.5, hauteur: 371, x: 62, y: 15, asset_id: "AS-photo",
    meta: { titre: "Horizon", couleur: "rose" } });
  const { source, b, basculer, libelle } = await monter([photo]);
  expect(libelle("A")).toBe("Vignette compacte");
  await basculer("A");
  expect(libelle("A")).toBe("Taille normale");
  expect(b.objet("A")).toMatchObject({ largeur: 240, hauteur: 96, meta: { compact: true } });
  await b.modifier([{ id: "A", champs: { largeur: 286, hauteur: 127, meta: { ...b.objet("A")!.meta, titre: "Matin" } } }], "Retouche");
  const retour = await monter((await source.charger()).objets);
  await retour.basculer("A");
  expect(retour.b.objet("A")).toMatchObject({ largeur: 751.5, hauteur: 371, x: 62, y: 15, asset_id: "AS-photo" });
  expect(retour.b.objet("A")!.meta).toEqual({ titre: "Matin", couleur: "rose", compact: false });
});

it("conserve les vignettes d’une sélection mixte et annule ou rétablit la sélection en un seul geste", async () => {
  const { b, basculer, libelle } = await monter([carte("A"), carte("B", { largeur: 599 }), carte("C", { hauteur: 602 })]);
  await basculer("B");
  const dejaCompacte = b.objet("B");
  expect(libelle("A", "B", "C")).toBe("Réduire en vignettes");
  await basculer("A", "B", "C");
  expect(b.objet("B")).toEqual(dejaCompacte);
  expect(libelle("A", "B", "C")).toBe("Restaurer les tailles des cartes");
  await b.annuler();
  expect(b.objets().map(o => o.largeur)).toEqual([400, 240, 400]);
  await b.retablir();
  expect(b.objets().map(o => o.largeur)).toEqual([240, 240, 240]);
  await basculer("A", "B", "C");
  expect(b.objets().map(o => [o.largeur, o.hauteur])).toEqual([[400, 300], [599, 300], [400, 602]]);
  await b.annuler();
  expect(b.objets().every(o => o.meta.compact)).toBe(true);
  await b.retablir();
  expect(b.objet("B")!.largeur).toBe(599);
});

it("refuse toute la sélection si elle comprend un verrou ou un dessin", async () => {
  const { b, basculer } = await monter([carte("A"), carte("B", { verrouille: 1 }), carte("C", { type: "trait" })]);
  expect(await basculer("B")).toBe("indisponible");
  expect(await basculer("A", "B")).toBe("indisponible");
  expect(await basculer("A", "C")).toBe("indisponible");
  expect(b.objets().every(o => o.version === 1)).toBe(true);
  expect(b.historique().annuler).toBeNull();
});

it("reprend les dimensions historiques si la sauvegarde manque ou sort des bornes du serveur", async () => {
  const { b, basculer } = await monter([
    carte("A", { meta: { compact: true } }),
    carte("B", { meta: { compact: true, taille_avant_compactage: [-1, 99_999] } }),
    carte("C", { largeur: 0, hauteur: 0 }),
  ]);
  await basculer("C");
  await basculer("A", "B", "C");
  for (const o of b.objets()) expect([o.largeur, o.hauteur]).toEqual(TAILLES.note!.defaut);
});

it("respecte la limite des 500 modifications par lot sans multiplier les annulations", async () => {
  const objets = Array.from({ length: 501 }, (_, i) => carte(String(i)));
  const { b, source, basculer } = await monter(objets);
  const modifier = vi.spyOn(source, "modifier");
  await basculer(...objets.map(o => o.id));
  expect(modifier.mock.calls.map(([lot]) => lot.length)).toEqual([500, 1]);
  await b.annuler();
  expect(b.objets().every(o => o.largeur === 400 && !o.meta.compact)).toBe(true);
  expect(b.historique().annuler).toBeNull();
});

const url = "https://exemple.test/article";
const apercu: Apercu = { url, titre: "Article", description: "Texte de l’article", site: "Site", hote: "exemple.test", image: null, favicon: null };
const position = { x: 24, y: 50 };

it.each(["réussit", "échoue"])("préserve titre, tags et format quand l’aperçu tardif %s", async issue => {
  const { source, b, file, ingestion, basculer } = await monter();
  let terminer!: () => void;
  vi.spyOn(source, "apercu").mockImplementation(() => new Promise((resolve, reject) => {
    terminer = () => issue === "réussit" ? resolve(apercu) : reject(new Error("Hors ligne"));
  }));
  await ingestion.ingerer([{ sorte: "url", url }], position);
  const lien = b.objets()[0]!;
  expect(lien).toMatchObject({ type: "lien", ...dimensions("lien") });
  await basculer(lien.id);
  const meta = { ...b.objet(lien.id)!.meta, titre: "Mon titre", tags: ["Lecture"], description: "Mon résumé" };
  const modification = b.modifier([{ id: lien.id, champs: { meta } }], "Titre");
  terminer();
  await modification;
  await souffler();
  await file.repos();
  const courant = b.objet(lien.id)!;
  expect(courant.meta).toMatchObject(meta);
  const ajout = issue === "réussit" ? { site: "Site" } : { apercu_erreur: "Hors ligne" };
  expect(courant.meta).toMatchObject(ajout);
  // Ni l'annulation du titre, ni celle du format ne doivent effacer le résultat asynchrone.
  await b.annuler();
  expect(b.objet(lien.id)!.meta).toMatchObject({ ...ajout, compact: true });
  await b.annuler();
  expect(b.objet(lien.id)).toMatchObject({ ...dimensions("lien"), meta: ajout });
  expect(b.objet(lien.id)!.meta).not.toHaveProperty("taille_avant_compactage");
  await b.retablir();
  await b.retablir();
  expect(b.objet(lien.id)!.meta).toMatchObject({ ...meta, ...ajout });
  await basculer(lien.id);
  expect(b.objet(lien.id)).toMatchObject({ ...dimensions("lien"), meta: { titre: "Mon titre" } });
});

it("ignore un aperçu destiné à une adresse remplacée ou à une carte supprimée", async () => {
  const { source, b, file, ingestion } = await monter();
  let terminer!: (a: Apercu) => void;
  const attente = new Promise<Apercu>(resolve => { terminer = resolve; });
  vi.spyOn(source, "apercu").mockReturnValue(attente);
  await ingestion.ingerer([{ sorte: "url", url }, { sorte: "url", url }], position);
  const [a, c] = b.objets();
  await b.modifier([{ id: a!.id, champs: { meta: { url: url + "/suite" } } }], "Adresse");
  await b.supprimer([c!.id]);
  const modifier = vi.spyOn(file, "modifier");
  terminer(apercu);
  await souffler();
  expect(modifier).not.toHaveBeenCalled();
});

it("ne réintroduit pas une modification refusée pendant le chargement de l’aperçu", async () => {
  const { source, b, file, ingestion } = await monter();
  let terminer!: (a: Apercu) => void;
  const attente = new Promise<Apercu>(resolve => { terminer = resolve; });
  vi.spyOn(source, "apercu").mockReturnValue(attente);
  await ingestion.ingerer([{ sorte: "url", url }], position);
  const lien = b.objets()[0]!;
  vi.spyOn(source, "modifier").mockResolvedValueOnce([{ id: lien.id, ok: false, erreur: "Refus" }]);
  const modification = b.modifier([{ id: lien.id, champs: { meta: { ...lien.meta, titre: "Titre refusé" } } }], "Titre");
  terminer(apercu);
  await modification;
  await souffler();
  await file.repos();
  expect(b.objet(lien.id)!.meta).toMatchObject({ titre: "Article", site: "Site" });
});

it("emploie les nouveaux gabarits et borne les images extrêmes sans modifier leur fichier", async () => {
  const { source, b, ingestion } = await monter();
  const image = new File(["photo"], "Horizon.png", { type: "image/png" });
  const televerser = vi.spyOn(source, "televerser");
  for (const [largeur, hauteur] of [[1, 99_000], [99_000, 1], [1_000, 320]] as const) {
    televerser.mockResolvedValueOnce({ id: "AS-" + largeur, nom: image.name, famille: "image", mime: image.type,
      meta: { largeur, hauteur }, url: "", vignette_url: null, taille: image.size });
  }
  await ingestion.ingerer([{ sorte: "texte", texte: "Note" }, ...Array.from({ length: 3 }, () => ({ sorte: "fichier" as const, fichier: image }))], position);
  expect(b.objets()).toMatchObject([
    { type: "note", ...dimensions("note") },
    { type: "image", largeur: 332, hauteur: 192, asset_id: "AS-1" },
    { type: "image", largeur: 332, hauteur: TAILLES.image!.min[1], asset_id: "AS-99000" },
    { type: "image", largeur: 332, hauteur: 162, asset_id: "AS-1000" },
  ]);
});
