"""Contrôle des automatisations sur une base PostgreSQL jetable et un SQLite isolé."""

import sys
import unittest
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "tests"))
import test_controle_pg as pg  # environnement isolé et détection de PostgreSQL
import test_missions
from jarvis import missions


@unittest.skipUnless(pg.DISPONIBLE, pg.RAISON)
class MigrationAutomatisationsTest(unittest.TestCase):
    def setUp(self):
        self.base = f"jarvis_auto_{uuid4().hex[:12]}_test"
        self.addCleanup(pg.admin.supprimer_base, self.base)
        self.dsn = pg.admin.preparer(self.base)
        self.addCleanup(missions.utiliser, missions.backend())
        missions.utiliser(None)
        test_missions._reinitialiser()
        self.addCleanup(test_missions._reinitialiser)
        self.org = missions.tenant_local()
        self.source = missions.board_ajouter(self.org, "Atelier", "note", "Rapport", auteur="test",
                                             analyser=False)["objet_id"]

    def importer(self):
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
        bilan = pg.admin.migrer_depuis_sqlite(missions.chemin_base(), self.base)
        self.assertEqual((bilan["board_automatisations"], bilan["board_executions"]), (1, 1))

    def test_sqlite_sans_automatisations_conserve_la_carte(self):
        with missions.transaction(self.org) as c:
            c.execute("DROP TABLE board_executions")
            c.execute("DROP TABLE board_automatisations")
        bilan = pg.admin.migrer_depuis_sqlite(missions.chemin_base(), self.base)
        self.assertEqual((bilan["board_automatisations"], bilan["board_executions"]), (0, 0))
        with pg.psycopg.connect(self.dsn) as c:
            c.execute("SELECT set_config('jarvis.tenant_id', %s, false)", (self.org,))
            self.assertEqual(c.execute("SELECT id FROM board_objets").fetchall(), [(self.source,)])
        # Une réouverture locale crée également les deux tables, sans changer la carte du projet.
        with missions.transaction(self.org) as c:
            self.assertEqual(c.execute("SELECT id FROM board_objets").fetchone()["id"], self.source)
            for table in ("board_automatisations", "board_executions"):
                self.assertEqual(c.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], 0)

    def test_preparation_rejouable_et_donnees_migrees(self):
        with pg.psycopg.connect(pg.admin.dsn_admin(self.base)) as c:
            c.execute("DROP TABLE board_executions, board_automatisations")
        pg.admin.preparer(self.base)
        self.importer()
        pg.admin.preparer(self.base)
        with pg.psycopg.connect(self.dsn) as c:
            c.execute("SELECT set_config('jarvis.tenant_id', %s, false)", (self.org,))
            self.assertEqual(c.execute("SELECT source_id, roles, version FROM board_automatisations").fetchall(),
                             [(self.source, '["qualite"]', 2)])
            self.assertEqual(c.execute("SELECT automatisation_id, statut, mission_id, maj "
                                       "FROM board_executions").fetchall(),
                             [("a", "validation", None, 12.5)])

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
