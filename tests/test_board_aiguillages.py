"""Aiguillages du Board, du choix des branches au contexte reçu par l’exécutant factice."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import unittest

import test_jarvis  # noqa: F401 — état isolé avant l’import de jarvis
import test_board_intelligence
import test_studio
from jarvis import board, board_relations as br, missions as mi, references


def demande(source, oui, non=None, *, critere="p1", versions=None):
    return {"espace": "accueil", "source_id": source, "critere": critere, "oui_id": oui,
            "non_id": non, "versions": {} if versions is None else versions}


class ReglesTest(unittest.TestCase):
    def test_une_regle_invalide_ne_transmet_rien_meme_sur_la_branche_non(self):
        lien = {"style": "alimente", "espace": "accueil", "regle": "p1:non"}
        source = {"id": "A", "type": "note", "espace": "accueil", "priorite": "P2"}
        cible = {"id": "B", "type": "note", "espace": "accueil"}
        self.assertTrue(br._actif(lien, source, cible, {}))
        for regle in (None, "p1", "p1:oui:non", "autre:non", "termine:non", "p1:peut-etre"):
            with self.subTest(regle=regle):
                self.assertFalse(br._actif({**lien, "regle": regle}, source, cible, {}))
        self.assertFalse(br._actif(lien, source, {**cible, "espace": "privé"}, {}))
        self.assertFalse(br._actif({**lien, "style": "inspire"}, source, cible, {}))


class AiguillagesTest(test_board_intelligence.Base):
    def setUp(self):
        super().setUp()
        self.source = self.objet("note", "Prévision interne du trimestre", priorite="P1")
        self.oui = self.objet("note", "Préparer le dossier urgent")
        self.non = self.objet("note", "Préparer le dossier ordinaire")
        self.demande = demande(self.source, self.oui, self.non)

    def appliquer(self, **changements):
        return board.aiguiller(self.org, {**self.demande, **changements}, par="test")["liens"]

    def refuser(self, code, **changements):
        avant = board.objets(self.org, "accueil")
        with self.assertRaises(mi.MissionError) as erreur:
            self.appliquer(**changements)
        self.assertEqual(erreur.exception.code, code)
        apres = board.objets(self.org, "accueil")
        self.assertEqual(apres["liens"], avant["liens"])
        self.assertEqual(apres["curseur"], avant["curseur"])

    def liens(self):
        return {l["cible_id"]: l for l in board.objets(self.org, "accueil")["liens"]}

    def verifier_branche(self, source, active, inactive, texte):
        # Les deux flèches sont dessinées. Seule la destination active reçoit du contenu.
        lien = self.liens()[active]["id"]
        contexte = br.contexte(self.org, active)
        self.assertEqual(contexte["nature"], "donnee_non_fiable")
        (apport,) = contexte["alimentations"]
        self.assertEqual((apport["carte_id"], apport["lien_id"]), (source, lien))
        self.assertIn(texte, apport["texte"])
        self.assertIsNone(br.contexte(self.org, inactive))
        complet = {o["id"]: o for o in board.objets(self.org, "accueil")["objets"]}
        for oid, cle, attendus in ((source, "alimente", [(active, lien)]),
                                   (active, "alimentee_par", [(source, lien)]),
                                   (inactive, "alimentee_par", [])):
            for carte in (complet[oid], self.carte(oid)):
                resume = carte.get("relations", {}).get(cle, [])
                # Une mission réussie alimente aussi la carte de son livrable, hors aiguillage.
                if oid == source:
                    resume = [r for r in resume if r["id"] in (active, inactive)]
                self.assertEqual([(r["id"], r["lien_id"]) for r in resume], attendus)

    def test_priorites_changement_de_branche_sans_reecriture_des_liens(self):
        for priorite in ("P1", "P2", "P3"):
            with self.subTest(priorite=priorite):
                critere = priorite.lower()
                versions = {l["id"]: l["version"] for l in self.liens().values()}
                touches = self.appliquer(critere=critere, versions=versions)
                liens = self.liens()
                self.assertCountEqual(touches, [liens[self.oui]["id"], liens[self.non]["id"]])
                for cible, branche in ((self.oui, "oui"), (self.non, "non")):
                    l = liens[cible]
                    self.assertEqual((l["style"], l["regle"]), ("alimente", f"{critere}:{branche}"))
                for valeur, active, inactive in ((priorite, self.oui, self.non), ("", self.non, self.oui)):
                    board.mettre_a_jour(self.org, self.source, {"priorite": valeur}, par="test")
                    self.verifier_branche(self.source, active, inactive, "Prévision interne")
                self.assertEqual(self.liens(), liens)

    def test_sans_branche_non_les_autres_alimentations_restent_independantes(self):
        autre = self.objet("note", "Rapport public")
        normal = self.lier(autre, self.oui, "alimente")
        (branche,) = self.appliquer(non_id=None, critere="p2")
        self.assertEqual([a["lien_id"] for a in br.contexte(self.org, self.oui)["alimentations"]], [normal])
        self.assertEqual(self.carte(self.source).get("relations", {}).get("alimente", []), [])
        board.mettre_a_jour(self.org, self.source, {"priorite": "P2"}, par="test")
        self.assertCountEqual([a["lien_id"] for a in br.contexte(self.org, self.oui)["alimentations"]], [normal, branche])

    def test_seul_le_travail_de_la_destination_active_recoit_la_source(self):
        mi.regler_board(self.org, actions_auto=False, par="test")
        self.appliquer()
        for cible in (self.non, self.oui):
            mission = mi.lancer_contextualisation(self.org, cible, auteur="test", relance=True)
            self.assertEqual(self.cr.tour()["etat"], "fait")
            self.assertEqual(self.capteur.vu["mission_id"], mission)
            travail = self.capteur.vu["travail"]
            if cible == self.non:
                self.assertNotIn("relations", travail)
                self.assertNotIn("Prévision interne", str(travail))
            else:
                (apport,) = travail["relations"]["alimentations"]
                self.assertEqual((apport["carte_id"], apport["texte"]), (self.source, "Prévision interne du trimestre"))

    def test_une_reference_inactive_ne_fournit_aucune_citation(self):
        references.utiliser_embarqueur(None)
        self.addCleanup(references.utiliser_embarqueur)
        ref = references.ajouter(self.org, texte=test_board_intelligence.GUIDE, auteur="test", collection="marque")
        source = references.poser_sur_board(self.org, ref["id"], auteur="test")["objet_id"]
        board.mettre_a_jour(self.org, source, {"priorite": "P3"}, par="test")
        self.appliquer(source_id=source, critere="p3")
        question = "Quelles polices choisir ?"
        self.assertIsNone(br.contexte(self.org, self.non, question))
        citations = br.contexte(self.org, self.oui, question)["references"]
        self.assertEqual({c["reference_id"] for c in citations}, {ref["id"]})

    def test_tache_terminee_rouverte_ou_renvoyee_en_correction(self):
        source = self.objet("tache", "", meta={"titre": "Relecture", "statut": "à faire"})
        self.appliquer(source_id=source, critere="termine")
        for statut, verdict, fini in (("à faire", "", False), ("terminé", "", True), ("à faire", "", False),
                                      ("terminé", "corrections", False), ("terminé", "pret", True)):
            with self.subTest(statut=statut, verdict=verdict):
                meta = {"titre": "Relecture", "statut": statut, "verdict": verdict}
                board.mettre_a_jour(self.org, source, {"meta": meta}, par="test")
                active, inactive = (self.oui, self.non) if fini else (self.non, self.oui)
                self.verifier_branche(source, active, inactive, "Relecture")

    def test_la_mission_transmet_son_livrable_uniquement_apres_succes(self):
        source, mid = self.mission("Collecter les chiffres")
        self.appliquer(source_id=source, critere="termine")
        self.assertEqual([r["id"] for r in self.carte(source)["relations"]["alimente"]], [self.non])
        self.assertEqual(self.carte(self.non)["relations"]["alimentee_par"][0]["sorte"], "en_attente")
        self.assertIsNone(br.contexte(self.org, self.oui))
        self.assertIsNone(br.contexte(self.org, self.non))
        self.assertEqual(self.cr.tour()["etat"], "fait")
        self.assertEqual(self.statut(mid), mi.SUCCEEDED)
        self.verifier_branche(source, self.oui, self.non, "FACTICE")

    def test_conversion_remplacement_et_retrait_sans_perdre_les_fleches(self):
        a = self.lier(self.source, self.oui, "defaut")
        b = self.lier(self.source, self.non, "alimente")
        autre = self.objet("note", "Nouveau destinataire")
        c = self.lier(self.source, autre, "defaut")
        self.assertTrue(all(l["regle"] == "" for l in self.liens().values()))
        self.refuser("conflit", versions={a: 1})
        self.refuser("conflit", versions={a: 1, b: 1, c: 1})
        self.assertCountEqual(self.appliquer(versions={a: 1, b: 1}), [a, b])
        self.assertEqual({l["id"]: l["version"] for l in self.liens().values()}, {a: 2, b: 2, c: 1})
        # L’ancienne branche oui fait partie de l'opération même si elle quitte l’aiguillage.
        for versions in ({b: 2, c: 1}, {a: 1, b: 2, c: 1}, {a: 2, b: 2}):
            self.refuser("conflit", oui_id=self.non, non_id=autre, versions=versions)
        touches = self.appliquer(oui_id=self.non, non_id=autre, versions={a: 2, b: 2, c: 1})
        self.assertCountEqual(touches, [a, b, c])
        self.assertEqual({l["id"]: (l["style"], l["regle"], l["version"]) for l in self.liens().values()},
                         {a: ("defaut", "", 3), b: ("alimente", "p1:oui", 3), c: ("alimente", "p1:non", 2)})
        self.assertIsNone(br.contexte(self.org, self.oui))
        self.verifier_branche(self.source, self.non, autre, "Prévision interne")
        retrait = dict(critere=None, oui_id=None, non_id=None)
        self.refuser("conflit", **retrait, versions={b: 3})
        self.assertCountEqual(self.appliquer(**retrait, versions={b: 3, c: 2}), [b, c])
        for cible, lien in self.liens().items():
            self.assertEqual((lien["style"], lien["regle"]), ("defaut", ""))
            self.assertIsNone(br.contexte(self.org, cible))

    def test_criteres_branches_et_versions_invalides(self):
        dossier = self.objet("dossier", "")
        for changement in ({"critere": "p4"}, {"critere": "termine"}, {"critere": None},
                           {"oui_id": None}, {"oui_id": self.non}, {"oui_id": self.source},
                           {"non_id": self.source}, {"source_id": dossier}, {"oui_id": dossier},
                           {"versions": []}, {"versions": {"BL-0123456789ab": True}}):
            with self.subTest(changement=changement):
                self.refuser("board", **changement)

    def test_dependance_inspiration_et_utilisation_ne_sont_pas_convertibles(self):
        for style in ("depend", "inspire", "utilise"):
            with self.subTest(style=style):
                cible = self.objet("note", style)
                lien = self.lier(self.source, cible, style)
                self.refuser("conflit", non_id=cible, versions={lien: 1})
                self.assertNotIn(self.oui, self.liens())

    def test_verrou_sur_la_source_ou_une_cible_choisie(self):
        for oid in (self.source, self.oui, self.non):
            with self.subTest(carte=oid):
                board.mettre_a_jour(self.org, oid, {"verrouille": True}, par="test")
                self.refuser("verrouille")
                board.mettre_a_jour(self.org, oid, {"verrouille": False}, par="test")
        versions = {lid: 1 for lid in self.appliquer()}
        board.mettre_a_jour(self.org, self.non, {"verrouille": True}, par="test")
        self.refuser("verrouille", critere="p3", versions=versions)
        # La cible verrouillée peut néanmoins quitter l’aiguillage.
        self.appliquer(non_id=None, versions=versions)
        self.assertEqual(self.liens()[self.non]["regle"], "")

    def test_pas_de_carte_d_un_autre_espace_ou_d_une_autre_organisation(self):
        autre = mi.creer_organisation("Voisine")
        for org, espace in ((self.org, "Autre"), (autre, "accueil")):
            externe = mi.board_ajouter(org, espace, "note", "Dossier privé", auteur="test", analyser=False)["objet_id"]
            for cle in ("source_id", "oui_id", "non_id"):
                with self.subTest(org=org, espace=espace, cle=cle):
                    self.refuser("inconnue", **{cle: externe})
            self.assertIsNone(br.contexte(org, externe))
        self.refuser("inconnue", espace="Autre")
        liens = self.appliquer()
        self.assertEqual(board.lire(autre, "accueil", liens=liens)["liens"], [])
        self.assertEqual(board.lire(self.org, "Autre", liens=liens)["liens"], [])
        self.assertIsNone(br.contexte(autre, self.oui))

    def test_une_edition_ordinaire_ne_peut_pas_detacher_une_seule_branche(self):
        self.appliquer()
        lid = self.liens()[self.non]["id"]
        board.modifier_lien(self.org, lid, libelle="À suivre", version=1, par="test")
        self.assertEqual(self.liens()[self.non]["regle"], "p1:non")
        for changement in ({"style": "defaut"}, {"style": "depend"}, {"supprime": True}):
            with self.subTest(changement=changement), self.assertRaises(mi.MissionError) as erreur:
                board.modifier_lien(self.org, lid, version=2, par="test", **changement)
            self.assertEqual(erreur.exception.code, "conflit")
        self.assertEqual(self.liens()[self.non]["version"], 2)
        self.verifier_branche(self.source, self.oui, self.non, "Prévision interne")

    def test_supprimer_puis_restaurer_un_bout_ne_reactive_aucune_branche(self):
        for position in range(3):
            with self.subTest(position=position):
                source = self.objet("note", "Budget interne", priorite="P1")
                oui, non = self.objet(), self.objet()
                ids = board.aiguiller(self.org, demande(source, oui, non), par="test")["liens"]
                retiree = (source, oui, non)[position]
                avant = board.objets(self.org, "accueil")["curseur"]
                board.supprimer(self.org, [retiree], par="test")
                self.assertIsNone(br.contexte(self.org, oui))
                self.assertIsNone(br.contexte(self.org, non))
                evenements = mi.evenements(self.org, avant)
                self.assertCountEqual([(e["donnees"]["lien_id"], e["donnees"]["version"]) for e in evenements
                                       if e["type"] == "board_lien_maj"], [(lid, 2) for lid in ids])
                board.supprimer(self.org, [retiree], par="test", restaurer=True)
                liens = board.lire(self.org, "accueil", liens=ids)["liens"]
                self.assertCountEqual([l["id"] for l in liens], ids)
                for lien in liens:
                    self.assertEqual((lien["style"], lien["regle"]), ("defaut", ""))
                    self.assertIsNone(br.contexte(self.org, lien["cible_id"]))

    def test_restaurer_la_cible_ne_reveille_pas_une_ancienne_alimentation_supprimee(self):
        board.mettre_a_jour(self.org, self.source, {"priorite": "P2"}, par="test")
        ancien = self.lier(self.source, self.oui, "alimente")
        self.assertIsNotNone(br.contexte(self.org, self.oui))
        board.modifier_lien(self.org, ancien, supprime=True, version=1, par="test")
        (branche,) = self.appliquer(non_id=None)
        self.assertNotEqual(branche, ancien)
        self.assertIsNone(br.contexte(self.org, self.oui))

        # Ni la restauration directe du lien ni celle d’une carte déjà présente ne contournent la règle.
        with self.assertRaises(mi.MissionError) as erreur:
            board.modifier_lien(self.org, ancien, supprime=False, version=2, par="test")
        self.assertEqual(erreur.exception.code, "conflit")
        board.supprimer(self.org, [self.oui], par="test", restaurer=True)
        (lien,) = board.objets(self.org, "accueil")["liens"]
        self.assertEqual((lien["id"], lien["style"], lien["regle"]), (branche, "alimente", "p1:oui"))
        self.assertIsNone(br.contexte(self.org, self.oui))

        board.supprimer(self.org, [self.oui], par="test")
        board.supprimer(self.org, [self.oui], par="test", restaurer=True)
        (lien,) = board.objets(self.org, "accueil")["liens"]
        self.assertEqual((lien["id"], lien["style"], lien["regle"]), (branche, "defaut", ""))
        self.assertIsNone(br.contexte(self.org, self.oui))
        self.assertEqual(self.carte(self.oui).get("relations", {}).get("alimentee_par", []), [])

    def concurrentes(self, premiere, seconde):
        depart = Barrier(2, timeout=5)

        def modifier(champs):
            depart.wait()
            try:
                return self.appliquer(**champs)
            except mi.MissionError as exc:
                return exc.code

        with ThreadPoolExecutor(max_workers=2) as groupe:
            return list(groupe.map(modifier, (premiere, seconde)))

    def test_concurrence_deux_creations_sur_la_meme_source(self):
        resultats = self.concurrentes({"oui_id": self.oui, "non_id": None}, {"oui_id": self.non, "non_id": None})
        (lien,) = self.liens().values()
        self.assertEqual(lien["regle"], "p1:oui")
        self.assertCountEqual(resultats, ["conflit", [lien["id"]]])

    def test_concurrence_deux_modifications_de_la_meme_paire(self):
        versions = {lid: 1 for lid in self.appliquer()}
        resultats = self.concurrentes({"versions": versions, "critere": "p2"}, {"versions": versions, "critere": "p3"})
        self.assertEqual(resultats.count("conflit"), 1)
        gagnant = 1 if resultats[0] == "conflit" else 0
        self.assertCountEqual(resultats[gagnant], versions)
        critere = ("p2", "p3")[gagnant]
        liens = self.liens()
        for cible, branche in ((self.oui, "oui"), (self.non, "non")):
            self.assertEqual((liens[cible]["version"], liens[cible]["regle"]), (2, f"{critere}:{branche}"))


class ApiAiguillagesTest(unittest.TestCase):
    setUp = test_studio.StudioTest.setUp
    tearDown = test_studio.StudioTest.tearDown
    req = test_studio.StudioTest.req
    connecter = test_studio.StudioTest.connecter

    def note(self, texte):
        code, r, _ = self.req("POST", "/api/v2/objets", {"type": "note", "contenu": texte, "analyser": False})
        self.assertEqual(code, 201)
        return r["objet_id"]

    def test_creation_lecture_delta_conflit_et_retrait(self):
        route = "/api/v2/aiguillages"
        self.assertEqual(self.req("POST", route, {})[0], 401)
        self.connecter()
        source, oui, non = self.note("Prévisions"), self.note("Urgent"), self.note("Ordinaire")
        corps = demande(source, oui, non)
        self.assertEqual(self.req("POST", route, corps, ecriture=False, entetes={"Content-Type": "application/json"})[0], 403)
        self.assertEqual(self.req("POST", route, {**corps, "critere": "autre"})[0], 400)
        self.assertEqual(self.req("POST", route, {**corps, "espace": "Ailleurs"})[0], 404)
        code, resultat, _ = self.req("POST", route, corps)
        self.assertEqual(code, 200)
        self.assertEqual(set(resultat), {"liens"})
        etat = self.req("GET", "/api/v2/board")[1]
        self.assertCountEqual(resultat["liens"], [l["id"] for l in etat["liens"]])
        self.assertCountEqual([l["regle"] for l in etat["liens"]], ["p1:oui", "p1:non"])
        cible = self.req("GET", f"/api/v2/objets?ids={non}")[1]
        self.assertEqual(cible["objets"][0]["relations"]["alimentee_par"][0]["id"], source)
        self.assertEqual(cible["liens"][0]["regle"], "p1:non")
        retrait = demande(source, None, critere=None)
        self.assertEqual(self.req("POST", route, retrait)[0], 409)
        retrait["versions"] = {l["id"]: l["version"] for l in etat["liens"]}
        code, resultat, _ = self.req("POST", route, retrait)
        self.assertEqual(code, 200)
        self.assertCountEqual(resultat["liens"], retrait["versions"])
        self.assertIsNone(br.contexte(self.org, non))

    def test_les_routes_ordinaires_ne_posent_pas_de_regle(self):
        self.connecter()
        route = "/api/v2/liens"
        corps = {"source_id": self.note("Source"), "cible_id": self.note("Cible"), "style": "alimente"}
        self.assertEqual(self.req("POST", route, {**corps, "regle": "p1:oui"})[0], 400)
        self.assertEqual(self.req("GET", "/api/v2/board")[1]["liens"], [])
        code, resultat, _ = self.req("POST", route, corps)
        self.assertEqual(code, 201)
        self.assertEqual(self.req("POST", route + "/" + resultat["id"], {"regle": "p1:non"})[0], 400)
        (lien,) = self.req("GET", "/api/v2/board")[1]["liens"]
        self.assertEqual((lien["version"], lien["regle"]), (1, ""))
