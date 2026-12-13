"""Mise à niveau et protection des versions de compétences sur le poste local."""

import sqlite3

import test_missions
from jarvis import missions


class AtelierSQLiteTest(test_missions.Base):
    def test_reouverture_du_poste_avant_et_apres_publication(self):
        carte = missions.board_ajouter(self.org, "A", "note", "Rapport", auteur="test", analyser=False)
        with missions.transaction(self.org) as c:
            c.execute("DROP TABLE board_competences")  # poste antérieur à l'atelier
        with missions.transaction(self.org) as c:
            self.assertEqual(c.execute("SELECT id FROM board_objets").fetchone()["id"], carte["objet_id"])
            for espace, version in (("A", 1), ("A", 2), ("B", 1)):
                c.execute("INSERT INTO board_competences VALUES (?, ?, 'CP-0123456789ab', ?, '{}', 1.5)",
                          (self.org, espace, version))
            c.execute("DROP TRIGGER board_competences_modification")  # préparation à rejouer
        with missions.transaction(self.org) as c:
            with self.assertRaises(sqlite3.IntegrityError):
                c.execute("UPDATE board_competences SET fiche='{}'")
            lignes = c.execute("SELECT espace, version FROM board_competences ORDER BY espace, version")
            self.assertEqual([tuple(r) for r in lignes], [("A", 1), ("A", 2), ("B", 1)])

    def test_versions_bornees_et_immuables_meme_en_remplacement(self):
        with missions.transaction(self.org) as c:
            ajout = "INSERT INTO board_competences VALUES (?, 'A', 'CP-0123456789ab', ?, '{}', 1.5)"
            for version in (0, 1.5, 21):
                with self.assertRaises(sqlite3.IntegrityError):
                    c.execute(ajout, (self.org, version))
            c.execute(ajout, (self.org, 1))
            for requete in ("UPDATE board_competences SET version=2", "DELETE FROM board_competences",
                            "INSERT OR REPLACE INTO board_competences "
                            "SELECT tenant_id, espace, id, version, '{}', 2 FROM board_competences"):
                with self.subTest(sql=requete), self.assertRaises(sqlite3.IntegrityError):
                    c.execute(requete)
            self.assertEqual(tuple(c.execute("SELECT version, cree FROM board_competences").fetchone()), (1, 1.5))
