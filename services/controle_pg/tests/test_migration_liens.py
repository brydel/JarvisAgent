"""Migrations des règles d'aiguillage sur une base PostgreSQL jetable."""

import sys
import unittest
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "tests"))
import test_controle_pg as pg  # environnement isolé et détection de PostgreSQL
import test_missions
from jarvis import board, missions


@unittest.skipUnless(pg.DISPONIBLE, pg.RAISON)
class MigrationLiensTest(unittest.TestCase):
    def setUp(self):
        self.base = f"jarvis_liens_{uuid4().hex[:12]}_test"
        self.addCleanup(pg.admin.supprimer_base, self.base)
        pg.admin.preparer(self.base)

    def connexion(self):
        return pg.psycopg.connect(pg.admin.dsn_admin(self.base))

    def test_preparation_rejouable_conserve_les_liens_anciens_et_conditionnels(self):
        with self.connexion() as c:
            # Reproduire la table installée avant les aiguillages, avec une relation déjà modifiée.
            c.execute("ALTER TABLE board_liens DROP COLUMN regle")
            c.execute("INSERT INTO board_liens (id, tenant_id, espace, source_id, cible_id, style, version, cree, maj) "
                      "VALUES ('lien', 'tenant', 'atelier', 'a', 'b', 'alimente', 7, 1, 2)")
        pg.admin.preparer(self.base)
        with self.connexion() as c:
            self.assertEqual(c.execute("SELECT version, regle FROM board_liens").fetchone(), (7, ""))
            c.execute("UPDATE board_liens SET regle='p1:oui', version=8")
        pg.admin.preparer(self.base)
        with self.connexion() as c:
            self.assertEqual(c.execute("SELECT version, regle FROM board_liens").fetchone(), (8, "p1:oui"))
            with self.assertRaises(pg.psycopg.errors.NotNullViolation), c.transaction():
                c.execute("UPDATE board_liens SET regle=NULL")

    def migrer(self, regle):
        self.addCleanup(missions.utiliser, missions.backend())
        missions.utiliser(None)
        test_missions._reinitialiser()
        self.addCleanup(test_missions._reinitialiser)
        org = missions.tenant_local()
        a, b = [missions.board_ajouter(org, "atelier", "note", texte, auteur="test", analyser=False)["objet_id"]
                for texte in ("Source", "Destination")]
        lien = board.lier(org, "atelier", a, b, style="alimente", par="test")
        with missions.transaction(org) as c:
            if regle is None:
                c.execute("ALTER TABLE board_liens DROP COLUMN regle")
            else:
                c.execute("UPDATE board_liens SET regle=? WHERE id=?", (regle, lien))
        bilan = pg.admin.migrer_depuis_sqlite(missions.chemin_base(), self.base)
        self.assertEqual(bilan["board_liens"], 1)
        with self.connexion() as c:
            self.assertEqual(c.execute("SELECT id, style, regle FROM board_liens").fetchone(),
                             (lien, "alimente", regle or ""))

    def test_sqlite_sans_colonne_regle(self):
        self.migrer(None)

    def test_sqlite_avec_aiguillage(self):
        self.migrer("p1:oui")
