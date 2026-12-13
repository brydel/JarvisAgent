"""Partage explicite de versions documentaires du projet via la session Studio."""
import unittest

import test_studio
from jarvis import missions

ROUTE = "/api/v2/automatisations/atelier"
URL = ROUTE + "?espace=accueil"
FICHE = {"nom": "Compte rendu", "role": "redaction", "competence": "synthetiser",
         "consigne": "Résume la décision de cette réunion.", "mots": "réunion décision",
         "maximum": 60, "requis": "décision, responsable", "interdits": "peut-être"}
PUBLICATION = {"espace": "accueil", "fiche": FICHE}


class ApiAtelierTest(unittest.TestCase):
    setUp = test_studio.StudioTest.setUp
    tearDown = test_studio.StudioTest.tearDown
    req = test_studio.StudioTest.req
    connecter = test_studio.StudioTest.connecter

    def test_controle_session_origine_projet_et_aucune_ecriture_ambigue(self):
        self.assertEqual(self.req("GET", URL)[0], 401)
        self.assertEqual(self.req("POST", ROUTE, PUBLICATION)[0], 401)
        self.connecter()
        self.assertEqual(self.req("POST", ROUTE, PUBLICATION, ecriture=False)[0], 403)
        self.assertEqual(self.req("POST", ROUTE, PUBLICATION, entetes={"Origin": "https://autre.example"})[0], 403)
        for suffixe in ("", "?espace=", "?espace=a&espace=b", "?espace=a&tenant=autre"):
            self.assertEqual(self.req("GET", ROUTE + suffixe)[0], 400)
        self.assertEqual(self.req("POST", URL, PUBLICATION)[0], 400)
        for ajout in ({"tenant_id": "autre"}, {"fiche": {**FICHE, "tools": ["shell"]}},
                      {"texte_essai": "Ne pas enregistrer ce texte."}, {"espace": ""}):
            self.assertEqual(self.req("POST", ROUTE, {**PUBLICATION, **ajout})[0], 400)
        self.assertEqual(self.req("GET", URL)[:2], (200, {"versions": []}))

    def test_partage_explicitement_versionne_sans_lancer_une_mission(self):
        self.connecter()
        code, v1, _ = self.req("POST", ROUTE, PUBLICATION)
        self.assertEqual(code, 201)
        self.assertEqual(v1, {**FICHE, "id": v1["id"], "version": 1, "cree": v1["cree"]})
        self.assertRegex(v1["id"], r"^CP-[a-f0-9]{12}$")
        suite = {**PUBLICATION, "origine": {"id": v1["id"], "version": 1}, "fiche": {**FICHE, "maximum": 45}}
        code, v2, _ = self.req("POST", ROUTE, suite)
        self.assertEqual(code, 201)
        self.assertEqual(v2, {**v1, "cree": v2["cree"], "version": 2, "maximum": 45})
        self.assertEqual(self.req("POST", ROUTE, suite)[0], 409)
        self.assertEqual(self.req("GET", URL)[:2], (200, {"versions": [v2, v1]}))
        self.assertEqual(self.req("GET", ROUTE + "?espace=autre")[:2], (200, {"versions": []}))
        self.assertEqual(missions.missions(self.org), [])
