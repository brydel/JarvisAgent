"""Moteur de missions durable (Jarvis Next, jalon M1) : missions, tâches, baux, tentatives, artefacts, Board.

Source de vérité d'une mission : cette base, jamais le navigateur ni la conversation d'un modèle. Tout changement
d'état passe par `_transition`, qui refuse une transition illégale et écrit l'événement correspondant DANS LA MÊME
TRANSACTION (journal ordonné par numéro de séquence, lu par le Studio et la reprise).

Garanties visées, chacune couverte par tests/test_missions.py :
- une tâche n'est confiée qu'à un exécutant authentifié du MÊME tenant (le tenant vient de son enrôlement, pas de
  ce qu'il affirme), et seulement si ses capacités couvrent celles de la tâche ;
- chaque prise de bail incrémente un jeton de clôture : le résultat d'un exécutant qui a perdu son bail (plantage,
  coupure réseau, délai dépassé) est refusé ; un résultat rejoué (même clé d'idempotence) est acquitté sans effet ;
- un artefact par tâche au plus (contrainte d'unicité) : pas de travail terminé dupliqué ;
- la politique (niveaux L0–L4) est appliquée ici, par du code : L3/L4 attendent toujours une approbation humaine,
  liée à l'empreinte du travail approuvé ; ni un exécutant ni le demandeur ne peuvent approuver ;
- le routage refuse une connexion fournisseur non admise pour le profil de déploiement, et une connexion payante
  sans budget d'inférence positif (zéro par défaut), AVANT l'envoi ; sans fournisseur, la tâche attend
  (WAITING_PROVIDER) sans consommer d'essai ;
- une sous-tâche ne peut pas élargir les droits de sa tâche parente (niveau, capacités) ; profondeur et largeur
  de délégation bornées.

Stockage : SQLite (bibliothèque standard), fichier missions.db sous l'état de Jarvis, transactions BEGIN IMMEDIATE.
Le schéma porte un tenant_id partout pour pouvoir passer à PostgreSQL (RLS) sans le redessiner : voir
docs/jarvis-next/MISSION_ENGINE.md. Limite honnête : sur ce poste, la base appartient au même utilisateur Linux
que les agents ; l'isolation réelle viendra du plan de contrôle séparé (M3).
"""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import sys
import threading
import time
import unicodedata
from pathlib import Path
from typing import Callable, Iterator

from . import board_tableau, config, outbox, protocole_executant as proto

SCHEMA_VERSION = 4  # 4 : intentions outbox et reçus inbox durables (ajouts seulement)
FICHIER = "missions.db"

TENANT_LOCAL = "ORG-personnel"

# --- États et transitions légales -------------------------------------------------

CREATED, VALIDATED, WAITING_APPROVAL, QUEUED = "CREATED", "VALIDATED", "WAITING_APPROVAL", "QUEUED"
WAITING_PROVIDER, LEASED, RUNNING, REVIEW = "WAITING_PROVIDER", "LEASED", "RUNNING", "REVIEW"
RETRY_SCHEDULED, SUCCEEDED, FAILED = "RETRY_SCHEDULED", "SUCCEEDED", "FAILED"
CANCELLED, EXPIRED = "CANCELLED", "EXPIRED"

TERMINAUX = frozenset({SUCCEEDED, FAILED, CANCELLED, EXPIRED})

TRANSITIONS: dict[str, frozenset[str]] = {
    CREATED: frozenset({VALIDATED, FAILED, CANCELLED}),
    VALIDATED: frozenset({QUEUED, WAITING_APPROVAL, CANCELLED}),
    WAITING_APPROVAL: frozenset({QUEUED, CANCELLED, EXPIRED}),
    QUEUED: frozenset({LEASED, WAITING_PROVIDER, CANCELLED, EXPIRED}),
    WAITING_PROVIDER: frozenset({QUEUED, CANCELLED, EXPIRED}),
    LEASED: frozenset({RUNNING, RETRY_SCHEDULED, WAITING_PROVIDER, FAILED, CANCELLED}),
    RUNNING: frozenset({REVIEW, RETRY_SCHEDULED, WAITING_PROVIDER, FAILED, CANCELLED}),
    REVIEW: frozenset({SUCCEEDED, FAILED, RETRY_SCHEDULED}),
    RETRY_SCHEDULED: frozenset({QUEUED, CANCELLED, EXPIRED}),
    SUCCEEDED: frozenset(),
    FAILED: frozenset(),
    CANCELLED: frozenset(),
    EXPIRED: frozenset(),
}

# --- Politique : niveaux d'autonomie ------------------------------------------------

NIVEAUX = proto.NIVEAUX
AUTO_PAR_DEFAUT = ("L0", "L1")
JAMAIS_AUTO = ("L3", "L4")  # constante du code : aucun réglage ne rend L3/L4 automatiques

# --- Profils de déploiement et éligibilité des connexions fournisseurs ----------------

PROFILS = ("PERSONAL_LOCAL", "CUSTOMER_OWNED_RUNNER", "COMMERCIAL_HOSTED")
# mode d'authentification → profils où la connexion peut servir (docs/jarvis-next/COMMERCIAL_COMPLIANCE.md)
ELIGIBILITE = {
    "abonnement": ("PERSONAL_LOCAL", "CUSTOMER_OWNED_RUNNER"),  # session du propriétaire de la machine, sur sa machine
    "api": ("PERSONAL_LOCAL", "CUSTOMER_OWNED_RUNNER", "COMMERCIAL_HOSTED"),
    "factice": ("PERSONAL_LOCAL", "CUSTOMER_OWNED_RUNNER", "COMMERCIAL_HOSTED"),
}

# --- Bornes -----------------------------------------------------------------------

BAIL_S = 120
ESSAIS_MAX = 3
INDISPONIBILITE_S = 900
REVERIFICATION_S = 300
PROFONDEUR_MAX = 3
LARGEUR_MAX = 8
TACHES_PAR_MISSION_MAX = 50


class MissionError(Exception):
    """Erreur métier lisible (code court + message en français)."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class TransitionInterdite(MissionError):
    def __init__(self, de: str, vers: str):
        super().__init__("transition", f"transition interdite : {de} → {vers}")


# --- Base ---------------------------------------------------------------------------

_SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS organisations (
    id TEXT PRIMARY KEY, nom TEXT NOT NULL, cree REAL NOT NULL);
CREATE TABLE IF NOT EXISTS reglages_tenant (
    tenant_id TEXT PRIMARY KEY REFERENCES organisations(id),
    niveaux_auto TEXT NOT NULL, budget_inference_centimes INTEGER NOT NULL DEFAULT 0,
    consomme_centimes INTEGER NOT NULL DEFAULT 0, arret_urgence INTEGER NOT NULL DEFAULT 0,
    board_auto_analyse INTEGER NOT NULL DEFAULT 1, board_actions_auto INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS executants (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES organisations(id), nom TEXT NOT NULL,
    secret_empreinte TEXT NOT NULL, capacites TEXT NOT NULL, fournisseurs TEXT NOT NULL,
    profil TEXT NOT NULL, version TEXT NOT NULL DEFAULT '', systeme TEXT NOT NULL DEFAULT '',
    revoque INTEGER NOT NULL DEFAULT 0, dernier_signe REAL, cree REAL NOT NULL);
CREATE TABLE IF NOT EXISTS connexions (
    tenant_id TEXT NOT NULL REFERENCES organisations(id), fournisseur TEXT NOT NULL,
    mode_auth TEXT NOT NULL, payant INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
    indisponible_jusqua REAL NOT NULL DEFAULT 0, raison TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (tenant_id, fournisseur));
CREATE TABLE IF NOT EXISTS missions (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES organisations(id), objectif TEXT NOT NULL,
    source TEXT NOT NULL, demandeur TEXT NOT NULL, statut TEXT NOT NULL, correlation_id TEXT NOT NULL,
    cle_idempotence TEXT, cree REAL NOT NULL, maj REAL NOT NULL,
    UNIQUE (tenant_id, cle_idempotence));
CREATE TABLE IF NOT EXISTS taches (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, mission_id TEXT NOT NULL REFERENCES missions(id),
    parent_id TEXT REFERENCES taches(id), profondeur INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL, niveau TEXT NOT NULL, capacites TEXT NOT NULL, fournisseur TEXT NOT NULL,
    travail TEXT NOT NULL, statut TEXT NOT NULL, essais INTEGER NOT NULL DEFAULT 0,
    essais_max INTEGER NOT NULL, delai_s INTEGER NOT NULL, echeance REAL,
    bail_executant TEXT, bail_jeton INTEGER NOT NULL DEFAULT 0, bail_expire REAL,
    tentative_id TEXT, fournisseur_choisi TEXT, prochaine_tentative REAL, raison TEXT NOT NULL DEFAULT '',
    cree REAL NOT NULL, maj REAL NOT NULL);
CREATE INDEX IF NOT EXISTS taches_file ON taches (tenant_id, statut, cree);
CREATE TABLE IF NOT EXISTS tentatives (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, tache_id TEXT NOT NULL REFERENCES taches(id),
    executant_id TEXT NOT NULL, bail_jeton INTEGER NOT NULL, fournisseur TEXT NOT NULL,
    cle_idempotence TEXT NOT NULL UNIQUE, debut REAL NOT NULL, fin REAL, issue TEXT, erreur TEXT);
CREATE TABLE IF NOT EXISTS approbations (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, tache_id TEXT NOT NULL REFERENCES taches(id),
    empreinte TEXT NOT NULL, demandeur TEXT NOT NULL, statut TEXT NOT NULL,
    decide_par TEXT, decide REAL, cree REAL NOT NULL);
CREATE TABLE IF NOT EXISTS artefacts (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, mission_id TEXT NOT NULL, tache_id TEXT NOT NULL,
    tentative_id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, contenu TEXT NOT NULL, empreinte TEXT NOT NULL,
    fournisseur TEXT NOT NULL, factice INTEGER NOT NULL, revue TEXT NOT NULL DEFAULT 'en_cours',
    cree REAL NOT NULL);
CREATE TABLE IF NOT EXISTS board_objets (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, espace TEXT NOT NULL, type TEXT NOT NULL,
    contenu TEXT NOT NULL, x REAL NOT NULL DEFAULT 0, y REAL NOT NULL DEFAULT 0,
    mission_id TEXT, auteur TEXT NOT NULL, cree REAL NOT NULL);
CREATE TABLE IF NOT EXISTS board_versions_texte (
    tenant_id TEXT NOT NULL, objet_id TEXT NOT NULL REFERENCES board_objets(id) ON DELETE CASCADE,
    version INTEGER NOT NULL, cree REAL NOT NULL, contenu TEXT NOT NULL,
    PRIMARY KEY (tenant_id, objet_id, version));
CREATE TABLE IF NOT EXISTS evenements (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, mission_id TEXT, tache_id TEXT,
    type TEXT NOT NULL, donnees TEXT NOT NULL, ts REAL NOT NULL);
CREATE INDEX IF NOT EXISTS evenements_tenant ON evenements (tenant_id, seq);
CREATE TABLE IF NOT EXISTS board_liens (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, espace TEXT NOT NULL, source_id TEXT NOT NULL,
    cible_id TEXT NOT NULL, libelle TEXT NOT NULL DEFAULT '', style TEXT NOT NULL DEFAULT 'defaut',
    supprime INTEGER NOT NULL DEFAULT 0, cree REAL NOT NULL, maj REAL NOT NULL, auteur TEXT NOT NULL DEFAULT 'humain');
CREATE TABLE IF NOT EXISTS board_assets (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, sha256 TEXT NOT NULL, mime TEXT NOT NULL, taille INTEGER NOT NULL,
    nom TEXT NOT NULL, fichier TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', vignette_id TEXT, cree REAL NOT NULL,
    UNIQUE (tenant_id, sha256));
CREATE TABLE IF NOT EXISTS board_commentaires (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, objet_id TEXT NOT NULL, auteur TEXT NOT NULL, texte TEXT NOT NULL,
    cree REAL NOT NULL);
CREATE TABLE IF NOT EXISTS conversation_fils (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES organisations(id), espace TEXT NOT NULL,
    titre TEXT NOT NULL, maj REAL NOT NULL, UNIQUE (tenant_id, espace, id));
CREATE INDEX IF NOT EXISTS conversation_fils_activite ON conversation_fils (tenant_id, espace, maj DESC, id DESC);
CREATE TABLE IF NOT EXISTS conversation_tours (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, espace TEXT NOT NULL, fil TEXT NOT NULL,
    mission_id TEXT NOT NULL UNIQUE REFERENCES missions(id), analyse_id TEXT NOT NULL UNIQUE REFERENCES taches(id),
    question TEXT NOT NULL, role TEXT NOT NULL, sources TEXT NOT NULL, cree REAL NOT NULL,
    tache_id TEXT REFERENCES board_objets(id), decision_id TEXT REFERENCES board_objets(id),
    FOREIGN KEY (tenant_id, espace, fil) REFERENCES conversation_fils(tenant_id, espace, id));
CREATE INDEX IF NOT EXISTS conversation_tours_fil ON conversation_tours (tenant_id, espace, fil, cree DESC, id DESC);
CREATE INDEX IF NOT EXISTS conversation_tours_tache ON conversation_tours (tenant_id, espace, tache_id)
    WHERE tache_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS board_automatisations (
    id TEXT PRIMARY KEY NOT NULL, tenant_id TEXT NOT NULL REFERENCES organisations(id), espace TEXT NOT NULL,
    source_id TEXT NOT NULL, nom TEXT NOT NULL, declencheur TEXT NOT NULL, mode TEXT NOT NULL,
    conditions TEXT NOT NULL, roles TEXT NOT NULL, active INTEGER NOT NULL, version INTEGER NOT NULL,
    cree REAL NOT NULL, maj REAL NOT NULL, orchestre TEXT NOT NULL DEFAULT '',
    UNIQUE (tenant_id, espace, source_id), UNIQUE (tenant_id, espace, id));
CREATE INDEX IF NOT EXISTS board_automatisations_activite ON board_automatisations (tenant_id, espace, maj);
CREATE TABLE IF NOT EXISTS board_executions (
    id TEXT PRIMARY KEY NOT NULL, tenant_id TEXT NOT NULL, espace TEXT NOT NULL, automatisation_id TEXT NOT NULL,
    cle TEXT NOT NULL, statut TEXT NOT NULL, etape INTEGER NOT NULL, version INTEGER NOT NULL,
    instantane TEXT NOT NULL, missions TEXT NOT NULL, mission_id TEXT,
    cree REAL NOT NULL, maj REAL NOT NULL,
    FOREIGN KEY (tenant_id, espace, automatisation_id) REFERENCES board_automatisations(tenant_id, espace, id),
    UNIQUE (tenant_id, automatisation_id, cle));
CREATE INDEX IF NOT EXISTS board_executions_activite ON board_executions (tenant_id, espace, maj);
CREATE INDEX IF NOT EXISTS board_executions_mission ON board_executions (tenant_id, mission_id);
CREATE UNIQUE INDEX IF NOT EXISTS board_executions_active ON board_executions (tenant_id, automatisation_id)
    WHERE statut IN ('validation', 'en_cours');

CREATE TABLE IF NOT EXISTS board_competences (
    tenant_id TEXT NOT NULL REFERENCES organisations(id), espace TEXT NOT NULL, id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (typeof(version)='integer' AND version BETWEEN 1 AND 20),
    fiche TEXT NOT NULL, cree REAL NOT NULL,
    PRIMARY KEY (tenant_id, espace, id, version)) WITHOUT ROWID;
-- Les plans peuvent rejouer une ancienne version. Même INSERT OR REPLACE doit préserver la fiche publiée.
CREATE TRIGGER IF NOT EXISTS board_competences_remplacement BEFORE INSERT ON board_competences
    WHEN EXISTS (SELECT 1 FROM board_competences WHERE tenant_id=NEW.tenant_id AND espace=NEW.espace
                 AND id=NEW.id AND version=NEW.version)
    BEGIN SELECT RAISE(ABORT, 'Version de compétence déjà publiée'); END;
CREATE TRIGGER IF NOT EXISTS board_competences_modification BEFORE UPDATE ON board_competences
    BEGIN SELECT RAISE(ABORT, 'Version de compétence immuable'); END;
CREATE TRIGGER IF NOT EXISTS board_competences_suppression BEFORE DELETE ON board_competences
    BEGIN SELECT RAISE(ABORT, 'Version de compétence immuable'); END;
-- Les références de la comparaison et les décisions humaines ne contiennent aucune copie des réponses.
CREATE TABLE IF NOT EXISTS board_evaluations (
    tenant_id TEXT NOT NULL REFERENCES organisations(id), espace TEXT NOT NULL,
    mission_id TEXT NOT NULL REFERENCES missions(id), source_id TEXT NOT NULL, carte_id TEXT NOT NULL,
    operation_id TEXT NOT NULL, empreinte TEXT NOT NULL, protocole TEXT NOT NULL, cree REAL NOT NULL,
    PRIMARY KEY (tenant_id, espace, mission_id), UNIQUE (tenant_id, espace, operation_id));
CREATE INDEX IF NOT EXISTS board_evaluations_projet ON board_evaluations (tenant_id, espace, cree, mission_id);
CREATE UNIQUE INDEX IF NOT EXISTS board_evaluations_mission ON board_evaluations (tenant_id, mission_id);
CREATE TABLE IF NOT EXISTS board_verdicts (
    tenant_id TEXT NOT NULL, espace TEXT NOT NULL, mission_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1), empreinte TEXT NOT NULL,
    choix TEXT NOT NULL, motif TEXT NOT NULL, cree REAL NOT NULL,
    PRIMARY KEY (tenant_id, espace, mission_id, revision),
    FOREIGN KEY (tenant_id, espace, mission_id) REFERENCES board_evaluations(tenant_id, espace, mission_id));
CREATE TRIGGER IF NOT EXISTS board_evaluations_remplacement BEFORE INSERT ON board_evaluations
    WHEN EXISTS (SELECT 1 FROM board_evaluations WHERE tenant_id=NEW.tenant_id
                 AND (mission_id=NEW.mission_id OR (espace=NEW.espace AND operation_id=NEW.operation_id)))
    BEGIN SELECT RAISE(ABORT, 'Entrée du laboratoire déjà enregistrée'); END;
CREATE TRIGGER IF NOT EXISTS board_evaluations_modification BEFORE UPDATE ON board_evaluations
    BEGIN SELECT RAISE(ABORT, 'Historique du laboratoire immuable'); END;
CREATE TRIGGER IF NOT EXISTS board_evaluations_suppression BEFORE DELETE ON board_evaluations
    BEGIN SELECT RAISE(ABORT, 'Historique du laboratoire immuable'); END;
CREATE TRIGGER IF NOT EXISTS board_verdicts_remplacement BEFORE INSERT ON board_verdicts
    WHEN EXISTS (SELECT 1 FROM board_verdicts WHERE tenant_id=NEW.tenant_id AND espace=NEW.espace
                 AND (mission_id=NEW.mission_id AND revision=NEW.revision))
    BEGIN SELECT RAISE(ABORT, 'Entrée du laboratoire déjà enregistrée'); END;
CREATE TRIGGER IF NOT EXISTS board_verdicts_modification BEFORE UPDATE ON board_verdicts
    BEGIN SELECT RAISE(ABORT, 'Historique du laboratoire immuable'); END;
CREATE TRIGGER IF NOT EXISTS board_verdicts_suppression BEFORE DELETE ON board_verdicts
    BEGIN SELECT RAISE(ABORT, 'Historique du laboratoire immuable'); END;
"""

