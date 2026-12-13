"""Une spécialisation épinglée guide la recherche et le seul document du rôle qui la reçoit."""

from unittest import mock

import test_board_intelligence
from test_automatisations import commande, preparer
from test_automatisations_memoire import choix, demande, section
from test_automatisations_orchestre import accord
from test_memoire_orchestre import demande as recherche

from jarvis import adaptateurs, atelier, automatisations as auto, memoire_orchestre as memoire
from jarvis import mesures_competences, missions as mi


FICHE = {"nom": "Palette textile", "role": "recherche", "competence": "recouper",
         "consigne": "Relève la teinte et son origine.", "mots": "indigo", "maximum": 120,
         "requis": "teinte, pigment", "interdits": "certitude"}


class OrchestreAtelierTest(test_board_intelligence.Base):
    def setUp(self):
        super().setUp()
        self.source = self.objet("note", "Échantillons")
        self.ref = self.publier()

    def publier(self, origine=None, **champs):
        action = {"espace": "accueil", "fiche": {**FICHE, **champs}}
        if origine:
            action["origine"] = origine
        version = atelier.publier(self.org, action)
        return {k: version[k] for k in ("id", "version")}

    def plan(self, selections, **options):
        action = demande(self.source, selections, **options)
        return auto.ecrire(self.org, action)["automatisations"][0]

    def execution(self, action=None):
        etat = auto.ecrire(self.org, action) if action else auto.lire(self.org, "accueil")
        return etat["executions"][0]

    def test_mots_evalues_pour_la_version_exacte_sans_ajout_automatique_de_preuve(self):
        bleu = self.objet("note", "Indigo")
        rouge = self.objet("note", "Garance")
        nouvelle = self.publier(self.ref, mots="garance")
        resultat = memoire.chercher(self.org, recherche(self.source))
        self.assertEqual(resultat["propositions"], [])
        for ref, attendu in ((self.ref, bleu), (nouvelle, rouge)):
            resultat = memoire.chercher(self.org, recherche(self.source, atelier=ref))
            self.assertEqual(resultat["selection"], [])
            passage, = resultat["propositions"]
            self.assertEqual((passage["id"], passage["raisons"]), (attendu, ["Compétence"]))
        plan = self.plan({"recherche": {**choix(), "atelier": self.ref}})
        doc = self.execution(preparer(plan))["orchestration"]["documents"]["recherche"]
        self.assertNotIn("<<<MÉMOIRE", doc)
        self.assertNotIn("indigo", doc.lower())
        self.assertEqual(mi.missions(self.org), [])

    def test_critere_et_preuve_isoles_apres_republication_rapport_natif_mesure_seul(self):
        self.objet("note", "Indigo")
        passage, = memoire.chercher(self.org, recherche(self.source, atelier=self.ref))["propositions"]
        selections = {"recherche": {**choix(passage), "atelier": self.ref}, "redaction": choix()}
        plan = self.plan(selections)
        attente = self.execution(preparer(plan))
        self.assertEqual(attente["plan"]["orchestre"]["memoire"], selections)
        documents = attente["orchestration"]["documents"]
        self.assertIn("Consigne · Citer chaque montant. | Atelier · Palette textile v1 — Relève la teinte et son origine."
                      " | Maximum 120 mots | À inclure · teinte, pigment | À éviter · certitude\n" +
                      memoire.entete("recouper"), documents["recherche"])
        self.assertIn(section(passage), documents["recherche"])
        self.assertNotIn("Atelier ·", documents["redaction"])
        self.assertNotIn("Indigo", documents["redaction"])
        self.publier(self.ref, consigne="Nouvelle consigne.", competence="comparer", role="conception")
        self.assertEqual(self.execution()["orchestration"]["documents"], documents)
        self.execution(accord(attente))
        for _ in documents:
            self.assertEqual(self.cr.tour()["etat"], "fait")
            env = self.capteur.vu
            role = env["travail"]["role_documentaire"]
            self.assertEqual(env["travail"]["document"], documents[role])
            self.assertEqual((env["niveau"], env["contrats"]["agent"]["tools"]), ("L1", []))
            self.assertIn("cite son identifiant", adaptateurs._consigne_travail(env))
        bilan, = mesures_competences.lire(self.org, "accueil")["mesures"]
        self.assertEqual((bilan["role"], bilan["simulations"]), ("redaction", 1))

    def test_les_limites_du_role_et_de_la_fiche_se_cumulent_sans_tronquer_les_contraintes(self):
        nom = "Palette " * 6 + "d’indigo"
        critere = "Mesurer la couleur. " * 11 + "Mesurer le contraste"
        requis = "pigment " * 12 + "bleu"
        interdits = "label " * 16 + "vert"
        consigne = "Citer les montants. " * 17 + "Citer les montants !"
        self.assertEqual(list(map(len, (nom, critere, requis, interdits, consigne))), [56, 240, 100, 100, 360])
        ref = self.publier(self.ref, nom=nom, consigne=critere, maximum=1000, requis=requis, interdits=interdits)
        action = demande(self.source, {"recherche": {**choix(), "atelier": ref}})
        action["plan"]["orchestre"]["consignes"]["recherche"] = consigne
        plan, = auto.ecrire(self.org, action)["automatisations"]
        attente = self.execution(preparer(plan))
        document = attente["orchestration"]["documents"]["recherche"]
        self.assertIn(f"Consigne · {consigne} | Atelier · {nom} v2 — {critere} | Maximum 1000 mots"
                      f" | À inclure · {requis} | À éviter · {interdits}\n", document)
        self.assertEqual(document.partition("\n\n")[0].splitlines()[-1], memoire.entete("recouper"))

    def test_references_forgees_mal_associees_ou_inconnues_refusees_des_la_recherche(self):
        for ref, role, competence in [
                (None, "recherche", "recouper"), ({**self.ref, "outils": []}, "recherche", "recouper"),
                ({**self.ref, "version": True}, "recherche", "recouper"),
                ({**self.ref, "version": 2}, "recherche", "recouper"),
                (self.ref, "redaction", "recouper"), (self.ref, "recherche", "comparer")]:
            with self.subTest(ref=ref, role=role, competence=competence):
                with self.assertRaises(mi.MissionError):
                    memoire.chercher(self.org, recherche(self.source, role=role, competence=competence, atelier=ref))
                with self.assertRaises(mi.MissionError):
                    self.plan({role: {**choix(competence=competence), "atelier": ref}})
        self.assertEqual(auto.lire(self.org, "accueil")["automatisations"], [])

    def test_aucun_partage_entre_projets_ou_organisations(self):
        for org, espace in ((self.org, "Autre projet"), (mi.creer_organisation("Autre"), "accueil")):
            oid = mi.board_ajouter(org, espace, "note", "Échantillons", auteur="test", analyser=False)["objet_id"]
            with self.assertRaises(mi.MissionError):
                memoire.chercher(org, recherche(oid, espace=espace, atelier=self.ref))
            action = demande(oid, {"recherche": {**choix(), "atelier": self.ref}})
            with self.assertRaises(mi.MissionError):
                auto.ecrire(org, {**action, "espace": espace})
            self.assertEqual(auto.lire(org, espace)["automatisations"], [])

    def test_une_version_indisponible_suspend_la_suite_automatique_et_autorise_le_refus(self):
        ref = self.publier(self.ref, role="redaction", maximum=0, requis="", interdits="")
        plan = self.plan({"redaction": {**choix(), "atelier": ref}}, suite=True)
        attente = self.execution(preparer(plan))
        cours = self.execution(accord(attente, True))
        with mock.patch.object(mi, "_traiter_effets_locaux"):
            self.assertEqual(self.cr.tour()["etat"], "fait")
        doc = self.execution()["orchestration"]["documents"]["redaction"]
        self.assertIn("\nConsigne · Atelier · Palette textile v2 — Relève la teinte et son origine.\n", doc)
        with mock.patch.object(atelier, "resoudre", side_effect=mi.MissionError("conflit", "Version indisponible.")):
            remise = mi.traiter_outbox(tenant_id=self.org, sortes=("board.orchestre",))
            self.assertEqual(remise["remis"], 1)
            bloque = self.execution()
            self.assertEqual((bloque["statut"], bloque["missions"]), ("validation", cours["missions"]))
            self.assertFalse(bloque["orchestration"]["continu"])
            self.assertEqual(bloque["orchestration"]["documents"], {})
            with self.assertRaises(mi.MissionError):
                self.execution(accord(bloque))
            self.assertEqual(self.execution(commande("refuser", bloque))["statut"], "refusee")
        self.assertEqual(len(mi.missions(self.org)), 1)
