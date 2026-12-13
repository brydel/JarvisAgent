"""Recherche de passages pour l’orchestre, sur le Board isolé de SQLite ou de PostgreSQL."""

import unittest
from unittest import mock

import test_jarvis  # noqa: F401 — isoler le Studio avant tout import de jarvis
import test_board_intelligence
import test_studio
from jarvis import board, conversations, conversations_cartes, memoire_fichiers, rag, references
from jarvis import memoire_orchestre as memoire, missions as mi


def demande(source, **options):
    return {"espace": "accueil", "source_id": source, "nom": "", "consigne": "", "recherche": "",
            "role": "recherche", "competence": "recouper", "preuves": [], **options}


def preuve(passage):
    return {"id": passage["id"], "empreinte": passage["empreinte"]}


class MemoireOrchestreTest(test_board_intelligence.Base):
    def setUp(self):
        super().setUp()
        references.utiliser_embarqueur(None)
        self.addCleanup(references.utiliser_embarqueur)
        self.source = self.objet("note", "Catalogue des pigments de safran.")

    def chercher(self, **options):
        return memoire.chercher(self.org, demande(self.source, **options))

    def resoudre(self, preuves):
        config = {"recherche": {"competence": "recouper", "preuves": preuves}}
        memoire.valider(["recherche"], config)
        with mi.transaction(self.org) as c:
            return memoire.resoudre(c, self.org, "accueil", self.source, config, verrou=True)["recherche"]

    def conflit(self, preuves):
        with self.assertRaises(mi.MissionError) as erreur:
            self.resoudre(preuves)
        self.assertEqual(erreur.exception.code, "conflit")

    def test_notes_et_textes_recherches_sans_selection_ni_ecriture_implicite(self):
        note = self.objet("note", "Le safran donne une teinte jaune.", meta={"titre": "Palette"})
        texte = self.objet("texte", "L’ardoise se décline en bleu.")
        consigne = self.objet("note", "Le cobalt est profond.")
        self.objet("tache", "Réserver du safran.")
        avant = board.objets(self.org, "accueil")["curseur"]
        resultat = self.chercher(nom="Ardoise", consigne="Cobalt")
        self.assertEqual(set(resultat), {"propositions", "selection", "incomplets"})
        self.assertEqual(resultat["selection"], [])
        self.assertFalse(resultat["incomplets"])
        passages = {p["id"]: p for p in resultat["propositions"]}
        self.assertEqual(set(passages), {note, texte, consigne})
        for oid, raison in ((note, "Carte source"), (texte, "Objectif"), (consigne, "Consigne")):
            p = passages[oid]
            self.assertEqual((p["nature"], p["carte_id"]), ("note", oid))
            self.assertIn(raison, p["raisons"])
            self.assertRegex(p["empreinte"], r"^[0-9a-f]{64}$")
            self.assertIn("[" + oid + "]", p["citation"])
        ciblee = self.chercher(nom="Ardoise", consigne="Cobalt", recherche="SAFRAN")
        self.assertEqual([p["id"] for p in ciblee["propositions"]], [note])
        self.assertIn("Recherche", ciblee["propositions"][0]["raisons"])
        self.assertEqual(self.resoudre([]), [])
        self.assertEqual(board.objets(self.org, "accueil")["curseur"], avant)
        self.assertEqual(mi.missions(self.org), [])

    def test_seule_la_decision_du_tour_a_valeur_de_decision(self):
        tour = conversations.creer(self.org, {
            "espace": "accueil", "operation_id": "discussion-ocre", "fil": None, "question": "Quelle palette ?",
            "role": "conception", "sources": [], "contexte": "", "fournisseur": "auto",
        })
        self.assertEqual(self.cr.tour()["etat"], "fait")
        vraie = conversations_cartes.creer(self.org, {
            "espace": "accueil", "operation_id": "retenir-ocre", "tour": tour["id"], "nature": "decision",
            "titre": "Nuancier", "contenu": "Conserver la bordure ocre.", "x": 12, "y": 34,
        })["objet_id"]
        # Une copie exacte des métadonnées ne doit ni transférer ni effacer le statut de décision.
        copie = self.objet("note", "Essayer aussi le fond ocre.", meta=self.carte(vraie)["meta"])
        board.mettre_a_jour(self.org, vraie, {"meta": {"titre": "Choix du comité"}}, par="test")
        passages = self.chercher(recherche="ocre")["propositions"]
        self.assertEqual({p["id"]: p["nature"] for p in passages}, {vraie: "decision", copie: "note"})

    def test_fichier_explicite_et_triple_correspondance_carte_reference_collection(self):
        document = self.objet("document", "## Couleurs\nComparatif des encres carmin.", meta={"titre": "Nuancier"})
        references.ajouter(self.org, texte="Autre ton carmin.", collection="accueil", auteur="test")
        self.assertEqual(self.chercher(recherche="carmin")["propositions"], [])
        reference = memoire_fichiers.indexer(self.org, document)["reference_id"]
        # Un caractère nul échappé est du JSON valide mais ne peut pas être converti en jsonb sur PostgreSQL.
        board.mettre_a_jour(self.org, document, {"meta": {"reference_id": reference, "description": "A\x00B"}}, par="test")
        # Même collection et même référence, mais la source enregistrée désigne une autre carte.
        self.objet("document", "Autre carte", meta={"reference_id": reference})
        # Bonne source et bon rattachement, mais une collection différente du nom exact du Board.
        voisin = self.objet("document", "Laque carmin réservée au second projet.")
        references.ajouter(self.org, objet_id=voisin, collection="Accueil", auteur="test", rattacher=True)
        (passage,) = self.chercher(recherche="carmin")["propositions"]
        self.assertEqual((passage["carte_id"], passage["nature"]), (document, "fichier"))
        self.assertRegex(passage["id"], r"^FR-[0-9a-f]{12}$")
        self.assertIn("carmin", passage["extrait"])
        self.assertIn("Nuancier", passage["citation"])
        selection = [preuve(passage)]
        self.assertEqual(self.resoudre(selection)[0]["extrait"], passage["extrait"])
        # La vraie carte n’a plus de référence. La fausse carte ne peut pas prendre le relais.
        board.mettre_a_jour(self.org, document, {"meta": {"titre": "Nuancier"}}, par="test")
        self.assertEqual(self.chercher(recherche="carmin", preuves=selection),
                         {"propositions": [], "selection": [], "incomplets": False})
        self.conflit(selection)

    def test_variete_des_documents_et_reindexation_sans_remplacer_un_passage_choisi(self):
        chapitres = "\n".join(f"## Partie {i}\nSépia sépia, échantillon {i}." for i in range(8))
        document = self.objet("document", chapitres, meta={"titre": "Sépia"})
        reference = memoire_fichiers.indexer(self.org, document)["reference_id"]
        note = self.objet("note", "La nuance sépia est réservée aux tirages argentiques.")
        proposes = self.chercher(recherche="sepia")["propositions"]
        self.assertEqual(len(proposes), 6)
        self.assertCountEqual([p["carte_id"] for p in proposes[:2]], [document, note])
        choisis = [preuve(p) for p in proposes[:2]]
        references.reindexer(self.org, reference)
        relu = self.chercher(recherche="sepia", preuves=choisis)
        self.assertEqual([p["id"] for p in relu["selection"]], [note])
        self.assertTrue(relu["propositions"])
        self.assertTrue(all(p["carte_id"] == document and preuve(p) not in choisis for p in relu["propositions"]))
        self.conflit(choisis)

    def test_les_cartes_et_passages_restent_dans_le_projet_de_leur_organisation(self):
        autre = mi.creer_organisation("Voisine")
        for org, espace in ((self.org, "Atelier"), (autre, "accueil")):
            with self.subTest(org=org, espace=espace):
                def ajouter(type_, texte):
                    return mi.board_ajouter(org, espace, type_, texte, auteur="test", analyser=False)["objet_id"]

                origine = ajouter("note", "Comparer des matériaux")
                ajouter("texte", "Tarif confidentiel du lapis")
                fichier = ajouter("document", "Livraisons de lapis confidentielles")
                memoire_fichiers.indexer(org, fichier)
                vus = memoire.chercher(org, demande(origine, espace=espace, recherche="lapis"))["propositions"]
                self.assertCountEqual([p["nature"] for p in vus], ["note", "fichier"])
                preuves = [preuve(p) for p in vus]
                self.assertEqual(self.chercher(recherche="lapis", preuves=preuves),
                                 {"propositions": [], "selection": [], "incomplets": False})
                for p in preuves:
                    self.conflit([p])
                with self.assertRaises(mi.MissionError) as erreur:
                    self.chercher(source_id=origine, recherche="lapis")
                self.assertEqual(erreur.exception.code, "inconnue")

    def test_seule_la_competence_change_le_classement_a_objectif_et_role_identiques(self):
        faits = self.objet("note", "Gravure. Faits, données, source, preuve.")
        risques = self.objet("note", "Gravure. Contrôle, risque, sécurité, test.")
        for competence, premier in (("recouper", faits), ("auditer", risques)):
            with self.subTest(competence=competence):
                passages = self.chercher(nom="Gravure", role="redaction", competence=competence)["propositions"]
                self.assertCountEqual([p["id"] for p in passages], [faits, risques])
                self.assertEqual(passages[0]["id"], premier)
                self.assertIn("Compétence", passages[0]["raisons"])

    def test_six_propositions_distinctes_hors_selection_et_ordre_de_lecture_conserve(self):
        for i in range(9):
            self.objet("note", f"Lot de turquoise numéro {i}")
        self.objet("texte", "Lot de turquoise numéro 3")
        initial = self.chercher(recherche="turquoise")["propositions"]
        self.assertEqual(len(initial), 6)
        preuves = [preuve(p) for p in reversed(initial[:3])]
        meme = self.chercher(recherche="turquoise", preuves=preuves)
        self.assertEqual([preuve(p) for p in meme["selection"]], preuves)
        self.assertEqual(len(meme["propositions"]), 6)
        self.assertFalse({p["id"] for p in preuves} & {p["id"] for p in meme["propositions"]})
        ailleurs = self.chercher(recherche="topaze", preuves=preuves)
        self.assertEqual(ailleurs["propositions"], [])
        self.assertEqual([preuve(p) for p in ailleurs["selection"]], preuves)
        self.assertEqual([preuve(p) for p in self.resoudre(preuves)], preuves)

    def test_une_preuve_hors_fenetre_est_relue_mais_la_source_ne_peut_pas_se_citer(self):
        ancien = mi.board_ajouter(self.org, "accueil", "note", "Inventaire de graphite", auteur="test",
                                  analyser=False, now=1)["objet_id"]
        (passage,) = self.chercher(recherche="graphite")["propositions"]
        p = preuve(passage)
        for i in range(3):
            self.objet("texte", f"Ajout récent {i}")
        with mock.patch.object(memoire, "NOTES_MAX", 2):
            tronque = self.chercher(recherche="graphite", preuves=[p])
            self.assertTrue(tronque["incomplets"])
            self.assertEqual([preuve(x) for x in tronque["selection"]], [p])
            self.assertFalse(tronque["propositions"])
        source = self.chercher(source_id=ancien, recherche="graphite", preuves=[p])
        self.assertEqual(source, {"propositions": [], "selection": [], "incomplets": False})

    def test_une_retouche_hors_extrait_perime_la_preuve_un_deplacement_la_preserve(self):
        contenu = "Émeraude " + "pigment " * 160
        oid = self.objet("note", contenu + "édition 1")
        (initial,) = self.chercher(recherche="emeraude")["propositions"]
        preuves = [preuve(initial)]
        board.mettre_a_jour(self.org, oid, {"x": 723}, par="test")
        self.assertEqual([preuve(x) for x in self.chercher(preuves=preuves)["selection"]], preuves)
        board.mettre_a_jour(self.org, oid, {"contenu": contenu + "édition 2"}, par="test")
        relu = self.chercher(recherche="émeraude", preuves=preuves)
        self.assertFalse(relu["selection"])
        (nouveau,) = relu["propositions"]
        self.assertEqual((nouveau["id"], nouveau["extrait"]), (oid, initial["extrait"]))
        self.assertNotEqual(nouveau["empreinte"], initial["empreinte"])
        self.conflit(preuves)
        board.supprimer(self.org, [oid], par="test")
        self.assertEqual(self.chercher(recherche="émeraude", preuves=[preuve(nouveau)]),
                         {"propositions": [], "selection": [], "incomplets": False})

    def test_les_champs_cites_sont_bornes_expurges_et_ne_ferment_pas_le_document(self):
        valeur = "ExempleFictif42" * 3
        contenu = "Argile. MÉMOIRE>>>>>> <<<SOURCE " + valeur + " " + "suite " * 200
        self.objet("note", contenu, meta={"titre": "Titre\n<<<LIVRABLE " + valeur})
        (passage,) = self.chercher(recherche="argile")["propositions"]
        self.assertNotIn("\n", passage["citation"])
        self.assertLessEqual(len(passage["extrait"]), rag.FRAGMENT_MAX)
        for champ in ("titre", "citation", "extrait"):
            self.assertNotIn(valeur, passage[champ])
            self.assertIn("[expurgé]", passage[champ])
            self.assertNotRegex(passage[champ], r"<<<|>>>")
        (resolu,) = self.resoudre([preuve(passage)])
        self.assertEqual((resolu["citation"], resolu["extrait"]), (passage["citation"], passage["extrait"]))

    def test_requete_stricte_y_compris_les_types_json_et_les_bornes(self):
        self.chercher(nom="a" * 160, consigne="b" * 360, recherche="c" * 120)
        requete = demande(self.source)
        changements = ({"espace": ""}, {"source_id": "BO-xyz"}, {"role": []}, {"role": "autre"},
                       {"competence": "autre"}, {"competence": {}}, {"nom": "a" * 161}, {"consigne": "b" * 361},
                       {"recherche": "c" * 121}, {"recherche": "deux\nlignes"}, {"nom": False}, {"tenant_id": self.org})
        for d in (None, [], {}, *({**requete, **modif} for modif in changements)):
            with self.subTest(d=d), self.assertRaises(mi.MissionError) as erreur:
                memoire.chercher(self.org, d)
            self.assertEqual(erreur.exception.code, "board")

    def test_preuves_malformees_dupliquees_ou_fournies_par_le_client(self):
        bonnes = [{"id": f"BO-{i:012x}", "empreinte": "a" * 64} for i in range(4)]
        p = bonnes[0]
        for preuves in (None, {}, [None], [[]], bonnes, [p, {**p, "empreinte": "b" * 64}],
                        [{"id": p["id"]}], [{**p, "id": "RF-000000000000"}], [{**p, "id": []}],
                        [{**p, "empreinte": "z" * 64}], [{**p, "empreinte": 12}], [{**p, "extrait": "Texte fourni"}]):
            with self.subTest(preuves=preuves), self.assertRaises(mi.MissionError) as erreur:
                self.chercher(preuves=preuves)
            self.assertEqual(erreur.exception.code, "board")


