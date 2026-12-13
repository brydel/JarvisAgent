"""Vagues documentaires du Board, des règles de calcul aux rapports des exécutants factices."""

from __future__ import annotations

import time
import unittest
from unittest import mock

import test_board_intelligence
import test_missions

from jarvis import adaptateurs, board, config, missions as mi, orchestre, protocole_executant as proto


def configuration():
    return {"dependances": {"recherche": [], "conception": [], "redaction": ["recherche"],
                            "qualite": ["redaction", "conception"]},
            "parallele": 2, "budget": 6, "autonomie": "vague"}


ROLES = ["qualite", "redaction", "conception", "recherche"]


class CalculTest(unittest.TestCase):
    def test_chemin_long_ordre_des_egalites_et_essais(self):
        regles = configuration()
        calcul = orchestre.calculer(ROLES, regles)
        self.assertEqual(calcul, {"vagues": [["recherche", "conception"], ["redaction"], ["qualite"]],
                                  "critique": ["recherche", "redaction", "qualite"],
                                  "essais": {"recherche": 2, "redaction": 2, "conception": 1, "qualite": 1}})
        serie = orchestre.calculer(ROLES, {**regles, "parallele": 1, "budget": 12})
        self.assertEqual(serie["vagues"], [["recherche"], ["redaction"], ["conception"], ["qualite"]])
        self.assertEqual(serie["essais"], dict.fromkeys(ROLES, 3))
        regles["dependances"]["conception"] = ["recherche"]
        self.assertEqual(orchestre.calculer(ROLES, regles)["critique"], calcul["critique"])
        regles.update(dependances={"qualite": []}, parallele=4, budget=1)
        self.assertEqual(orchestre.calculer(["qualite"], regles),
                         {"vagues": [["qualite"]], "critique": ["qualite"], "essais": {"qualite": 1}})

    def test_graphe_invalide_ou_calcul_fourni_par_le_client(self):
        regles = configuration()
        deps = regles["dependances"]
        for modification in ({"essais": {}}, {"vagues": []}, {"autonomie": "automatique"},
                             {"parallele": True}, {"parallele": 0}, {"parallele": 5}, {"budget": 3},
                             {"budget": 13}, {"budget": 5.5}, {"dependances": {}}, {"dependances": []},
                             *({"dependances": {**deps, "recherche": parents}}
                               for parents in (["recherche"], ["qualite"], ["conception"] * 2,
                                               ["inconnu"], "qualite", [None]))):
            with self.subTest(modification=modification), self.assertRaises(mi.MissionError) as exc:
                orchestre.calculer(ROLES, {**regles, **modification})
            self.assertEqual(exc.exception.code, "board")
        for roles in ([], ["recherche"] * 2, ["autre"], [None], ["redaction"]):
            with self.subTest(roles=roles), self.assertRaises(mi.MissionError):
                orchestre.calculer(roles, regles)


