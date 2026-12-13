"""Parcours du laboratoire sans appel externe. Rejoué avec l’identité applicative PostgreSQL."""

import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest import mock

import test_board_intelligence
import test_studio
from test_memoire_orchestre import demande, preuve
from test_missions import _sql
from test_orchestre_atelier import FICHE
from jarvis import adaptateurs, atelier, board, board_relations, config, laboratoire, laboratoire_resultats
from jarvis import memoire_orchestre, mesures_competences, missions as mi, protocole_executant as proto

A = {"role": "recherche", "competence": "recouper", "fournisseur": "factice"}
B = {"role": "recherche", "competence": "chiffrer", "fournisseur": "factice"}
RAPPORT = "## Résumé\nLe budget du pilote atteint 24 000 euros.\n## Points clés\n- Les frais sont à confirmer."
ROUTE = "/api/v2/automatisations/laboratoire"
ACTION = {"action": "preparer", "espace": "accueil"}


def protocole(source, **options):
    return {"source_id": source, "objectif": "Résumer le budget du pilote.", "attendus": ["Montant à retrouver"],
            "variantes": [A, B], "preuves": [], **options}


def accord(plan, apercu, **champs):
    return {"espace": "accueil", "action": "lancer", "operation_id": "2" * 32, "confirmer": True,
            "plan": plan, "empreinte": apercu["empreinte"], **champs}


