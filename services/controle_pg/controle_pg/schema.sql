-- Jarvis Next — schéma PostgreSQL du moteur de missions, version 1 (mêmes tables et colonnes que lib/jarvis/missions.py).
-- Exécuté par le rôle PROPRIÉTAIRE (administration). Le moteur se connecte avec jarvis_app, qui n'est pas
-- propriétaire : la RLS s'applique donc à chacune de ses requêtes. Le contexte de tenant est
-- current_setting('jarvis.tenant_id') ; sans contexte, aucune ligne n'est visible ni insérable.

CREATE TABLE IF NOT EXISTS meta (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS organisations (
    id TEXT PRIMARY KEY, nom TEXT NOT NULL, cree DOUBLE PRECISION NOT NULL);
CREATE TABLE IF NOT EXISTS reglages_tenant (
    tenant_id TEXT PRIMARY KEY REFERENCES organisations(id),
    niveaux_auto TEXT NOT NULL, budget_inference_centimes INTEGER NOT NULL DEFAULT 0,
    consomme_centimes INTEGER NOT NULL DEFAULT 0, arret_urgence INTEGER NOT NULL DEFAULT 0,
    board_auto_analyse INTEGER NOT NULL DEFAULT 1);
ALTER TABLE reglages_tenant ADD COLUMN IF NOT EXISTS board_actions_auto INTEGER NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS executants (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES organisations(id), nom TEXT NOT NULL,
    secret_empreinte TEXT NOT NULL, capacites TEXT NOT NULL, fournisseurs TEXT NOT NULL,
    profil TEXT NOT NULL, version TEXT NOT NULL DEFAULT '', systeme TEXT NOT NULL DEFAULT '',
    revoque INTEGER NOT NULL DEFAULT 0, dernier_signe DOUBLE PRECISION, cree DOUBLE PRECISION NOT NULL);
CREATE TABLE IF NOT EXISTS connexions (
    tenant_id TEXT NOT NULL REFERENCES organisations(id), fournisseur TEXT NOT NULL,
    mode_auth TEXT NOT NULL, payant INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
    indisponible_jusqua DOUBLE PRECISION NOT NULL DEFAULT 0, raison TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (tenant_id, fournisseur));
CREATE TABLE IF NOT EXISTS missions (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES organisations(id), objectif TEXT NOT NULL,
    source TEXT NOT NULL, demandeur TEXT NOT NULL, statut TEXT NOT NULL, correlation_id TEXT NOT NULL,
    cle_idempotence TEXT, cree DOUBLE PRECISION NOT NULL, maj DOUBLE PRECISION NOT NULL,
    UNIQUE (tenant_id, cle_idempotence));
CREATE TABLE IF NOT EXISTS taches (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, mission_id TEXT NOT NULL REFERENCES missions(id),
    parent_id TEXT REFERENCES taches(id), profondeur INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL, niveau TEXT NOT NULL, capacites TEXT NOT NULL, fournisseur TEXT NOT NULL,
    travail TEXT NOT NULL, statut TEXT NOT NULL, essais INTEGER NOT NULL DEFAULT 0,
    essais_max INTEGER NOT NULL, delai_s INTEGER NOT NULL, echeance DOUBLE PRECISION,
    bail_executant TEXT, bail_jeton INTEGER NOT NULL DEFAULT 0, bail_expire DOUBLE PRECISION,
    tentative_id TEXT, fournisseur_choisi TEXT, prochaine_tentative DOUBLE PRECISION, raison TEXT NOT NULL DEFAULT '',
    cree DOUBLE PRECISION NOT NULL, maj DOUBLE PRECISION NOT NULL);
CREATE INDEX IF NOT EXISTS taches_file ON taches (tenant_id, statut, cree);
CREATE TABLE IF NOT EXISTS tentatives (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, tache_id TEXT NOT NULL REFERENCES taches(id),
    executant_id TEXT NOT NULL, bail_jeton INTEGER NOT NULL, fournisseur TEXT NOT NULL,
    cle_idempotence TEXT NOT NULL UNIQUE, debut DOUBLE PRECISION NOT NULL, fin DOUBLE PRECISION, issue TEXT,
    erreur TEXT);
CREATE TABLE IF NOT EXISTS approbations (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, tache_id TEXT NOT NULL REFERENCES taches(id),
    empreinte TEXT NOT NULL, demandeur TEXT NOT NULL, statut TEXT NOT NULL,
    decide_par TEXT, decide DOUBLE PRECISION, cree DOUBLE PRECISION NOT NULL);
CREATE TABLE IF NOT EXISTS artefacts (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, mission_id TEXT NOT NULL, tache_id TEXT NOT NULL,
    tentative_id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, contenu TEXT NOT NULL, empreinte TEXT NOT NULL,
    fournisseur TEXT NOT NULL, factice INTEGER NOT NULL, revue TEXT NOT NULL DEFAULT 'en_cours',
    cree DOUBLE PRECISION NOT NULL);
CREATE TABLE IF NOT EXISTS board_objets (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, espace TEXT NOT NULL, type TEXT NOT NULL,
    contenu TEXT NOT NULL, x DOUBLE PRECISION NOT NULL DEFAULT 0, y DOUBLE PRECISION NOT NULL DEFAULT 0,
    mission_id TEXT, auteur TEXT NOT NULL, cree DOUBLE PRECISION NOT NULL);
CREATE TABLE IF NOT EXISTS evenements (
    seq BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL, mission_id TEXT, tache_id TEXT,
    type TEXT NOT NULL, donnees TEXT NOT NULL, ts DOUBLE PRECISION NOT NULL);
CREATE INDEX IF NOT EXISTS evenements_tenant ON evenements (tenant_id, seq);

-- Comptes : identités globales (une personne peut appartenir à plusieurs organisations).
CREATE TABLE IF NOT EXISTS comptes (
    id TEXT PRIMARY KEY, courriel TEXT NOT NULL UNIQUE, nom TEXT NOT NULL, mdp_empreinte TEXT NOT NULL,
    desactive INTEGER NOT NULL DEFAULT 0, cree DOUBLE PRECISION NOT NULL);
CREATE TABLE IF NOT EXISTS adhesions (
    compte_id TEXT NOT NULL REFERENCES comptes(id), tenant_id TEXT NOT NULL REFERENCES organisations(id),
    role TEXT NOT NULL CHECK (role IN ('proprietaire', 'membre', 'lecteur')), cree DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (compte_id, tenant_id));

-- Version 2 : Board V2 (géométrie, priorité, relations, fichiers, commentaires). Ajouts seulement.
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS largeur DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS hauteur DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS z INTEGER NOT NULL DEFAULT 0;
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS priorite TEXT NOT NULL DEFAULT '';
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS meta TEXT NOT NULL DEFAULT '{}';
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS asset_id TEXT;
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS parent_id TEXT;
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS verrouille INTEGER NOT NULL DEFAULT 0;
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS supprime INTEGER NOT NULL DEFAULT 0;
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS maj DOUBLE PRECISION NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS board_liens (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, espace TEXT NOT NULL, source_id TEXT NOT NULL,
    cible_id TEXT NOT NULL, libelle TEXT NOT NULL DEFAULT '', style TEXT NOT NULL DEFAULT 'defaut',
    supprime INTEGER NOT NULL DEFAULT 0, cree DOUBLE PRECISION NOT NULL, maj DOUBLE PRECISION NOT NULL);
CREATE TABLE IF NOT EXISTS board_assets (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, sha256 TEXT NOT NULL, mime TEXT NOT NULL, taille BIGINT NOT NULL,
    nom TEXT NOT NULL, fichier TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', vignette_id TEXT,
    cree DOUBLE PRECISION NOT NULL, UNIQUE (tenant_id, sha256));
CREATE TABLE IF NOT EXISTS board_commentaires (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, objet_id TEXT NOT NULL, auteur TEXT NOT NULL, texte TEXT NOT NULL,
    cree DOUBLE PRECISION NOT NULL);

ALTER TABLE board_liens ADD COLUMN IF NOT EXISTS auteur TEXT NOT NULL DEFAULT 'humain';

-- Fondations du Board (ajouts seulement, compatibles avec le code plus ancien : schema_version inchangée).
-- Mêmes colonnes et mêmes index que SQLite (lib/jarvis/missions.py : COLONNES_AJOUTS, INDEX_AJOUTS).
ALTER TABLE board_objets ADD COLUMN IF NOT EXISTS travail_ref TEXT;                     -- référence d'une carte de travail
ALTER TABLE board_liens ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;    -- conflits sur les relations
ALTER TABLE board_liens ADD COLUMN IF NOT EXISTS regle TEXT NOT NULL DEFAULT '';       -- vide pour les liens sans condition
ALTER TABLE evenements ADD COLUMN IF NOT EXISTS espace TEXT;                            -- filtre du flux par Board
CREATE INDEX IF NOT EXISTS board_objets_espace ON board_objets (tenant_id, espace, supprime);
CREATE INDEX IF NOT EXISTS board_objets_mission ON board_objets (tenant_id, mission_id);
CREATE INDEX IF NOT EXISTS board_objets_ref ON board_objets (tenant_id, travail_ref);
CREATE INDEX IF NOT EXISTS board_liens_espace ON board_liens (tenant_id, espace, supprime);
CREATE INDEX IF NOT EXISTS board_liens_source ON board_liens (tenant_id, source_id);
CREATE INDEX IF NOT EXISTS board_liens_cible ON board_liens (tenant_id, cible_id);
CREATE INDEX IF NOT EXISTS board_commentaires_objet ON board_commentaires (tenant_id, objet_id, cree);
CREATE INDEX IF NOT EXISTS evenements_mission ON evenements (tenant_id, mission_id, type);
CREATE INDEX IF NOT EXISTS taches_mission ON taches (tenant_id, mission_id);
CREATE INDEX IF NOT EXISTS tentatives_tache ON tentatives (tenant_id, tache_id);
CREATE INDEX IF NOT EXISTS artefacts_mission ON artefacts (tenant_id, mission_id);
CREATE INDEX IF NOT EXISTS approbations_tache ON approbations (tenant_id, tache_id, statut);

-- Version 4 : intentions et reçus persistés avec les changements métier.
CREATE TABLE IF NOT EXISTS effets_outbox (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES organisations(id), cle TEXT NOT NULL,
    sorte TEXT NOT NULL, donnees TEXT NOT NULL, empreinte TEXT NOT NULL, statut TEXT NOT NULL,
    essais INTEGER NOT NULL DEFAULT 0, essais_max INTEGER NOT NULL DEFAULT 5,
    prochain DOUBLE PRECISION NOT NULL DEFAULT 0, bail_jeton TEXT, bail_expire DOUBLE PRECISION,
    erreur TEXT NOT NULL DEFAULT '', cree DOUBLE PRECISION NOT NULL, maj DOUBLE PRECISION NOT NULL,
    acquitte DOUBLE PRECISION, UNIQUE (tenant_id, cle));
CREATE INDEX IF NOT EXISTS effets_outbox_file ON effets_outbox (tenant_id, statut, prochain);
CREATE TABLE IF NOT EXISTS effets_inbox (
    tenant_id TEXT NOT NULL REFERENCES organisations(id), consommateur TEXT NOT NULL, cle TEXT NOT NULL,
    empreinte TEXT NOT NULL, resultat TEXT NOT NULL, recu DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (tenant_id, consommateur, cle));

-- Bibliothèque de références (lib/jarvis/references.py) : ajouts seulement, la version du schéma ne change pas.
-- `texte_norm` est désaccentué par l'application ; `recherche` (tsvector, GIN) prépare la recherche native par mots.
-- `vecteur` reste un BYTEA (float32) portable ; avec pgvector : ajouter une colonne vector(n) et un index HNSW,
-- remplis depuis ce BYTEA (voir docs/jarvis-next/BOARD_REFERENCES.md).
CREATE TABLE IF NOT EXISTS board_references (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES organisations(id), type TEXT NOT NULL,
    source TEXT NOT NULL, url_finale TEXT NOT NULL DEFAULT '', titre TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '', collection TEXT NOT NULL DEFAULT '', etiquettes TEXT NOT NULL DEFAULT '[]',
    meta TEXT NOT NULL DEFAULT '{}', contenu TEXT NOT NULL DEFAULT '[]', statut TEXT NOT NULL,
    raison TEXT NOT NULL DEFAULT '', empreinte TEXT NOT NULL DEFAULT '', supprime INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1, auteur TEXT NOT NULL, cree DOUBLE PRECISION NOT NULL,
    maj DOUBLE PRECISION NOT NULL, capture_le DOUBLE PRECISION);
CREATE INDEX IF NOT EXISTS board_references_tenant ON board_references (tenant_id, supprime, collection, cree);
CREATE TABLE IF NOT EXISTS board_reference_fragments (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES organisations(id),
    reference_id TEXT NOT NULL REFERENCES board_references(id), position INTEGER NOT NULL,
    section TEXT NOT NULL DEFAULT '', niveau INTEGER NOT NULL DEFAULT 0, texte TEXT NOT NULL, texte_norm TEXT NOT NULL,
    zone TEXT, vecteur BYTEA, modele TEXT NOT NULL DEFAULT '', dimension INTEGER NOT NULL DEFAULT 0,
    version_index INTEGER NOT NULL DEFAULT 1, cree DOUBLE PRECISION NOT NULL, actif INTEGER NOT NULL DEFAULT 1,
    recherche tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, texte_norm)) STORED);
