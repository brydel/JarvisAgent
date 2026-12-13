"""Interventions du Studio sur SQLite isolé, avec le vrai serveur local et sans exécutant externe."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import unittest
from unittest.mock import patch

import test_jarvis  # noqa: F401 — environnement isolé avant l'import de jarvis
import test_missions
import test_studio
from jarvis import adaptateurs, board, board_relectures as rl, config, coureur, missions as mi


class InterventionsTest(unittest.TestCase):
    def setUp(self):
        test_studio.StudioTest.setUp(self)
        # Le test de relecture peut laisser une analyse en file. Isoler les suites suivantes du même processus.
        self.addCleanup(test_missions._reinitialiser)

    tearDown = test_studio.StudioTest.tearDown
    connecter = test_studio.StudioTest.connecter
    req = test_studio.StudioTest.req

    def mission(self, org, *niveaux):
        specs = [{"type": "analyse_document", "niveau": n, "capacites": ["analyse"],
                  "travail": {"document": "Étudier le compte rendu."}} for n in niveaux]
        mid = mi.creer_mission(org, "À valider", specs, demandeur="chef")["mission_id"]
        oid = mi.board_ajouter(org, "Projet A", "mission", "À valider", auteur="test", mission_id=mid)["objet_id"]
        return mid, oid

    def en_parallele(self, *requetes):
        depart = Barrier(len(requetes), timeout=5)

        def envoyer(requete):
            depart.wait()
            return self.req("POST", *requete)[0]

        with ThreadPoolExecutor(max_workers=len(requetes)) as groupe:
            return list(groupe.map(envoyer, requetes))

    def test_annulation_limitee_au_board_exact_et_aux_cartes_mission_actives(self):
        mid, oid = self.mission(self.org, "L3", "L4", "L1")
        route = f"/api/missions/{mid}/annuler"
        projet = {"espace": "Projet A"}
        self.assertEqual(self.req("POST", route, projet)[0], 401)
        self.connecter()
        autre = mi.creer_organisation("Autre")
        etranger, _ = self.mission(autre, "L3")
        self.assertEqual(self.req("POST", f"/api/missions/{etranger}/annuler", projet)[0], 404)
        self.assertEqual(mi.mission(autre, etranger)["statut"], "OPEN")
        for nom in (None, "", 42, "Projet A ", "Projet A\n", "x" * 81):
            self.assertEqual(self.req("POST", route, {"espace": nom})[0], 400)
        mi.board_ajouter(self.org, "Projet B", "note", "Référence", auteur="test", mission_id=mid)
        self.assertEqual(self.req("POST", route, {"espace": "Projet B"})[0], 404)
        board.supprimer(self.org, [oid], par="test")
        self.assertEqual(self.req("POST", route, projet)[0], 404)
        self.assertEqual(len(mi.approbations_en_attente(self.org)), 2)
        board.supprimer(self.org, [oid], par="test", restaurer=True)
        self.assertEqual(self.req("POST", route, projet)[:2], (200, {"annulees": 3}))
        self.assertEqual(self.req("POST", route, projet)[:2], (200, {"annulees": 0}))
        m = mi.inspecter(self.org, mid)
        self.assertEqual(m["statut"], mi.CANCELLED)
        self.assertEqual({t["statut"] for t in m["taches"]}, {mi.CANCELLED})
        self.assertEqual([a["statut"] for a in m["approbations"]], ["caduque", "caduque"])
        self.assertEqual(sum(e["type"] == "mission_etat" for e in m["chronologie"]), 1)
        for ap in m["approbations"]:
            self.assertEqual(self.req("POST", f"/api/approbations/{ap['id']}", {"accord": True})[0], 409)

    def test_deux_decisions_contradictoires_une_seule_transition(self):
        self.connecter()
        mid, _ = self.mission(self.org, "L3")
        route = "/api/approbations/" + mi.approbations_en_attente(self.org)[0]["id"]
        codes = self.en_parallele((route, {"accord": True}), (route, {"accord": False}))
        self.assertEqual(sorted(codes), [200, 409])
        m = mi.inspecter(self.org, mid)
        self.assertEqual(m["taches"][0]["statut"], mi.QUEUED if codes[0] == 200 else mi.CANCELLED)
        self.assertEqual(m["approbations"][0]["statut"], "accordee" if codes[0] == 200 else "refusee")

    def test_annuler_apres_un_succes_conserve_les_livrables_et_les_etats_terminaux(self):
        self.connecter()
        rid, secret = mi.enroler_executant(self.org, "Test", capacites=["analyse"], fournisseurs=["factice"])
        executant = coureur.Coureur(coureur.TransportLocal(rid, secret), {"factice": adaptateurs.Factice()})
        for nombre, attendu in ((2, mi.CANCELLED), (1, mi.SUCCEEDED)):
            mid, _ = self.mission(self.org, *(["L1"] * nombre))
            self.assertEqual(executant.tour()["etat"], "fait")
            route = f"/api/missions/{mid}/annuler"
            self.assertEqual(self.req("POST", route, {"espace": "Projet A"})[:2], (200, {"annulees": nombre - 1}))
            m = mi.inspecter(self.org, mid)
            self.assertEqual(m["statut"], attendu)
            self.assertEqual(len(m["artefacts"]), 1)
            self.assertEqual(sum(t["statut"] == mi.SUCCEEDED for t in m["taches"]), 1)
            self.assertEqual(sum(e["type"] == "mission_etat" for e in m["chronologie"]), 1)
        # Une expiration préalable reste un échec même si les autres tâches sont ensuite annulées.
        mid = mi.creer_mission(self.org, "Échéance", [{"echeance": 1}, {}])["mission_id"]
        self.assertEqual(mi.recuperer()["expirees"], 1)
        self.assertEqual(mi.annuler_mission(self.org, mid, par="test"), 1)
        self.assertEqual(mi.mission(self.org, mid)["statut"], mi.FAILED)

    def test_annulation_et_accord_simultanes_ne_rouvrent_pas_la_mission(self):
        self.connecter()
        mid, _ = self.mission(self.org, "L3", "L1")
        route = "/api/approbations/" + mi.approbations_en_attente(self.org)[0]["id"]
        accord, annulation = self.en_parallele((route, {"accord": True}),
                                             (f"/api/missions/{mid}/annuler", {"espace": "Projet A"}))
        self.assertEqual(annulation, 200)
        self.assertIn(accord, (200, 409))
        m = mi.inspecter(self.org, mid)
        self.assertEqual(m["statut"], mi.CANCELLED)
        self.assertEqual({t["statut"] for t in m["taches"]}, {mi.CANCELLED})
        self.assertEqual(m["approbations"][0]["statut"], "accordee" if accord == 200 else "caduque")

    def livrable(self, org):
        return mi.board_ajouter(org, "Projet A", "note", "Livrable", auteur="test", analyser=False,
                                meta={"livrable_de": "MI-000000000001"})["objet_id"]

    def test_relecture_version_et_demande_remplacee_sur_la_meme_carte(self):
        self.connecter()
        oid = self.livrable(self.org)
        route = f"/api/v2/objets/{oid}/relecture"
        for valeur in (None, True, "1", 1.1):
            self.assertEqual(self.req("POST", route, {"version": valeur})[0], 400)
        code, r, _ = self.req("POST", route, {"version": 1})
        self.assertEqual(code, 201)
        board.mettre_a_jour(self.org, oid, {"contenu": "Corrigé"}, version=1, par="test")
        for action in ("demander", "annuler", "rendre"):
            self.assertEqual(self.req("POST", route, {"version": 1, "action": action, "verdict": "pret"})[0], 409)
        retrait = {"action": "annuler", "version": 2, "relecture_id": r["id"]}
        self.assertEqual(self.req("POST", route, retrait)[0], 200)
        code, nouvelle, _ = self.req("POST", route, {"version": 2})
        self.assertEqual(code, 201)
        self.assertNotEqual(nouvelle["id"], r["id"])
        verdict = {**retrait, "action": "rendre", "verdict": "pret"}
        self.assertEqual(self.req("POST", route, retrait)[0], 409)
        self.assertEqual(self.req("POST", route, verdict)[0], 409)
        self.assertEqual(self.req("POST", route, {**verdict, "relecture_id": None})[0], 400)
        self.assertEqual([r["id"] for r in rl.file(self.org)], [nouvelle["id"]])
        verdict["relecture_id"] = nouvelle["id"]
        codes = self.en_parallele((route, verdict), (route, {**verdict, "verdict": "corrections"}))
        self.assertEqual(sorted(codes), [200, 409])
        self.assertEqual(rl.file(self.org), [])

    def test_identifiant_de_relecture_ne_permet_pas_de_changer_de_carte_ou_de_tenant(self):
        self.connecter()
        carte = self.livrable(self.org)
        route = f"/api/v2/objets/{carte}/relecture"
        rl.demander(self.org, carte, par="test")
        for org in (self.org, mi.creer_organisation("Autre")):
            autre = self.livrable(org)
            rid = rl.demander(org, autre, par="test")["id"]
            corps = {"action": "rendre", "verdict": "pret", "relecture_id": rid}
            self.assertEqual(self.req("POST", route, corps)[0], 409)
            if org != self.org:
                self.assertEqual(self.req("POST", f"/api/v2/objets/{autre}/relecture", corps)[0], 404)
            self.assertIn(rid, [r["id"] for r in rl.file(org)])
        self.assertEqual(len(rl.file(self.org)), 2)

    def test_commandement_authentifie_limite_aux_trois_indicateurs_du_tenant(self):
        route = "/api/v2/commandement"
        self.assertEqual(self.req("GET", route)[0], 401)
        self.connecter()
        autre = mi.creer_organisation("Autre")
        for org, capacite, etat in ((self.org, "analyse", "actif"), (self.org, "analyse", "revoque"),
                                    (self.org, "analyse", "inactif"), (self.org, "lecture", "actif"),
                                    (autre, "analyse", "actif")):
            eid, secret = mi.enroler_executant(org, "Privé", capacites=[capacite], fournisseurs=["factice"])
            if etat != "inactif":
                mi.reclamer(eid, secret)
            if etat == "revoque":
                mi.revoquer_executant(org, eid, par="test")
        mi.arret_urgence(self.org, True, par="test")
        for plafond, attendu in ((-1, 0), (2, 2), (8, 4), ("invalide", 0), (True, 0)):
            with patch.object(config, "settings", return_value={"general": {"max_agents": plafond}}):
                self.assertEqual(self.req("GET", route)[:2], (200, {"max_agents": attendu, "arret_urgence": True,
                                                                   "executants_actifs": 1}))
