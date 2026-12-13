"""Publication et résolution des compétences de projet, sans agent ni accès externe."""

import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from threading import Barrier
from unittest import mock

import test_missions
from jarvis import atelier, missions as mi, secrets


def fiche(**champs):
    return {"nom": "Synthèse de lancement", "role": "redaction", "competence": "synthetiser",
            "consigne": "Résume les décisions et les échéances.", "mots": "lancement, équipe",
            "maximum": 60, "requis": "décision, responsable", "interdits": "peut-être", **champs}


def ref(v):
    return {"id": v["id"], "version": v["version"]}


def choix(v):
    return {"competence": v["competence"], "atelier": ref(v), "preuves": []}


class AtelierTest(test_missions.Base):
    def publier(self, origine=None, **champs):
        demande = {"espace": "accueil", "fiche": fiche(**champs)}
        if origine:
            demande["origine"] = ref(origine)
        return atelier.publier(self.org, demande)

    def versions(self):
        return atelier.lire(self.org, "accueil")["versions"]

    def rejet(self, code, fonction, *args, **kwargs):
        with self.assertRaises(mi.MissionError) as erreur:
            fonction(*args, **kwargs)
        self.assertEqual(erreur.exception.code, code)
        return str(erreur.exception)

    def simultanees(self, *demandes):
        barriere = Barrier(len(demandes), timeout=10)

        def lancer(d):
            barriere.wait()
            try:
                return self.publier(**d)
            except mi.MissionError as exc:
                return exc.code

        with ThreadPoolExecutor(max_workers=len(demandes)) as groupe:
            resultats = list(groupe.map(lancer, demandes))
        self.assertEqual(resultats.count("conflit"), len(demandes) - 1)
        gagnante, = [r for r in resultats if isinstance(r, dict)]
        return gagnante

    def test_normalisation_et_versions_epinglees_en_une_lecture(self):
        v1 = self.publier(nom="  Synthe\u0300se de lancement  ", mots="  lancement, e\u0301quipe  ")
        self.assertRegex(v1["id"], r"^CP-[0-9a-f]{12}$")
        self.assertEqual(v1, {**fiche(), "id": v1["id"], "version": 1, "cree": v1["cree"]})
        v2 = self.publier(v1, maximum=0, requis="", interdits="", mots="", role="recherche", competence="chiffrer")
        self.assertEqual((v2["id"], v2["version"]), (v1["id"], 2))
        self.assertEqual(self.versions(), [v2, v1])
        curseur = mi.curseur(self.org)
        with closing(mi._connecter(self.org)) as c:
            lecture = mock.Mock(wraps=c)
            memoire = {"qualite": {"competence": "auditer", "preuves": []}}
            self.assertEqual(atelier.resoudre(lecture, self.org, "accueil", memoire), {})
            lecture.execute.assert_not_called()
            memoire.update(redaction=choix(v1), recherche=choix(v2))
            self.assertEqual(atelier.resoudre(lecture, self.org, "accueil", memoire), {"redaction": v1, "recherche": v2})
            lecture.execute.assert_called_once()
            for role, entree in (("recherche", choix(v1)), ("redaction", {**choix(v1), "competence": "chiffrer"}),
                                 ("redaction", {**choix(v1), "atelier": {**ref(v1), "version": 3}})):
                self.rejet("conflit", atelier.resoudre, c, self.org, "accueil", {role: entree})
        self.assertEqual(mi.curseur(self.org), curseur)

    def test_isolement_strict_du_projet_et_de_l_organisation(self):
        v = self.publier()
        autre = mi.creer_organisation("Autre")
        for tenant, espace in ((self.org, "Autre"), (self.org, "accueil "), (autre, "accueil")):
            self.assertEqual(atelier.lire(tenant, espace), {"versions": []})
            with closing(mi._connecter(tenant)) as c:
                self.rejet("conflit", atelier.resoudre, c, tenant, espace, {"redaction": choix(v)})
            demande = {"espace": espace, "fiche": fiche()}
            self.rejet("conflit", atelier.publier, tenant, {**demande, "origine": ref(v)})
            nouvelle = atelier.publier(tenant, demande)
            self.assertEqual(atelier.lire(tenant, espace), {"versions": [nouvelle]})
        self.assertEqual(self.versions(), [v])

    def test_champs_exacts_et_references_strictement_typees(self):
        demande = {"espace": "accueil", "fiche": fiche()}
        for espace in ("", "  ", "projet\n", True, None):
            self.rejet("board", atelier.lire, self.org, espace)
            self.rejet("board", atelier.publier, self.org, {**demande, "espace": espace})
        for d in (None, [], {}, {"fiche": fiche()}, {**demande, "tenant_id": self.org},
                  {**demande, "fiche": {}}, {**demande, "fiche": None}):
            self.rejet("board", atelier.publier, self.org, d)
        r = {"id": "CP-0123456789ab", "version": 1}
        for origine in (None, [], {}, {**r, "outils": []}, {**r, "id": "CP-0123456789AB"},
                        {**r, "id": "CP-0123456789ab\n"}, *({**r, "version": n} for n in (0, 21, True, 1.0, "1"))):
            self.rejet("board", atelier.valider_reference, origine)
            self.rejet("board", atelier.publier, self.org, {**demande, "origine": origine})
        self.assertEqual(self.versions(), [])

    def test_criteres_distincts_et_textes_bornes_sans_commandes_ni_caracteres_invisibles(self):
        for changement in (
                {"outils": []}, {"role": []}, {"role": "assistant"}, {"competence": True}, {"competence": "inconnue"},
                {"maximum": True}, {"maximum": 1.0}, {"maximum": -1}, {"maximum": 1001}, {"nom": "ab"},
                {"nom": "x" * 57}, {"nom": "SYNTHÉTISER"}, {"consigne": "court"}, {"consigne": "x" * 241},
                {"mots": "x" * 101}, {"mots": False}, {"requis": "date, "}, {"interdits": ",clé"},
                {"requis": "Étape, etape"}, {"interdits": "DECISION"}, {"requis": "a,b,c,d,e,f,g"},
                {"interdits": "x" * 101}, {"nom": "\tNom"}, {"mots": "fin\n"}, {"nom": "t\u00a0itre"},
                {"consigne": "phrase\u200b cachée"}, {"consigne": "phrase\u034f cachée"},
                {"interdits": "texte\u202e"}, {"requis": "xxx<"}, {"consigne": "SOURCE>>>"}):
            with self.subTest(champs=changement):
                self.rejet("board", self.publier, **changement)
        self.assertEqual(self.versions(), [])
        self.publier(nom="é" * 56, maximum=1000, consigne="x" * 240, mots="a" * 100, requis="a,b,c,d,e,f")

    def test_secrets_refuses_a_la_publication_et_reverifies_avant_lecture_et_mission(self):
        jeton = "sk-" + "a" * 24
        for k in ("nom", "consigne", "requis", "interdits", "mots"):
            message = self.rejet("board", self.publier, **{k: jeton})
            self.assertNotIn(jeton, message)
        self.assertEqual(self.versions(), [])
        v = self.publier(mots="contenu sensible")
        with mock.patch.object(secrets, "valeurs_connues", return_value=["contenu sensible"]):
            self.assertNotIn("contenu sensible", self.rejet("conflit", self.versions))
            with closing(mi._connecter(self.org)) as c:
                self.rejet("conflit", atelier.resoudre, c, self.org, "accueil", {"redaction": choix(v)})

    def test_fiche_invalide_en_base_jamais_transmise(self):
        ident = "CP-000000000000"
        test_missions._sql(self.org, "INSERT INTO board_competences (tenant_id,espace,id,version,fiche,cree) "
                           "VALUES (?,?,?,?,?,?)", (self.org, "accueil", ident, 1, json.dumps(fiche(outils=[])), 1))
        self.rejet("conflit", self.versions)
        with closing(mi._connecter(self.org)) as c:
            memoire = {"redaction": choix({**fiche(), "id": ident, "version": 1})}
            self.rejet("conflit", atelier.resoudre, c, self.org, "accueil", memoire)

    def test_publications_concurrentes_nom_et_derniere_version_sous_verrou(self):
        v1 = self.simultanees({"nom": "Bilan projet"}, {"nom": "bilan PROJET"})
        v2 = self.simultanees({"origine": v1, "nom": "Bilan final"}, {"origine": v1, "nom": "Bilan annuel"})
        self.assertEqual((v2["id"], v2["version"]), (v1["id"], 2))
        self.rejet("conflit", self.publier, v1, nom="Autre")
        self.rejet("conflit", self.publier, nom=v2["nom"].upper())
        autre = self.publier(nom=v1["nom"])
        self.rejet("conflit", self.publier, autre, nom=v2["nom"])
        self.assertEqual(self.versions(), [autre, v2, v1])

    def test_limites_par_projet_et_par_fiche_y_compris_en_concurrence(self):
        for i in range(31):
            self.publier(nom=f"Fiche {i}")
        derniere = self.simultanees({"nom": "Dernière place"}, {"nom": "Autre candidature"})
        self.rejet("conflit", self.publier, nom="Au-delà de la limite")
        for i in range(2, 21):
            derniere = self.publier(derniere, maximum=i, nom=derniere["nom"])
            self.assertEqual(derniere["version"], i)
        self.rejet("conflit", self.publier, derniere)
        self.assertEqual(len(self.versions()), 31 + 20)

    def test_ordre_stable_en_cas_d_horloge_identique(self):
        with mock.patch.object(atelier.time, "time", return_value=1000.0):
            a = self.publier(nom="Fiche A")
            b = self.publier(nom="Fiche B")
            c = self.publier(a, nom="Fiche A")
        self.assertEqual(self.versions(), sorted([a, b, c], key=lambda v: (v["id"], -v["version"])))