CREATE INDEX IF NOT EXISTS board_reference_fragments_ref ON board_reference_fragments (tenant_id, reference_id, position);
CREATE INDEX IF NOT EXISTS board_reference_fragments_recherche ON board_reference_fragments USING GIN (recherche);
CREATE TABLE IF NOT EXISTS board_reference_fichiers (
    tenant_id TEXT NOT NULL REFERENCES organisations(id), reference_id TEXT NOT NULL REFERENCES board_references(id),
    role TEXT NOT NULL, asset_id TEXT NOT NULL, sha256 TEXT NOT NULL, largeur INTEGER NOT NULL DEFAULT 0,
    hauteur INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, reference_id, role));

-- File des demandes de relecture du Board (lib/jarvis/board_relectures.py) : même table que SQLite.
CREATE TABLE IF NOT EXISTS board_relectures (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES organisations(id), objet_id TEXT NOT NULL,
    espace TEXT NOT NULL, statut TEXT NOT NULL DEFAULT 'demandee', demande_par TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '', verdict TEXT NOT NULL DEFAULT '', avis TEXT NOT NULL DEFAULT '',
    rendu_par TEXT NOT NULL DEFAULT '', cree DOUBLE PRECISION NOT NULL, maj DOUBLE PRECISION NOT NULL);
