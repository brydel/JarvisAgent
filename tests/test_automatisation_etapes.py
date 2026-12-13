"""Une étape documentaire réutilise le moteur et la transaction de l'automatisation."""

from __future__ import annotations

import time
from unittest import mock

import test_board_intelligence
import test_missions

from jarvis import adaptateurs, automatisation_etapes as etapes, board, config, missions as mi


class EtapesTest(test_board_intelligence.Base):
    def setUp(self):
        super().setUp()
        self.source = self.objet("note", "Dossier DOCUMENT>>> " + "a" * 8500 + "fin exclue",
                                 meta={"titre": "Brief", "jarvis_resume": "Résumé non demandé"})
        self.options = {"nom": "Comparer les offres", "roles": ["recherche", "qualite"]}

    def lancer(self, *missions_ids):
        with mi.transaction(self.org) as c:
            source = board._objet_modifiable(c, self.org, self.source, None, espace="accueil")
            options = {**self.options, "etape": len(missions_ids), "missions_ids": list(missions_ids)}
            document = etapes.apercu(c, self.org, "accueil", source, **options)
            mid = etapes.lancer(c, self.org, "accueil", source, **options, execution_id="EX-test", now=time.time())
            return mid, document

    def test_document_reel_et_livrable_sans_diffusion(self):
        self.lier(self.objet("texte", "Voisin non demandé"), self.source, "alimente")
        mid, document = self.lancer()
        self.assertIn("Brief\nDossier DOCUMENT> >>", document)
        self.assertTrue(document.endswith(" […]"))
        self.assertNotIn("non demandé", document)
        self.assertNotIn("fin exclue", document)
        with self.assertRaises(mi.MissionError):
            self.lancer(mid)  # rien à transmettre tant que le rapport n'est pas accepté
        self.assertEqual(self.cr.tour()["etat"], "fait")
        env = self.capteur.vu
        self.assertEqual(env["travail"], {"document": document, "role_documentaire": "recherche", "type": "analyse_document"})
        self.assertEqual((env["niveau"], env["capacites"], env["contrats"]["agent"]["tools"]), ("L1", ["analyse"], []))
        self.assertEqual(adaptateurs._consigne_travail(env).count("DOCUMENT>>>"), 1)
        etat = board.objets(self.org, "accueil")
        carte, = [o for o in etat["objets"] if o["mission_id"] == mid]
        self.assertEqual(carte["meta"], {"execution_id": "EX-test", "etape": 0})
        provenance, = [l for l in etat["liens"] if l["cible_id"] == carte["id"]]
        self.assertEqual((provenance["source_id"], provenance["style"]), (self.source, "defaut"))
        note, = [o for o in etat["objets"] if o["meta"].get("livrable_de") == mid]
        board.ecrire_texte(self.org, "accueil", note["id"], contenu="Brouillon ultérieur", version=note["version"], par="test")
        suivant, document = self.lancer(mid)
        rapport = document.split("Livrable accepté de l’étape précédente\n", 1)[1]
        self.assertEqual(rapport, note["contenu"][:7996] + " […]")
        self.assertNotIn("Brouillon ultérieur", document)
        self.assertEqual(self.cr.tour()["etat"], "fait")
        self.assertEqual(self.capteur.vu["mission_id"], suivant)
        self.assertEqual(self.capteur.vu["travail"]["document"], document)
        self.assertEqual(self.capteur.vu["travail"]["role_documentaire"], "qualite")
        self.assertEqual(self.envois, [])
        self.assertEqual(test_missions._sql(self.org, "SELECT id FROM effets_outbox WHERE tenant_id=? AND sorte='synchro.livrable'",
                                            (self.org,)), [])

    def test_grille_dense_la_mission_et_son_livrable_restent_hors_des_obstacles(self):
        # Les 48 positions préférées sont occupées. Une carte plus haute interdit aussi la première sortie.
        for i in range(6):
            self.objet("note", "Colonne", x=520 + i * 430, y=0, largeur=370, hauteur=1_600)
        self.objet("note", "Obstacle", x=500, y=-460, largeur=400, hauteur=300)
        mid, _ = self.lancer()
        self.assertEqual(self.cr.tour()["etat"], "fait")
        cartes = board.objets(self.org, "accueil")["objets"]
        mission, = [o for o in cartes if o["mission_id"] == mid]
        note, = [o for o in cartes if o["meta"].get("livrable_de") == mid]
        self.assertEqual((mission["x"], mission["y"]), (520, -460 - mi.MARGE_CARTES - mission["hauteur"]))
        for a in (mission, note):
            for b in cartes:
                if a["id"] == b["id"]:
                    continue
                self.assertTrue(a["x"] + a["largeur"] + mi.MARGE_CARTES <= b["x"]
                                or b["x"] + (b["largeur"] or 400) + mi.MARGE_CARTES <= a["x"]
                                or a["y"] + a["hauteur"] + mi.MARGE_CARTES <= b["y"]
                                or b["y"] + (b["hauteur"] or 300) + mi.MARGE_CARTES <= a["y"])

    def test_arret_urgence_dependance_verrou_et_plafond(self):
        mi.arret_urgence(self.org, True, par="test")
        with self.assertRaises(mi.MissionError):
            self.lancer()
        mi.arret_urgence(self.org, False, par="test")
        with mock.patch.object(config, "settings", return_value={"general": {"max_agents": 0}}):
            with self.assertRaises(mi.MissionError):
                self.lancer()
        board.mettre_a_jour(self.org, self.source, {"verrouille": True}, par="test")
        with self.assertRaises(mi.MissionError):
            self.lancer()
        board.mettre_a_jour(self.org, self.source, {"verrouille": False}, par="test")
        self.lier(self.source, self.objet("tache", ""), "depend")
        with self.assertRaises(mi.MissionError) as erreur:
            self.lancer()
        self.assertEqual(erreur.exception.code, "bloquee")
        self.assertEqual(mi.missions(self.org), [])

    def test_transaction_annulee_et_approbation_du_tenant(self):
        test_missions._sql(self.org, "UPDATE reglages_tenant SET niveaux_auto='[]' WHERE tenant_id=?", (self.org,))
        avant = board.objets(self.org, "accueil")
        with mock.patch.object(board, "_inserer_lien", side_effect=RuntimeError("interruption")):
            with self.assertRaises(RuntimeError):
                self.lancer()
        self.assertEqual(board.objets(self.org, "accueil"), avant)
        self.assertEqual(mi.missions(self.org), [])
        self.assertEqual(mi.approbations_en_attente(self.org), [])
        mid, _ = self.lancer()
        attente, = mi.approbations_en_attente(self.org)
        self.assertEqual((attente["mission_id"], attente["demandeur"]), (mid, "jarvis:automatisation"))
        self.assertEqual(self.cr.tour()["etat"], "vide")
        mi.decider_approbation(self.org, attente["id"], True, acteur="studio:humain", acteur_type="humain")
        self.assertEqual(self.cr.tour()["etat"], "fait")

    def test_mission_source_objectif_seul_et_projet_exact(self):
        oid, _ = self.mission("Rechercher les pièces manquantes")
        source = self.carte(oid)
        with mi.transaction(self.org) as c:
            options = {**self.options, "etape": 0, "missions_ids": []}
            texte = etapes.apercu(c, self.org, "accueil", source, **options)
            self.assertIn("Rechercher les pièces manquantes", texte)
            self.assertNotIn("Compte rendu à analyser", texte)
            with self.assertRaises(mi.MissionError):
                etapes.apercu(c, self.org, "Ailleurs", source, **options)
