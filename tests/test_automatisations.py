"""Automatisations du Board, avec une base isolée et un exécutant local sans accès à une IA."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import time
import unittest

import test_jarvis  # noqa: F401 — environnement temporaire avant l’import de jarvis
import test_board_intelligence
import test_studio
from jarvis import automatisations as auto, board, missions as mi


ROUTE = "/api/v2/automatisations"
TEXTE = "Le lancement est prévu jeudi à Montréal."


def enregistrer(source, version=0, **changements):
    plan = {"source_id": source, "nom": "Préparer le lancement", "declencheur": "manuel",
            "conditions": [], "mode": "toutes", "roles": ["recherche", "redaction"], "active": True,
            **changements}
    return {"espace": "accueil", "action": "enregistrer", "plan": plan, "version": version}


def commande(action, cible, **options):
    return {"espace": "accueil", "action": action, "id": cible["id"], "version": cible["version"], **options}


def preparer(plan, operation="preparation-1"):
    return commande("preparer", plan, operation_id=operation)


class AutomatisationsTest(test_board_intelligence.Base):
    def setUp(self):
        super().setUp()
        self.source = self.objet("note", TEXTE, priorite="P1")

    def lire(self):
        return auto.lire(self.org, "accueil")

    def plan(self, **changements):
        etat = auto.ecrire(self.org, enregistrer(self.source, **changements))
        return next(p for p in etat["automatisations"] if p["source_id"] == self.source)

    def executer(self, demande):
        return auto.ecrire(self.org, demande)["executions"][0]

    def verifier_refus(self, code, demande, org=None):
        with self.assertRaises(mi.MissionError) as erreur:
            auto.ecrire(org or self.org, demande)
        self.assertEqual(erreur.exception.code, code)

    def test_trois_roles_trois_validations_et_transmission_du_livrable_accepte(self):
        roles = ["recherche", "redaction", "qualite"]
        debut = mi.curseur(self.org)
        plan = self.plan(roles=roles, conditions=["texte", "p1"])
        attente = self.executer(preparer(plan))
        self.assertEqual(attente["plan"], enregistrer(self.source, roles=roles, conditions=["texte", "p1"])["plan"])
        self.assertEqual(attente["automatisation_id"], plan["id"])
        self.assertIn(TEXTE, attente["document"])
        missions = []
        for indice, role in enumerate(roles):
            with self.subTest(role=role):
                self.assertEqual((attente["statut"], attente["etape"], attente["missions"]),
                                 ("validation", indice, missions))
                self.assertEqual(self.cr.tour()["etat"], "vide", "rien à exécuter sans validation")
                approuver = commande("approuver", attente)
                cours = self.executer(approuver)
                self.assertEqual((cours["id"], cours["statut"], cours["document"]), (attente["id"], "en_cours", ""))
                self.assertGreater(cours["version"], attente["version"])
                self.verifier_refus("conflit", approuver)
                self.assertEqual(len(mi.missions(self.org)), indice + 1)
                mid = cours["missions"][-1]
                missions.append(mid)
                self.assertEqual(cours["missions"], missions)
                self.assertEqual(self.cr.tour()["etat"], "fait")
                env = self.capteur.vu
                self.assertEqual((env["mission_id"], env["niveau"], env["capacites"]), (mid, "L1", ["analyse"]))
                self.assertEqual(env["contrats"]["agent"]["role"], role)
                self.assertEqual(env["contrats"]["agent"]["tools"], [])
                self.assertEqual(env["travail"]["document"], attente["document"])
                mission = mi.mission(self.org, mid)
                self.assertEqual(mission["statut"], mi.SUCCEEDED)
                (livrable,) = mission["artefacts"]
                self.assertEqual(livrable["revue"], "acceptee")
                (attente,) = self.lire()["executions"]
                self.assertGreater(attente["version"], cours["version"])
                if indice < len(roles) - 1:
                    self.assertIn(livrable["contenu"], attente["document"])
        self.assertEqual((attente["statut"], attente["etape"], attente["missions"], attente["document"]),
                         ("terminee", 2, missions, ""))
        self.assertEqual(self.cr.tour()["etat"], "vide")
        self.assertEqual(len(set(missions)), 3)
        journal = [e for e in mi.evenements(self.org, debut, espace="accueil") if e["type"].startswith("automatisation_")]
        self.assertEqual([e["donnees"]["statut"] for e in journal],
                         ["enregistree", "validation", "en_cours", "validation", "en_cours",
                          "validation", "en_cours", "terminee"])
        self.assertEqual({e["donnees"]["execution_id"] for e in journal[1:]}, {attente["id"]})
        self.assertNotIn(TEXTE, str(journal))
        self.assertNotIn("FACTICE", str(journal))
        self.assertFalse(any(e["type"].startswith("automatisation_") for e in mi.evenements(self.org, debut, espace="Autre")))

    def test_refuser_la_deuxieme_etape_clot_le_parcours_sans_autre_mission(self):
        plan = self.plan()
        attente = self.executer(preparer(plan))
        cours = self.executer(commande("approuver", attente))
        self.cr.tour()
        (suivante,) = self.lire()["executions"]
        self.assertEqual((suivante["statut"], suivante["etape"]), ("validation", 1))
        self.verifier_refus("conflit", commande("approuver", attente))
        fin = self.executer(commande("refuser", suivante))
        self.assertEqual((fin["statut"], fin["missions"], fin["document"]), ("refusee", cours["missions"], ""))
        self.verifier_refus("conflit", commande("approuver", fin))
        self.assertEqual(self.cr.tour()["etat"], "vide")
        self.assertEqual(len(mi.missions(self.org)), 1)
        self.assertNotEqual(self.executer(preparer(plan, "nouvel-essai"))["id"], fin["id"])

    def test_une_seule_execution_active_et_rejeu_avant_pendant_et_apres(self):
        plan = self.plan(roles=["conception"])
        demande = preparer(plan)
        attente = self.executer(demande)

        def verifier_rejeu(etat):
            self.assertEqual(self.executer(demande), etat)
            self.verifier_refus("conflit", preparer(plan, "autre-envoi"))
            self.verifier_refus("conflit", enregistrer(self.source, plan["version"], active=False))

        verifier_rejeu(attente)
        verifier_rejeu(self.executer(commande("approuver", attente)))
        self.assertEqual(self.cr.tour()["etat"], "fait")
        (fin,) = self.lire()["executions"]
        self.assertEqual(fin["statut"], "terminee")
        self.assertEqual(self.executer(demande), fin)
        self.assertEqual(len(self.lire()["executions"]), 1)
        self.assertEqual(len(mi.missions(self.org)), 1)

    def test_le_texte_change_invalide_la_validation_mais_pas_un_deplacement(self):
        plan = self.plan()
        attente = self.executer(preparer(plan))
        board.ecrire_texte(self.org, "accueil", self.source, contenu="Report au vendredi.", version=1, par="test")
        (invalidee,) = self.lire()["executions"]
        self.assertEqual(invalidee["document"], "")
        self.assertTrue(invalidee["motif"])
        self.verifier_refus("conflit", commande("approuver", attente))
        self.assertEqual(mi.missions(self.org), [])
        self.executer(commande("refuser", attente))
        nouvelle = self.executer(preparer(plan, "revision-2"))
        self.assertIn("Report au vendredi.", nouvelle["document"])
        self.assertNotIn(TEXTE, nouvelle["document"])
        board.mettre_a_jour(self.org, self.source, {"x": 100}, par="test")
        self.assertEqual(self.executer(commande("approuver", nouvelle))["statut"], "en_cours")

    def test_priorite_prepare_au_changement_sans_lancement_ni_doublon(self):
        self.plan(declencheur="priorite", conditions=["p2", "texte"])
        for champs in ({"priorite": "P1"}, {"x": 90}):
            board.mettre_a_jour(self.org, self.source, champs, par="test")
        self.assertEqual(self.lire()["executions"], [])
        board.mettre_a_jour(self.org, self.source, {"priorite": "P3"}, par="test")
        (ignoree,) = self.lire()["executions"]
        self.assertEqual((ignoree["statut"], ignoree["document"], ignoree["missions"]), ("ignoree", "", []))
        self.assertTrue(ignoree["motif"])
        board.mettre_a_jour(self.org, self.source, {"priorite": "P2"}, par="test")
        attente, ancienne = self.lire()["executions"]
        self.assertEqual(ancienne, ignoree)
        self.assertEqual((attente["statut"], attente["missions"]), ("validation", []))
        self.assertIn(TEXTE, attente["document"])
        board.mettre_a_jour(self.org, self.source, {"priorite": "P1"}, par="test")
        self.assertEqual(self.carte(self.source)["priorite"], "P1")
        self.assertEqual([e["id"] for e in self.lire()["executions"] if e["statut"] == "validation"], [attente["id"]])
        self.verifier_refus("conflit", commande("approuver", attente))
        self.assertEqual(mi.missions(self.org), [])

    def test_tache_seul_un_passage_effectif_a_termine_prepare(self):
        tache = self.objet("tache", "", meta={"titre": "Relire", "statut": "à faire"})
        auto.ecrire(self.org, enregistrer(tache, declencheur="termine", conditions=["termine"]))

        def modifier(statut, verdict=""):
            meta = {"titre": "Relire", "statut": statut, "verdict": verdict}
            board.mettre_a_jour(self.org, tache, {"meta": meta}, par="test")

        modifier("terminé", "corrections")
        self.assertEqual(self.lire()["executions"], [])
        modifier("terminé", "pret")
        (attente,) = self.lire()["executions"]
        self.assertEqual(attente["statut"], "validation")
        self.executer(commande("refuser", attente))
        modifier("terminé", "pret")
        modifier("à faire")
        self.assertEqual(len(self.lire()["executions"]), 1)
        modifier("terminé")
        self.assertEqual([e["statut"] for e in self.lire()["executions"]], ["validation", "refusee"])
        self.assertEqual(mi.missions(self.org), [])

    def test_fin_de_mission_prepare_sans_enchainer_automatiquement(self):
        source, mid = self.mission("Réunir les éléments de lancement")
        auto.ecrire(self.org, enregistrer(source, declencheur="termine", conditions=["termine"]))
        self.assertEqual(self.lire()["executions"], [])
        self.assertEqual(self.cr.tour()["etat"], "fait")
        self.assertEqual(self.statut(mid), mi.SUCCEEDED)
        (attente,) = self.lire()["executions"]
        self.assertEqual((attente["statut"], attente["missions"]), ("validation", []))
        self.assertIn("Réunir les éléments de lancement", attente["document"])
        self.assertNotIn("FACTICE", attente["document"])
        self.assertEqual(self.cr.tour()["etat"], "vide")
        self.assertEqual([m["id"] for m in mi.missions(self.org)], [mid])

    def test_echec_de_la_mission_ne_transmet_pas_de_livrable(self):
        attente = self.executer(preparer(self.plan()))
        cours = self.executer(commande("approuver", attente))
        self.capteur.issue = "echec"
        self.capteur.erreur = "Échec de l’analyse de test"
        mid = cours["missions"][0]
        for _ in range(mi.mission(self.org, mid)["taches"][0]["essais_max"]):
            self.cr.tour()
            mi.recuperer(now=time.time() + 600)
        self.assertEqual(self.statut(mid), mi.FAILED)
        (fin,) = self.lire()["executions"]
        self.assertEqual((fin["statut"], fin["document"], fin["missions"]), ("echec", "", [mid]))
        self.assertTrue(fin["motif"])
        self.assertEqual(self.cr.tour()["etat"], "vide")

    def test_champs_stricts_et_sources_compatibles(self):
        for champ, valeurs in (("nom", [" ", "a\nb", "a" * 161]), ("active", [0, "oui"]),
                               ("declencheur", ["termine", "aucun"]), ("mode", ["autre"]),
                               ("conditions", [["termine"], ["texte", "texte"], ["p1", "p3"], ["inconnue"]]),
                               ("roles", [[], ["recherche", "recherche"], ["inconnu"], "qualite"])):
            for valeur in valeurs:
                with self.subTest(champ=champ, valeur=valeur):
                    self.verifier_refus("board", enregistrer(self.source, **{champ: valeur}))
        self.verifier_refus("board", enregistrer(self.objet("dossier", "")))
        self.verifier_refus("board", enregistrer(self.source, version=False))
        self.verifier_refus("board", enregistrer(self.source, outil="autre"))
        self.assertEqual(self.lire(), {"automatisations": [], "executions": []})
        plan = self.plan()
        for cle in ("", "x" * 129, None):
            self.verifier_refus("board", preparer(plan, cle))
        self.assertEqual(self.lire()["executions"], [])

    def test_conditions_une_ou_toutes_et_texte_blanc(self):
        board.ecrire_texte(self.org, "accueil", self.source, version=1, contenu="   ", par="test")
        plan = self.plan(conditions=["p1", "texte"])
        ignoree = self.executer(preparer(plan))
        self.assertEqual(ignoree["statut"], "ignoree")
        self.verifier_refus("conflit", commande("approuver", ignoree))
        autre = self.plan(version=plan["version"], mode="une", conditions=["p1", "p3", "texte"])
        self.assertEqual((autre["id"], autre["version"]), (plan["id"], plan["version"] + 1))
        self.verifier_refus("conflit", preparer(autre))  # clé déjà utilisée avec une ancienne version
        self.verifier_refus("conflit", preparer(plan, "version-perimee"))
        self.assertEqual(self.executer(preparer(autre, "nouvelle-version"))["statut"], "validation")
        self.assertEqual(mi.missions(self.org), [])

    def test_la_suspension_empeche_les_deux_modes_de_preparation(self):
        plan = self.plan(declencheur="priorite")
        self.verifier_refus("conflit", enregistrer(self.source))
        suspendu = self.plan(version=plan["version"], declencheur="priorite", active=False)
        board.mettre_a_jour(self.org, self.source, {"priorite": "P3"}, par="test")
        self.verifier_refus("conflit", preparer(suspendu))
        self.assertEqual(self.lire()["executions"], [])
        relance = self.plan(version=suspendu["version"], declencheur="priorite")
        self.assertEqual(self.executer(preparer(relance))["statut"], "validation")

    def test_suppression_de_source_annule_la_validation_et_restauration_sans_reactivation(self):
        plan = self.plan(declencheur="priorite")
        attente = self.executer(preparer(plan))
        board.supprimer(self.org, [self.source], par="test")
        etat = self.lire()
        self.assertEqual(etat["automatisations"], [])
        (fin,) = etat["executions"]
        self.assertEqual((fin["id"], fin["statut"], fin["document"]), (attente["id"], "annulee", ""))
        board.supprimer(self.org, [self.source], par="test", restaurer=True)
        (suspendu,) = self.lire()["automatisations"]
        self.assertFalse(suspendu["active"])
        self.assertGreater(suspendu["version"], plan["version"])
        board.mettre_a_jour(self.org, self.source, {"priorite": "P2"}, par="test")
        self.verifier_refus("conflit", commande("approuver", attente))
        self.assertEqual(self.lire()["executions"], [fin])
        self.assertFalse(self.lire()["automatisations"][0]["active"])
        self.assertEqual(mi.missions(self.org), [])

    def test_supprimer_la_source_pendant_une_mission_empeche_la_reprise_a_sa_fin(self):
        attente = self.executer(preparer(self.plan()))
        cours = self.executer(commande("approuver", attente))
        board.supprimer(self.org, [self.source], par="test")
        board.supprimer(self.org, [self.source], par="test", restaurer=True)
        self.assertEqual(self.cr.tour()["etat"], "fait")
        self.assertEqual(self.statut(cours["missions"][0]), mi.SUCCEEDED)
        (fin,) = self.lire()["executions"]
        self.assertEqual((fin["statut"], fin["missions"], fin["document"]), ("annulee", cours["missions"], ""))
        self.assertEqual(self.cr.tour()["etat"], "vide")

    def test_verrouillage_et_arret_d_urgence_verifies_a_la_decision(self):
        plan = self.plan()
        board.mettre_a_jour(self.org, self.source, {"verrouille": True}, par="test")
        self.verifier_refus("verrouille", enregistrer(self.source, plan["version"]))
        self.verifier_refus("verrouille", preparer(plan))
        board.mettre_a_jour(self.org, self.source, {"verrouille": False}, par="test")
        attente = self.executer(preparer(plan))
        valider = commande("approuver", attente)
        board.mettre_a_jour(self.org, self.source, {"verrouille": True}, par="test")
        self.verifier_refus("verrouille", valider)
        board.mettre_a_jour(self.org, self.source, {"verrouille": False}, par="test")
        mi.arret_urgence(self.org, True, par="test")
        self.verifier_refus("bloquee", valider)
        self.assertEqual(mi.missions(self.org), [])
        mi.arret_urgence(self.org, False, par="test")
        self.assertEqual(self.executer(valider)["statut"], "en_cours")

    def test_une_dependance_ajoutee_apres_preparation_bloque_le_lancement(self):
        attente = self.executer(preparer(self.plan()))
        prerequis, mid = self.mission("Valider le budget")
        self.lier(self.source, prerequis, "depend")
        self.verifier_refus("bloquee", commande("approuver", attente))
        self.assertEqual([m["id"] for m in mi.missions(self.org)], [mid])
        self.assertEqual(self.cr.tour()["etat"], "fait")
        self.assertEqual(self.executer(commande("approuver", attente))["statut"], "en_cours")

    def test_le_plan_le_document_et_les_decisions_restent_dans_le_projet(self):
        plan = self.plan()
        attente = self.executer(preparer(plan))
        autre = mi.creer_organisation("Voisine")
        for org, espace in ((autre, "accueil"), (self.org, "Autre")):
            with self.subTest(org=org, espace=espace):
                self.assertEqual(auto.lire(org, espace), {"automatisations": [], "executions": []})
                for d in (enregistrer(self.source), preparer(plan), commande("approuver", attente),
                          commande("refuser", attente)):
                    self.verifier_refus("inconnue", {**d, "espace": espace}, org)
        self.assertEqual(self.lire()["executions"], [attente])
        self.assertEqual(mi.missions(self.org), [])
        self.assertEqual(mi.missions(autre), [])

    def test_impossible_de_rattacher_la_mission_d_une_etape_a_un_autre_projet(self):
        attente = self.executer(preparer(self.plan()))
        cours = self.executer(commande("approuver", attente))
        (mid,) = cours["missions"]
        self.assertEqual(self.cr.tour()["etat"], "fait")
        self.assertEqual(self.statut(mid), mi.SUCCEEDED)
        with self.assertRaises(mi.MissionError) as erreur:
            mi.board_ajouter(self.org, "Autre", "mission", "", mission_id=mid, auteur="studio")
        self.assertEqual(erreur.exception.code, "inconnue")
        self.assertEqual(board.objets(self.org, "Autre")["objets"], [])
        cartes = board.objets(self.org, "accueil")["objets"]
        self.assertEqual([o["mission_id"] for o in cartes if o["type"] == "mission"], [mid])

    def test_une_suspension_libere_une_place_parmi_les_64_plans_actifs_du_projet(self):
        premier = self.plan()
        for _ in range(63):
            auto.ecrire(self.org, enregistrer(self.objet()))
        candidat = enregistrer(self.objet())
        self.verifier_refus("board", candidat)
        autre = mi.board_ajouter(self.org, "Autre", "note", "Plan distinct", auteur="test", analyser=False)
        auto.ecrire(self.org, {**enregistrer(autre["objet_id"]), "espace": "Autre"})
        suspendu = self.plan(version=premier["version"], active=False)
        etat = auto.ecrire(self.org, candidat)
        self.assertEqual(len(etat["automatisations"]), 65)
        self.assertEqual(sum(p["active"] for p in etat["automatisations"]), 64)
        self.verifier_refus("board", enregistrer(self.source, suspendu["version"]))

    def test_historique_borne_sans_perdre_la_validation_ancienne(self):
        attente = self.executer(preparer(self.plan()))
        autre = self.objet("note", "Autre sujet", priorite="P2")
        etat = auto.ecrire(self.org, enregistrer(autre, conditions=["p3"]))
        plan = next(p for p in etat["automatisations"] if p["source_id"] == autre)
        closes = []
        for numero in range(22):
            ignoree = self.executer(preparer(plan, f"essai-{numero}"))
            self.assertEqual(ignoree["statut"], "ignoree")
            closes.append(ignoree["id"])
        page = self.lire()["executions"]
        self.assertEqual(len(page), 21)
        self.assertEqual([e["id"] for e in page if e["statut"] == "ignoree"], closes[::-1][:20])
        self.assertEqual(page[-1], attente)

    def simultanement(self, premiere, seconde):
        depart = Barrier(2, timeout=5)

        def lancer(demande):
            depart.wait()
            try:
                auto.ecrire(self.org, demande)
                return "ok"
            except mi.MissionError as erreur:
                return erreur.code

        with ThreadPoolExecutor(max_workers=2) as groupe:
            return list(groupe.map(lancer, (premiere, seconde)))

    def test_concurrence_de_deux_preparations_puis_de_deux_approbations(self):
        plan = self.plan()
        self.assertCountEqual(self.simultanement(preparer(plan, "a"), preparer(plan, "b")), ["ok", "conflit"])
        (attente,) = self.lire()["executions"]
        valider = commande("approuver", attente)
        self.assertCountEqual(self.simultanement(valider, valider), ["ok", "conflit"])
        (mission,) = mi.missions(self.org)
        (cours,) = self.lire()["executions"]
        self.assertEqual((cours["statut"], cours["missions"]), ("en_cours", [mission["id"]]))

    def test_concurrence_du_meme_envoi_puis_approbation_contre_refus(self):
        demande = preparer(self.plan())
        self.assertEqual(self.simultanement(demande, demande), ["ok", "ok"])
        (attente,) = self.lire()["executions"]
        resultats = self.simultanement(commande("approuver", attente), commande("refuser", attente))
        self.assertCountEqual(resultats, ["ok", "conflit"])
        (etat,) = self.lire()["executions"]
        approuve = resultats[0] == "ok"
        self.assertEqual(etat["statut"], "en_cours" if approuve else "refusee")
        self.assertEqual(len(mi.missions(self.org)), int(approuve))


class ApiAutomatisationsTest(unittest.TestCase):
    setUp = test_studio.StudioTest.setUp
    tearDown = test_studio.StudioTest.tearDown
    req = test_studio.StudioTest.req
    connecter = test_studio.StudioTest.connecter

    def test_session_creation_preparation_et_decision_sur_le_serveur_local(self):
        lecture = ROUTE + "?espace=accueil"
        self.assertEqual(self.req("GET", lecture)[0], 401)
        self.assertEqual(self.req("POST", ROUTE, {})[0], 401)
        self.connecter()
        code, carte, _ = self.req("POST", "/api/v2/objets", {"type": "note", "contenu": TEXTE, "analyser": False})
        self.assertEqual(code, 201)
        demande = enregistrer(carte["objet_id"])
        self.assertEqual(self.req("POST", ROUTE, demande, ecriture=False, entetes={"Content-Type": "application/json"})[0], 403)
        self.assertEqual(self.req("POST", ROUTE, {**demande, "version": True})[0], 400)
        code, etat, _ = self.req("POST", ROUTE, demande)
        self.assertEqual(code, 200)
        (plan,) = etat["automatisations"]
        self.assertEqual(self.req("POST", ROUTE, {**preparer(plan), "espace": "Autre"})[0], 404)
        code, etat, _ = self.req("POST", ROUTE, preparer(plan))
        self.assertEqual(code, 200)
        self.assertEqual(self.req("GET", lecture)[:2], (200, etat))
        (attente,) = etat["executions"]
        self.assertIn(TEXTE, attente["document"])
        valider = commande("approuver", attente)
        mi.arret_urgence(self.org, True, par="test")
        self.assertEqual(self.req("POST", ROUTE, valider)[0], 409)
        self.assertEqual(mi.missions(self.org), [])
        mi.arret_urgence(self.org, False, par="test")
        code, etat, _ = self.req("POST", ROUTE, valider)
        self.assertEqual(code, 200)
        self.assertEqual(etat["executions"][0]["statut"], "en_cours")
        self.assertEqual(self.req("POST", ROUTE, valider)[0], 409)
        self.assertEqual(len(mi.missions(self.org)), 1)
