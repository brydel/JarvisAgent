"""Registre des compétences. Les réponses des exécutants sont construites localement, sans appel à une IA."""

import json
import time
from unittest import mock

import test_board_intelligence
from test_automatisations import TEXTE, commande, enregistrer, preparer
from test_automatisations_memoire import choix
from test_automatisations_orchestre import accord
from test_missions import _sql

from jarvis import automatisations as auto, mesures_competences as registre, missions as mi, protocole_executant as proto

RAPPORT = "## Résumé\nUn document confidentiel.\n## Points clés\n- Un chiffre privé."


def mesure(competence="recouper", role="recherche", *, acceptes=0, echecs=0, reprises=0, simulations=0):
    return {"competence": competence, "role": role, "acceptes": acceptes, "echecs": echecs,
            "reprises": reprises, "simulations": simulations}


class MesuresTest(test_board_intelligence.Base):
    def setUp(self):
        super().setUp()
        self.source = self.objet("note", TEXTE)
        mi.declarer_connexion(self.org, "claude", "abonnement")
        self.poste = mi.enroler_executant(self.org, "test", capacites=["analyse"], fournisseurs=["claude"])

    def plan(self, memoire=None, *, budget=1, suite=False, version=0):
        memoire = memoire or {"recherche": choix()}
        dependances = {role: [] for role in memoire}
        if suite:
            dependances["redaction"] = ["recherche"]
        config = {"dependances": dependances, "parallele": 2, "budget": budget, "autonomie": "vague",
                  "memoire": memoire}
        action = enregistrer(self.source, version=version, roles=list(dependances), orchestre=config)
        plan, = auto.ecrire(self.org, action)["automatisations"]
        return plan

    def lancer(self, plan, operation="preparer-1"):
        attente = auto.ecrire(self.org, preparer(plan, operation))["executions"][0]
        return auto.ecrire(self.org, accord(attente))["executions"][0]

    def rendre(self, issue="reussi", contenu=RAPPORT, *, factice=False):
        env = mi.reclamer(*self.poste)
        resultat = proto.resultat(env, issue, contenu=contenu if issue == "reussi" else "", factice=factice)
        mi.rendre_resultat(*self.poste, resultat)
        return resultat

    def verifier(self, *mesures, incomplet=False, limite=100):
        self.assertEqual(registre.lire(self.org, "accueil"),
                         {"mesures": list(mesures), "incomplet": incomplet, "limite": limite})

    def test_vagues_roles_et_instantane_une_issue_par_tache_apres_reprise(self):
        self.lancer(self.plan({"recherche": choix(), "redaction": choix()}, budget=3, suite=True))
        self.rendre(contenu="Trop court")
        self.verifier()
        mi.recuperer(now=time.time() + 11)
        resultat = self.rendre()
        self.assertTrue(mi.rendre_resultat(*self.poste, resultat)["doublon"])
        self.verifier(mesure(acceptes=1, reprises=1))
        attente, = auto.lire(self.org, "accueil")["executions"]
        auto.ecrire(self.org, accord(attente))
        self.rendre(contenu="Refusé")
        self.plan({"recherche": choix(competence="comparer")}, version=1)
        curseur = mi.curseur(self.org)
        for _ in range(2):
            self.verifier(mesure(acceptes=1, reprises=1), mesure(role="redaction", echecs=1))
        self.assertEqual(mi.curseur(self.org), curseur)

    def test_vagues_paralleles_agregees_en_quatre_lectures_au_plus(self):
        plan = self.plan({"recherche": choix(competence="chiffrer"), "redaction": choix()}, budget=2)
        for i in range(3):
            self.lancer(plan, f"preparer-{i}")
            self.rendre()
            self.rendre()
        connexion = mock.Mock(wraps=mi._connecter(self.org))
        with mock.patch.object(mi, "_connecter", return_value=connexion):
            self.verifier(mesure("chiffrer", acceptes=3), mesure(role="redaction", acceptes=3))
        self.assertLessEqual(connexion.execute.call_count, 4)
        self.assertTrue(all(appel.args[0].startswith("SELECT") for appel in connexion.execute.call_args_list))
        connexion.close.assert_called_once()

    def test_simulations_isolees_meme_en_echec_sans_artefact(self):
        plan = self.plan()
        self.lancer(plan)
        self.assertEqual(self.cr.tour()["etat"], "fait")
        self.lancer(plan, "preparer-2")
        self.rendre(factice=True)
        self.lancer(plan, "preparer-3")
        self.rendre("echec", factice=True)
        self.verifier(mesure(simulations=3))
        self.lancer(plan, "preparer-4")
        self.rendre("echec")
        self.verifier(mesure(simulations=3, echecs=1))

    def test_seule_la_derniere_tentative_decide_et_seuls_les_essais_reels_comptent(self):
        plan = self.plan(budget=2)
        self.lancer(plan)
        self.rendre("echec", factice=True)
        mi.recuperer(now=time.time() + 11)
        self.rendre()
        self.verifier(mesure(acceptes=1))
        self.lancer(plan, "preparer-2")
        self.rendre("echec")
        mi.recuperer(now=time.time() + 11)
        self.rendre(factice=True)
        self.verifier(mesure(acceptes=1, simulations=1))

    def test_indisponibilite_sans_reprise_et_rapport_final_exige(self):
        self.lancer(self.plan())
        self.rendre("fournisseur_indisponible")
        with mock.patch.object(time, "time", return_value=time.time() + mi.INDISPONIBILITE_S + 1):
            mi.recuperer()
            resultat = self.rendre()
        self.verifier(mesure(acceptes=1))
        _sql(self.org, "UPDATE artefacts SET revue='refusee' WHERE tentative_id=?", (resultat["tentative_id"],))
        self.verifier()

    def test_isolement_et_association_stricte_de_la_mission_a_la_vague(self):
        execution = self.lancer(self.plan())
        mid, = execution["missions"]
        self.rendre()
        self.verifier(mesure(acceptes=1))
        autre = mi.creer_organisation("Autre")
        for tenant, espace in ((autre, "accueil"), (self.org, "Autre"), (self.org, "accueil ")):
            self.assertEqual(registre.lire(tenant, espace), {"mesures": [], "limite": 100, "incomplet": False})
        for espace in ("", "\n", True):
            with self.assertRaises(mi.MissionError):
                registre.lire(self.org, espace)
        for meta in ({"execution_id": execution["id"], "etape": False},
                     {"execution_id": execution["id"], "etape": 1}, {"execution_id": "autre", "etape": 0}):
            _sql(self.org, "UPDATE board_objets SET meta=? WHERE mission_id=?", (json.dumps(meta), mid))
            self.verifier()
        meta = {"execution_id": execution["id"], "etape": 0}
        _sql(self.org, "UPDATE board_objets SET meta=?, espace='Autre' WHERE mission_id=?", (json.dumps(meta), mid))
        self.verifier()
        _sql(self.org, "UPDATE board_objets SET espace='accueil' WHERE mission_id=?", (mid,))
        copie = self.objet("mission", "", meta=meta)
        _sql(self.org, "UPDATE board_objets SET mission_id=? WHERE id=?", (mid, copie))
        self.verifier(mesure(acceptes=1))

    def test_role_hors_vague_et_tache_secondaire_ignores(self):
        self.lancer(self.plan({"recherche": choix(), "redaction": choix()}, suite=True, budget=2))
        resultat = self.rendre()
        self.verifier(mesure(acceptes=1))
        travail = {"role_documentaire": "redaction", "document": "Autre vague"}
        _sql(self.org, "UPDATE taches SET travail=? WHERE id=?", (json.dumps(travail), resultat["tache_id"]))
        self.verifier()
        travail["role_documentaire"] = "recherche"
        _sql(self.org, "UPDATE taches SET travail=?, parent_id=id WHERE id=?",
             (json.dumps(travail), resultat["tache_id"]))
        self.verifier()

    def test_fenetre_bornee_hors_annulations_et_validations_sans_mission(self):
        plan = self.plan()
        self.lancer(plan)
        self.rendre()
        annulee = self.lancer(plan, "preparer-2")
        mi.annuler_mission(self.org, annulee["missions"][0], par="test")
        attente = auto.ecrire(self.org, preparer(plan, "preparer-3"))["executions"][0]
        auto.ecrire(self.org, commande("refuser", attente))
        with mock.patch.object(registre, "LIMITE", 1):
            self.verifier(mesure(acceptes=1), limite=1)
            self.lancer(plan, "preparer-4")
            self.rendre("echec")
            self.verifier(mesure(echecs=1), limite=1, incomplet=True)
        self.verifier(mesure(acceptes=1, echecs=1))

    def test_instantane_invalide_ne_divulgue_pas_de_valeur_inconnue(self):
        self.lancer(self.plan())
        self.rendre()
        ligne, = _sql(self.org, "SELECT instantane, missions FROM board_executions")
        instantane = json.loads(ligne["instantane"])
        memoire = instantane["plan"]["orchestre"]["memoire"]
        for competence in ("Prénom privé", True, []):
            memoire["recherche"]["competence"] = competence
            _sql(self.org, "UPDATE board_executions SET instantane=?", (json.dumps(instantane),))
            self.verifier()
        for ids in (json.loads(ligne["missions"]) * 2, [True], [None], ["\x00"], [[]]):
            _sql(self.org, "UPDATE board_executions SET instantane=?, missions=?",
                 (ligne["instantane"], json.dumps(ids)))
            self.verifier()