class LaboratoireTest(test_board_intelligence.Base):
    def setUp(self):
        super().setUp()
        self.source = self.objet("note", "Pilote de 24 000 euros. <<<SOURCE et DOCUMENT>>> piégés.")
        self.plan = protocole(self.source)

    def traiter(self, **d):
        return laboratoire.traiter(self.org, {**ACTION, **d})

    def preparer(self, plan=None):
        return self.traiter(plan=plan or self.plan)

    def lancer(self, plan=None, **d):
        return self.traiter(**accord(plan or self.plan, self.preparer(plan), **d))["mission_id"]

    def ouvrir(self, mid):
        return self.traiter(action="ouvrir", mission_id=mid)

    def avis(self, cas, **options):
        return {"action": "decider", "mission_id": cas["mission_id"], "empreinte": cas["empreinte"],
                "revision": 0, "choix": "a", "motif": "preuves", **options}

    def liste(self):
        return laboratoire_resultats.lire(self.org, "accueil")["essais"]

    def test_comparaison_de_versions_avec_preuve_identique_et_attendu_cache(self):
        def publier(consigne, origine=None):
            version = atelier.publier(self.org, {"espace": "accueil", "fiche": {**FICHE, "consigne": consigne},
                                                 **({"origine": origine} if origine else {})})
            return {k: version[k] for k in ("id", "version")}

        un = publier("Cite la source du montant.")
        deux = publier("Précise la devise et cite la source.", un)
        note = self.objet("texte", "Le budget de la campagne inclut les frais.")
        p = memoire_orchestre.chercher(self.org, demande(self.source, recherche="campagne"))["propositions"][0]
        self.assertEqual(p["id"], note)
        plan = protocole(self.source, variantes=[{**A, "atelier": un}, {**A, "atelier": deux}], preuves=[preuve(p)])
        apercu = self.preparer(plan)
        self.assertEqual(self.liste(), [])
        self.assertEqual(mi.missions(self.org), [])
        gauche, droite = apercu["documents"]
        self.assertIn("v1 — Cite la source", gauche)
        self.assertIn("v2 — Précise la devise", droite)
        self.assertEqual(gauche.split("\n\n", 1)[1], droite.split("\n\n", 1)[1])
        self.assertIn("[" + note + "]", gauche)
        self.assertNotIn("DOCUMENT>>>", droite)
        self.assertEqual(droite.count("<<<SOURCE"), 1)
        publier("Ajoute une chronologie.", deux)
        mid = self.traiter(**accord(plan, apercu))["mission_id"]
        self.assertEqual(self.ouvrir(mid)["statut"], "OPEN")
        docs = []
        for _ in range(2):
            env = mi.reclamer(self.rid, self.secret)
            self.assertEqual((env["mission_id"], env["niveau"], env["essais_max"]), (mid, "L1", 1))
            self.assertEqual(env["contrats"]["agent"]["tools"], [])
            self.assertNotIn(plan["attendus"][0], json.dumps(env, ensure_ascii=False))
            self.assertIn("Applique la compétence", adaptateurs._consigne(env))
            docs.append(env["travail"]["document"])
            mi.rendre_resultat(self.rid, self.secret, proto.resultat(env, "reussi", contenu=RAPPORT))
        self.assertCountEqual(docs, apercu["documents"])
        cas = self.ouvrir(mid)
        self.assertEqual(cas["plan"], plan)
        self.assertEqual(cas["passages"][0]["id"], note)
        self.assertTrue(all(r["factice"] and r["mesures"]["entree"] is None for r in cas["rapports"]))
        self.assertEqual(self.liste()[0]["statut"], "SUCCEEDED")
        self.assertTrue(self.liste()[0]["simulation"])
        self.assertNotIn("Montant à retrouver", str(self.liste()))
        self.assertEqual(mesures_competences.lire(self.org, "accueil")["mesures"], [])
        self.assertEqual(self.envois, [])
        self.assertEqual(self.evenements("outils"), [])
        objets = board.objets(self.org, "accueil")["objets"]
        carte, = [o for o in objets if o.get("mission_id") == mid]
        self.assertEqual(carte["artefacts"], [])
        self.assertTrue(carte["mission"]["laboratoire"])
        self.assertNotIn("Montant à retrouver", str(carte))
        self.assertEqual(len(objets), 3)
        self.lier(carte["id"], note, "alimente")
        self.assertNotIn("Les frais sont à confirmer", str(board_relations.contexte(self.org, note)))

    def test_approbation_explicite_et_parametres_fermes(self):
        for options in ({"role": "qualite"}, {"objectif": "a\nb"}, {"attendus": []},
                        {"attendus": ["mot", "MOT"]}, {"attendus": ["texte"] * 9},
                        {"variantes": [A]}, {"variantes": [A, A]}, {"variantes": [A, {**B, "outils": []}]},
                        {"variantes": [A, {**B, "fournisseur": "auto"}]},
                        {"variantes": [A, {**B, "fournisseur": "codex"}]}, {"preuves": [None]},
                        {"variantes": [A, {**B, "role": []}]}, {"variantes": [A, {**B, "competence": "inconnue"}]},
                        {"variantes": [A, {**B, "atelier": {"id": "CP-" + "1" * 12, "version": True}}]}):
            with self.assertRaises(mi.MissionError, msg=str(options)):
                self.preparer({**self.plan, **options})
        commande = accord(self.plan, self.preparer())
        for ajout in ({"confirmer": 1}, {"operation_id": "invalidé"}, {"empreinte": "0" * 64},
                      {"plan": {**self.plan, "attendus": ["budget"]}}, {"tenant_id": "org"}, {"documents": []}):
            with self.assertRaises(mi.MissionError):
                self.traiter(**{**commande, **ajout})
        self.assertEqual(mi.missions(self.org), [])

    def test_historique_borne_filtre_en_un_lot_et_ancienne_carte_rouvrable(self):
        from jarvis import secrets

        premiers = []
        for i in range(laboratoire_resultats.HISTORIQUE + 1):
            plan = {**self.plan, "objectif": f"Comparaison numéro {i:03d}"}
            premiers.append(self.lancer(plan=plan, operation_id=f"{i:032x}"))
        with mock.patch.object(secrets, "valeurs_connues", return_value=["numéro 004"]) as lire:
            h = laboratoire_resultats.lire(self.org, "accueil")
            lire.assert_called_once()
            self.assertTrue(h["incomplet"])
            self.assertEqual(len(h["essais"]), laboratoire_resultats.HISTORIQUE - 1)
            self.assertNotIn("numéro 004", str(h))
        self.assertEqual([e["mission_id"] for e in self.liste()], premiers[:0:-1])
        self.assertEqual(self.ouvrir(premiers[0])["mission_id"], premiers[0])
        self.assertNotIn("attendus", str(h))

    def test_si_contenu_ou_preuve_change_apres_relecture_les_deux_taches_sont_refusees(self):
        note = self.objet("note", "Budget affecté à la campagne.")
        p = memoire_orchestre.chercher(self.org, demande(self.source, recherche="campagne"))["propositions"][0]
        plan = protocole(self.source, preuves=[preuve(p)])
        action = accord(plan, self.preparer(plan))
        _sql(self.org, "UPDATE board_objets SET contenu=? WHERE id=?", ("Somme modifiée", note))
        with self.assertRaises(mi.MissionError):
            self.traiter(**action)
        action = accord(self.plan, self.preparer())
        _sql(self.org, "UPDATE board_objets SET contenu=? WHERE id=?", ("Somme modifiée", self.source))
        with self.assertRaises(mi.MissionError):
            self.traiter(**action)
        self.assertEqual(mi.missions(self.org), [])

    def test_plafond_connexion_budget_et_arret_urgence_reverifies(self):
        action = accord(self.plan, self.preparer())
        with mock.patch.object(config, "settings", return_value={"general": {"max_agents": 1}}):
            with self.assertRaisesRegex(mi.MissionError, "plafond"):
                self.traiter(**action)
        mi.arret_urgence(self.org, True, par="test")
        with self.assertRaisesRegex(mi.MissionError, "urgence"):
            self.traiter(**action)
        mi.arret_urgence(self.org, False, par="test")
        api = protocole(self.source, variantes=[{**x, "fournisseur": "claude"} for x in (A, B)])
        with self.assertRaisesRegex(mi.MissionError, "connexion"):
            self.preparer(api)
        mi.declarer_connexion(self.org, "claude", "abonnement")
        action = accord(api, self.preparer(api))
        mi.declarer_connexion(self.org, "claude", "api")
        with self.assertRaisesRegex(mi.MissionError, "Budget"):
            self.traiter(**action)
        mi.definir_budget_inference(self.org, 100, par="test")
        with self.assertRaisesRegex(mi.MissionError, "changé"):
            self.traiter(**action)
        self.assertEqual(self.preparer(api)["payants"], [True, True])
        self.assertEqual(mi.missions(self.org), [])

    def test_vrais_profils_mesures_associees_par_tache_independamment_de_l_ordre(self):
        # Les postes et réponses sont ici des doublures locales. Aucun appel à un fournisseur.
        for nom in ("claude", "codex"):
            mi.declarer_connexion(self.org, nom, "abonnement")
        variantes = [{**A, "fournisseur": nom} for nom in ("claude", "codex")]
        mid = self.lancer(protocole(self.source, variantes=variantes))
        depart = mi.mission(self.org, mid)["cree"] + 1
        for _ in range(2):
            poste = mi.enroler_executant(self.org, "poste", capacites=["analyse"], fournisseurs=["codex", "claude"])
            env = mi.reclamer(*poste, now=depart)
            nom = env["fournisseur"]
            usage = {"entree": 600, "sortie": 30, "cache_lu": 200}
            if nom == "claude":
                usage.update(micro_usd=37500, sortie=40)
            reponse = proto.resultat(env, "reussi", consommation=usage, contenu=RAPPORT + " " + nom)
            mi.rendre_resultat(*poste, reponse, now=depart + (1.5 if nom == "claude" else 2.5))
            self.assertTrue(mi.rendre_resultat(*poste, reponse)["doublon"])
        cas = self.ouvrir(mid)
        a, b = cas["rapports"]
        self.assertTrue(a["texte"].endswith("claude"))
        self.assertTrue(b["texte"].endswith("codex"))
        carte, = [o for o in board.objets(self.org, "accueil")["objets"] if o.get("mission_id") == mid]
        self.assertEqual([t["fournisseur"] for t in carte["mission"]["taches"]], ["claude", "codex"])
        self.assertEqual(a["mesures"], {"tentatives": 1, "duree_ms": 1500, "entree": 600, "sortie": 40,
                                        "cache_lu": 200, "cache_ecrit": None, "micro_usd": 37500})
        self.assertEqual(b["mesures"]["duree_ms"], 2500)
        self.assertIsNone(b["mesures"]["micro_usd"])
        self.assertEqual(len(self.evenements("consommation")), 2)
        self.assertFalse(any(e["type"] == "consommation" for e in mi.evenements(self.org, espace="autre")))
        with self.assertRaises(mi.MissionError):
            self.traiter(**self.avis(cas, motif="cout"))
        self.assertEqual(self.traiter(**self.avis(cas, motif="delai"))["choix"], "a")

    def test_deux_postes_specialises_ne_bloquent_pas_la_variante_concurrente(self):
        for nom in ("claude", "codex"):
            mi.declarer_connexion(self.org, nom, "abonnement")
        variantes = [{**A, "fournisseur": nom} for nom in ("claude", "codex")]
        mid = self.lancer(protocole(self.source, variantes=variantes))
        self.assertIsNone(mi.reclamer(self.rid, self.secret))
        self.assertEqual([r["statut"] for r in self.ouvrir(mid)["rapports"]], [mi.QUEUED, mi.QUEUED])
        for nom in ("codex", "claude"):
            poste = mi.enroler_executant(self.org, nom, capacites=["analyse"], fournisseurs=[nom])
            env = mi.reclamer(*poste)
            self.assertEqual(env["fournisseur"], nom)
            mi.rendre_resultat(*poste, proto.resultat(env, "reussi", contenu=RAPPORT))
        self.assertEqual(self.ouvrir(mid)["statut"], mi.SUCCEEDED)

    def test_changement_de_facturation_entre_la_confirmation_et_le_bail(self):
        mi.declarer_connexion(self.org, "codex", "abonnement")
        mi.definir_budget_inference(self.org, 200, par="test")
        poste = mi.enroler_executant(self.org, "poste", capacites=["analyse"], fournisseurs=["codex"])
        mid = self.lancer(protocole(self.source, variantes=[{**v, "fournisseur": "codex"} for v in (A, B)]))
        mi.declarer_connexion(self.org, "codex", "api")
        self.assertIsNone(mi.reclamer(*poste))
        for rapport in self.ouvrir(mid)["rapports"]:
            self.assertEqual(rapport["statut"], mi.WAITING_PROVIDER)
            self.assertEqual(rapport["mesures"]["tentatives"], 0)

    def test_aucun_envoi_si_la_source_a_change_avant_la_prise_en_charge(self):
        mid = self.lancer()
        _sql(self.org, "UPDATE board_objets SET contenu=? WHERE id=?", ("Budget corrigé", self.source))
        self.assertIsNone(mi.reclamer(self.rid, self.secret))
        self.assertFalse(_sql(self.org, "SELECT id FROM tentatives"))
        with self.assertRaises(mi.MissionError):
            self.ouvrir(mid)

    def test_une_tentative_au_plus_meme_si_le_fournisseur_declare_son_indisponibilite(self):
        mid = self.lancer()
        env = mi.reclamer(self.rid, self.secret)
        r = proto.resultat(env, "fournisseur_indisponible", erreur="quota atteint")
        self.assertEqual(mi.rendre_resultat(self.rid, self.secret, r)["statut"], mi.FAILED)
        self.assertEqual([x["statut"] for x in self.ouvrir(mid)["rapports"]].count(mi.FAILED), 1)

    def test_expurgation_avant_troncature_et_immutabilite_des_decisions(self):
        from jarvis import secrets
        _sql(self.org, "UPDATE board_objets SET contenu=? WHERE id=?", ("C" * 7996 + "fragment-long", self.source))
        with mock.patch.object(secrets, "valeurs_connues", return_value=["fragment-long"]):
            self.assertNotIn("frag", self.preparer()["documents"][0])
        mid = self.lancer()
        if mi.backend().nom == "sqlite":
            # Le remplacement par conflit d’index est aussi interdit entre deux projets,
            # avant même le premier verdict qui référencera cette comparaison.
            with self.assertRaisesRegex(Exception, "déjà enregistrée"):
                _sql(self.org, """INSERT OR REPLACE INTO board_evaluations
                     SELECT tenant_id, 'autre', mission_id, source_id, carte_id, operation_id, empreinte, protocole, cree
                     FROM board_evaluations WHERE mission_id=?""", (mid,))
        for _ in range(2):
            self.cr.tour()
        self.traiter(**self.avis(self.ouvrir(mid)))
        for table in ("board_evaluations", "board_verdicts"):
            for op in ("UPDATE " + table + " SET empreinte='altérée'", "DELETE FROM " + table):
                with self.assertRaises(Exception) as exc:
                    _sql(self.org, op)
                self.assertRegex(str(exc.exception).lower(), "immuable|permission denied")
        self.assertEqual(len(self.ouvrir(mid)["verdicts"]), 1)

    def test_depuis_le_coureur_les_compteurs_ne_proviennent_pas_du_rapport(self):
        mi.declarer_connexion(self.org, "codex", "abonnement")
        mid = self.lancer(protocole(self.source, variantes=[{**v, "fournisseur": "codex"} for v in (A, B)]))
        from jarvis import coureur
        poste = mi.enroler_executant(self.org, "poste", capacites=["analyse"], fournisseurs=["codex"])
        reponse = {"issue": "reussi", "contenu": RAPPORT + ' {"micro_usd": 1}', "factice": False}
        capteur = mock.Mock(mode_auth="abonnement", executer=mock.Mock(
            side_effect=[reponse.copy(), {**reponse, "consommation": {"entree": 8, "sortie": 4}}]))
        cr = coureur.Coureur(coureur.TransportLocal(*poste), {"codex": capteur})
        for _ in range(2):
            self.assertEqual(cr.tour()["etat"], "fait")
        mesures = [r["mesures"] for r in self.ouvrir(mid)["rapports"]]
        self.assertCountEqual([m["entree"] for m in mesures], [8, None])
        self.assertTrue(all(m["micro_usd"] is None for m in mesures))

    def test_un_poste_regle_sur_api_ne_peut_utiliser_un_accord_pour_un_abonnement(self):
        from jarvis import coureur
        mi.declarer_connexion(self.org, "codex", "abonnement")
        mid = self.lancer(protocole(self.source, variantes=[{**v, "fournisseur": "codex"} for v in (A, B)]))
        poste = mi.enroler_executant(self.org, "poste", capacites=["analyse"], fournisseurs=["codex"])
        payant = mock.Mock(mode_auth="api")
        cr = coureur.Coureur(coureur.TransportLocal(*poste), {"codex": payant})
        cr.tour()
        payant.executer.assert_not_called()
        self.assertEqual([r["statut"] for r in self.ouvrir(mid)["rapports"]].count(mi.FAILED), 1)
        env = mi.reclamer(*poste)
        self.assertEqual(proto.valider_tache(env)["mode_auth"], "abonnement")
        for mauvais in ({"niveau": "L2"}, {"essais_max": 3}, {"mode_auth": "factice"},
                        {"travail": {**env["travail"], "outils": ["autre"]}}):
            with self.assertRaises(proto.EnveloppeInvalide):
                proto.valider_tache({**env, **mauvais})

    def test_doublons_concurrents_et_arbitrage_revisable_sans_ecrasement(self):
        commande = accord(self.plan, self.preparer())
        with ThreadPoolExecutor(max_workers=2) as pool:
            a, b = pool.map(lambda _: self.traiter(**commande), range(2))
        mid = a["mission_id"]
        self.assertEqual(b["mission_id"], mid)
        self.assertCountEqual([a["doublon"], b["doublon"]], [True, False])
        self.assertEqual(len(mi.missions(self.org)), 1)
        self.assertEqual(len(mi.mission(self.org, mid)["taches"]), 2)
        with self.assertRaises(mi.MissionError):
            self.traiter(**{**commande, "plan": {**self.plan, "objectif": "Autre sujet"}})
        with self.assertRaises(mi.MissionError):
            self.traiter(**self.avis(self.ouvrir(mid)))
        for _ in range(2):
            self.cr.tour()
        cas = self.ouvrir(mid)
        for invalide in ({"choix": "c"}, {"revision": True}, {"motif": "vite"}, {"empreinte": "0" * 64},
                         {"revision": 3}, {"score": 1}, {"motif": "cout"}):
            with self.assertRaises(mi.MissionError, msg=str(invalide)):
                self.traiter(**self.avis(cas, **invalide))

        def juger(choix):
            try:
                return self.traiter(**self.avis(cas, choix=choix))
            except mi.MissionError as exc:
                return exc.code

        with ThreadPoolExecutor(max_workers=2) as pool:
            verdicts = list(pool.map(juger, ["a", "b"]))
        self.assertIn("conflit", verdicts)
        v1, = [v for v in verdicts if isinstance(v, dict)]
        self.assertEqual(juger(v1["choix"]), v1)
        v2 = self.traiter(**self.avis(cas, choix="aucun", motif="incertain", revision=1))
        self.assertEqual(self.ouvrir(mid)["verdicts"], [v2, v1])
        self.assertEqual(self.liste()[0]["verdict"], v2)
        self.assertEqual(len(self.evenements("laboratoire_decision")), 2)
        self.assertEqual(atelier.lire(self.org, "accueil")["versions"], [])

    def test_isolation_mission_etrangere_carte_supprimee_et_absence_de_reutilisation(self):
        mid = self.lancer()
        autre = mi.creer_organisation("Autre")
        for org, espace in ((autre, "accueil"), (self.org, "Autre")):
            self.assertEqual(laboratoire_resultats.lire(org, espace)["essais"], [])
            for d in ({"action": "ouvrir", "mission_id": mid}, {"action": "preparer", "plan": self.plan},
                      {"action": "decider", "mission_id": mid, "revision": 0, "empreinte": "1" * 64,
                       "choix": "a", "motif": "preuves"}):
                with self.assertRaises(mi.MissionError):
                    laboratoire.traiter(org, {**d, "espace": espace})
        with self.assertRaises(mi.MissionError):
            mi.board_ajouter(self.org, "Autre", "mission", "", auteur="test", mission_id=mid)
        _, externe = self.mission("Ordinaire")
        with self.assertRaises(mi.MissionError):
            self.ouvrir(externe)
        _sql(self.org, "UPDATE board_objets SET supprime=1 WHERE id=?", (self.source,))
        self.assertEqual(self.liste(), [])
        with self.assertRaises(mi.MissionError):
            self.ouvrir(mid)

    def test_artefacts_expurges_tronques_et_empreinte_reverifiee(self):
        mid = self.lancer()
        texte = RAPPORT + " https://exemple:confidentiel@example.org/ " + "mot " * 7000
        for _ in range(2):
            env = mi.reclamer(self.rid, self.secret)
            mi.rendre_resultat(self.rid, self.secret, proto.resultat(env, "reussi", contenu=texte))
        resultat = self.ouvrir(mid)
        self.assertNotIn("confidentiel", str(resultat))
        self.assertTrue(resultat["rapports"][0]["tronque"])
        with self.assertRaises(mi.MissionError):
            self.traiter(**self.avis(resultat))
        _sql(self.org, "UPDATE artefacts SET contenu=? WHERE mission_id=?", (RAPPORT, mid))
        with self.assertRaises(mi.MissionError):
            self.ouvrir(mid)

    def test_rapport_refuse_visible_et_decision_impossible(self):
        mid = self.lancer()
        env = mi.reclamer(self.rid, self.secret)
        mi.rendre_resultat(self.rid, self.secret, proto.resultat(env, "reussi", contenu="Trop court"))
        self.cr.tour()
        cas = self.ouvrir(mid)
        self.assertEqual(cas["statut"], "FAILED")
        self.assertCountEqual([r["revue"] for r in cas["rapports"]], ["acceptee", "refusee"])
        with self.assertRaises(mi.MissionError):
            self.traiter(**self.avis(cas))

    def test_le_laboratoire_ne_delegue_pas_et_ne_nourrit_pas_le_journal_de_memoire(self):
        from jarvis import journal_memoire

        mid = self.lancer()
        env = mi.reclamer(self.rid, self.secret)
        with self.assertRaisesRegex(mi.MissionError, "deux variantes"):
            mi.deleguer(self.org, env["tache_id"], {"capacites": ["analyse"]}, demandeur="test")
        marqueur = "Information réservée à l’essai"
        r = proto.resultat(env, "reussi", contenu=RAPPORT + marqueur, frustration=marqueur,
                           outils=[{"outil": "test", "detail": marqueur}])
        mi.rendre_resultat(self.rid, self.secret, r)
        autre = mi.reclamer(self.rid, self.secret)
        mi.rendre_resultat(self.rid, self.secret, proto.resultat(autre, "echec", erreur=marqueur))
        self.assertIn(marqueur, str(self.ouvrir(mid)))
        for publication in (mi.mission(self.org, mid), mi.inspecter(self.org, mid), mi.evenements(self.org),
                            mi.board(self.org, "accueil"), board.objets(self.org, "accueil")):
            self.assertNotIn(marqueur, str(publication))
        self.assertNotIn("piégés", str(mi.inspecter(self.org, mid)))
        self.assertEqual(journal_memoire.lire(self.org, "accueil")["entrees"], [])
        self.assertEqual(self.evenements("frustration_declaree"), [])
        self.assertEqual(self.evenements("outils"), [])


