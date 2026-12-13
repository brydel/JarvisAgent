"""Passage d'une discussion à une carte du Board, avec un fournisseur factice sur base isolée."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import unittest

import test_jarvis  # noqa: F401 — état isolé avant l'import de jarvis
import test_board_v2
import test_studio
from jarvis import adaptateurs, board, conversations, conversations_cartes as cartes, coureur, missions as mi


def _tour(org, operation="tour-1"):
    return conversations.creer(org, {"espace": "Atelier", "operation_id": operation, "fil": None,
                                     "question": "Quand publier le rapport ?", "role": "recherche",
                                     "sources": [], "contexte": "", "fournisseur": "auto"})


def _executant(org):
    rid, secret = mi.enroler_executant(org, "Fictif", capacites=["analyse"], fournisseurs=["factice"])
    return coureur.Coureur(coureur.TransportLocal(rid, secret), {"factice": adaptateurs.Factice()})


def _formulaire(tour, nature="tache"):
    return {"espace": "Atelier", "operation_id": "carte-" + nature, "tour": tour["id"], "nature": nature,
            "titre": "Planifier la publication", "contenu": "Texte relu par l’équipe.\nPublier jeudi à 14 h.",
            "x": 12.5, "y": -40}


class CartesConversationTest(test_board_v2.Base):
    def setUp(self):
        super().setUp()
        mi.declarer_connexion(self.org, "factice", "factice")
        self.executant = _executant(self.org)
        self.tour = _tour(self.org)
        self.demande = _formulaire(self.tour)

    def test_tache_et_decision_conservent_la_provenance_sans_nouvelle_execution(self):
        self.assertEqual(self.executant.tour()["etat"], "fait")
        avant = board.objets(self.org, "Atelier")["curseur"]
        tache = cartes.creer(self.org, self.demande)
        decision = cartes.creer(self.org, _formulaire(self.tour, "decision"))
        self.assertEqual(set(tache), {"objet_id"})
        self.assertEqual(set(decision), {"objet_id"})
        self.assertNotEqual(tache, decision)
        objets = {o["id"]: o for o in board.objets(self.org, "Atelier")["objets"]}
        a, b = objets[tache["objet_id"]], objets[decision["objet_id"]]
        self.assertEqual((a["type"], a["meta"]["statut"], b["type"]), ("tache", "à faire", "note"))
        self.assertEqual((a["largeur"], a["hauteur"]), (332, 186))
        self.assertEqual((b["largeur"], b["hauteur"]), (336, 222))
        self.assertNotIn("statut", b["meta"])
        self.assertNotEqual((a["x"], a["y"]), (b["x"], b["y"]))
        for carte, nature in ((a, "tache"), (b, "decision")):
            self.assertIsNone(carte["mission_id"])
            self.assertEqual(carte["contenu"], self.demande["contenu"])
            self.assertEqual(carte["meta"]["titre"], self.demande["titre"])
            self.assertEqual(carte["meta"]["nature"], nature)
            self.assertEqual(carte["meta"]["origine"], "conversation")
            self.assertEqual(carte["meta"]["conversation_id"], self.tour["fil"])
            self.assertEqual(carte["meta"]["tour_id"], self.tour["id"])
        with mi.transaction(self.org) as c:
            tour = conversations.lire_tour(c, self.org, "Atelier", self.tour["id"])
        self.assertEqual((tour["tache_id"], tour["decision_id"]), (a["id"], b["id"]))
        self.assertEqual([e["type"] for e in mi.evenements(self.org, avant)], ["board_objet", "board_objet"])
        self.assertEqual([m["id"] for m in mi.missions(self.org)], [self.tour["mission_id"]])
        self.assertEqual(self.executant.tour()["etat"], "vide")

    def test_isolation_et_tour_sans_reponse(self):
        autre = mi.creer_organisation("Autre")
        for org, ecart, code in ((autre, {}, "inconnue"), (self.org, {"espace": "Ailleurs"}, "inconnue"),
                                 (self.org, {"tour": "TR-000000000000"}, "inconnue"), (self.org, {}, "conflit")):
            with self.subTest(org=org, ecart=ecart), self.assertRaises(mi.MissionError) as erreur:
                cartes.creer(org, {**self.demande, **ecart})
            self.assertEqual(erreur.exception.code, code)
        mi.annuler_mission(self.org, self.tour["mission_id"], par="test")
        with self.assertRaises(mi.MissionError) as erreur:
            cartes.creer(self.org, self.demande)
        self.assertEqual(erreur.exception.code, "conflit")
        for org, projet in ((autre, "Atelier"), (self.org, "Atelier"), (self.org, "Ailleurs")):
            self.assertEqual(board.objets(org, projet)["objets"], [])

    def test_statut_verrouille_meme_si_le_client_remplace_la_provenance(self):
        self.assertEqual(self.executant.tour()["etat"], "fait")
        oid = cartes.creer(self.org, self.demande)["objet_id"]
        board.mettre_a_jour(self.org, oid, {"verrouille": True}, par="test")
        fin = {"meta": {"statut": "terminé"}}
        with self.assertRaises(mi.MissionError) as erreur:
            board.mettre_a_jour(self.org, oid, {**fin, "verrouille": False}, par="test")
        self.assertEqual(erreur.exception.code, "verrouille")
        # Une tâche hors discussion garde son comportement habituel, même si ses métadonnées imitent l'origine.
        autre = self.objet("tache", meta={"statut": "à faire", "origine": "conversation"})
        board.mettre_a_jour(self.org, autre, {"verrouille": True}, par="test")
        lot = [{"id": ident, "champs": fin} for ident in (oid, autre)]
        a, b = board.mettre_a_jour_lot(self.org, lot, par="test")
        self.assertEqual((a["ok"], a["code"], b["ok"]), (False, "verrouille", True))
        carte = board.objets(self.org, "Atelier")["objets"][0]
        self.assertTrue(carte["verrouille"])
        self.assertEqual(carte["meta"]["statut"], "à faire")
        board.mettre_a_jour(self.org, oid, {"verrouille": False}, par="test")
        board.mettre_a_jour(self.org, oid, {"meta": {**carte["meta"], "statut": "terminé"}}, par="test")
        self.assertEqual(board.objets(self.org, "Atelier")["objets"][0]["meta"]["statut"], "terminé")

    def test_champs_stricts_et_limites(self):
        self.assertEqual(self.executant.tour()["etat"], "fait")
        for ecart in ({"espace": ""}, {"espace": "Atelier\n"}, {"operation_id": None}, {"tour": 2},
                      {"nature": "mission"}, {"nature": []}, {"titre": "  "}, {"titre": "x" * 101},
                      {"titre": "Deux\nlignes"}, {"contenu": ""}, {"contenu": "x" * 5001}, {"contenu": "\x00"},
                      {"contenu": "ab\ud800"}, {"x": True}, {"x": float("nan")}, {"y": float("inf")},
                      {"x": 100001}, {"y": "1"}, {"meta": {"travail_ref": "invalide"}}, {"mission_id": "externe"}):
            with self.subTest(ecart=ecart), self.assertRaises(mi.MissionError):
                cartes.creer(self.org, {**self.demande, **ecart})
        self.assertEqual(board.objets(self.org, "Atelier")["objets"], [])
        carte = cartes.creer(self.org, {**self.demande, "titre": "É" * 100, "contenu": "À" * 5000})
        self.assertEqual(board.objets(self.org, "Atelier")["objets"][0]["id"], carte["objet_id"])

    def _deposer_en_parallele(self, premiere, seconde):
        depart = Barrier(2, timeout=5)

        def deposer(demande):
            depart.wait()
            try:
                return cartes.creer(self.org, demande)
            except mi.MissionError as erreur:
                return erreur.code

        with ThreadPoolExecutor(max_workers=2) as groupe:
            return list(groupe.map(deposer, [premiere, seconde]))

    def test_rejeu_et_conflits_simultanes(self):
        self.assertEqual(self.executant.tour()["etat"], "fait")
        a, b = self._deposer_en_parallele(self.demande, self.demande)
        self.assertIsInstance(a, dict)
        self.assertEqual(a, b)
        decision = _formulaire(self.tour, "decision")
        resultats = self._deposer_en_parallele(decision, {**decision, "operation_id": "autre"})
        self.assertEqual(resultats.count("conflit"), 1)
        self.assertEqual(sum(isinstance(r, dict) for r in resultats), 1)
        self.assertEqual(len(board.objets(self.org, "Atelier")["objets"]), 2)
        self.assertEqual(sum(e["type"] == "board_objet" for e in mi.evenements(self.org)), 2)
        board.supprimer(self.org, [a["objet_id"]], par="test")
        self.assertEqual(cartes.creer(self.org, self.demande), a)
        with self.assertRaises(mi.MissionError) as erreur:
            cartes.creer(self.org, {**self.demande, "operation_id": "autre-tache"})
        self.assertEqual(erreur.exception.code, "conflit")
        self.assertEqual(len(board.objets(self.org, "Atelier")["objets"]), 1)

    def test_meme_operation_sur_deux_tours_en_concurrence(self):
        second = _tour(self.org, "tour-2")
        for _ in range(2):
            self.assertEqual(self.executant.tour()["etat"], "fait")
        resultats = self._deposer_en_parallele(self.demande, _formulaire(second))
        self.assertEqual(resultats.count("idempotence"), 1)
        self.assertEqual(len(board.objets(self.org, "Atelier")["objets"]), 1)


class ApiCarteConversationTest(unittest.TestCase):
    setUp = test_studio.StudioTest.setUp
    tearDown = test_studio.StudioTest.tearDown
    connecter = test_studio.StudioTest.connecter
    req = test_studio.StudioTest.req

    def test_seule_une_session_peut_convertir_puis_terminer_la_tache(self):
        route = "/api/v2/conversations/carte"
        demande = _formulaire(_tour(self.org))
        self.assertEqual(_executant(self.org).tour()["etat"], "fait")
        self.assertEqual(self.req("POST", route, demande)[0], 401)
        self.connecter()
        self.assertEqual(self.req("POST", route, {**demande, "espace": "Ailleurs"})[0], 404)
        code, recu, _ = self.req("POST", route, demande)
        self.assertEqual(code, 201)
        self.assertEqual(self.req("POST", route, demande)[1], recu)
        self.assertEqual(self.req("POST", route, {**demande, "contenu": "Réécriture"})[0], 409)
        self.assertEqual(self.req("POST", route, {**demande, "operation_id": "autre"})[0], 409)
        carte = board.objets(self.org, "Atelier")["objets"][0]
        self.assertEqual(carte["id"], recu["objet_id"])
        route_objet = "/api/v2/objets/" + recu["objet_id"]
        fin = {"version": carte["version"], "champs": {"meta": {**carte["meta"], "statut": "terminé"}}}
        self.assertEqual(self.req("POST", route_objet, fin)[0], 200)
        self.assertEqual(self.req("POST", route_objet, fin)[0], 409)
        terminee = board.objets(self.org, "Atelier")["objets"][0]
        self.assertEqual(terminee["meta"]["statut"], "terminé")
        self.assertEqual(terminee["meta"]["tour_id"], demande["tour"])
        verrou = {"champs": {"verrouille": True}, "version": terminee["version"]}
        code, resultat, _ = self.req("POST", route_objet, verrou)
        self.assertEqual(code, 200)
        rouvrir = {"champs": {"meta": carte["meta"]}, "version": resultat["version"]}
        self.assertEqual(self.req("POST", route_objet, rouvrir)[0], 409)
        self.assertEqual(len(mi.missions(self.org)), 1)
