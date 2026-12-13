"""Vagues du Board, du premier accord humain à la dernière mission locale factice."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import time
import unittest
from unittest import mock

import test_jarvis  # noqa: F401 — état temporaire avant l’import de jarvis
import test_board_intelligence
import test_studio
from test_automatisations import ROUTE, TEXTE, commande, enregistrer, preparer
from jarvis import automatisations as auto, board, missions as mi, outbox, protocole_executant as proto


VAGUES = [["recherche"], ["conception", "redaction"], ["qualite"]]
ESSAIS = {"recherche": 2, "conception": 1, "redaction": 1, "qualite": 1}


def parcours(source, *, autonomie="parcours", **options):
    dependances = {"recherche": [], "conception": ["recherche"], "redaction": ["recherche"],
                   "qualite": ["conception", "redaction"]}
    config = {"dependances": dependances, "parallele": 2, "budget": 5, "autonomie": autonomie}
    return enregistrer(source, roles=list(dependances), orchestre=config, **options)


def accord(attente, continu=False):
    return commande("approuver_vague", attente, continu=continu)


class OrchestreTest(test_board_intelligence.Base):
    def setUp(self):
        super().setUp()
        self.source = self.objet("note", TEXTE, priorite="P2")

    def preparer(self, **options):
        (plan,) = auto.ecrire(self.org, parcours(self.source, **options))["automatisations"]
        return self.execution(preparer(plan))

    def execution(self, demande=None):
        etat = auto.ecrire(self.org, demande) if demande else auto.lire(self.org, "accueil")
        (execution,) = etat["executions"]
        self.assertEqual(execution["document"], "")
        return execution

    def rejet(self, code, demande, org=None):
        with self.assertRaises(mi.MissionError) as erreur:
            auto.ecrire(org or self.org, demande)
        self.assertEqual(erreur.exception.code, code)

    def tour(self):
        self.assertEqual(self.cr.tour()["etat"], "fait")
        return self.capteur.vu

    def suite(self, **options):
        return mi.traiter_outbox(tenant_id=self.org, sortes=("board.orchestre",), **options)

    def en_attente_de_remise(self):
        self.execution(accord(self.preparer(), True))
        # Le résultat est validé en base, mais le répartiteur local ne l’a pas encore pris.
        with mock.patch.object(mi, "_traiter_effets_locaux"):
            self.tour()
        attente = self.execution()
        self.assertEqual((attente["statut"], attente["etape"]), ("validation", 1))
        self.assertTrue(attente["orchestration"]["continu"])
        return attente

    def test_une_validation_par_vague_et_une_seule_mission_pour_les_deux_roles_prets(self):
        attente = self.preparer(autonomie="vague")
        calcul = attente["orchestration"]
        self.assertEqual(calcul["vagues"], VAGUES)
        self.assertEqual(calcul["essais"], ESSAIS)
        self.assertEqual(calcul["critique"], ["recherche", "conception", "qualite"])
        self.assertEqual((calcul["consommes"], calcul["etats"], calcul["continu"]), (0, {}, False))
        self.rejet("board", accord(attente, True))
        termines = {}
        missions = []
        for indice, vague in enumerate(VAGUES):
            self.assertEqual((attente["statut"], attente["etape"]), ("validation", indice))
            documents = attente["orchestration"]["documents"]
            self.assertEqual(set(documents), set(vague))
            self.assertEqual(self.cr.tour()["etat"], "vide")
            cours = self.execution(accord(attente))
            self.assertEqual((cours["statut"], cours["orchestration"]["documents"]), ("en_cours", {}))
            self.assertFalse(cours["orchestration"]["continu"])
            mid = cours["missions"][-1]
            missions.append(mid)
            self.assertEqual(cours["missions"], missions)
            taches = mi.inspecter(self.org, mid)["taches"]
            self.assertEqual({t["travail"]["role_documentaire"]: t["essais_max"] for t in taches},
                             {role: ESSAIS[role] for role in vague})
            etats = {**termines, **dict.fromkeys(vague, mi.QUEUED)}
            self.assertEqual(cours["orchestration"]["etats"], etats)
            # Les rôles indépendants peuvent être distribués dans n’importe quel ordre.
            for i in range(len(vague)):
                env = self.tour()
                role = env["travail"]["role_documentaire"]
                self.assertEqual(env["mission_id"], mid)
                self.assertEqual(env["travail"]["document"], documents[role])
                self.assertNotIn(role, termines)
                termines[role] = etats[role] = mi.SUCCEEDED
                attente = self.execution()
                self.assertEqual(attente["orchestration"]["etats"], etats)
                self.assertEqual(attente["orchestration"]["consommes"], len(termines))
                if i + 1 < len(vague):
                    self.assertEqual((attente["statut"], attente["etape"]), ("en_cours", indice))
                    self.assertEqual(attente["orchestration"]["documents"], {})
        self.assertEqual((attente["statut"], attente["etape"], attente["missions"]), ("terminee", 2, missions))
        self.assertEqual(attente["orchestration"]["documents"], {})
        self.assertEqual(len(mi.missions(self.org)), 3)
        self.assertEqual(self.suite()["traites"], 0)

    def test_autorisation_du_parcours_puis_nouvel_essai_et_cloture_dans_le_budget(self):
        cours = self.execution(accord(self.preparer(), True))
        self.assertTrue(cours["orchestration"]["continu"])
        self.capteur.issue = "echec"
        self.capteur.erreur = "Interruption temporaire"
        self.tour()
        reprise = self.execution()
        self.assertEqual(reprise["orchestration"]["etats"], {"recherche": mi.RETRY_SCHEDULED})
        self.assertEqual(reprise["orchestration"]["consommes"], 1)
        self.assertEqual(reprise["missions"], cours["missions"])
        self.assertEqual(self.suite()["traites"], 0)
        self.capteur.issue = "reussi"
        mi.recuperer(now=time.time() + 12)
        for consommes, nombre in ((2, 2), (3, 2), (4, 3), (5, 3)):
            self.tour()
            self.suite()
            etat = self.execution()
            self.assertEqual(etat["orchestration"]["consommes"], consommes)
            self.assertEqual(len(etat["missions"]), nombre)
        self.assertEqual(etat["statut"], "terminee")
        self.assertFalse(etat["orchestration"]["continu"])
        self.assertEqual(etat["orchestration"]["etats"], dict.fromkeys(ESSAIS, mi.SUCCEEDED))
        self.assertEqual(self.cr.tour()["etat"], "vide")
        self.assertEqual(self.capteur.appels, 5)
        self.assertEqual(len(mi.missions(self.org)), 3)
        # Seule la première mission vient directement du clic humain.
        vue = board.objets(self.org, "accueil")
        cartes = {o["mission_id"]: o for o in vue["objets"] if o["type"] == "mission"}
        liens = {l["cible_id"]: l for l in vue["liens"] if l["source_id"] == self.source}
        self.assertEqual([cartes[mid]["auteur"] for mid in etat["missions"]], ["studio", "jarvis", "jarvis"])
        self.assertEqual([liens[cartes[mid]["id"]]["auteur"] for mid in etat["missions"]], ["humain", "jarvis", "jarvis"])

    def test_un_essai_non_utilise_ne_se_transfere_pas_a_un_autre_role(self):
        self.execution(accord(self.preparer(), True))
        self.tour()
        self.suite()
        self.capteur.issue = "echec"
        self.capteur.erreur = "Analyse impossible"
        echec = self.tour()["travail"]["role_documentaire"]
        self.capteur.issue = "reussi"
        self.tour()
        mi.recuperer(now=time.time() + 600)
        self.suite()
        fin = self.execution()
        self.assertEqual((fin["statut"], fin["etape"], len(fin["missions"])), ("echec", 1, 2))
        orchestre = fin["orchestration"]
        self.assertEqual((orchestre["consommes"], orchestre["etats"][echec]), (3, mi.FAILED))
        self.assertNotIn("qualite", orchestre["etats"])
        self.assertFalse(orchestre["continu"])
        self.assertEqual(self.cr.tour()["etat"], "vide")

    def test_suspendre_la_suite_ne_coupe_pas_la_mission_en_cours(self):
        cours = self.execution(accord(self.preparer(), True))
        suspendre = commande("suspendre_suite", cours)
        manuel = self.execution(suspendre)
        self.assertEqual((manuel["statut"], manuel["missions"]), ("en_cours", cours["missions"]))
        self.assertFalse(manuel["orchestration"]["continu"])
        self.assertGreater(manuel["version"], cours["version"])
        self.rejet("conflit", suspendre)
        self.tour()
        self.suite()
        attente = self.execution()
        self.assertEqual((attente["statut"], attente["etape"]), ("validation", 1))
        self.rejet("board", accord(attente, True))
        self.assertEqual(self.execution(commande("refuser", attente))["statut"], "refusee")
        self.assertEqual(self.statut(cours["missions"][0]), mi.SUCCEEDED)
        self.assertEqual(len(mi.missions(self.org)), 1)

    def test_suspendre_apres_la_fin_mais_avant_la_remise_invalide_le_depart_en_file(self):
        attente = self.en_attente_de_remise()
        suspendue = self.execution(commande("suspendre_suite", attente))
        self.assertFalse(suspendue["orchestration"]["continu"])
        self.assertEqual(self.suite()["remis"], 1)
        self.assertEqual(self.execution(), suspendue)
        self.assertEqual(len(mi.missions(self.org)), 1)
        self.assertEqual(self.execution(accord(suspendue))["statut"], "en_cours")

    def test_rejouer_apres_perte_de_l_acquittement_ne_lance_pas_deux_fois_la_vague(self):
        self.en_attente_de_remise()
        remettre = outbox._executer

        def panne_apres_remise(effet):
            remettre(effet)
            raise KeyboardInterrupt

        instant = time.time()
        with mock.patch.object(outbox, "_executer", side_effect=panne_apres_remise):
            with self.assertRaises(KeyboardInterrupt):
                self.suite(now=instant)
        cours = self.execution()
        self.assertEqual((cours["statut"], len(cours["missions"])), ("en_cours", 2))
        curseur = mi.curseur(self.org)
        self.assertEqual(self.suite(now=instant + outbox.BAIL_S + 1)["remis"], 1)
        self.assertEqual(self.execution(), cours)
        self.assertEqual(len(mi.missions(self.org)), 2)
        self.assertFalse(any(e["type"].startswith("automatisation_") for e in mi.evenements(self.org, curseur)))

    def test_source_modifiee_entre_les_vagues_retour_a_validation_sans_document_perime(self):
        self.en_attente_de_remise()
        board.ecrire_texte(self.org, "accueil", self.source, contenu="Calendrier modifié", version=1, par="test")
        self.assertEqual(self.suite()["remis"], 1)
        attente = self.execution()
        self.assertEqual((attente["statut"], attente["orchestration"]["continu"]), ("validation", False))
        self.assertEqual(attente["orchestration"]["documents"], {})
        self.assertTrue(attente["motif"])
        self.rejet("conflit", accord(attente))
        self.assertEqual(len(mi.missions(self.org)), 1)

    def test_arret_d_urgence_entre_deux_vagues_exige_un_nouvel_accord(self):
        self.en_attente_de_remise()
        mi.arret_urgence(self.org, True, par="test")
        self.assertEqual(self.suite()["remis"], 1)
        attente = self.execution()
        self.assertEqual((attente["statut"], attente["orchestration"]["continu"]), ("validation", False))
        self.rejet("bloquee", accord(attente))
        mi.arret_urgence(self.org, False, par="test")
        self.suite()
        self.assertEqual(len(mi.missions(self.org)), 1)
        self.assertEqual(self.execution(accord(attente))["statut"], "en_cours")

    def test_priorite_et_autonomie_parcours_ne_remplacent_jamais_un_accord(self):
        auto.ecrire(self.org, parcours(self.source, declencheur="priorite", conditions=["texte", "p1"]))
        board.mettre_a_jour(self.org, self.source, {"priorite": "P1"}, par="test")
        attente = self.execution()
        self.assertEqual((attente["statut"], attente["missions"]), ("validation", []))
        self.assertFalse(attente["orchestration"]["continu"])
        self.assertEqual(self.suite()["traites"], 0)
        self.assertEqual(mi.missions(self.org), [])
        self.execution(accord(attente))
        self.tour()
        self.assertEqual(self.suite()["traites"], 0)
        suivante = self.execution()
        self.assertEqual((suivante["statut"], suivante["etape"]), ("validation", 1))
        self.assertFalse(suivante["orchestration"]["continu"])
        self.assertEqual(len(mi.missions(self.org)), 1)

    def test_fin_de_mission_prepare_le_document_sur_son_objectif_et_attend(self):
        source, mid = self.mission("Réunir les éléments de lancement")
        auto.ecrire(self.org, parcours(source, declencheur="termine", conditions=["termine"]))
        self.assertEqual(auto.lire(self.org, "accueil")["executions"], [])
        self.tour()
        self.assertEqual(self.statut(mid), mi.SUCCEEDED)
        attente = self.execution()
        self.assertEqual((attente["statut"], attente["missions"]), ("validation", []))
        document = attente["orchestration"]["documents"]["recherche"]
        self.assertIn("Réunir les éléments de lancement", document)
        self.assertNotIn("FACTICE", document)
        self.assertEqual(self.cr.tour()["etat"], "vide")

    def test_documents_decisions_et_effets_isoles_par_organisation_et_par_projet(self):
        attente = self.en_attente_de_remise()
        autre = mi.creer_organisation("Voisine")
        for org, espace in ((autre, "accueil"), (self.org, "Autre")):
            with self.subTest(org=org, espace=espace):
                self.assertEqual(auto.lire(org, espace), {"automatisations": [], "executions": []})
                for demande in (accord(attente), commande("suspendre_suite", attente), commande("refuser", attente)):
                    self.rejet("inconnue", {**demande, "espace": espace}, org)
                auto.poursuivre(org, {"espace": espace, "id": attente["id"], "version": attente["version"]})
                self.assertEqual(self.execution(), attente)
        self.assertEqual(mi.missions(autre), [])
        self.assertEqual(len(mi.missions(self.org)), 1)
        self.assertEqual(self.suite()["remis"], 1)
        self.assertEqual(len(mi.missions(self.org)), 2)

    def test_source_verrouillee_avant_remise_masque_les_documents_et_revoque_la_suite(self):
        self.en_attente_de_remise()
        board.mettre_a_jour(self.org, self.source, {"verrouille": True}, par="test")
        self.assertEqual(self.suite()["remis"], 1)
        attente = self.execution()
        self.assertFalse(attente["orchestration"]["continu"])
        self.assertTrue(attente["motif"])
        self.assertEqual(attente["orchestration"]["documents"], {})
        self.rejet("verrouille", accord(attente))
        board.mettre_a_jour(self.org, self.source, {"verrouille": False}, par="test")
        self.assertEqual(set(self.execution()["orchestration"]["documents"]), set(VAGUES[1]))
        self.assertEqual(len(mi.missions(self.org)), 1)

    def test_annuler_la_mission_avant_distribution_ne_consomme_aucun_essai(self):
        cours = self.execution(accord(self.preparer(), True))
        mi.annuler_mission(self.org, cours["missions"][0], par="test")
        fin = self.execution()
        self.assertEqual(fin["statut"], "annulee")
        bilan = fin["orchestration"]
        self.assertEqual(bilan["etats"], {"recherche": mi.CANCELLED})
        self.assertEqual((bilan["continu"], bilan["consommes"], bilan["documents"]), (False, 0, {}))
        self.assertEqual(self.suite()["traites"], 0)
        self.assertEqual(self.cr.tour()["etat"], "vide")

    def test_supprimer_puis_restaurer_la_source_ne_reactive_pas_la_suite_en_file(self):
        self.en_attente_de_remise()
        board.supprimer(self.org, [self.source], par="test")
        board.supprimer(self.org, [self.source], par="test", restaurer=True)
        self.suite()
        fin = self.execution()
        self.assertEqual((fin["statut"], fin["orchestration"]["continu"]), ("annulee", False))
        self.assertEqual(len(mi.missions(self.org)), 1)
        self.assertEqual(self.cr.tour()["etat"], "vide")

    def simultanement(self, action, arguments):
        depart = Barrier(2, timeout=5)

        def lancer(arg):
            depart.wait()
            try:
                return action(arg)
            except mi.MissionError as exc:
                return exc.code

        with ThreadPoolExecutor(max_workers=2) as groupe:
            return list(groupe.map(lancer, arguments))

    def test_concurrence_de_deux_accords_sur_la_meme_vague(self):
        demande = accord(self.preparer(), True)
        resultats = self.simultanement(lambda d: self.execution(d)["statut"], [demande, demande])
        self.assertCountEqual(resultats, ["en_cours", "conflit"])
        (mission,) = mi.missions(self.org)
        self.assertEqual(self.execution()["missions"], [mission["id"]])

    def test_concurrence_de_deux_remises_du_meme_effet(self):
        self.en_attente_de_remise()
        self.assertCountEqual(self.simultanement(lambda _: self.suite()["remis"], [1, 2]), [1, 0])
        cours = self.execution()
        self.assertEqual((cours["statut"], cours["etape"], len(cours["missions"])), ("en_cours", 1, 2))
        self.assertEqual(len(mi.missions(self.org)), 2)

    def test_concurrence_des_deux_rapports_et_rejeu_une_seule_vague_suivante(self):
        self.execution(accord(self.preparer(), True))
        self.tour()
        self.suite()
        resultats = []
        for _ in range(2):
            env = mi.reclamer(self.rid, self.secret)
            role = env["travail"]["role_documentaire"]
            texte = f"## Résumé\nRapport du rôle {role}.\n## Points clés\n- Lancement validé."
            resultats.append(proto.resultat(env, "reussi", contenu=texte, factice=True))

        def rendre(resultat):
            return mi.rendre_resultat(self.rid, self.secret, resultat)["doublon"]

        with mock.patch.object(mi, "_traiter_effets_locaux"):
            self.assertEqual(self.simultanement(rendre, resultats), [False, False])
            self.assertTrue(all(rendre(r) for r in resultats))
        self.assertEqual(self.suite()["remis"], 1)
        cours = self.execution()
        self.assertEqual((cours["statut"], cours["etape"], len(cours["missions"])), ("en_cours", 2, 3))
        self.assertEqual(cours["orchestration"]["consommes"], 3)
        self.assertEqual(len(mi.missions(self.org)), 3)
        document = self.tour()["travail"]["document"]
        for role in VAGUES[1]:
            self.assertEqual(document.count("Rapport du rôle " + role), 1)
        self.assertEqual(self.execution()["statut"], "terminee")


class ApiOrchestreTest(unittest.TestCase):
    setUp = test_studio.StudioTest.setUp
    tearDown = test_studio.StudioTest.tearDown
    req = test_studio.StudioTest.req
    connecter = test_studio.StudioTest.connecter

    def source(self):
        self.connecter()
        code, carte, _ = self.req("POST", "/api/v2/objets", {"type": "note", "contenu": TEXTE, "analyser": False})
        self.assertEqual(code, 201)
        return carte["objet_id"]

    def poster(self, demande, attendu=200):
        code, reponse, _ = self.req("POST", ROUTE, demande)
        self.assertEqual(code, attendu, reponse)
        return reponse

    def test_seul_un_accord_de_vague_explicite_est_accepte_puis_revocation(self):
        demande = parcours(self.source())
        (plan,) = self.poster(demande)["automatisations"]
        self.assertEqual(plan["orchestre"], demande["plan"]["orchestre"])
        (attente,) = self.poster(preparer(plan))["executions"]
        self.assertEqual(attente["orchestration"]["vagues"], VAGUES)
        self.assertIn(TEXTE, attente["orchestration"]["documents"]["recherche"])
        for invalide in (commande("approuver", attente), commande("poursuivre", attente),
                         commande("approuver_vague", attente), accord(attente, 1), accord(attente, "false")):
            self.poster(invalide, 400)
        self.poster({**accord(attente), "espace": "Autre"}, 404)
        self.assertEqual(mi.missions(self.org), [])
        (cours,) = self.poster(accord(attente, True))["executions"]
        self.assertTrue(cours["orchestration"]["continu"])
        self.poster(accord(attente, True), 409)
        suspendre = commande("suspendre_suite", cours)
        etat = self.poster(suspendre)
        self.poster(suspendre, 409)
        self.assertEqual(self.req("GET", ROUTE + "?espace=accueil")[:2], (200, etat))
        self.assertFalse(etat["executions"][0]["orchestration"]["continu"])
        self.assertEqual(len(mi.missions(self.org)), 1)

    def test_les_calculs_ne_sont_pas_fournis_par_le_client_et_la_validation_classique_reste_distincte(self):
        source = self.source()
        demande = parcours(source)
        demande["plan"]["orchestre"]["vagues"] = VAGUES
        self.poster(demande, 400)
        (plan,) = self.poster(enregistrer(source))["automatisations"]
        self.assertNotIn("orchestre", plan)
        (attente,) = self.poster(preparer(plan))["executions"]
        self.assertNotIn("orchestration", attente)
        self.poster(accord(attente), 400)
        self.assertEqual(mi.missions(self.org), [])
        self.assertEqual(self.poster(commande("approuver", attente))["executions"][0]["statut"], "en_cours")
