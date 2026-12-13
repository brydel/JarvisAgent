"""Catalogue partagé, isolation des compteurs et critères livrés aux tâches documentaires."""

import unittest
from unittest import mock

import test_board_intelligence
import test_studio
from test_automatisations import enregistrer, preparer
from test_automatisations_orchestre import accord
from test_equipe_documentaire import plafond
from test_memoire_orchestre import demande
from jarvis import adaptateurs, automatisations, memoire_orchestre as memoire, missions, specifications


class RegistreCompetencesTest(test_board_intelligence.Base):
    def setUp(self):
        super().setUp()
        self.source = self.objet("note", "Dossier Roseline.")

    def test_catalogue_documentaire_sans_instruction_ou_permission_libre(self):
        for identifiant, fiche in memoire._CATALOGUE.items():
            with self.subTest(competence=identifiant):
                self.assertRegex(identifiant, "^[a-z]{1,32}$")
                self.assertEqual(set(fiche), {"role", "nom", "indices", "mots", "consigne"})
                self.assertIn(fiche["role"], specifications.ROLES_EQUIPE)
                for valeur in fiche.values():
                    self.assertTrue(valeur.strip() and valeur.isprintable() and len(valeur) <= 240)
                    self.assertNotIn("<<<", valeur)
                    self.assertNotIn(">>>", valeur)
        for competence in ("", "script", "__proto__", "../skill", {"tools": ["shell"]}):
            with self.assertRaises(missions.MissionError):
                memoire.chercher(self.org, demande(self.source, competence=competence))

    def test_specialites_guidant_les_passages_et_le_document_reel(self):
        cas = {"chiffrer": ("recherche", "Budget et montant des dépenses"),
               "prioriser": ("conception", "Ordre des actions par impact et effort"),
               "vulgariser": ("redaction", "Exemple destiné au public débutant"),
               "coherence": ("qualite", "Contradiction entre les dates")}
        notes = {cle: self.objet("note", texte) for cle, (_, texte) in cas.items()}
        choix = {}
        for cle, (role, _) in cas.items():
            res = memoire.chercher(self.org, demande(self.source, role=role, competence=cle))
            passage = res["propositions"][0]
            self.assertEqual(passage["id"], notes[cle])
            self.assertIn("Compétence", passage["raisons"])
            choix[role] = {"competence": cle, "preuves": [{k: passage[k] for k in ("id", "empreinte")}]}
        config = {"parallele": 4, "budget": 4, "autonomie": "vague", "dependances": {r: [] for r in choix},
                  "memoire": choix}
        plan, = automatisations.ecrire(self.org, enregistrer(self.source, roles=list(choix),
                                                            orchestre=config))["automatisations"]
        attente, = automatisations.ecrire(self.org, preparer(plan))["executions"]
        documents = attente["orchestration"]["documents"]
        self.assertEqual(missions.missions(self.org), [])
        with plafond(4):
            automatisations.ecrire(self.org, accord(attente))
        traites = set()
        for _ in cas:
            self.assertEqual(self.cr.tour()["etat"], "fait")
            env = self.capteur.vu
            role = env["travail"]["role_documentaire"]
            traites.add(role)
            document = env["travail"]["document"]
            self.assertEqual(documents[role], document)
            self.assertIn(memoire.entete(choix[role]["competence"]), document)
            self.assertEqual([cle for cle, oid in notes.items() if oid in document], [choix[role]["competence"]])
            self.assertEqual(env["contrats"]["agent"]["tools"], [])
            self.assertIn("cite son identifiant", adaptateurs._consigne_travail(env))
        self.assertEqual(traites, set(choix))


class ApiRegistreTest(unittest.TestCase):
    setUp = test_studio.StudioTest.setUp
    tearDown = test_studio.StudioTest.tearDown
    req = test_studio.StudioTest.req
    connecter = test_studio.StudioTest.connecter

    def test_lecture_authentifiee_du_seul_projet_sans_sonder_les_extensions_du_poste(self):
        route = "/api/v2/automatisations/registre"
        url = route + "?espace=accueil"
        self.assertEqual(self.req("GET", url)[0], 401)
        self.connecter()
        for suffixe in ("", "?espace=", "?espace=accueil&espace=secret", "?espace=accueil&tenant=autre"):
            self.assertEqual(self.req("GET", route + suffixe)[0], 400)
        with mock.patch("jarvis.skills.auditer", side_effect=AssertionError("Audit de poste interdit")):
            code, registre, _ = self.req("GET", url)
        self.assertEqual(code, 200)
        self.assertEqual(registre, {"competences": list(memoire.COMPETENCES), "mesures": [],
                                   "limite": 100, "incomplet": False})
        self.assertEqual(missions.missions(self.org), [])