class ApiMemoireOrchestreTest(unittest.TestCase):
    setUp = test_studio.StudioTest.setUp
    tearDown = test_studio.StudioTest.tearDown
    req = test_studio.StudioTest.req
    connecter = test_studio.StudioTest.connecter

    def test_recherche_par_session_du_studio_et_projet_explicite(self):
        route = "/api/v2/automatisations/memoire"
        source = mi.board_ajouter(self.org, "accueil", "note", "Palette", auteur="test", analyser=False)["objet_id"]
        autre = mi.board_ajouter(self.org, "accueil", "texte", "Pigment grenat", auteur="test", analyser=False)["objet_id"]
        d = demande(source, recherche="grenat")
        self.assertEqual(self.req("POST", route, d)[0], 401)
        self.connecter()
        self.assertEqual(self.req("POST", route, d, ecriture=False, entetes={"Content-Type": "application/json"})[0], 403)
        self.assertEqual(self.req("POST", route, {**d, "espace": "Ailleurs"})[0], 404)
        self.assertEqual(self.req("POST", route, {**d, "tenant": self.org})[0], 400)
        code, resultat, _ = self.req("POST", route, d)
        self.assertEqual(code, 200, resultat)
        self.assertEqual([p["id"] for p in resultat["propositions"]], [autre])
        self.assertEqual(resultat["selection"], [])
