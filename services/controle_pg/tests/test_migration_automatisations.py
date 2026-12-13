"""Contrôle des automatisations sur une base PostgreSQL jetable et un SQLite isolé."""

import json
import sys
import unittest
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "tests"))
import test_controle_pg as pg  # environnement isolé et détection de PostgreSQL
import test_missions
from jarvis import missions


ORCHESTRE = '{"dependances":{"qualite":[]},"parallele":1,"budget":2,"autonomie":"vague"}'


class BaseSQLite(unittest.TestCase):
    def setUp(self):
        self.addCleanup(missions.utiliser, missions.backend())
        missions.utiliser(None)
        test_missions._reinitialiser()
        self.addCleanup(test_missions._reinitialiser)
        self.org = missions.tenant_local()
        self.source = missions.board_ajouter(self.org, "Atelier", "note", "Rapport", auteur="test",
                                             analyser=False)["objet_id"]

    def remplir(self, orchestre=""):
        with missions.transaction(self.org) as c:
            c.execute("INSERT INTO board_automatisations "
                      "(id, tenant_id, espace, source_id, nom, declencheur, mode, conditions, roles, "
                      "active, version, cree, maj) VALUES ('a', ?, 'Atelier', ?, 'Relire', 'manuel', "
                      "'toutes', '[]', ?, 1, 2, 10, 11)",
                      (self.org, self.source, '["qualite"]'))
            c.execute("INSERT INTO board_executions "
                      "(id, tenant_id, espace, automatisation_id, cle, statut, etape, version, instantane, "
                      "missions, cree, maj) VALUES ('e', ?, 'Atelier', 'a', 'unique', 'validation', "
                      "0, 1, '{}', '[]', 12, 12.5)", (self.org,))
            if orchestre is None:  # version précédente, avec une validation en attente
                c.execute("ALTER TABLE board_automatisations DROP COLUMN orchestre")
                c.execute("UPDATE meta SET valeur='2' WHERE cle='schema_ajouts'")
            elif orchestre:
                c.execute("UPDATE board_automatisations SET orchestre=?", (orchestre,))


class MigrationOrchestreSQLiteTest(BaseSQLite):
    def test_reouverture_conserve_le_parcours_et_la_validation(self):
        self.remplir(orchestre=None)
        with missions.transaction(self.org) as c:
            meta = dict(c.execute("SELECT cle, valeur FROM meta"))
            self.assertEqual((meta["schema_version"], meta["schema_ajouts"]), ("4", str(missions.AJOUTS_VERSION)))
            plan = c.execute("SELECT source_id, roles, version, orchestre FROM board_automatisations").fetchone()
            self.assertEqual(tuple(plan), (self.source, '["qualite"]', 2, ""))
            attente = c.execute("SELECT automatisation_id, statut, maj FROM board_executions").fetchone()
            self.assertEqual(tuple(attente), ("a", "validation", 12.5))