CREATE INDEX IF NOT EXISTS board_relectures_objet ON board_relectures (tenant_id, objet_id, cree);
CREATE INDEX IF NOT EXISTS board_relectures_file ON board_relectures (tenant_id, statut, cree);

-- Les anciens textes ne sont lus que dans la fiche d'une carte.
CREATE TABLE IF NOT EXISTS board_versions_texte (
    tenant_id TEXT NOT NULL, objet_id TEXT NOT NULL REFERENCES board_objets(id) ON DELETE CASCADE,
    version INTEGER NOT NULL, cree DOUBLE PRECISION NOT NULL, contenu TEXT NOT NULL,
    PRIMARY KEY (tenant_id, objet_id, version));

-- Une question est liée à une analyse précise. Seules les promotions explicites créent des cartes.
CREATE TABLE IF NOT EXISTS conversation_fils (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES organisations(id), espace TEXT NOT NULL,
    titre TEXT NOT NULL, maj DOUBLE PRECISION NOT NULL, UNIQUE (tenant_id, espace, id));
CREATE INDEX IF NOT EXISTS conversation_fils_activite ON conversation_fils (tenant_id, espace, maj DESC, id DESC);
CREATE TABLE IF NOT EXISTS conversation_tours (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, espace TEXT NOT NULL, fil TEXT NOT NULL,
    mission_id TEXT NOT NULL UNIQUE REFERENCES missions(id), analyse_id TEXT NOT NULL UNIQUE REFERENCES taches(id),
    question TEXT NOT NULL, role TEXT NOT NULL, sources TEXT NOT NULL, cree DOUBLE PRECISION NOT NULL,
    tache_id TEXT REFERENCES board_objets(id), decision_id TEXT REFERENCES board_objets(id),
    FOREIGN KEY (tenant_id, espace, fil) REFERENCES conversation_fils(tenant_id, espace, id));