_SCHEMA += outbox.SCHEMA_SQLITE

# File des demandes de relecture du Board (board_relectures.py) : table en plus, sans effet sur le code plus ancien.
_SCHEMA += """
CREATE TABLE IF NOT EXISTS board_relectures (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, objet_id TEXT NOT NULL, espace TEXT NOT NULL,
    statut TEXT NOT NULL DEFAULT 'demandee', demande_par TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    verdict TEXT NOT NULL DEFAULT '', avis TEXT NOT NULL DEFAULT '', rendu_par TEXT NOT NULL DEFAULT '',
    cree REAL NOT NULL, maj REAL NOT NULL);
CREATE INDEX IF NOT EXISTS board_relectures_objet ON board_relectures (tenant_id, objet_id, cree);
CREATE INDEX IF NOT EXISTS board_relectures_file ON board_relectures (tenant_id, statut, cree);
"""

# Colonnes du Board V2 ajoutées aux bases existantes (version 2 du schéma) : aucune donnée n'est réécrite.
COLONNES_BOARD_V2 = (
    ("largeur", "REAL NOT NULL DEFAULT 0"), ("hauteur", "REAL NOT NULL DEFAULT 0"), ("z", "INTEGER NOT NULL DEFAULT 0"),
    ("priorite", "TEXT NOT NULL DEFAULT ''"), ("meta", "TEXT NOT NULL DEFAULT '{}'"), ("asset_id", "TEXT"),
    ("parent_id", "TEXT"), ("verrouille", "INTEGER NOT NULL DEFAULT 0"), ("supprime", "INTEGER NOT NULL DEFAULT 0"),
    ("version", "INTEGER NOT NULL DEFAULT 1"), ("maj", "REAL NOT NULL DEFAULT 0"),
)
# colonnes ajoutées aux bases existantes, par table (les bases neuves les ont dès le CREATE TABLE)
COLONNES_AJOUTEES = {
    "board_objets": COLONNES_BOARD_V2,
    "board_liens": (("auteur", "TEXT NOT NULL DEFAULT 'humain'"),),
    "reglages_tenant": (("board_actions_auto", "INTEGER NOT NULL DEFAULT 1"),),
}

# « Fondations du Board » : ajouts COMPATIBLES avec le code plus ancien (colonnes facultatives, index). Ils ne
# changent pas SCHEMA_VERSION : une version antérieure de Jarvis continue d'ouvrir la même base (retour arrière
# possible). Suivis à part dans meta.schema_ajouts.
AJOUTS_VERSION = 3
COLONNES_AJOUTS = {
    "board_automatisations": (("orchestre", "TEXT NOT NULL DEFAULT ''"),),  # vide : conserver le parcours initial
    "board_objets": (("travail_ref", "TEXT"),),  # référence d'une carte de travail du chef (ex-recherche meta LIKE)
    "board_liens": (("version", "INTEGER NOT NULL DEFAULT 1"), ("regle", "TEXT NOT NULL DEFAULT ''")),
    "evenements": (("espace", "TEXT"),),  # Board concerné : filtre du flux côté serveur (NULL = pas lié à un Board)
}
INDEX_AJOUTS = (
    "CREATE INDEX IF NOT EXISTS board_objets_espace ON board_objets (tenant_id, espace, supprime)",
    "CREATE INDEX IF NOT EXISTS board_objets_mission ON board_objets (tenant_id, mission_id)",
    "CREATE INDEX IF NOT EXISTS board_objets_ref ON board_objets (tenant_id, travail_ref)",
    "CREATE INDEX IF NOT EXISTS board_liens_espace ON board_liens (tenant_id, espace, supprime)",
    "CREATE INDEX IF NOT EXISTS board_liens_source ON board_liens (tenant_id, source_id)",
    "CREATE INDEX IF NOT EXISTS board_liens_cible ON board_liens (tenant_id, cible_id)",
    "CREATE INDEX IF NOT EXISTS board_commentaires_objet ON board_commentaires (tenant_id, objet_id, cree)",
    "CREATE INDEX IF NOT EXISTS evenements_mission ON evenements (tenant_id, mission_id, type)",
    "CREATE INDEX IF NOT EXISTS taches_mission ON taches (tenant_id, mission_id)",
    "CREATE INDEX IF NOT EXISTS tentatives_tache ON tentatives (tenant_id, tache_id)",
    "CREATE INDEX IF NOT EXISTS artefacts_mission ON artefacts (tenant_id, mission_id)",
    "CREATE INDEX IF NOT EXISTS approbations_tache ON approbations (tenant_id, tache_id, statut)",
)


def chemin_base():
    config.STATE_DIR.mkdir(parents=True, exist_ok=True)
    return config.STATE_DIR / FICHIER