@unittest.skipUnless(pg.DISPONIBLE, pg.RAISON)
class MigrationAutomatisationsTest(BaseSQLite):
    def setUp(self):
        super().setUp()
        self.base = f"jarvis_auto_{uuid4().hex[:12]}_test"
        self.addCleanup(pg.admin.supprimer_base, self.base)
        self.dsn = pg.admin.preparer(self.base)

    def importer(self, orchestre=""):
        self.remplir(orchestre)
        bilan = pg.admin.migrer_depuis_sqlite(missions.chemin_base(), self.base)
        self.assertEqual((bilan["board_automatisations"], bilan["board_executions"]), (1, 1))

    def test_sqlite_sans_automatisations_conserve_la_carte(self):
        with missions.transaction(self.org) as c:
            c.execute("DROP TABLE board_executions")
            c.execute("DROP TABLE board_automatisations")
            c.execute("DROP TABLE board_competences")
        bilan = pg.admin.migrer_depuis_sqlite(missions.chemin_base(), self.base)
        self.assertEqual((bilan["board_automatisations"], bilan["board_executions"]), (0, 0))
        self.assertEqual(bilan["board_competences"], 0)
        with pg.psycopg.connect(self.dsn) as c:
            c.execute("SELECT set_config('jarvis.tenant_id', %s, false)", (self.org,))
            self.assertEqual(c.execute("SELECT id FROM board_objets").fetchall(), [(self.source,)])
        # Une réouverture locale crée également les tables, sans changer la carte du projet.
        with missions.transaction(self.org) as c:
            self.assertEqual(c.execute("SELECT id FROM board_objets").fetchone()["id"], self.source)
            for table in ("board_automatisations", "board_executions", "board_competences"):
                self.assertEqual(c.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], 0)

    def test_versions_atelier_migrees_et_isolees_en_ajout_seul(self):
        autre = missions.creer_organisation("Autre")
        with missions.transaction(self.org) as c:
            # Même identifiant et mêmes versions dans deux projets et deux organisations.
            for org, espace, version, nom in ((self.org, "A", 1, "Été"), (self.org, "A", 2, "Hiver"),
                                              (self.org, "B", 1, "Autre projet"), (autre, "A", 1, "Privé")):
                c.execute("INSERT INTO board_competences VALUES (?, ?, 'CP-0123456789ab', ?, ?, 12.5)",
                          (org, espace, version, json.dumps({"nom": nom}, ensure_ascii=False)))
        with pg.psycopg.connect(pg.admin.dsn_admin(self.base)) as c:
            c.execute("DROP TABLE board_competences")
        pg.admin.preparer(self.base)
        bilan = pg.admin.migrer_depuis_sqlite(missions.chemin_base(), self.base)
        self.assertEqual(bilan["board_competences"], 4)
        pg.admin.preparer(self.base)
        with pg.psycopg.connect(self.dsn, autocommit=True) as c:
            lecture = "SELECT espace, version, fiche, cree FROM board_competences ORDER BY espace, version"
            self.assertEqual(c.execute(lecture).fetchall(), [])
            c.execute("SELECT set_config('jarvis.tenant_id', %s, false)", (self.org,))
            self.assertEqual(c.execute(lecture).fetchall(),
                             [("A", 1, '{"nom": "Été"}', 12.5), ("A", 2, '{"nom": "Hiver"}', 12.5),
                              ("B", 1, '{"nom": "Autre projet"}', 12.5)])
            ajout = "INSERT INTO board_competences VALUES (%s, 'A', 'CP-0123456789ab', %s, '{}', 13)"
            with self.assertRaises(pg.psycopg.errors.InsufficientPrivilege):
                c.execute(ajout, (autre, 2))
            with self.assertRaises(pg.psycopg.errors.UniqueViolation):
                c.execute(ajout, (self.org, 1))
            with self.assertRaises(pg.psycopg.errors.CheckViolation):
                c.execute(ajout, (self.org, 21))
            self.assertEqual(c.execute(ajout, (self.org, 3)).rowcount, 1)
            for requete in ("UPDATE board_competences SET fiche='{}'", "DELETE FROM board_competences",
                            "TRUNCATE board_competences"):
                with self.subTest(sql=requete), self.assertRaises(pg.psycopg.errors.InsufficientPrivilege):
                    c.execute(requete)

    def test_preparation_rejouable_et_donnees_migrees(self):
        with pg.psycopg.connect(pg.admin.dsn_admin(self.base)) as c:
            c.execute("DROP TABLE board_executions, board_automatisations")
        pg.admin.preparer(self.base)
        self.importer(ORCHESTRE)
        pg.admin.preparer(self.base)
        with pg.psycopg.connect(self.dsn) as c:
            c.execute("SELECT set_config('jarvis.tenant_id', %s, false)", (self.org,))
            self.assertEqual(c.execute("SELECT source_id, roles, version, orchestre FROM board_automatisations").fetchall(),
                             [(self.source, '["qualite"]', 2, ORCHESTRE)])
            self.assertEqual(c.execute("SELECT automatisation_id, statut, mission_id, maj "
                                       "FROM board_executions").fetchall(),
                             [("a", "validation", None, 12.5)])

    def test_import_sqlite_et_mise_a_jour_postgresql_sans_colonne_orchestre(self):
        self.importer(orchestre=None)
        with pg.psycopg.connect(pg.admin.dsn_admin(self.base)) as c:
            self.assertEqual(c.execute("SELECT orchestre FROM board_automatisations").fetchall(), [("",)])
            c.execute("ALTER TABLE board_automatisations DROP COLUMN orchestre")
        pg.admin.preparer(self.base)
        with pg.psycopg.connect(self.dsn) as c:
            c.execute("SELECT set_config('jarvis.tenant_id', %s, false)", (self.org,))
            self.assertEqual(c.execute("SELECT a.roles, a.version, a.orchestre, e.statut FROM board_automatisations a "
                                       "JOIN board_executions e ON e.automatisation_id=a.id").fetchall(),
                             [('["qualite"]', 2, "", "validation")])

    def test_isolation_des_lectures_et_ecritures_sans_droit_de_suppression(self):
        autre = missions.creer_organisation("Autre")
        self.importer()
        with pg.psycopg.connect(self.dsn, autocommit=True) as c:
            for table in ("board_automatisations", "board_executions"):
                c.execute("SELECT set_config('jarvis.tenant_id', %s, false)", (autre,))
                self.assertEqual(c.execute(f"SELECT id FROM {table}").fetchall(), [])
                self.assertEqual(c.execute(f"UPDATE {table} SET version=3").rowcount, 0)
                c.execute("SELECT set_config('jarvis.tenant_id', %s, false)", (self.org,))
                self.assertEqual(c.execute(f"UPDATE {table} SET version=3").rowcount, 1)
                with self.assertRaises(pg.psycopg.errors.InsufficientPrivilege):
                    c.execute(f"UPDATE {table} SET tenant_id=%s", (autre,))
                with self.assertRaises(pg.psycopg.errors.InsufficientPrivilege):
                    c.execute(f"DELETE FROM {table}")

    def test_execution_liee_au_projet_unique_en_cours_et_non_rejouable(self):
        self.importer()
        with pg.psycopg.connect(self.dsn, autocommit=True) as c:
            c.execute("SELECT set_config('jarvis.tenant_id', %s, false)", (self.org,))
            with self.assertRaises(pg.psycopg.errors.UniqueViolation):
                c.execute("INSERT INTO board_automatisations "
                          "(id, tenant_id, espace, source_id, nom, declencheur, mode, conditions, "
                          "roles, active, version, cree, maj) "
                          "SELECT 'doublon', tenant_id, espace, source_id, nom, declencheur, mode, conditions, "
                          "roles, active, version, cree, maj FROM board_automatisations")
            with self.assertRaises(pg.psycopg.errors.ForeignKeyViolation):
                c.execute("UPDATE board_executions SET espace='Autre'")
            ajouter = ("INSERT INTO board_executions "
                       "(id, tenant_id, espace, automatisation_id, cle, statut, etape, version, instantane, "
                       "missions, cree, maj) VALUES ('suite', %s, 'Atelier', 'a', %s, 'en_cours', 0, 1, '{}', '[]', 13, 13)")
            with self.assertRaises(pg.psycopg.errors.UniqueViolation):
                c.execute(ajouter, (self.org, "suivante"))
            c.execute("UPDATE board_executions SET statut='terminee'")
            with self.assertRaises(pg.psycopg.errors.UniqueViolation):
                c.execute(ajouter, (self.org, "unique"))
            self.assertEqual(c.execute(ajouter, (self.org, "suivante")).rowcount, 1)