CREATE INDEX IF NOT EXISTS conversation_tours_fil ON conversation_tours (tenant_id, espace, fil, cree DESC, id DESC);
CREATE INDEX IF NOT EXISTS conversation_tours_tache ON conversation_tours (tenant_id, espace, tache_id)
    WHERE tache_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS board_automatisations (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES organisations(id), espace TEXT NOT NULL,
    source_id TEXT NOT NULL, nom TEXT NOT NULL, declencheur TEXT NOT NULL, mode TEXT NOT NULL,
    conditions TEXT NOT NULL, roles TEXT NOT NULL, active INTEGER NOT NULL, version INTEGER NOT NULL,
    cree DOUBLE PRECISION NOT NULL, maj DOUBLE PRECISION NOT NULL,
    UNIQUE (tenant_id, espace, source_id), UNIQUE (tenant_id, espace, id));
ALTER TABLE board_automatisations ADD COLUMN IF NOT EXISTS orchestre TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS board_automatisations_activite ON board_automatisations (tenant_id, espace, maj);
CREATE TABLE IF NOT EXISTS board_executions (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, espace TEXT NOT NULL, automatisation_id TEXT NOT NULL,
    cle TEXT NOT NULL, statut TEXT NOT NULL, etape INTEGER NOT NULL, version INTEGER NOT NULL,
    instantane TEXT NOT NULL, missions TEXT NOT NULL, mission_id TEXT,
    cree DOUBLE PRECISION NOT NULL, maj DOUBLE PRECISION NOT NULL,
    FOREIGN KEY (tenant_id, espace, automatisation_id) REFERENCES board_automatisations(tenant_id, espace, id),
    UNIQUE (tenant_id, automatisation_id, cle));