class ApiLaboratoireTest(unittest.TestCase):
    setUp = test_studio.StudioTest.setUp
    tearDown = test_studio.StudioTest.tearDown
    req = test_studio.StudioTest.req
    connecter = test_studio.StudioTest.connecter

    def test_session_origine_projet_lancement_unique_et_relecture(self):
        url = ROUTE + "?espace=accueil"
        source = mi.board_ajouter(self.org, "accueil", "note", "Budget du pilote", auteur="test", analyser=False)
        plan = protocole(source["objet_id"])
        d = {**ACTION, "plan": plan}
        self.assertEqual(self.req("GET", url)[0], 401)
        self.assertEqual(self.req("POST", ROUTE, d)[0], 401)
        self.connecter()
        for suffixe in ("", "?espace=", "?espace=a&espace=b", "?espace=a&tenant=autre"):
            self.assertEqual(self.req("GET", ROUTE + suffixe)[0], 400)
        self.assertEqual(self.req("POST", url, d)[0], 400)
        self.assertEqual(self.req("POST", ROUTE, d, ecriture=False)[0], 403)
        self.assertEqual(self.req("POST", ROUTE, d, entetes={"Origin": "https://autre.example"})[0], 403)
        code, apercu, _ = self.req("POST", ROUTE, d)
        self.assertEqual(code, 200, apercu)
        self.assertEqual(self.req("GET", url)[1]["essais"], [])
        lancement = accord(plan, apercu)
        code, reponse, _ = self.req("POST", ROUTE, lancement)
        self.assertEqual(code, 201, reponse)
        self.assertTrue(self.req("POST", ROUTE, lancement)[1]["doublon"])
        mid = reponse["mission_id"]
        self.assertEqual(self.req("GET", url)[1]["essais"][0]["mission_id"], mid)
        ouverture = {"action": "ouvrir", "mission_id": mid}
        self.assertEqual(self.req("POST", ROUTE, {**ouverture, "espace": "ailleurs"})[0], 404)
        self.assertEqual(self.req("POST", ROUTE, {**ouverture, "espace": "accueil"})[1]["plan"], plan)