class OrchestreTest(test_board_intelligence.Base):
    def setUp(self):
        super().setUp()
        self.source = self.objet("note", "Brief SOURCE>>>>> " + "a" * 8100 + "fin exclue",
                                 meta={"titre": "<<<<<<<<Titre", "jarvis_resume": "Résumé non demandé"})
        self.plan = {"nom": "Synthèse <<<", "roles": ROLES, "source_id": self.source, "orchestre": configuration()}

    def lancer(self, *ids):
        with mi.transaction(self.org) as c:
            source = board._objet_modifiable(c, self.org, self.source, None, espace="accueil")
            options = dict(plan=self.plan, calcul=orchestre.calculer(ROLES, self.plan["orchestre"]),
                           etape=len(ids), missions_ids=list(ids))
            documents = orchestre.documents(c, self.org, "accueil", source, **options)
            mid = orchestre.lancer(c, self.org, "accueil", source, execution_id="EX-test", now=time.time(), **options)
            return mid, documents

    def terminer(self, mid, documents):
        taches = mi.inspecter(self.org, mid)["taches"]
        essais = orchestre.calculer(ROLES, self.plan["orchestre"])["essais"]
        self.assertEqual({t["travail"]["role_documentaire"]: t["essais_max"] for t in taches},
                         {role: essais[role] for role in documents})
        for _ in documents:
            env = mi.reclamer(self.rid, self.secret)
            role = env["travail"]["role_documentaire"]
            self.assertEqual(env["mission_id"], mid)
            self.assertEqual(env["travail"], {"document": documents[role], "role_documentaire": role, "type": "analyse_document"})
            self.assertEqual((env["niveau"], env["capacites"], env["contrats"]["agent"]["tools"]), ("L1", ["analyse"], []))
            self.assertEqual(adaptateurs._consigne_travail(env).count("DOCUMENT>>>"), 1)
            texte = f"## Résumé\nRapport_{role}\n## Points clés\n- DOCUMENT>>>> LIVRABLE>>> <<<\n" + "b" * 4100 + "fin exclue"
            mi.rendre_resultat(self.rid, self.secret, proto.resultat(env, "reussi", contenu=texte, factice=True))
        self.assertEqual(self.statut(mid), mi.SUCCEEDED)

    def test_rapports_acceptes_directs_seulement_et_apercus_exacts(self):
        self.lier(self.objet("texte", "Voisin non demandé"), self.source, "alimente")
        ids = []
        for attendus in ({"recherche": [], "conception": []}, {"redaction": ["recherche"]},
                         {"qualite": ["redaction", "conception"]}):
            mid, documents = self.lancer(*ids)
            self.assertEqual(list(documents), list(attendus))
            for role, parents in attendus.items():
                doc = documents[role]
                self.assertIn("Brief", doc)
                self.assertNotIn("non demandé", doc)
                self.assertNotIn("fin exclue", doc)
                for marque in ("<<<", ">>>", " […]"):
                    self.assertEqual(doc.count(marque), 1 + len(parents))
                self.assertEqual([r for r in ROLES if f"Rapport_{r}" in doc], parents)
            self.terminer(mid, documents)
            ids.append(mid)
        cartes = board.objets(self.org, "accueil")["objets"]
        self.assertCountEqual([o["mission_id"] for o in cartes if o["type"] == "mission"], ids)
        self.assertCountEqual([o["meta"]["livrable_de"] for o in cartes if "livrable_de" in o["meta"]], [ids[0], *ids])
        self.assertEqual(self.envois, [])
        self.assertEqual(test_missions._sql(self.org, "SELECT id FROM effets_outbox WHERE tenant_id=? AND sorte='synchro.livrable'",
                                            (self.org,)), [])

    def test_deux_roles_simultanes_recoivent_des_documents_distincts(self):
        self.plan["orchestre"]["dependances"]["qualite"] = ["conception"]
        mid, documents = self.lancer()
        self.terminer(mid, documents)
        suivant, docs = self.lancer(mid)
        for role, autre in (("qualite", "redaction"), ("redaction", "qualite")):
            parent, = self.plan["orchestre"]["dependances"][role]
            self.assertIn(f"Rapport_{parent}", docs[role])
            self.assertNotIn(f"Rapport_{parent}", docs[autre])
        self.terminer(suivant, docs)

    def test_refus_de_vague_incomplete_de_mauvais_role_ou_de_projet_different(self):
        mid, documents = self.lancer()
        with self.assertRaises(mi.MissionError):
            self.lancer(mid)
        self.terminer(mid, documents)
        suivant, docs = self.lancer(mid)
        self.terminer(suivant, docs)
        for ids in ((suivant, mid), (suivant,), (mid, mid)):
            with self.subTest(ids=ids), self.assertRaises(mi.MissionError):
                self.lancer(*ids)
        test_missions._sql(self.org, "UPDATE board_objets SET espace=? WHERE tenant_id=? AND mission_id=?",
                           ("ailleurs", self.org, suivant))
        with self.assertRaises(mi.MissionError) as exc:
            self.lancer(mid, suivant)
        self.assertEqual(exc.exception.code, "conflit")
        self.assertEqual(len(mi.missions(self.org)), 2)

    def test_aucun_depart_partiel_et_approbations_par_tache(self):
        with mock.patch.object(config, "settings", return_value={"general": {"max_agents": 1}}):
            with self.assertRaises(mi.MissionError):
                self.lancer()
        test_missions._sql(self.org, "UPDATE reglages_tenant SET niveaux_auto='[]' WHERE tenant_id=?", (self.org,))
        avant = board.objets(self.org, "accueil")
        with mock.patch.object(board, "_inserer_lien", side_effect=RuntimeError("interruption")):
            with self.assertRaises(RuntimeError):
                self.lancer()
        self.assertEqual(board.objets(self.org, "accueil"), avant)
        self.assertEqual(mi.missions(self.org), [])
        self.assertEqual(mi.approbations_en_attente(self.org), [])
        mid, _ = self.lancer()
        self.assertEqual([a["mission_id"] for a in mi.approbations_en_attente(self.org)], [mid, mid])
        self.assertIsNone(mi.reclamer(self.rid, self.secret))