CREATE INDEX IF NOT EXISTS board_executions_activite ON board_executions (tenant_id, espace, maj);
CREATE INDEX IF NOT EXISTS board_executions_mission ON board_executions (tenant_id, mission_id);
CREATE UNIQUE INDEX IF NOT EXISTS board_executions_active ON board_executions (tenant_id, automatisation_id)
    WHERE statut IN ('validation', 'en_cours');

-- Historique publié de l'atelier : la clé permet de relire exactement la version attachée à un plan.
CREATE TABLE IF NOT EXISTS board_competences (
    tenant_id TEXT NOT NULL REFERENCES organisations(id), espace TEXT NOT NULL, id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version BETWEEN 1 AND 20),
    fiche TEXT NOT NULL, cree DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (tenant_id, espace, id, version));

-- Les références de la comparaison et les décisions humaines ne contiennent aucune copie des réponses.
CREATE TABLE IF NOT EXISTS board_evaluations (
    tenant_id TEXT NOT NULL REFERENCES organisations(id), espace TEXT NOT NULL,
    mission_id TEXT NOT NULL REFERENCES missions(id), source_id TEXT NOT NULL, carte_id TEXT NOT NULL,
    operation_id TEXT NOT NULL, empreinte TEXT NOT NULL, protocole TEXT NOT NULL, cree DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (tenant_id, espace, mission_id), UNIQUE (tenant_id, espace, operation_id));