class BackendSQLite:
    """Base locale par défaut (bibliothèque standard). Le tenant est appliqué par les requêtes du moteur ; le
    backend PostgreSQL (services/controle_pg) l'impose EN PLUS par la RLS de la base."""

    nom = "sqlite"
    verrou_file = ""  # BEGIN IMMEDIATE sérialise déjà les écritures

    # Fichiers dont le schéma a déjà été vérifié par CE processus : (chemin, périphérique, inode) → cookie du schéma.
    # Un fichier supprimé puis recréé (tests, restauration) repasse par la préparation.
    _prets: dict = {}
    _verrou_schema = threading.Lock()

    def connecter(self, tenant_id: str | None):
        chemin = chemin_base()
        c = sqlite3.connect(chemin, timeout=30, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA busy_timeout=30000")
        c.execute("PRAGMA foreign_keys=ON")
        try:
            st = os.stat(chemin)
            cle = (str(chemin), st.st_dev, st.st_ino)
            # « cookie » du schéma (en-tête du fichier) : il change dès qu'une table, une colonne ou un index change.
            # Le comparer coûte quelques microsecondes et détecte aussi un fichier remplacé qui aurait repris le même inode.
            if self._prets.get(cle) != c.execute("PRAGMA schema_version").fetchone()[0]:
                with self._verrou_schema:
                    self._preparer(c)
                    st = os.stat(chemin)
                    self._prets[(str(chemin), st.st_dev, st.st_ino)] = c.execute("PRAGMA schema_version").fetchone()[0]
        except BaseException:
            c.close()
            raise
        return c

    def _preparer(self, c) -> None:
        """Schéma et migrations, UNE fois par processus et par fichier (et non à chaque connexion).

        Idempotent et sûr en concurrence : les CREATE … IF NOT EXISTS le sont par nature ; les ALTER TABLE et les
        index sont faits sous BEGIN IMMEDIATE (un seul écrivain à la fois, y compris entre processus), après
        relecture de l'état réel de la base. Deux processus qui démarrent ensemble ne se gênent donc pas."""
        # WAL : réglage persistant du fichier, inutile de le redire à chaque connexion. Le changement de mode
        # n'attend pas les verrous (busy_timeout ne s'y applique pas) : on réessaie si un autre processus le fait déjà.
        fin = time.monotonic() + 30
        while c.execute("PRAGMA journal_mode").fetchone()[0].lower() != "wal":
            try:
                c.execute("PRAGMA journal_mode=WAL")
            except sqlite3.OperationalError:
                if time.monotonic() > fin:
                    raise
                time.sleep(0.02)
        c.executescript(_SCHEMA)
        ligne = c.execute("SELECT valeur FROM meta WHERE cle='schema_version'").fetchone()
        if ligne is not None and int(ligne["valeur"]) > SCHEMA_VERSION:
            raise MissionError("schema", f"base missions en version {ligne['valeur']}, ce code connaît {SCHEMA_VERSION}")
        ajouts = c.execute("SELECT valeur FROM meta WHERE cle='schema_ajouts'").fetchone()
        if ligne is not None and int(ligne["valeur"]) == SCHEMA_VERSION and ajouts is not None \
                and int(ajouts["valeur"]) >= AJOUTS_VERSION:
            return  # cas courant : rien à faire, aucune écriture
        c.execute("BEGIN IMMEDIATE")
        try:
            for groupe in (COLONNES_AJOUTEES, COLONNES_AJOUTS):
                for table, colonnes in groupe.items():
                    presentes = {r["name"] for r in c.execute(f"PRAGMA table_info({table})")}
                    for nom, definition in colonnes:
                        if nom not in presentes:
                            c.execute(f"ALTER TABLE {table} ADD COLUMN {nom} {definition}")
            for index in INDEX_AJOUTS:
                c.execute(index)
            # cartes de travail du chef déjà posées : leur référence passe de meta à la colonne indexée
            for r in c.execute("SELECT id, meta FROM board_objets WHERE travail_ref IS NULL AND meta LIKE '%\"travail_ref\"%'").fetchall():
                try:
                    ref = json.loads(r["meta"]).get("travail_ref")
                except (ValueError, AttributeError):
                    ref = None
                if isinstance(ref, str) and ref:
                    c.execute("UPDATE board_objets SET travail_ref=? WHERE id=?", (ref[:200], r["id"]))
            for cle, valeur in (("schema_version", SCHEMA_VERSION), ("schema_ajouts", AJOUTS_VERSION)):
                c.execute("INSERT INTO meta VALUES (?, ?) ON CONFLICT (cle) DO UPDATE SET valeur=excluded.valeur",
                          (cle, str(valeur)))
            c.execute("COMMIT")
        except BaseException:
            c.execute("ROLLBACK")
            raise

    def debut(self, c) -> None:
        c.execute("BEGIN IMMEDIATE")

    def definir_tenant(self, c, tenant_id: str) -> None:
        pass

    def tenant_de_executant(self, c, executant_id: str) -> str | None:
        r = c.execute("SELECT tenant_id FROM executants WHERE id=?", (executant_id,)).fetchone()
        return r["tenant_id"] if r else None

    def tenants(self) -> list[str]:
        c = self.connecter(None)
        try:
            return [r["id"] for r in c.execute("SELECT id FROM organisations ORDER BY id")]
        finally:
            c.close()

    def existe(self) -> bool:
        return (config.STATE_DIR / FICHIER).exists()

    def reinitialiser(self) -> None:
        """Tests seulement : efface la base."""
        self._prets.clear()
        for suffixe in ("", "-wal", "-shm"):
            try:
                (config.STATE_DIR / (FICHIER + suffixe)).unlink()
            except FileNotFoundError:
                pass


_BACKEND = None


def backend():
    """Le backend actif : PostgreSQL si JARVIS_MISSIONS_PG (DSN) est défini, sinon SQLite local.
    Le pilote PostgreSQL (psycopg) n'est importé que dans ce cas : le cœur reste sans dépendance."""
    global _BACKEND
    if _BACKEND is None:
        dsn = os.environ.get("JARVIS_MISSIONS_PG", "")
        if dsn:
            service = Path(__file__).resolve().parents[2] / "services" / "controle_pg"
            if str(service) not in sys.path:
                sys.path.insert(0, str(service))
            from controle_pg.backend import BackendPostgres  # noqa: PLC0415 — dépendance du service seulement
            _BACKEND = BackendPostgres(dsn)
        else:
            _BACKEND = BackendSQLite()
    return _BACKEND


def utiliser(b) -> None:
    """Choisit le backend (tests, service). None : revient au choix par l'environnement."""
    global _BACKEND
    _BACKEND = b


def _connecter(tenant_id: str | None = None):
    b = backend()
    c = b.connecter(tenant_id)
    if tenant_id:
        b.definir_tenant(c, tenant_id)
    return c


@contextlib.contextmanager
def transaction(tenant_id: str | None = None) -> Iterator[sqlite3.Connection]:
    """Une transaction d'écriture : tout ou rien (un COMMIT en échec annule). `tenant_id` : contexte RLS."""
    b = backend()
    c = b.connecter(tenant_id)
    try:
        b.debut(c)
        if tenant_id:
            b.definir_tenant(c, tenant_id)
        try:
            yield c
            c.execute("COMMIT")
        except BaseException:
            c.execute("ROLLBACK")
            raise
    finally:
        c.close()


def _id(prefixe: str) -> str:
    return f"{prefixe}-{secrets.token_hex(6)}"


def _empreinte(valeur: object) -> str:
    return hashlib.sha256(json.dumps(valeur, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _evenement(c: sqlite3.Connection, tenant_id: str, type_: str, *, mission_id: str | None = None,
               tache_id: str | None = None, now: float, espace: str | None = None, **donnees) -> None:
    """Écrit un événement du journal. `espace` : Board concerné — rangé dans sa colonne (filtre du flux côté serveur)
    et dans les données (le client ignore ce qui n'est pas son Board). Les événements board_* portent de quoi
    appliquer un delta : identifiant d'objet ou de lien, espace, version après l'écriture."""
    if espace is not None:
        donnees["espace"] = espace
    c.execute("INSERT INTO evenements (tenant_id, mission_id, tache_id, type, donnees, ts, espace) VALUES (?,?,?,?,?,?,?)",
              (tenant_id, mission_id, tache_id, type_, json.dumps(donnees, ensure_ascii=False), now, espace))


def _transition(c: sqlite3.Connection, tache: sqlite3.Row | dict, vers: str, *, now: float, raison: str = "",
                factice: bool = False, clore: bool = True, **champs) -> None:
    de = tache["statut"]
    if vers not in TRANSITIONS[de]:
        raise TransitionInterdite(de, vers)
    sets = ["statut=?", "maj=?", "raison=?"] + [f"{k}=?" for k in champs]
    n = c.execute(f"UPDATE taches SET {', '.join(sets)} WHERE id=? AND tenant_id=? AND statut=?",
                  (vers, now, raison, *champs.values(), tache["id"], tache["tenant_id"], de)).rowcount
    if n != 1:  # un autre processus a changé la tâche entre la lecture et l'écriture : on n'écrase rien
        raise MissionError("concurrence", f"la tâche {tache['id']} n'est plus {de}")
    tentative = champs.get("tentative_id") or (tache["tentative_id"] if de in (LEASED, RUNNING, REVIEW) else None)
    _evenement(c, tache["tenant_id"], "tache_etat", mission_id=tache["mission_id"], tache_id=tache["id"], now=now,
               de=de, vers=vers, raison=raison, **({"tentative_id": tentative} if tentative else {}),
               **({"factice": True} if factice else {}))
    if vers in TERMINAUX:
        # une demande d'approbation pour une tâche terminée (annulée, expirée) ne doit plus pouvoir être accordée
        c.execute("UPDATE approbations SET statut='caduque', decide=? "
                  "WHERE tache_id=? AND tenant_id=? AND statut='en_attente'", (now, tache["id"], tache["tenant_id"]))
        if clore:
            _clore_mission_si_finie(c, tache["tenant_id"], tache["mission_id"], now)


def _clore_mission_si_finie(c: sqlite3.Connection, tenant_id: str, mission_id: str, now: float) -> None:
    # Deux fins de tâches simultanées doivent relire les statuts à tour de rôle, après le verrou sur la mission.
    if backend().nom == "postgres":
        c.execute("SELECT id FROM missions WHERE id=? AND tenant_id=? FOR NO KEY UPDATE",
                  (mission_id, tenant_id)).fetchone()
    statuts = [r["statut"] for r in c.execute("SELECT statut FROM taches WHERE mission_id=? AND tenant_id=?",
                                              (mission_id, tenant_id))]
    if not statuts or any(s not in TERMINAUX for s in statuts):
        return
    # Annuler les tâches restantes conserve les réussites acquises. Un échec ou une expiration garde la priorité.
    if FAILED in statuts or EXPIRED in statuts:
        final = FAILED
    else:
        final = CANCELLED if CANCELLED in statuts else SUCCEEDED
    if c.execute("UPDATE missions SET statut=?, maj=? WHERE id=? AND tenant_id=? AND statut='OPEN'",
                 (final, now, mission_id, tenant_id)).rowcount != 1:
        return
    _evenement(c, tenant_id, "mission_etat", mission_id=mission_id, now=now, vers=final)
    from . import automatisations
    automatisations.mission_finie(c, tenant_id, mission_id, final, now)
    # relations « dépend de » du Board : les cartes qui attendaient cette mission sont débloquées (ou apprennent
    # qu'elle a échoué) — événement board_debloquee / board_dependance, dans la même transaction
    cartes = [r["id"] for r in c.execute("SELECT id FROM board_objets WHERE tenant_id=? AND mission_id=? AND type='mission' "
                                         "AND supprime=0", (tenant_id, mission_id))]
    if not cartes:
        # Une réponse tardive est une activité du fil, sans repousser une question plus récente dans le passé.
        c.execute("UPDATE conversation_fils SET maj=? WHERE tenant_id=? AND maj<? AND id="
                  "(SELECT fil FROM conversation_tours WHERE tenant_id=? AND mission_id=?)",
                  (now, tenant_id, now, tenant_id, mission_id))
    else:
        from . import board_relations
        for oid in board_relations.signaler_fin(c, tenant_id, cartes, now=now):
            outbox.enregistrer(c, tenant_id, "feed", {"type": "chef", "texte": f"Board : carte {oid} débloquée (mission "
                                                                                f"{mission_id} terminée)"},
                               cle=f"debloquee:{oid}:{mission_id}", now=now)


# --- Organisations (tenants) ---------------------------------------------------------

def creer_organisation(nom: str, *, id_: str | None = None, niveaux_auto=AUTO_PAR_DEFAUT,
                       now: float | None = None) -> str:
    now = now or time.time()
    niveaux = [n for n in niveaux_auto if n in NIVEAUX and n not in JAMAIS_AUTO]
    oid = id_ or _id("ORG")
    with transaction(oid) as c:
        c.execute("INSERT INTO organisations VALUES (?,?,?) ON CONFLICT DO NOTHING", (oid, nom, now))
        c.execute("INSERT INTO reglages_tenant (tenant_id, niveaux_auto) VALUES (?,?) ON CONFLICT DO NOTHING",
                  (oid, json.dumps(niveaux)))
    return oid


def tenant_local() -> str:
    """Le tenant de l'installation personnelle (créé au besoin) : une seule organisation au départ."""
    return creer_organisation("Installation personnelle", id_=TENANT_LOCAL)


def _reglages(c: sqlite3.Connection, tenant_id: str) -> sqlite3.Row:
    r = c.execute("SELECT * FROM reglages_tenant WHERE tenant_id=?", (tenant_id,)).fetchone()
    if r is None:
        raise MissionError("tenant", f"organisation inconnue : {tenant_id}")
    return r


def arret_urgence(tenant_id: str, actif: bool, *, par: str, now: float | None = None) -> None:
    """Interrupteur du plan de contrôle : plus aucune tâche n'est confiée tant qu'il est posé."""
    now = now or time.time()
    with transaction(tenant_id) as c:
        _reglages(c, tenant_id)
        c.execute("UPDATE reglages_tenant SET arret_urgence=? WHERE tenant_id=?", (int(actif), tenant_id))
        _evenement(c, tenant_id, "arret_urgence", now=now, actif=actif, par=par)


def reglages_board(tenant_id: str) -> dict:
    c = _connecter(tenant_id)
    try:
        g = _reglages(c, tenant_id)
        return {"auto_analyse": bool(g["board_auto_analyse"]), "actions_auto": bool(g["board_actions_auto"])}
    finally:
        c.close()


def regler_board(tenant_id: str, *, auto_analyse: bool | None = None, actions_auto: bool | None = None, par: str,
                 now: float | None = None) -> dict:
    """Interrupteurs du chef : contextualiser seul ce qui est déposé ; lancer seul la première action L1 proposée.
    Les actions L2/L3 ne sont JAMAIS lancées seules, quel que soit le réglage."""
    now = now or time.time()
    with transaction(tenant_id) as c:
        _reglages(c, tenant_id)
        for colonne, valeur in (("board_auto_analyse", auto_analyse), ("board_actions_auto", actions_auto)):
            if valeur is not None:
                c.execute(f"UPDATE reglages_tenant SET {colonne}=? WHERE tenant_id=?", (int(bool(valeur)), tenant_id))
        _evenement(c, tenant_id, "reglages_board", now=now, auto_analyse=auto_analyse, actions_auto=actions_auto, par=par)
    return reglages_board(tenant_id)


def definir_budget_inference(tenant_id: str, centimes: int, *, par: str, now: float | None = None) -> None:
    """Enveloppe d'inférence PAYANTE (API). Zéro par défaut : toute connexion payante est alors refusée."""
    if centimes < 0:
        raise MissionError("budget", "un budget ne peut pas être négatif")
    now = now or time.time()
    with transaction(tenant_id) as c:
        _reglages(c, tenant_id)
        c.execute("UPDATE reglages_tenant SET budget_inference_centimes=? WHERE tenant_id=?", (centimes, tenant_id))
        _evenement(c, tenant_id, "budget_inference", now=now, centimes=centimes, par=par)


# --- Connexions fournisseurs ---------------------------------------------------------

def declarer_connexion(tenant_id: str, fournisseur: str, mode_auth: str, *, payant: bool = False) -> None:
    """Déclare qu'un fournisseur est utilisable par ce tenant. Ne stocke AUCUN identifiant : l'authentification
    reste celle du CLI officiel sur la machine de l'exécutant (ou une clé d'API côté exécutant)."""
    if mode_auth not in ELIGIBILITE:
        raise MissionError("fournisseur", f"mode d'authentification inconnu : {mode_auth}")
    if mode_auth == "api":
        payant = True
    with transaction(tenant_id) as c:
        _reglages(c, tenant_id)
        c.execute("INSERT INTO connexions (tenant_id, fournisseur, mode_auth, payant) VALUES (?,?,?,?) "
                  "ON CONFLICT (tenant_id, fournisseur) DO UPDATE SET mode_auth=excluded.mode_auth, "
                  "payant=excluded.payant, active=1", (tenant_id, fournisseur, mode_auth, int(payant)))


def _router(c: sqlite3.Connection, tache: sqlite3.Row, executant: sqlite3.Row, now: float) -> tuple[str, str]:
    """(fournisseur, '') si admis, ('', raison) si bloqué, ('', '') pour laisser un autre poste essayer."""
    reglages = _reglages(c, tache["tenant_id"])
    labo = tache["origine"] == "board-laboratoire"
    proposes = json.loads(executant["fournisseurs"])
    voulu = tache["fournisseur"]
    if labo and voulu not in proposes:
        return "", ""
    candidats = proposes if voulu == "auto" else [voulu] if voulu in proposes else []
    verrou = " FOR SHARE" if labo and backend().nom == "postgres" else ""
    raisons = []
    for f in candidats:
        cx = c.execute("SELECT * FROM connexions WHERE tenant_id=? AND fournisseur=?" + verrou,
                       (tache["tenant_id"], f)).fetchone()
        if cx is None or not cx["active"]:
            raisons.append(f"{f} : aucune connexion déclarée")
        elif executant["profil"] not in ELIGIBILITE[cx["mode_auth"]]:
            if labo:
                return "", ""
            raisons.append(f"{f} : authentification « {cx['mode_auth']} » non admise en {executant['profil']}")
        elif cx["payant"] and reglages["budget_inference_centimes"] - reglages["consomme_centimes"] <= 0:
            raisons.append(f"{f} : connexion payante sans budget d'inférence (zéro par défaut)")
        elif cx["indisponible_jusqua"] > now:
            raisons.append(f"{f} : indisponible ({cx['raison'] or 'quota'})")
        else:
            if labo:
                from . import laboratoire_resultats
                try:
                    laboratoire_resultats.verifier_envoi(c, tache, cx)
                except MissionError:
                    return "", "Comparaison suspendue. Vérifiez les sources et la connexion approuvées."
            return f, ""
    return "", "; ".join(raisons) or f"aucun fournisseur compatible ({voulu}) sur cet exécutant"


# --- Missions et tâches ---------------------------------------------------------------

def _valider_spec(spec: dict) -> dict:
    niveau = spec.get("niveau", "L1")
    if niveau not in NIVEAUX:
        raise MissionError("spec", f"niveau inconnu : {niveau}")
    capacites = spec.get("capacites", [])
    if not isinstance(capacites, list) or not all(isinstance(x, str) for x in capacites):
        raise MissionError("spec", "capacités : liste de textes attendue")
    travail = spec.get("travail", {})
    if not isinstance(travail, dict):
        raise MissionError("spec", "travail : objet attendu")
    if "role_documentaire" in travail:
        # Une tâche transmise directement au moteur doit aussi produire un contrat valide dès sa mise en file.
        from . import specifications
        if niveau != "L1" or capacites != ["analyse"] or "type" in travail:
            raise MissionError("spec", "Un rôle documentaire exige une analyse L1 sans outil.")
        try:
            specifications.role_equipe({"type": spec.get("type"), **travail})
        except ValueError as exc:
            raise MissionError("spec", str(exc)) from exc
    delai = int(spec.get("delai_s", 600))
    if not 1 <= delai <= 24 * 3600:
        raise MissionError("spec", "délai hors bornes (1 s à 24 h)")
    return {"type": str(spec.get("type") or "analyse"), "niveau": niveau, "capacites": sorted(set(capacites)),
            "fournisseur": str(spec.get("fournisseur") or "auto"), "travail": travail, "delai_s": delai,
            "essais_max": max(1, min(int(spec.get("essais_max", ESSAIS_MAX)), 10)),
            "echeance": spec.get("echeance")}


def _inserer_tache(c: sqlite3.Connection, tenant_id: str, mission_id: str, spec: dict, demandeur: str, now: float,
                   *, parent: sqlite3.Row | None = None) -> str:
    tid = _id("TA")
    c.execute("INSERT INTO taches (id, tenant_id, mission_id, parent_id, profondeur, type, niveau, capacites, "
              "fournisseur, travail, statut, essais_max, delai_s, echeance, cree, maj) "
              "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
              (tid, tenant_id, mission_id, parent["id"] if parent else None,
               parent["profondeur"] + 1 if parent else 0, spec["type"], spec["niveau"],
               json.dumps(spec["capacites"]), spec["fournisseur"], json.dumps(spec["travail"], ensure_ascii=False),
               CREATED, spec["essais_max"], spec["delai_s"], spec["echeance"], now, now))
    _evenement(c, tenant_id, "tache_creee", mission_id=mission_id, tache_id=tid, now=now, type=spec["type"],
               niveau=spec["niveau"])
    tache = c.execute("SELECT * FROM taches WHERE id=?", (tid,)).fetchone()
    _transition(c, tache, VALIDATED, now=now)
    tache = c.execute("SELECT * FROM taches WHERE id=?", (tid,)).fetchone()
    auto = json.loads(_reglages(c, tenant_id)["niveaux_auto"])
    if spec["niveau"] in JAMAIS_AUTO or spec["niveau"] not in auto:
        aid = _id("AP")
        c.execute("INSERT INTO approbations VALUES (?,?,?,?,?,?,?,?,?)",
                  (aid, tenant_id, tid, _empreinte(spec["travail"]), demandeur, "en_attente", None, None, now))
        _transition(c, tache, WAITING_APPROVAL, now=now, raison=f"niveau {spec['niveau']} : approbation humaine ({aid})")
    else:
        _transition(c, tache, QUEUED, now=now, raison=f"niveau {spec['niveau']} admis automatiquement par la politique")
    return tid


def creer_mission(tenant_id: str, objectif: str, taches: list[dict], *, source: str = "cli",
                  demandeur: str = "humain", cle_idempotence: str | None = None, now: float | None = None) -> dict:
    """Crée une mission et ses tâches (politique appliquée). Même clé d'idempotence → même mission, rien de neuf."""
    now = now or time.time()
    if not objectif.strip():
        raise MissionError("spec", "objectif vide")
    if not taches or len(taches) > TACHES_PAR_MISSION_MAX:
        raise MissionError("spec", f"1 à {TACHES_PAR_MISSION_MAX} tâches par mission")
    specs = [_valider_spec(t) for t in taches]
    with transaction(tenant_id) as c:
        return _creer_mission(c, tenant_id, objectif, specs, source=source, demandeur=demandeur,
                              cle_idempotence=cle_idempotence, now=now)


def _creer_mission(c, tenant_id: str, objectif: str, specs: list[dict], *, source: str, demandeur: str,
                   cle_idempotence: str | None, now: float) -> dict:
    """Variante interne : rejoint la transaction appelante, sans frontière de commit intermédiaire."""
    _reglages(c, tenant_id)
    if cle_idempotence:
        existante = c.execute("SELECT id FROM missions WHERE tenant_id=? AND cle_idempotence=?",
                              (tenant_id, cle_idempotence)).fetchone()
        if existante:
            return {"mission_id": existante["id"], "doublon": True}
    mid = _id("MI")
    c.execute("INSERT INTO missions VALUES (?,?,?,?,?,?,?,?,?,?)",
              (mid, tenant_id, objectif[:2000], source, demandeur, "OPEN", _id("C"), cle_idempotence, now, now))
    _evenement(c, tenant_id, "mission_creee", mission_id=mid, now=now, source=source, objectif=objectif[:200])
    ids = [_inserer_tache(c, tenant_id, mid, spec, demandeur, now) for spec in specs]
    return {"mission_id": mid, "taches": ids, "doublon": False}


def deleguer(tenant_id: str, parent_id: str, spec: dict, *, demandeur: str, now: float | None = None) -> str:
    """Sous-tâche d'une tâche existante : jamais plus de droits que le parent, profondeur et largeur bornées."""
    now = now or time.time()
    s = _valider_spec(spec)
    with transaction(tenant_id) as c:
        parent = c.execute("SELECT * FROM taches WHERE id=? AND tenant_id=?", (parent_id, tenant_id)).fetchone()
        if parent is None:
            raise MissionError("inconnue", f"tâche inconnue : {parent_id}")
        if c.execute("SELECT 1 FROM missions WHERE tenant_id=? AND id=? AND source='board-laboratoire'",
                     (tenant_id, parent["mission_id"])).fetchone():
            raise MissionError("delegation", "La comparaison est limitée aux deux variantes approuvées.")
        if parent["statut"] in TERMINAUX:
            raise MissionError("delegation", "la tâche parente est terminée")
        if parent["profondeur"] + 1 > PROFONDEUR_MAX:
            raise MissionError("delegation", f"profondeur de délégation maximale atteinte ({PROFONDEUR_MAX})")
        enfants = c.execute("SELECT COUNT(*) AS n FROM taches WHERE parent_id=?", (parent_id,)).fetchone()["n"]
        if enfants >= LARGEUR_MAX:
            raise MissionError("delegation", f"largeur de délégation maximale atteinte ({LARGEUR_MAX})")
        total = c.execute("SELECT COUNT(*) AS n FROM taches WHERE mission_id=?", (parent["mission_id"],)).fetchone()["n"]
        if total >= TACHES_PAR_MISSION_MAX:
            raise MissionError("delegation", "nombre maximal de tâches pour cette mission atteint")
        if NIVEAUX.index(s["niveau"]) > NIVEAUX.index(parent["niveau"]):
            raise MissionError("delegation", f"une sous-tâche ne peut pas dépasser le niveau du parent ({parent['niveau']})")
        if not set(s["capacites"]) <= set(json.loads(parent["capacites"])):
            raise MissionError("delegation", "une sous-tâche ne peut pas demander des capacités que le parent n'a pas")
        return _inserer_tache(c, tenant_id, parent["mission_id"], s, demandeur, now, parent=parent)


def decider_approbation(tenant_id: str, approbation_id: str, accord: bool, *, acteur: str, acteur_type: str,
                        now: float | None = None) -> str:
    """Seul un humain décide, jamais le demandeur ni un exécutant ; l'accord vaut pour le travail tel qu'approuvé."""
    now = now or time.time()
    if acteur_type != "humain":
        raise MissionError("approbation", "seul un humain peut décider d'une approbation")
    with transaction(tenant_id) as c:
        ap = c.execute("SELECT * FROM approbations WHERE id=? AND tenant_id=?", (approbation_id, tenant_id)).fetchone()
        if ap is None:
            raise MissionError("inconnue", f"approbation inconnue : {approbation_id}")
        if ap["statut"] != "en_attente":
            raise MissionError("approbation", f"approbation déjà {ap['statut']}")
        if ap["demandeur"] == acteur:
            raise MissionError("approbation", "le demandeur ne peut pas approuver sa propre demande")
        # Même ordre de verrouillage que l'annulation : tâche, puis approbation.
        verrou = " FOR UPDATE" if backend().nom == "postgres" else ""
        tache = c.execute("SELECT * FROM taches WHERE id=? AND tenant_id=?" + verrou,
                          (ap["tache_id"], tenant_id)).fetchone()
        if tache is None or tache["statut"] != WAITING_APPROVAL:
            raise MissionError("approbation", "Cette tâche n'attend plus de décision.")
        if accord and _empreinte(json.loads(tache["travail"])) != ap["empreinte"]:
            raise MissionError("approbation", "le travail a changé depuis la demande : nouvelle approbation requise")
        statut = "accordee" if accord else "refusee"
        if c.execute("UPDATE approbations SET statut=?, decide_par=?, decide=? "
                     "WHERE id=? AND tenant_id=? AND statut='en_attente'",
                     (statut, acteur, now, approbation_id, tenant_id)).rowcount != 1:
            raise MissionError("approbation", "Cette approbation n'est plus en attente.")
        _evenement(c, tenant_id, "approbation", mission_id=tache["mission_id"], tache_id=tache["id"], now=now,
                   approbation_id=approbation_id, decision=statut, par=acteur)
        _transition(c, tache, QUEUED if accord else CANCELLED, now=now, raison=f"approbation {statut} par {acteur}")
        return statut


def annuler_mission(tenant_id: str, mission_id: str, *, par: str, espace: str | None = None,
                    now: float | None = None) -> int:
    cle = (mission_id, tenant_id)
    postgres = backend().nom == "postgres"
    # Une décision simultanée peut retenir une tâche. Relâcher tout le lot avant chaque attente, puis
    # revérifier la carte et toutes les tâches dans une nouvelle transaction. SQLite sérialise déjà l'écriture.
    for delai in (0, 0.005, 0.015, 0.040, 0.080):
        if delai:
            time.sleep(delai)
        with transaction(tenant_id) as c:
            if espace is not None:
                verrou = " FOR SHARE" if postgres else ""
                carte = c.execute("SELECT id FROM board_objets WHERE tenant_id=? AND espace=? AND mission_id=? "
                                  "AND type='mission' AND supprime=0 ORDER BY id LIMIT 1" + verrou,
                                  (tenant_id, espace, mission_id)).fetchone()
                if carte is None:
                    raise MissionError("inconnue", "Mission introuvable dans ce projet.")
            taches = c.execute("SELECT * FROM taches WHERE mission_id=? AND tenant_id=? ORDER BY id" +
                               backend().verrou_file, cle).fetchall()
            if postgres:
                total = c.execute("SELECT COUNT(*) AS n FROM taches WHERE mission_id=? AND tenant_id=?", cle).fetchone()
                if len(taches) != total["n"]:  # SKIP LOCKED : lot incomplet, aucune écriture
                    continue
            instant = now or time.time()
            n = 0
            for t in taches:
                if CANCELLED in TRANSITIONS[t["statut"]]:
                    _transition(c, t, CANCELLED, now=instant, raison=f"mission annulée par {par}", clore=False)
                    n += 1
            if n:
                _clore_mission_si_finie(c, tenant_id, mission_id, instant)
            return n
    raise MissionError("concurrence", "Mission en cours de modification, réessayez.")


# --- Exécutants : enrôlement et authentification --------------------------------------

def enroler_executant(tenant_id: str, nom: str, *, capacites: list[str], fournisseurs: list[str],
                      profil: str = "PERSONAL_LOCAL", version: str = "", systeme: str = "",
                      now: float | None = None) -> tuple[str, str]:
    """Enrôlement initié par le propriétaire de la machine. Renvoie (id, secret) : le secret n'est montré qu'une
    fois, seule son empreinte est gardée. Le tenant est fixé ICI, pas par ce que l'exécutant dira plus tard."""
    if profil not in PROFILS:
        raise MissionError("executant", f"profil inconnu : {profil}")
    now = now or time.time()
    rid, secret = _id("RU"), secrets.token_urlsafe(32)
    with transaction(tenant_id) as c:
        _reglages(c, tenant_id)
        c.execute("INSERT INTO executants (id, tenant_id, nom, secret_empreinte, capacites, fournisseurs, profil, "
                  "version, systeme, cree) VALUES (?,?,?,?,?,?,?,?,?,?)",
                  (rid, tenant_id, nom, hashlib.sha256(secret.encode()).hexdigest(), json.dumps(sorted(set(capacites))),
                   json.dumps(fournisseurs), profil, version, systeme, now))
        _evenement(c, tenant_id, "executant_enrole", now=now, executant_id=rid, nom=nom, profil=profil)
    return rid, secret


def revoquer_executant(tenant_id: str, executant_id: str, *, par: str, now: float | None = None) -> None:
    now = now or time.time()
    with transaction(tenant_id) as c:
        c.execute("UPDATE executants SET revoque=1 WHERE id=? AND tenant_id=?", (executant_id, tenant_id))
        _evenement(c, tenant_id, "executant_revoque", now=now, executant_id=executant_id, par=par)


def _authentifier(c: sqlite3.Connection, executant_id: str, secret: str) -> sqlite3.Row:
    b = backend()
    tenant = b.tenant_de_executant(c, executant_id)
    if tenant:
        b.definir_tenant(c, tenant)  # sous PostgreSQL, la RLS ne montre ensuite que ce tenant
    e = c.execute("SELECT * FROM executants WHERE id=?", (executant_id,)).fetchone() if tenant else None
    attendu = e["secret_empreinte"] if e else hashlib.sha256(b"").hexdigest()
    ok = hmac.compare_digest(attendu, hashlib.sha256(secret.encode()).hexdigest())
    if e is None or not ok:
        raise MissionError("authentification", "exécutant inconnu ou secret invalide")
    if e["revoque"]:
        raise MissionError("authentification", "exécutant révoqué")
    return e


# --- Protocole : prise de bail, démarrage, battement, résultat --------------------------

def reclamer(executant_id: str, secret: str, *, now: float | None = None) -> dict | None:
    """Confie la plus ancienne tâche prête du tenant de l'exécutant, ou None. Renvoie l'enveloppe v1."""
    now = now or time.time()
    with transaction() as c:
        e = _authentifier(c, executant_id, secret)
        tenant = e["tenant_id"]
        c.execute("UPDATE executants SET dernier_signe=? WHERE id=?", (now, executant_id))
        if _reglages(c, tenant)["arret_urgence"]:
            return None
        caps = set(json.loads(e["capacites"]))
        retenues: dict[str, str] = {}  # mission → « bloquée par … » (relations « dépend de » du Board), une fois par appel
        # PostgreSQL : les tâches prises par une réclamation concurrente sont sautées (SKIP LOCKED)
        for t in c.execute("SELECT t.*, (SELECT m.source FROM missions m WHERE m.tenant_id=t.tenant_id "
                           "AND m.id=t.mission_id) AS origine FROM taches t "
                           "WHERE t.tenant_id=? AND t.statut=? ORDER BY t.cree, t.id"
                           + backend().verrou_file, (tenant, QUEUED)).fetchall():
            if not set(json.loads(t["capacites"])) <= caps:
                continue
            if t["mission_id"] not in retenues:
                from . import board_relations
                retenues[t["mission_id"]] = board_relations.raison_blocage_mission(c, tenant, t["mission_id"])
            if retenues[t["mission_id"]]:
                # la carte de cette mission dépend d'un travail non terminé : la tâche reste en file, et le dit
                # (dans le journal, une fois par raison : la tâche elle-même n'est pas modifiée)
                raison = f"retenue : carte {retenues[t['mission_id']]}"[:500]
                dernier = c.execute("SELECT donnees FROM evenements WHERE tenant_id=? AND mission_id=? AND type='tache_retenue' "
                                    "AND tache_id=? ORDER BY seq DESC LIMIT 1", (tenant, t["mission_id"], t["id"])).fetchone()
                if dernier is None or json.loads(dernier["donnees"]).get("raison") != raison:
                    _evenement(c, tenant, "tache_retenue", mission_id=t["mission_id"], tache_id=t["id"], now=now, raison=raison)
                continue
            fournisseur, raison = _router(c, t, e, now)
            if not fournisseur and not raison:
                continue
            jeton = t["bail_jeton"] + 1
            aid = _id("AT")
            cle = f"{t['id']}:{jeton}"
            expire = now + BAIL_S
            try:  # la transition d'abord : si un autre l'a déjà prise, rien n'est écrit pour elle
                if not fournisseur:
                    _transition(c, t, WAITING_PROVIDER, now=now, raison=raison, prochaine_tentative=None)
                    continue
                _transition(c, t, LEASED, now=now, raison=f"bail {jeton} → {executant_id}",
                            bail_executant=executant_id, bail_jeton=jeton, bail_expire=expire, tentative_id=aid,
                            fournisseur_choisi=fournisseur, essais=t["essais"] + 1)
            except MissionError as exc:
                if exc.code == "concurrence":
                    continue
                raise
            c.execute("INSERT INTO tentatives (id, tenant_id, tache_id, executant_id, bail_jeton, fournisseur, "
                      "cle_idempotence, debut) VALUES (?,?,?,?,?,?,?,?)",
                      (aid, tenant, t["id"], executant_id, jeton, fournisseur, cle, now))
            m = c.execute("SELECT correlation_id, objectif, source FROM missions WHERE id=?", (t["mission_id"],)).fetchone()
            enveloppe = {
                "version": proto.VERSION, "tenant_id": tenant, "mission_id": t["mission_id"], "tache_id": t["id"],
                "tentative_id": aid, "correlation_id": m["correlation_id"], "capacites": json.loads(t["capacites"]),
                "niveau": t["niveau"], "fournisseur": fournisseur,
                "travail": {"type": t["type"], **json.loads(t["travail"])}, "delai_s": t["delai_s"],
                "limites": {"bail_s": BAIL_S}, "bail_jeton": jeton, "bail_expire": expire,
                "cle_idempotence": cle, "decision_politique": t["raison"] or "file",
                "objectif": m["objectif"], "mission_source": m["source"],
                "essais_max": t["essais_max"],
            }
            if m["source"] == "board-laboratoire":
                # _router a vérifié et verrouillé cette connexion jusqu’à la remise du bail.
                enveloppe["mode_auth"] = c.execute(
                    "SELECT mode_auth FROM connexions WHERE tenant_id=? AND fournisseur=?",
                    (tenant, fournisseur)).fetchone()["mode_auth"]
            from . import specifications
            enveloppe["contrats"] = specifications.pour_mission(enveloppe)
            return enveloppe
    return None


def _tache_du_bail(c: sqlite3.Connection, e: sqlite3.Row, tache_id: str, tentative_id: str, jeton: int,
                   now: float) -> sqlite3.Row:
    t = c.execute("SELECT * FROM taches WHERE id=? AND tenant_id=?", (tache_id, e["tenant_id"])).fetchone()
    if t is None:
        raise MissionError("inconnue", "tâche inconnue")  # même réponse qu'une tâche d'un autre tenant
    if (t["bail_executant"] != e["id"] or t["bail_jeton"] != jeton or t["tentative_id"] != tentative_id
            or t["statut"] not in (LEASED, RUNNING)):
        raise MissionError("perime", "bail périmé : cette tentative n'a plus la tâche")
    if t["bail_expire"] is not None and t["bail_expire"] < now:
        raise MissionError("perime", "bail expiré")
    return t


def demarrer(executant_id: str, secret: str, tache_id: str, tentative_id: str, jeton: int, *,
             now: float | None = None) -> None:
    now = now or time.time()
    with transaction() as c:
        e = _authentifier(c, executant_id, secret)
        t = _tache_du_bail(c, e, tache_id, tentative_id, jeton, now)
        if t["statut"] == LEASED:
            _transition(c, t, RUNNING, now=now, raison=f"démarrée sur {executant_id}")


def battement(executant_id: str, secret: str, tache_id: str, tentative_id: str, jeton: int, *,
              now: float | None = None) -> dict:
    """Prolonge le bail. {"continuer": False} si la tâche a été annulée ou le bail perdu : l'exécutant s'arrête."""
    now = now or time.time()
    try:
        with transaction() as c:
            e = _authentifier(c, executant_id, secret)
            _tache_du_bail(c, e, tache_id, tentative_id, jeton, now)
            c.execute("UPDATE taches SET bail_expire=? WHERE id=?", (now + BAIL_S, tache_id))
            c.execute("UPDATE executants SET dernier_signe=? WHERE id=?", (now, executant_id))
            return {"continuer": True, "bail_expire": now + BAIL_S}
    except MissionError as exc:
        if exc.code == "authentification":
            raise
        return {"continuer": False, "raison": str(exc)}


SECTIONS_EXIGEES = {"analyse_document": ("## Résumé", "## Points clés"), "contextualiser": ("## Résumé", "## Actions proposées"),
                    "preparer": ("## Livrable",)}
MARQUES_SUSPECTES = ("<invoke", "<parameter", "</invoke>")  # imitation d'appel d'outil dans un texte


def _verifier_artefact(type_: str, contenu: str) -> tuple[bool, str]:
    """Revue déterministe du plan de contrôle (jamais l'exécutant) : forme du livrable, pas sa vérité."""
    if len(contenu.strip()) < 20:
        return False, "contenu trop court pour constituer un livrable"
    if any(m in contenu for m in MARQUES_SUSPECTES):
        return False, "le texte imite un appel d'outil au lieu de répondre"
    manquantes = [s for s in SECTIONS_EXIGEES.get(type_, ()) if s not in contenu]
    if manquantes:
        return False, f"sections manquantes : {', '.join(manquantes)}"
    return True, "forme attendue, bornée, enregistrée"


def rendre_resultat(executant_id: str, secret: str, resultat: dict, *, now: float | None = None) -> dict:
    """Applique le résultat d'une tentative. Idempotent : un résultat rejoué est acquitté sans nouvel effet."""
    now = now or time.time()
    r = proto.valider_resultat(resultat)
    try:
        with transaction() as c:
            sortie = _appliquer_resultat(c, executant_id, secret, r, now)
    except MissionError as exc:
        if exc.code != "perime":
            raise
        # la transaction est annulée ; le refus, lui, doit rester dans le journal
        with transaction() as c:
            e = _authentifier(c, executant_id, secret)
            _evenement(c, e["tenant_id"], "resultat_perime", tache_id=r["tache_id"], now=now,
                       tentative_id=r["tentative_id"], executant_id=executant_id, raison=str(exc))
        raise
    # Les intentions ont été validées avec le résultat. Ici seules les projections locales bornées
    # sont rapprochées ; Telegram/tmux sont remis par le passage du démon, jamais sous transaction.
    _traiter_effets_locaux()
    return sortie


def _traiter_effets_locaux() -> None:
    try:
        traiter_outbox(limite=50, sortes=outbox.SORTES_LOCALES)
    except Exception:  # noqa: BLE001 — le commit métier est fait, la prochaine passe reprend l'intention
        pass


def traiter_outbox(*, tenant_id: str | None = None, limite: int = 20, now: float | None = None,
                   sortes: tuple[str, ...] | None = None, interrompu: Callable[[], bool] | None = None) -> dict:
    return outbox.traiter(tenant_id=tenant_id, limite=limite, now=now, sortes=sortes, interrompu=interrompu)


def etat_outbox(tenant_id: str, *, limite: int = 100) -> dict:
    return outbox.etat(tenant_id, limite=limite)


def relancer_effet(tenant_id: str, effet_id: str, *, par: str, confirmer_inconnu: bool = False,
                   now: float | None = None) -> dict:
    return outbox.relancer(tenant_id, effet_id, par=par, confirmer_inconnu=confirmer_inconnu, now=now)


def _appliquer_resultat(c: sqlite3.Connection, executant_id: str, secret: str, r: dict, now: float) -> dict:
    e = _authentifier(c, executant_id, secret)
    tent = c.execute("SELECT * FROM tentatives WHERE cle_idempotence=? AND tenant_id=?",
                     (r["cle_idempotence"], e["tenant_id"])).fetchone()
    if (tent is not None and tent["issue"] in proto.ISSUES and tent["executant_id"] == e["id"]
            and (tent["tache_id"], tent["id"], tent["bail_jeton"]) == (r["tache_id"], r["tentative_id"], r["bail_jeton"])):
        return {"acquitte": True, "doublon": True, "issue": tent["issue"]}
    t = _tache_du_bail(c, e, r["tache_id"], r["tentative_id"], r["bail_jeton"], now)
    if tent is None or tent["id"] != r["tentative_id"]:
        raise MissionError("perime", "tentative inconnue pour ce bail")
    factice = bool(r.get("factice")) or tent["fournisseur"] == "factice"
    labo = c.execute("SELECT e.espace FROM missions m LEFT JOIN board_evaluations e "
                     "ON e.tenant_id=m.tenant_id AND e.mission_id=m.id "
                     "WHERE m.tenant_id=? AND m.id=? AND m.source='board-laboratoire'",
                     (t["tenant_id"], t["mission_id"])).fetchone()
    if labo:
        # Les messages libres d’un CLI peuvent contenir le document ou une réponse non expurgée.
        r = {**r, "erreur": "Analyse du laboratoire indisponible." if r.get("erreur") else "",
             "outils": [], "frustration": None}
    c.execute("UPDATE tentatives SET fin=?, issue=?, erreur=? WHERE id=?",
              (now, r["issue"], r.get("erreur", ""), tent["id"]))
    if r.get("consommation") and not factice:
        # Le bail et le dédoublonnage ont été vérifiés. Ce relevé déclaratif n’autorise aucun débit.
        _evenement(c, t["tenant_id"], "consommation", mission_id=t["mission_id"], tache_id=t["id"], now=now,
                   tentative_id=tent["id"], consommation=r["consommation"], espace=labo["espace"] if labo else None)
    if r.get("frustration"):
        from . import memoire
        _evenement(c, t["tenant_id"], "frustration_declaree", mission_id=t["mission_id"], tache_id=t["id"], now=now,
                   texte=memoire.expurger(r["frustration"])[:proto.FRUSTRATION_MAX], auteur=e["id"],
                   tentative_id=tent["id"], fournisseur=tent["fournisseur"],
                   factice=factice)
    if r.get("outils"):
        _evenement(c, t["tenant_id"], "outils", mission_id=t["mission_id"], tache_id=t["id"], now=now,
                   tentative_id=tent["id"], outils=r["outils"])
    if r["issue"] == "reussi":
        if t["statut"] == LEASED:
            _transition(c, t, RUNNING, now=now)
            t = c.execute("SELECT * FROM taches WHERE id=?", (t["id"],)).fetchone()
        aid = _id("AR")
        # Une réponse d’essai ne doit pas devenir une note, une notification ou une source de travail.
        c.execute("INSERT INTO artefacts (id, tenant_id, mission_id, tache_id, tentative_id, type, contenu, empreinte, "
                  "fournisseur, factice, cree) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                  (aid, t["tenant_id"], t["mission_id"], t["id"], tent["id"], "evaluation" if labo else "rapport", r["contenu"],
                   hashlib.sha256(r["contenu"].encode()).hexdigest(), tent["fournisseur"], int(factice), now))
        _evenement(c, t["tenant_id"], "artefact", mission_id=t["mission_id"], tache_id=t["id"], now=now,
                   artefact_id=aid, fournisseur=tent["fournisseur"], factice=factice)
        _transition(c, t, REVIEW, now=now, raison="résultat reçu", bail_expire=None)
        t = c.execute("SELECT * FROM taches WHERE id=?", (t["id"],)).fetchone()
        ok, raison = _verifier_artefact(t["type"], r["contenu"])
        c.execute("UPDATE artefacts SET revue=? WHERE id=?", ("acceptee" if ok else "refusee", aid))
        if not ok:  # l'artefact refusé reste consultable ; un nouvel essai est planifié si le budget d'essais le permet
            return {**_echec(c, t, now, f"revue refusée : {raison}", factice=factice), "issue": "reussi"}
        _transition(c, t, SUCCEEDED, now=now, raison=f"revue : {raison}", factice=factice)
        if t["type"] == "contextualiser":
            _enregistrer_propositions(c, t, r["contenu"], now)
        elif t["type"] == "converser":  # prise de parole d'un agent : publiée dans le réseau, jamais une carte
            outbox.enregistrer(c, t["tenant_id"], "social.tour", {"travail": json.loads(t["travail"]), "contenu": r["contenu"]},
                               cle=f"social:{t['id']}", now=now)
        elif not labo:
            livrable = _poser_livrable(c, t, r["contenu"], now)
            # Les étapes approuvées restent sur le Board, sans diffusion à Telegram, au chef ou à la mémoire.
            if livrable and c.execute("SELECT 1 FROM missions WHERE tenant_id=? AND id=? AND source<>'board-automatisation'",
                                      (t["tenant_id"], t["mission_id"])).fetchone():
                carte = c.execute("SELECT * FROM board_objets WHERE tenant_id=? AND id=?", (t["tenant_id"], livrable)).fetchone()
                outbox.enregistrer(c, t["tenant_id"], "synchro.livrable",
                                   {"objet_id": livrable, "snapshot": _instantane_notification(carte)},
                                   cle=f"livrable:{livrable}", now=now)
        return {"acquitte": True, "doublon": False, "issue": "reussi", "statut": SUCCEEDED}
    if r["issue"] == "fournisseur_indisponible":
        c.execute("UPDATE connexions SET indisponible_jusqua=?, raison=? WHERE tenant_id=? AND fournisseur=?",
                  (now + INDISPONIBILITE_S, r.get("erreur", "")[:200], t["tenant_id"], tent["fournisseur"]))
        if labo:
            # Une seule prise en charge par variante. Seule la personne peut décider de rejouer l’essai.
            return {**_echec(c, t, now, "fournisseur indisponible", factice=factice), "issue": r["issue"]}
        # l'essai ne compte pas : le fournisseur n'a pas pu travailler
        # nouveau routage dès le prochain balayage : un autre fournisseur compatible peut prendre le relais
        _transition(c, t, WAITING_PROVIDER, now=now, raison=f"{tent['fournisseur']} indisponible", factice=factice,
                    essais=max(0, t["essais"] - 1), bail_expire=None, prochaine_tentative=now)
        return {"acquitte": True, "doublon": False, "issue": r["issue"], "statut": WAITING_PROVIDER}
    return _echec(c, t, now, f"échec déclaré : {r.get('erreur', '')[:200]}", factice=factice)


def _echec(c: sqlite3.Connection, t: sqlite3.Row, now: float, raison: str, *, factice: bool = False) -> dict:
    if t["essais"] >= t["essais_max"]:
        _transition(c, t, FAILED, now=now, raison=f"{raison} ; essais épuisés ({t['essais']}/{t['essais_max']})",
                    bail_expire=None, factice=factice)
        return {"acquitte": True, "doublon": False, "issue": "echec", "statut": FAILED}
    attente = 10 * 2 ** (t["essais"] - 1)
    _transition(c, t, RETRY_SCHEDULED, now=now, raison=f"{raison} ; nouvel essai dans {attente} s",
                prochaine_tentative=now + attente, bail_expire=None, factice=factice)
    return {"acquitte": True, "doublon": False, "issue": "echec", "statut": RETRY_SCHEDULED}


def recuperer(*, now: float | None = None) -> dict:
    """Balayage du plan de contrôle (démon) : baux expirés, nouveaux essais échus, fournisseurs revenus, échéances."""
    now = now or time.time()
    bilan = {"baux_expires": 0, "relances": 0, "fournisseurs": 0, "expirees": 0}
    for tenant in backend().tenants():  # un tenant à la fois : sous PostgreSQL, la RLS s'applique au balayage aussi
        with transaction(tenant) as c:
            _recuperer_tenant(c, tenant, now, bilan)
    return bilan


def _recuperer_tenant(c, tenant: str, now: float, bilan: dict) -> None:
    def tenter(compteur: str, action) -> None:
        try:
            action()
            bilan[compteur] += 1
        except MissionError as exc:  # la tâche a changé entre-temps (résultat arrivé) : elle n'est plus à reprendre
            if exc.code != "concurrence":
                raise

    for t in c.execute("SELECT * FROM taches WHERE tenant_id=? AND statut IN (?,?) AND bail_expire < ?",
                       (tenant, LEASED, RUNNING, now)).fetchall():
        def expirer(t=t):
            _echec(c, t, now, f"bail {t['bail_jeton']} expiré (exécutant {t['bail_executant']} muet)")
            c.execute("UPDATE tentatives SET fin=?, issue='bail_expire' WHERE id=? AND issue IS NULL",
                      (now, t["tentative_id"]))
        tenter("baux_expires", expirer)
    for t in c.execute("SELECT * FROM taches WHERE tenant_id=? AND statut=? AND prochaine_tentative <= ?",
                       (tenant, RETRY_SCHEDULED, now)).fetchall():
        tenter("relances", lambda t=t: _transition(c, t, QUEUED, now=now, raison="nouvel essai"))
    for t in c.execute("SELECT * FROM taches WHERE tenant_id=? AND statut=?", (tenant, WAITING_PROVIDER)).fetchall():
        # revenu depuis la mise en attente, ou nouvel essai de routage périodique (connexion ou budget changés)
        revenu = c.execute("SELECT 1 FROM connexions WHERE tenant_id=? AND active=1 AND indisponible_jusqua > ? "
                           "AND indisponible_jusqua <= ?", (tenant, t["maj"], now)).fetchone()
        a_rerouter = t["prochaine_tentative"] is not None and t["prochaine_tentative"] <= now
        if revenu or a_rerouter or now - t["maj"] >= REVERIFICATION_S:
            tenter("fournisseurs", lambda t=t: _transition(c, t, QUEUED, now=now,
                                                           raison="nouveau routage vers un fournisseur",
                                                           prochaine_tentative=None))
    for t in c.execute("SELECT * FROM taches WHERE tenant_id=? AND statut IN (?,?,?,?) AND echeance IS NOT NULL "
                       "AND echeance < ?", (tenant, WAITING_APPROVAL, QUEUED, WAITING_PROVIDER, RETRY_SCHEDULED,
                                            now)).fetchall():
        tenter("expirees", lambda t=t: _transition(c, t, EXPIRED, now=now, raison="échéance dépassée"))


# --- Board -----------------------------------------------------------------------------

TYPES_BOARD = ("note", "texte", "lien", "capture", "image", "pdf", "document", "audio", "video", "mission",
               "agents", "dossier", "plan", "tache",  # plan / tache : le travail du chef (travail_board.py)
               *board_tableau.TYPES)  # tableau blanc : adhésif, texte libre, forme, trait, cadre, flèche
ANALYSABLES = ("note", "texte", "lien")
# Board V2 : tout élément déposé est contextualisé par le chef (mission L1, autorisée d'office par la politique)
CONTEXTUALISABLES = ("note", "texte", "lien", "image", "capture", "pdf", "document", "audio", "video")
SANS_CONTENU = ("mission", "agents", "dossier", "plan", "tache", "image", "audio", "video", "pdf", "document", "capture",
                *board_tableau.TYPES)
PRIORITES = ("", "P1", "P2", "P3")
# Création sur le Board V2 uniquement. Une carte déjà enregistrée conserve sa géométrie.
TAILLES_BOARD = {
    "mission": (370, 224), "agents": (308, 224), "note": (336, 222), "lien": (316, 182),
    "image": (332, 192), "capture": (332, 192), "pdf": (298, 178), "document": (300, 152),
    "audio": (352, 154), "video": (310, 164), "dossier": (312, 132),
}


def valider_meta_tableau(type_: str, meta: dict | None) -> None:
    """Apparence bornée des objets de tableau blanc (board_tableau) ; sans effet sur les autres types."""
    erreur = board_tableau.verifier(type_, meta)
    if erreur:
        raise MissionError("board", erreur)


def _verifier_espace_libre(c, tenant_id: str, espace: str) -> None:
    """Vérifier et créer sous le même verrou. SQLite sérialise déjà les écritures par BEGIN IMMEDIATE."""
    if backend().nom == "postgres":
        c.execute("SELECT tenant_id FROM reglages_tenant WHERE tenant_id=? FOR UPDATE", (tenant_id,))
    try:
        noms = set(config.projects()) if tenant_id == TENANT_LOCAL else set()
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        # Contrairement à la consultation, la création exige de pouvoir exclure tout doublon.
        raise MissionError("registre", "Le registre des projets est illisible. Vérifiez sa configuration.") from exc
    noms.update(r["espace"] for r in c.execute(
        "SELECT DISTINCT espace FROM board_objets WHERE tenant_id=? AND supprime=0", (tenant_id,)))
    cle = espace.casefold()
    if any(unicodedata.normalize("NFC", n.strip()).casefold() == cle for n in noms):
        raise MissionError("conflit", "Un projet porte déjà ce nom. Ouvrez-le ou choisissez un autre nom.")


def _inserer_objet(c, tenant_id: str, espace: str, type_: str, contenu: str, *, auteur: str, x: float, y: float,
                   largeur: float, hauteur: float, priorite: str, meta_txt: str, now: float,
                   asset_id: str | None = None, mission_id: str | None = None, ref: str | None = None) -> str:
    """Insère une carte déjà validée et son événement dans la transaction métier de l'appelant."""
    oid = _id("BO")
    z = (c.execute("SELECT COALESCE(MAX(z), 0) AS z FROM board_objets WHERE tenant_id=? AND espace=?",
                   (tenant_id, espace)).fetchone()["z"] or 0) + 1
    c.execute("INSERT INTO board_objets (id, tenant_id, espace, type, contenu, x, y, auteur, cree, largeur, hauteur, "
              "z, priorite, meta, asset_id, mission_id, maj, travail_ref) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
              (oid, tenant_id, espace, type_, contenu, x, y, auteur, now, max(0.0, float(largeur)),
               max(0.0, float(hauteur)), z, priorite, meta_txt, asset_id, mission_id, now, ref))
    _evenement(c, tenant_id, "board_objet", now=now, objet_id=oid, type=type_, espace=espace, version=1)
    return oid


def board_ajouter(tenant_id: str, espace: str, type_: str, contenu: str, *, auteur: str, x: float = 0, y: float = 0,
                  largeur: float = 0, hauteur: float = 0, priorite: str = "", meta: dict | None = None,
                  asset_id: str | None = None, mission_id: str | None = None, analyser: bool | None = None,
                  contextualiser: bool = False, nouvel_espace: bool = False, now: float | None = None) -> dict:
    """Ajoute un objet au Board. Si le tenant l'autorise, déclenche une mission d'analyse (L1, sans effet externe).
    Le contenu est une DONNÉE : il est transmis à la tâche comme document à analyser, jamais comme consigne.
    `analyser` : None = règle par type (note, texte, lien) ; False = jamais (ex. lien collé dans le Board V2)."""
    if type_ not in TYPES_BOARD:
        raise MissionError("board", f"type d'objet inconnu : {type_}")
    if (not contenu.strip() and type_ not in SANS_CONTENU) or len(contenu) > 50_000:
        raise MissionError("board", "contenu vide ou trop long (50 000 caractères au plus)")
    if priorite not in PRIORITES:
        raise MissionError("board", f"priorité inconnue : {priorite}")
    # Seule la carte qui ouvre l'espace est un brief initial, jamais sa copie.
    meta = dict(meta or {})
    if nouvel_espace:
        meta["brief_initial"] = True
    else:
        meta.pop("brief_initial", None)
    meta_txt = json.dumps(meta, ensure_ascii=False)
    if len(meta_txt) > 20_000:
        raise MissionError("board", "métadonnées trop volumineuses")
    valider_meta_tableau(type_, meta)
    now = now or time.time()
    ref = reference_travail(meta)
    with transaction(tenant_id) as c:
        reglages = _reglages(c, tenant_id)
        if nouvel_espace:
            _verifier_espace_libre(c, tenant_id, espace)
        if asset_id and not c.execute("SELECT 1 FROM board_assets WHERE id=? AND tenant_id=?",
                                      (asset_id, tenant_id)).fetchone():
            raise MissionError("inconnue", f"fichier inconnu : {asset_id}")
        # Discussions et étapes d'automatisation restent rattachées à leur projet d'origine.
        if mission_id and not c.execute("SELECT 1 FROM missions WHERE id=? AND tenant_id=? "
                                        "AND source NOT IN ('board-conversation','board-automatisation','board-laboratoire')",
                                        (mission_id, tenant_id)).fetchone():
            raise MissionError("inconnue", f"mission inconnue : {mission_id}")
        oid = _inserer_objet(c, tenant_id, espace, type_, contenu, auteur=auteur, x=x, y=y, largeur=largeur,
                              hauteur=hauteur, priorite=priorite, meta_txt=meta_txt, asset_id=asset_id,
                              mission_id=mission_id, ref=ref, now=now)
        auto = type_ in ANALYSABLES if analyser is None else analyser and type_ in ANALYSABLES
        declenche = bool(reglages["board_auto_analyse"]) and auto and not mission_id
        contexte = bool(reglages["board_auto_analyse"]) and contextualiser and type_ in CONTEXTUALISABLES and not mission_id
    if contexte:
        m = lancer_contextualisation(tenant_id, oid, auteur=auteur, now=now)
        return {"objet_id": oid, "mission_id": m}
    mission = None
    if declenche:
        mission = creer_mission(
            tenant_id, f"Analyser l'objet {oid} du Board « {espace} »",
            [{"type": "analyse_document", "niveau": "L1", "capacites": ["analyse"],
              "travail": {"objet_id": oid, "document": contenu}}],
            source="board", demandeur=f"board:{auteur}", cle_idempotence=f"board:{oid}", now=now)
        with transaction(tenant_id) as c:
            _rattacher_mission(c, tenant_id, oid, espace, mission["mission_id"], now)
    return {"objet_id": oid, "mission_id": mission["mission_id"] if mission else None}


def reference_travail(meta: dict | None) -> str | None:
    """Référence d'une carte de travail du chef (meta.travail_ref), rangée dans sa colonne indexée."""
    ref = (meta or {}).get("travail_ref")
    return ref[:200] if isinstance(ref, str) and ref else None


def _rattacher_mission(c, tenant_id: str, objet_id: str, espace: str, mission_id: str, now: float) -> None:
    """Lie une carte à sa mission et le dit dans le journal : un client qui suit le flux relit CETTE carte (la
    version ne change pas : aucun champ modifiable par un client n'a bougé, ses écritures en cours restent valables)."""
    c.execute("UPDATE board_objets SET mission_id=? WHERE id=? AND tenant_id=?", (mission_id, objet_id, tenant_id))
    _evenement(c, tenant_id, "board_maj", mission_id=mission_id, now=now, objet_id=objet_id, champs=["mission_id"],
               espace=espace, par="jarvis")


def _titre_analyse(carte, meta: dict) -> str:
    return meta.get("titre") or (carte["contenu"].split("\n")[0][:80] if carte["contenu"] else carte["type"])


def _relations_analyse(tenant_id: str, carte, titre: str) -> dict | None:
    from . import board_relations

    return board_relations.contexte(tenant_id, carte["id"], f"{titre} {carte['contenu'][:800]}")


def apercu_contexte_documentaire(tenant_id: str, objet_id: str) -> dict:
    """Aperçu des sources qu'une analyse de cette carte recevrait au moment de la lecture."""
    c = _connecter(tenant_id)
    try:
        carte = c.execute("SELECT id, type, meta, contenu FROM board_objets WHERE id=? AND tenant_id=? AND supprime=0",
                          (objet_id, tenant_id)).fetchone()
    finally:
        c.close()
    if carte is None:
        raise MissionError("inconnue", f"objet inconnu : {objet_id}")
    if carte["type"] not in CONTEXTUALISABLES:
        return {"analysable": False, "contexte": None}
    titre = _titre_analyse(carte, json.loads(carte["meta"] or "{}"))
    return {"analysable": True, "contexte": _relations_analyse(tenant_id, carte, titre)}



def lancer_contextualisation(tenant_id: str, objet_id: str, *, auteur: str, relance: bool = False,
                             now: float | None = None) -> str | None:
    """Mission L1 « contextualiser » pour un objet du Board : le chef le résume, le relie aux missions et cartes
    existantes, et propose des actions (jamais exécutées sans toi). Renvoie l'identifiant de mission."""
    now = now or time.time()
    c = _connecter(tenant_id)
    try:
        o = c.execute("SELECT * FROM board_objets WHERE id=? AND tenant_id=? AND supprime=0", (objet_id, tenant_id)).fetchone()
        if o is None:
            raise MissionError("inconnue", f"objet inconnu : {objet_id}")
        if o["type"] not in CONTEXTUALISABLES:
            raise MissionError("board", f"type non contextualisable : {o['type']}")
        if not relance and not _reglages(c, tenant_id)["board_auto_analyse"]:
            return None  # analyse automatique coupée pour ce tenant : seul le bouton « Analyser avec Jarvis » la lance
        from . import board_relations
        board_relations.verifier_lancement(c, tenant_id, objet_id)  # dépendance non terminée : refus (code `bloquee`)
        meta = json.loads(o["meta"] or "{}")
        # Une source conditionnelle ne passe que par le filtre de board_relations.contexte. Ne pas réinjecter
        # son titre, son livrable ou son résumé par le voisinage ou la mémoire collective du projet.
        reglees = c.execute(
            "SELECT o.id, o.mission_id FROM board_liens l JOIN board_objets o ON o.tenant_id=l.tenant_id "
            "AND o.id=l.source_id WHERE l.tenant_id=? AND l.cible_id=? AND l.regle<>'' AND l.supprime=0",
            (tenant_id, objet_id)).fetchall()
        sources_reglees = {r["id"] for r in reglees}
        missions_reglees = {r["mission_id"] for r in reglees if r["mission_id"]}
        missions_cours = [r["objectif"] for r in c.execute(
            "SELECT id, objectif FROM missions WHERE tenant_id=? AND id IN (SELECT mission_id FROM board_objets WHERE "
            "tenant_id=? AND espace=? AND type='mission' AND supprime=0) ORDER BY cree DESC LIMIT 10",
            (tenant_id, tenant_id, o["espace"])) if r["id"] not in missions_reglees]
        voisins = []
        for r in c.execute("SELECT id, type, meta, contenu FROM board_objets WHERE tenant_id=? AND espace=? AND supprime=0 "
                           "AND id<>? AND type NOT IN ('agents', 'dossier') ORDER BY maj DESC LIMIT 15",
                           (tenant_id, o["espace"], objet_id)):
            m_v = json.loads(r["meta"] or "{}")
            if r["id"] in sources_reglees or str(m_v.get("livrable_de") or "") in missions_reglees:
                continue
            # extrait marqué comme tel : sinon le modèle prend une coupure pour une information manquante
            titre_v = m_v.get("titre") or r["contenu"][:160] + ("…" if len(r["contenu"]) > 160 else "")
            if titre_v:
                voisins.append({"ref": f"C{len(voisins) + 1}", "id": r["id"], "type": r["type"], "titre": titre_v[:200],
                                "resume": str(m_v.get("jarvis_resume") or "")[:240]})
    finally:
        c.close()
    titre = meta.get("titre") or (o["contenu"].split("\n")[0][:80] if o["contenu"] else o["type"])
    url = meta.get("url") or (o["contenu"] if o["type"] == "lien" else "")
    travail = {"objet_id": objet_id, "sorte": o["type"], "titre": titre, "document": o["contenu"][:20_000],
               "url": url, "asset_id": o["asset_id"], "missions_en_cours": missions_cours,
               "espace": o["espace"], "elements_voisins": voisins}
    from . import synchro  # mémoire collective : ce que Jarvis sait déjà du sujet (donnée de contexte)
    travail["memoire"] = [] if reglees else synchro._effet("mémoire", synchro.memoire_pour, tenant_id,
                                        f"{titre} {o['contenu'][:400]}", o["espace"]) or []
    # relations entrantes « alimente » / « inspire » : livrables, contenus et passages cités, joints comme DONNÉES
    relie = board_relations.contexte(tenant_id, objet_id, f"{titre} {o['contenu'][:800]}")
    if relie:
        travail["relations"] = relie
    cle = f"board-contexte:{objet_id}" + (f":{int(now * 1000)}" if relance else "")
    m = creer_mission(tenant_id, f"Contextualiser « {titre[:120]} »",
                      [{"type": "contextualiser", "niveau": "L1", "capacites": ["analyse"], "travail": travail}],
                      source="board-contexte", demandeur=f"board:{auteur}", cle_idempotence=cle, now=now)
    with transaction(tenant_id) as c:
        _rattacher_mission(c, tenant_id, objet_id, o["espace"], m["mission_id"], now)
    return m["mission_id"]


NIVEAUX_PROPOSABLES = ("L1", "L2", "L3")
NATURES_LIEN = {"inspire": "inspire", "alimente": "alimente", "utilise": "utilise", "depend": "dépend de"}
LIENS_AUTO_MAX = 3
DELAI_PREPARATION_S = 900  # une rédaction prend plusieurs minutes ; au-delà, l'essai échoue et est replanifié


def _bloc_json(contenu: str) -> dict:
    import re as _re
    for bloc in _re.findall(r"```json\s*(\{.*?\})\s*```", contenu, _re.S)[-1:]:
        try:
            data = json.loads(bloc)
        except json.JSONDecodeError:
            return {}
        return data if isinstance(data, dict) else {}
    return {}


def extraire_liens(contenu: str, voisins: list) -> list[dict]:
    """Liens vers des cartes du MÊME Board, désignées par leur référence (C1…) : un identifiant inventé ou une
    nature inconnue est ignoré. Trois au plus."""
    refs = {v["ref"]: v["id"] for v in voisins if isinstance(v, dict) and v.get("ref") and v.get("id")}
    sortie, vus = [], set()
    for l in _bloc_json(contenu).get("liens") or []:
        if not isinstance(l, dict):
            continue
        cible, nature = refs.get(str(l.get("ref") or "").strip().upper()), str(l.get("nature") or "").lower()
        if cible and nature in NATURES_LIEN and cible not in vus:
            vus.add(cible)
            sortie.append({"cible": cible, "nature": nature, "pourquoi": str(l.get("pourquoi") or "").strip()[:200]})
    return sortie[:LIENS_AUTO_MAX]


def extraire_propositions(contenu: str) -> tuple[str, list[dict]]:
    """(résumé, actions) d'un livrable de contextualisation. Le bloc JSON vient d'un modèle : il est validé, borné,
    nettoyé ; ce n'est qu'une liste de PROPOSITIONS, jamais des ordres."""
    import re as _re
    resume = ""
    m = _re.search(r"## Résumé\s*\n(.*?)(\n## |\n```|\Z)", contenu, _re.S)
    if m:
        resume = " ".join(m.group(1).split())[:400]
    actions: list[dict] = []
    for bloc in _re.findall(r"```json\s*(\{.*?\})\s*```", contenu, _re.S)[-1:]:
        try:
            data = json.loads(bloc)
        except json.JSONDecodeError:
            continue
        for a in (data.get("actions") or [])[:5] if isinstance(data, dict) else []:
            if not isinstance(a, dict) or not str(a.get("titre") or "").strip():
                continue
            niveau = str(a.get("niveau") or "L1").upper()
            niveau = niveau if niveau in NIVEAUX_PROPOSABLES else "L3"
            actions.append({"titre": str(a["titre"]).strip()[:160], "pourquoi": str(a.get("pourquoi") or "").strip()[:400],
                            "niveau": niveau, "statut": "proposee",
                            # « réalisable seul » : seulement en L1, et une seule fois (la première marquée)
                            "auto": a.get("auto") is True and niveau == "L1" and not any(x.get("auto") for x in actions)})
    return resume, actions


def decider_proposition(tenant_id: str, objet_id: str, index: int, decision: str, *, par: str,
                        now: float | None = None, operation_id: str | None = None,
                        generation: str | None = None) -> dict:
    """Décision, mission, tâche, carte, lien et intention de notification dans UN commit.

    Une proposition L2/L3 reste une préparation documentaire L1. `operation_id` sert aux reprises internes :
    un reçu inbox est écrit avec les effets métier ; une génération ancienne n'agit pas sur une nouvelle analyse.
    """
    if decision not in ("lancer", "ecarter"):
        raise MissionError("board", "décision : « lancer » ou « ecarter »")
    if type(index) is not int:
        raise MissionError("inconnue", "proposition inconnue")
    now = time.time() if now is None else now
    from . import board_relations
    relie = None
    if decision == "lancer":  # lu avant la transaction (lecture seule) : ce que les flèches « alimente » / « inspire » joignent
        c0 = _connecter(tenant_id)
        try:
            avant = c0.execute("SELECT meta, contenu FROM board_objets WHERE id=? AND tenant_id=? AND supprime=0",
                               (objet_id, tenant_id)).fetchone()
        finally:
            c0.close()
        if avant is not None:
            relie = board_relations.contexte(tenant_id, objet_id, f"{json.loads(avant['meta'] or '{}').get('titre', '')} "
                                                                  f"{avant['contenu'][:800]}")
    with transaction(tenant_id) as c:
        verrou = " FOR UPDATE" if backend().nom == "postgres" else ""
        o = c.execute("SELECT * FROM board_objets WHERE id=? AND tenant_id=? AND supprime=0" + verrou,
                      (objet_id, tenant_id)).fetchone()
        if o is None:
            raise MissionError("inconnue", f"objet inconnu : {objet_id}")
        if decision == "lancer":
            board_relations.verifier_lancement(c, tenant_id, objet_id)  # dépendance non terminée : refus (code `bloquee`)
        meta = json.loads(o["meta"] or "{}")
        if generation is not None and (meta.get("jarvis_mission", objet_id) != generation
                                       or o["mission_id"] != generation):
            raise MissionError("obsolete", "la proposition appartient à une analyse remplacée")
        if par == "jarvis:auto":
            regles = _reglages(c, tenant_id)
            if not regles["board_actions_auto"]:
                raise MissionError("obsolete", "le lancement automatique a été désactivé depuis l'analyse")
            if regles["arret_urgence"]:
                raise MissionError("suspendu", "arrêt d'urgence actif : action automatique conservée en attente")

        def appliquer():
            props = meta.get("propositions") or []
            if not isinstance(props, list) or not 0 <= index < len(props) or not isinstance(props[index], dict):
                raise MissionError("inconnue", "proposition inconnue")
            p = props[index]
            if p.get("statut") != "proposee":
                raise MissionError("conflit", f"proposition déjà {p.get('statut')}")
            sortie = {"objet_id": objet_id}
            if decision == "lancer":
                externe = p["niveau"] != "L1"
                document = (f"Action à préparer : {p['titre']}\nPourquoi : {p.get('pourquoi', '')}\n"
                            + ("Cette action touche l'extérieur ou tes fichiers : prépare seulement le livrable, l'humain "
                               "fera lui-même l'étape externe.\n" if externe else "")
                            + f"\nÉlément du Board ({o['type']}) : {meta.get('titre', '')}\n{o['contenu'][:15_000]}\n"
                              f"\nSynthèse du chef : {meta.get('jarvis_resume', '')}")
                spec = _valider_spec({"type": "preparer", "niveau": "L1", "capacites": ["analyse"],
                                      "travail": {"document": document, **({"relations": relie} if relie else {})},
                                      "delai_s": DELAI_PREPARATION_S})
                cle = f"proposition:{objet_id}:{meta.get('jarvis_mission', objet_id)}:{index}"
                m = _creer_mission(c, tenant_id, f"Préparer : {p['titre']}"[:500], [spec],
                                   source="board-proposition", demandeur=par, cle_idempotence=cle, now=now)
                taille = TAILLES_BOARD["mission"]
                x, y = place_libre(c, tenant_id, o["espace"], o["x"] + (o["largeur"] or 400) + 120, o["y"], *taille)
                oid, lid = _id("BO"), _id("BL")
                z = (c.execute("SELECT COALESCE(MAX(z), 0) AS z FROM board_objets WHERE tenant_id=? AND espace=?",
                               (tenant_id, o["espace"])).fetchone()["z"] or 0) + 1
                carte_meta = {"description": str(p.get("pourquoi", ""))[:400], "proposition_de": objet_id}
                c.execute("INSERT INTO board_objets (id, tenant_id, espace, type, contenu, x, y, auteur, cree, largeur, "
                          "hauteur, z, priorite, meta, mission_id, maj) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                          (oid, tenant_id, o["espace"], "mission", "", x, y, "jarvis", now, *taille, z,
                           o["priorite"] or "", json.dumps(carte_meta, ensure_ascii=False), m["mission_id"], now))
                _evenement(c, tenant_id, "board_objet", now=now, objet_id=oid, type="mission", espace=o["espace"], version=1)
                c.execute("INSERT INTO board_liens (id, tenant_id, espace, source_id, cible_id, libelle, style, cree, maj, auteur) "
                          "VALUES (?,?,?,?,?,?,?,?,?,?)", (lid, tenant_id, o["espace"], objet_id, oid,
                                                          "proposé par Jarvis", "alimente", now, now, "jarvis"))
                _evenement(c, tenant_id, "board_lien", now=now, lien_id=lid, source_id=objet_id, cible_id=oid, par="jarvis",
                           espace=o["espace"], version=1)
                p.update(statut="lancee", mission_id=m["mission_id"], carte_id=oid, par=par)
                sortie.update(mission_id=m["mission_id"], carte_id=oid)
            else:
                p.update(statut="ecartee", par=par)
            c.execute("UPDATE board_objets SET meta=?, version=version+1, maj=? WHERE id=? AND tenant_id=?",
                      (json.dumps(meta, ensure_ascii=False), now, objet_id, tenant_id))
            _evenement(c, tenant_id, "board_proposition", now=now, objet_id=objet_id, index=index, decision=decision, par=par,
                       espace=o["espace"], version=o["version"] + 1)
            outbox.enregistrer(c, tenant_id, "synchro.decision",
                               {"objet_id": objet_id, "index": index, "decision": decision, "par": par,
                                "snapshot": _instantane_notification(o, meta)},
                               cle=f"decision:{objet_id}:{meta.get('jarvis_mission', objet_id)}:{index}", now=now)
            return sortie

        if operation_id:
            sortie = outbox.appliquer_une_fois(c, tenant_id, "board.decision", operation_id,
                                               {"objet_id": objet_id, "index": index, "decision": decision,
                                                "generation": generation, "par": par}, appliquer, now=now)
        else:
            sortie = appliquer()
    # Ne pas réentrer le répartiteur depuis un effet déjà en cours.
    if outbox.CONTEXTE.get() is None:
        _traiter_effets_locaux()
    return sortie


def _instantane_notification(o, meta: dict | None = None) -> dict:
    """Charge immuable et bornée : une notification historique ne relit pas les propositions du présent."""
    meta = meta if meta is not None else json.loads(o["meta"] or "{}")
    champs = ("titre", "pourquoi", "niveau", "statut", "par", "mission_id", "carte_id")
    props = [{k: str(p[k])[:500] for k in champs if k in p} for p in (meta.get("propositions") or [])[:5]
             if isinstance(p, dict)]
    titre = str(meta.get("titre") or (o["contenu"] or o["type"]).split("\n")[0])[:160]
    return {"id": o["id"], "espace": o["espace"], "type": o["type"], "auteur": o["auteur"],
            "contenu": o["contenu"][:1500], "supprime": bool(o["supprime"]),
            "meta": {"titre": titre, "jarvis_resume": str(meta.get("jarvis_resume") or "")[:400],
                     "jarvis_mission": meta.get("jarvis_mission"), "propositions": props}}


def _enregistrer_propositions(c, t, contenu: str, now: float) -> None:
    """Résumé, propositions, liens et intentions durables dans la transaction du résultat."""
    travail = json.loads(t["travail"])
    oid = travail.get("objet_id")
    verrou = " FOR UPDATE" if backend().nom == "postgres" else ""
    o = c.execute("SELECT * FROM board_objets WHERE id=? AND tenant_id=? AND supprime=0" + verrou,
                  (oid, t["tenant_id"])).fetchone() if oid else None
    if o is None:
        return
    if o["mission_id"] != t["mission_id"]:
        # L'artefact appartient toujours à sa mission, mais la carte est désormais suivie par une autre analyse.
        _evenement(c, t["tenant_id"], "board_projection_perimee", mission_id=t["mission_id"], now=now,
                   objet_id=oid, mission_courante=o["mission_id"], espace=o["espace"], version=o["version"])
        return
    resume, actions = extraire_propositions(contenu)
    meta = json.loads(o["meta"] or "{}")
    meta.update({"jarvis_resume": resume, "propositions": actions, "jarvis_mission": t["mission_id"]})
    c.execute("UPDATE board_objets SET meta=?, version=version+1, maj=? WHERE id=? AND tenant_id=?",
              (json.dumps(meta, ensure_ascii=False), now, oid, t["tenant_id"]))
    liens = 0
    for l in extraire_liens(contenu, travail.get("elements_voisins") or []):
        existe = c.execute("SELECT 1 FROM board_objets WHERE id=? AND tenant_id=? AND espace=? AND supprime=0",
                           (l["cible"], t["tenant_id"], o["espace"])).fetchone()
        deja = c.execute("SELECT 1 FROM board_liens WHERE tenant_id=? AND supprime=0 AND ((source_id=? AND cible_id=?) "
                         "OR (source_id=? AND cible_id=?))", (t["tenant_id"], oid, l["cible"], l["cible"], oid)).fetchone()
        if not existe or deja:
            continue
        lid = _id("BL")
        c.execute("INSERT INTO board_liens (id, tenant_id, espace, source_id, cible_id, libelle, style, cree, maj, auteur) "
                  "VALUES (?,?,?,?,?,?,?,?,?,?)", (lid, t["tenant_id"], o["espace"], oid, l["cible"],
                                                    NATURES_LIEN[l["nature"]], l["nature"], now, now, "jarvis"))
        _evenement(c, t["tenant_id"], "board_lien", now=now, lien_id=lid, source_id=oid, cible_id=l["cible"], par="jarvis",
                   pourquoi=l["pourquoi"], espace=o["espace"], version=1)
        liens += 1
    _evenement(c, t["tenant_id"], "board_propositions", mission_id=t["mission_id"], now=now, objet_id=oid,
               n=len(actions), liens=liens, espace=o["espace"], version=o["version"] + 1)
    tenant = t["tenant_id"]
    outbox.enregistrer(c, tenant, "feed",
                       {"type": "chef", "texte": f"Board : « {travail.get('titre', oid)} » contextualisé — {len(actions)} action(s) proposée(s)"
                        + (f", {liens} lien(s) créé(s)" if liens else "")},
                       cle=f"contexte-feed:{t['mission_id']}:{oid}", now=now)
    # Une action L1 maximum, liée à la génération : une ancienne intention n'agit pas sur une analyse remplacée.
    index = next((i for i, a in enumerate(actions) if a.get("auto") and a["niveau"] == "L1"), None)
    auto_operation = None
    if index is not None and _reglages(c, tenant)["board_actions_auto"]:
        auto_operation = outbox.enregistrer(c, tenant, "board.auto",
                                           {"objet_id": oid, "index": index, "generation": t["mission_id"]},
                                           cle=f"contexte-auto:{t['mission_id']}:{oid}:{index}", now=now)
    outbox.enregistrer(c, tenant, "synchro.contextualisation",
                       {"objet_id": oid, "liens": liens, "snapshot": _instantane_notification(o, meta),
                        "auto_operation": auto_operation, "auto_index": index},
                       cle=f"contexte-synchro:{t['mission_id']}:{oid}", now=now)


MARGE_CARTES = 60


def place_libre(c, tenant_id: str, espace: str, x: float, y: float, l: float, h: float) -> tuple[float, float]:
    """Cherche à proximité puis, si la grille est pleine, sur le bord libre le plus proche de la colonne."""
    colonnes, lignes = 6, 8
    pas_x, pas_y = l + MARGE_CARTES, h / 2 + MARGE_CARTES
    droite = x + (colonnes - 1) * pas_x + l + MARGE_CARTES
    bas = y + (lignes - 1) * pas_y + h + MARGE_CARTES
    # Seules les cartes qui coupent l'une des colonnes peuvent gêner. Les anciennes cartes sans taille
    # gardent leur encombrement de 400 × 300. Conserver aussi les deux bords de la première colonne.
    autres = []
    haut_colonne, bas_colonne = y, y
    for r in c.execute(
            "SELECT x, y, largeur, hauteur FROM board_objets WHERE tenant_id=? AND espace=? AND supprime=0 "
            "AND parent_id IS NULL AND x<? AND x+COALESCE(NULLIF(largeur,0),400)+?>?",
            (tenant_id, espace, droite, MARGE_CARTES, x)):
        ox, oy, ol, oh = r["x"], r["y"], r["largeur"] or 400, r["hauteur"] or 300
        if ox < x + l + MARGE_CARTES:
            haut_colonne = min(haut_colonne, oy)
            bas_colonne = max(bas_colonne, oy + oh)
        if oy < bas and oy + oh + MARGE_CARTES > y:
            autres.append((ox, oy, ol, oh))

    def libre(px: float, py: float) -> bool:
        return all(px + l + MARGE_CARTES <= ox or ox + ol + MARGE_CARTES <= px
                   or py + h + MARGE_CARTES <= oy or oy + oh + MARGE_CARTES <= py for ox, oy, ol, oh in autres)

    for colonne in range(colonnes):
        for ligne in range(lignes):
            px, py = x + colonne * pas_x, y + ligne * pas_y
            if libre(px, py):
                return px, py
    dessus, dessous = haut_colonne - h - MARGE_CARTES, bas_colonne + MARGE_CARTES
    return x, dessous if dessous - y <= y - dessus else dessus


def _poser_livrable(c, t, contenu: str, now: float) -> str | None:
    """Une carte par tâche de l'équipe documentaire, une seule par mission pour les autres parcours."""
    from . import specifications

    carte = c.execute("SELECT * FROM board_objets WHERE tenant_id=? AND mission_id=? AND type='mission' AND supprime=0 "
                      "ORDER BY cree LIMIT 1", (t["tenant_id"], t["mission_id"])).fetchone()
    if carte is None:
        return
    role = specifications.role_equipe({"type": t["type"], **json.loads(t["travail"])})
    if role:
        existe = c.execute("SELECT 1 FROM board_objets WHERE tenant_id=? AND espace=? AND auteur='jarvis' AND meta LIKE ?",
                           (t["tenant_id"], carte["espace"], f'%"tache_livrable": "{t["id"]}"%')).fetchone()
    else:
        existe = c.execute("SELECT 1 FROM board_objets WHERE tenant_id=? AND espace=? AND meta LIKE ?",
                           (t["tenant_id"], carte["espace"], f'%"livrable_de": "{t["mission_id"]}"%')).fetchone()
    if existe:
        return
    m = c.execute("SELECT objectif FROM missions WHERE id=? AND tenant_id=?", (t["mission_id"], t["tenant_id"])).fetchone()
    z = (c.execute("SELECT COALESCE(MAX(z), 0) AS z FROM board_objets WHERE tenant_id=? AND espace=?",
                   (t["tenant_id"], carte["espace"])).fetchone()["z"] or 0) + 1
    oid, lid = _id("BO"), _id("BL")
    titre = specifications.ROLES_EQUIPE[role] if role else "Livrable"
    meta = {"titre": f"{titre} — {(m['objectif'] if m else '')[:70]}", "livrable_de": t["mission_id"]}
    if role:
        meta["tache_livrable"] = t["id"]
    taille = TAILLES_BOARD["note"]
    x, y = place_libre(c, t["tenant_id"], carte["espace"], carte["x"], carte["y"] + (carte["hauteur"] or 362) + 90, *taille)
    c.execute("INSERT INTO board_objets (id, tenant_id, espace, type, contenu, x, y, auteur, cree, largeur, hauteur, "
              "z, priorite, meta, asset_id, mission_id, maj) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
              (oid, t["tenant_id"], carte["espace"], "note", contenu[:50_000], x, y, "jarvis", now, *taille, z,
               carte["priorite"] or "",
               json.dumps(meta, ensure_ascii=False), None, None, now))
    c.execute("INSERT INTO board_liens (id, tenant_id, espace, source_id, cible_id, libelle, style, cree, maj, auteur) "
              "VALUES (?,?,?,?,?,?,?,?,?,?)", (lid, t["tenant_id"], carte["espace"], carte["id"], oid, "livrable",
                                                "alimente", now, now, "jarvis"))
    _evenement(c, t["tenant_id"], "board_objet", mission_id=t["mission_id"], now=now, objet_id=oid, type="note",
               espace=carte["espace"], livrable=True, version=1)
    _evenement(c, t["tenant_id"], "board_lien", mission_id=t["mission_id"], now=now, lien_id=lid, source_id=carte["id"],
               cible_id=oid, par="jarvis", espace=carte["espace"], version=1)
    return oid


def board(tenant_id: str, espace: str) -> list[dict]:
    """Objets du Board avec l'état de leur mission et les artefacts produits (ce que le Studio affiche).
    Nombre de requêtes constant, quel que soit le nombre de cartes."""
    c = _connecter(tenant_id)
    try:
        objets = [dict(o) for o in c.execute(
            "SELECT * FROM board_objets WHERE tenant_id=? AND espace=? AND supprime=0 ORDER BY cree", (tenant_id, espace))]
        if any(o["mission_id"] for o in objets):
            du_board = ("(SELECT mission_id FROM board_objets WHERE tenant_id=? AND espace=? AND supprime=0 "
                        "AND mission_id IS NOT NULL)")
            statuts = {m["id"]: m["statut"] for m in c.execute(
                f"SELECT id, statut FROM missions WHERE tenant_id=? AND id IN {du_board}", (tenant_id, tenant_id, espace))}
            artefacts: dict[str, list] = {}
            for a in c.execute("SELECT id, mission_id, tache_id, type, contenu, fournisseur, factice, revue, cree FROM artefacts "
                               f"WHERE tenant_id=? AND type<>'evaluation' AND mission_id IN {du_board} ORDER BY cree",
                               (tenant_id, tenant_id, espace)):
                d = dict(a)
                artefacts.setdefault(d.pop("mission_id"), []).append(d)
            for o in objets:
                if o["mission_id"]:
                    o["mission_statut"] = statuts.get(o["mission_id"])
                    o["artefacts"] = artefacts.get(o["mission_id"], [])
        return objets
    finally:
        c.close()


def board_deplacer(tenant_id: str, objet_id: str, x: float, y: float, *, par: str, version: int | None = None,
                   now: float | None = None) -> dict:
    """Position d'un objet sur le canevas (bornée). Le déplacement est VERSIONNÉ comme toute autre écriture : la
    version avance, et si `version` est fournie et périmée, le déplacement est refusé (code `conflit`).
    L'événement permet aux autres onglets de suivre."""
    now = now or time.time()
    x, y = max(-100_000.0, min(100_000.0, float(x))), max(-100_000.0, min(100_000.0, float(y)))
    with transaction(tenant_id) as c:
        o = c.execute("SELECT espace, version FROM board_objets WHERE id=? AND tenant_id=?", (objet_id, tenant_id)).fetchone()
        if o is None:
            raise MissionError("inconnue", f"objet inconnu : {objet_id}")
        if version is not None and int(version) != o["version"]:
            raise MissionError("conflit", f"l'objet a été modifié ailleurs (version {o['version']}, reçue {version})")
        c.execute("UPDATE board_objets SET x=?, y=?, version=version+1, maj=? WHERE id=? AND tenant_id=?",
                  (x, y, now, objet_id, tenant_id))
        _evenement(c, tenant_id, "board_deplace", now=now, objet_id=objet_id, x=x, y=y, par=par, espace=o["espace"],
                   version=o["version"] + 1)
        return {"version": o["version"] + 1}


# --- Lecture (toujours filtrée par tenant) -----------------------------------------------

def etat_execution(tenant_id: str, now: float | None = None) -> dict:
    """Exécutants (sans secret) et connexions fournisseurs du tenant, pour le moniteur du Studio."""
    now = now or time.time()
    c = _connecter(tenant_id)
    try:
        r = _reglages(c, tenant_id)
        executants = [{"id": e["id"], "nom": e["nom"], "profil": e["profil"], "revoque": bool(e["revoque"]),
                       "fournisseurs": json.loads(e["fournisseurs"]), "capacites": json.loads(e["capacites"]),
                       "dernier_signe": e["dernier_signe"],
                       "actif": bool(e["dernier_signe"] and now - e["dernier_signe"] < 3 * BAIL_S)}
                      for e in c.execute("SELECT * FROM executants WHERE tenant_id=? ORDER BY cree", (tenant_id,))]
        connexions = [{"fournisseur": x["fournisseur"], "mode_auth": x["mode_auth"], "payant": bool(x["payant"]),
                       "disponible": x["indisponible_jusqua"] <= now, "raison": x["raison"]}
                      for x in c.execute("SELECT * FROM connexions WHERE tenant_id=? AND active=1", (tenant_id,))]
        file = {r["statut"]: r["n"] for r in c.execute(
            "SELECT statut, COUNT(*) AS n FROM taches WHERE tenant_id=? GROUP BY statut", (tenant_id,))}
        return {"executants": executants, "connexions": connexions, "taches": file,
                "arret_urgence": bool(r["arret_urgence"]),
                "budget_inference_centimes": r["budget_inference_centimes"]}
    finally:
        c.close()

def mission(tenant_id: str, mission_id: str) -> dict:
    c = _connecter(tenant_id)
    try:
        m = c.execute("SELECT * FROM missions WHERE id=? AND tenant_id=?", (mission_id, tenant_id)).fetchone()
        if m is None:
            raise MissionError("inconnue", f"mission inconnue : {mission_id}")
        d = dict(m)
        d["taches"] = [dict(t) for t in c.execute("SELECT * FROM taches WHERE mission_id=? AND tenant_id=? "
                                                  "ORDER BY cree, id", (mission_id, tenant_id))]
        # Les documents et réponses du laboratoire nécessitent une nouvelle vérification du projet,
        # des droits sur la source et des empreintes. L’inspection générique ne montre que l’exécution.
        if m["source"] == "board-laboratoire":
            for t in d["taches"]:
                t["travail"] = "{}"
            d["artefacts"] = []
        else:
            d["artefacts"] = [dict(a) for a in c.execute("SELECT * FROM artefacts WHERE mission_id=? AND tenant_id=?",
                                                         (mission_id, tenant_id))]
        d["approbations"] = [dict(a) for a in c.execute(
            "SELECT * FROM approbations WHERE tenant_id=? AND tache_id IN "
            "(SELECT id FROM taches WHERE mission_id=?)", (tenant_id, mission_id))]
        return d
    finally:
        c.close()


def inspecter(tenant_id: str, mission_id: str) -> dict:
    """Tout ce qui explique une mission : tâches avec leurs tentatives (baux, fournisseur, issue), artefacts et
    revues, approbations, et la chronologie des transitions avec leur raison. Lecture seule, filtrée par tenant."""
    m = mission(tenant_id, mission_id)
    c = _connecter(tenant_id)
    try:
        ids = [t["id"] for t in m["taches"]]
        marques = ",".join("?" * len(ids))
        tentatives = [dict(a) for a in c.execute(
            f"SELECT a.*, e.nom AS executant_nom FROM tentatives a LEFT JOIN executants e ON e.id = a.executant_id "
            f"WHERE a.tenant_id=? AND a.tache_id IN ({marques}) ORDER BY a.debut, a.bail_jeton", (tenant_id, *ids))]
        chronologie = [{**dict(r), "donnees": json.loads(r["donnees"])} for r in c.execute(
            f"SELECT * FROM evenements WHERE tenant_id=? AND (mission_id=? OR tache_id IN ({marques})) ORDER BY seq",
            (tenant_id, mission_id, *ids))]
    finally:
        c.close()
    for t in m["taches"]:
        t["capacites"] = json.loads(t["capacites"])
        t["travail"] = json.loads(t["travail"])
        t["tentatives"] = [a for a in tentatives if a["tache_id"] == t["id"]]
        t["artefacts"] = [a for a in m["artefacts"] if a["tache_id"] == t["id"]]
        t["approbations"] = [a for a in m["approbations"] if a["tache_id"] == t["id"]]
        t["transitions"] = [{"seq": e["seq"], "ts": e["ts"], "de": e["donnees"].get("de"), "vers": e["donnees"].get("vers"),
                             "raison": e["donnees"].get("raison", "")}
                            for e in chronologie if e["tache_id"] == t["id"] and e["type"] == "tache_etat"]
    m["chronologie"] = chronologie
    return m


def missions(tenant_id: str, limite: int = 20) -> list[dict]:
    c = _connecter(tenant_id)
    try:
        return [dict(m) for m in c.execute("SELECT * FROM missions WHERE tenant_id=? ORDER BY cree DESC LIMIT ?",
                                           (tenant_id, limite))]
    finally:
        c.close()


def approbations_en_attente(tenant_id: str) -> list[dict]:
    c = _connecter(tenant_id)
    try:
        return [dict(a) for a in c.execute(
            "SELECT a.*, t.type, t.niveau, t.travail, t.mission_id FROM approbations a JOIN taches t ON t.id=a.tache_id "
            "WHERE a.tenant_id=? AND a.statut='en_attente' ORDER BY a.cree", (tenant_id,))]
    finally:
        c.close()


def _requete_evenements(espace: str | None) -> str:
    # un événement sans espace (mission, tâche, réglages…) concerne tous les Boards du tenant
    return ("SELECT seq, tenant_id, mission_id, tache_id, type, donnees, ts FROM evenements WHERE tenant_id=? AND seq > ?"
            + (" AND (espace IS NULL OR espace = ?)" if espace is not None else ""))


def _evenement_public(r) -> dict:
    return {"seq": r["seq"], "tenant_id": r["tenant_id"], "mission_id": r["mission_id"], "tache_id": r["tache_id"],
            "type": r["type"], "donnees": json.loads(r["donnees"]), "ts": r["ts"]}


def evenements(tenant_id: str, apres: int = 0, limite: int = 200, *, espace: str | None = None,
               derniers: int | None = None) -> list[dict]:
    """Journal ordonné du tenant après le numéro `apres` : ce que le Studio rejoue à la reconnexion.
    `espace` : seulement ce qui concerne ce Board (et ce qui n'est lié à aucun). `derniers` : les N plus récents
    (toujours rendus du plus ancien au plus récent) au lieu des premiers après `apres`."""
    c = _connecter(tenant_id)
    try:
        params = (tenant_id, apres, *((espace,) if espace is not None else ()))
        if derniers is not None:
            lignes = c.execute(_requete_evenements(espace) + " ORDER BY seq DESC LIMIT ?",
                               (*params, max(0, min(int(derniers), 1000)))).fetchall()[::-1]
        else:
            lignes = c.execute(_requete_evenements(espace) + " ORDER BY seq LIMIT ?", (*params, limite)).fetchall()
        return [_evenement_public(r) for r in lignes]
    finally:
        c.close()


def _curseur(c, tenant_id: str) -> int:
    r = c.execute("SELECT MAX(seq) AS s FROM evenements WHERE tenant_id=?", (tenant_id,)).fetchone()
    return int(r["s"] or 0)


def curseur(tenant_id: str) -> int:
    """Numéro du dernier événement du tenant : le flux d'un client qui vient de charger son Board repart de là."""
    c = _connecter(tenant_id)
    try:
        return _curseur(c, tenant_id)
    finally:
        c.close()


class LecteurEvenements:
    """Lecture répétée du journal pour un flux (SSE) : UNE connexion gardée pour toute la durée du flux, et sur
    SQLite un tour à vide ne touche aucune table (PRAGMA data_version ne change que si une autre connexion a écrit).
    Le sondage reste nécessaire — les écritures viennent d'autres processus (démon, exécutants, CLI) — mais il ne
    coûte presque plus rien."""

    def __init__(self, tenant_id: str, *, espace: str | None = None):
        self.tenant_id, self.espace = tenant_id, espace
        self._c = None
        self._version = None
        self._sqlite = backend().nom == "sqlite"

    def _connexion(self):
        if self._c is None:
            self._c = _connecter(self.tenant_id)
            self._version = None
        return self._c

    def fermer(self) -> None:
        if self._c is not None:
            try:
                self._c.close()
            finally:
                self._c = None

    def curseur(self) -> int:
        return _curseur(self._connexion(), self.tenant_id)

    def lire(self, apres: int, limite: int = 200) -> tuple[list[dict], int]:
        """(événements du flux après `apres`, numéro jusqu'où le journal a été examiné). Le second avance même quand
        tout ce qui est récent concerne d'autres Boards : le client reprendra de là, pas de plus loin."""
        try:
            c = self._connexion()
            if self._sqlite:
                version = c.execute("PRAGMA data_version").fetchone()[0]
                if version == self._version:
                    return [], apres  # personne n'a écrit depuis le dernier tour
            # fin du journal lue AVANT les événements : tout ce qui était validé jusque-là est dans la réponse
            haut = _curseur(c, self.tenant_id) if self.espace is not None else apres
            lignes = c.execute(_requete_evenements(self.espace) + " ORDER BY seq LIMIT ?",
                               (self.tenant_id, apres, *((self.espace,) if self.espace is not None else ()), limite)).fetchall()
            if len(lignes) >= limite:
                examine = lignes[-1]["seq"]  # il en reste peut-être : on relira au tour suivant sans attendre
            else:
                examine = max(apres, haut, lignes[-1]["seq"] if lignes else 0)
                if self._sqlite:
                    self._version = version
            return [_evenement_public(r) for r in lignes], examine
        except Exception:  # noqa: BLE001 — base déplacée, connexion perdue : on rouvrira au tour suivant
            self.fermer()
            raise

    def retard(self, apres: int, plafond: int) -> bool:
        """Vrai si plus de `plafond` événements du tenant attendent après `apres` (reprise trop lointaine)."""
        r = self._connexion().execute("SELECT COUNT(*) AS n FROM (SELECT 1 FROM evenements WHERE tenant_id=? AND seq > ? "
                                      "LIMIT ?) AS recents", (self.tenant_id, apres, plafond + 1)).fetchone()
        return r["n"] > plafond


def texte_mission(m: dict) -> str:
    lignes = [f"{m['id']} — {m['statut']}  ({m['source']}, par {m['demandeur']})", f"  {m['objectif']}"]
    for t in m["taches"]:
        f = t["fournisseur_choisi"] or t["fournisseur"]
        lignes.append(f"  · {t['id']} {t['type']} [{t['niveau']}] {t['statut']} — {f}, essai {t['essais']}/"
                      f"{t['essais_max']}" + (f" — {t['raison']}" if t["raison"] else ""))
    for a in m["artefacts"]:
        marque = " (FACTICE : aucune IA réelle)" if a["factice"] else ""
        lignes.append(f"  ▸ artefact {a['id']} de {a['fournisseur']}{marque}, revue {a['revue']} : "
                      f"{a['contenu'][:120]!r}")
    for a in m["approbations"]:
        lignes.append(f"  ⚖ approbation {a['id']} : {a['statut']}")
    return "\n".join(lignes)