CREATE INDEX IF NOT EXISTS board_evaluations_projet ON board_evaluations (tenant_id, espace, cree, mission_id);
CREATE UNIQUE INDEX IF NOT EXISTS board_evaluations_mission ON board_evaluations (tenant_id, mission_id);
CREATE TABLE IF NOT EXISTS board_verdicts (
    tenant_id TEXT NOT NULL, espace TEXT NOT NULL, mission_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1), empreinte TEXT NOT NULL,
    choix TEXT NOT NULL, motif TEXT NOT NULL, cree DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (tenant_id, espace, mission_id, revision),
    FOREIGN KEY (tenant_id, espace, mission_id) REFERENCES board_evaluations(tenant_id, espace, mission_id));

INSERT INTO meta VALUES ('schema_version', '4') ON CONFLICT (cle) DO UPDATE SET valeur = excluded.valeur;

-- --- RLS : une politique par table, sur le tenant du contexte ---------------------------------------------------
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['reglages_tenant', 'executants', 'connexions', 'missions', 'taches', 'tentatives',
                           'approbations', 'artefacts', 'board_objets', 'evenements', 'adhesions',
                           'board_liens', 'board_assets', 'board_commentaires', 'effets_outbox', 'effets_inbox',
                           'board_references', 'board_reference_fragments', 'board_reference_fichiers',
                           'board_relectures', 'board_versions_texte', 'conversation_fils', 'conversation_tours',
                           'board_automatisations', 'board_executions', 'board_competences',
                           'board_evaluations', 'board_verdicts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS par_tenant ON %I', t);
    EXECUTE format('CREATE POLICY par_tenant ON %I USING (tenant_id = current_setting(''jarvis.tenant_id'', true)) '
                   'WITH CHECK (tenant_id = current_setting(''jarvis.tenant_id'', true))', t);
  END LOOP;
END $$;
ALTER TABLE organisations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS par_tenant ON organisations;
CREATE POLICY par_tenant ON organisations USING (id = current_setting('jarvis.tenant_id', true))
  WITH CHECK (id = current_setting('jarvis.tenant_id', true));
ALTER TABLE comptes ENABLE ROW LEVEL SECURITY;  -- aucune politique pour jarvis_app : lecture par fonctions seulement

-- --- Fonctions SECURITY DEFINER : ce qui doit traverser les tenants, et seulement cela --------------------------
-- Le tenant d'un exécutant (pour poser le contexte AVANT de vérifier son secret, sous RLS).
CREATE OR REPLACE FUNCTION jarvis_tenant_executant(p_id TEXT) RETURNS TEXT
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT tenant_id FROM executants WHERE id = p_id $$;
-- La liste des tenants (balayage du démon, un tenant à la fois).
CREATE OR REPLACE FUNCTION jarvis_tenants() RETURNS SETOF TEXT
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT id FROM organisations ORDER BY id $$;
-- Connexion d'un compte : empreinte du mot de passe (vérifiée côté application, jamais le mot de passe).
CREATE OR REPLACE FUNCTION jarvis_compte_connexion(p_courriel TEXT)
  RETURNS TABLE (id TEXT, nom TEXT, mdp_empreinte TEXT, desactive INTEGER)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT id, nom, mdp_empreinte, desactive FROM comptes WHERE courriel = lower(p_courriel) $$;
-- Organisations d'un compte (après une connexion réussie).
CREATE OR REPLACE FUNCTION jarvis_adhesions(p_compte TEXT)
  RETURNS TABLE (tenant_id TEXT, role TEXT, nom TEXT)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT a.tenant_id, a.role, o.nom FROM adhesions a JOIN organisations o ON o.id = a.tenant_id
        WHERE a.compte_id = p_compte ORDER BY o.nom $$;
REVOKE ALL ON FUNCTION jarvis_tenant_executant(TEXT), jarvis_tenants(), jarvis_compte_connexion(TEXT),
  jarvis_adhesions(TEXT) FROM PUBLIC;
