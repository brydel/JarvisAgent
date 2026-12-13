"""Discussions du Studio, isolées par projet. Un tour correspond à une seule analyse documentaire L1."""

from __future__ import annotations

import json
import re
import time
import unicodedata
from contextlib import closing

from . import board, missions, outbox
from .missions import MissionError


def valider_espace(espace: object) -> str:
    if not isinstance(espace, str) or board.nom_espace(espace) != espace:
        raise MissionError("board", "Indiquez le nom exact du projet.")
    return espace


def valider_operation(operation_id: object) -> str:
    if not isinstance(operation_id, str) or not re.fullmatch(r"[A-Za-z0-9._:-]{1,128}", operation_id):
        raise MissionError("board", "Identifiant d'opération invalide.")
    return operation_id


def _texte(valeur: object, limite: int, champ: str) -> str:
    if (not isinstance(valeur, str) or len(valeur) > limite
            or any(unicodedata.category(ch) in ("Cc", "Cs") and ch not in "\r\n\t" for ch in valeur)):
        raise MissionError("board", f"Le champ « {champ} » doit contenir du texte de {limite} caractères au plus.")
    return valeur


def _sources(sources: object) -> dict[str, int]:
    if not isinstance(sources, list) or len(sources) > 4:
        raise MissionError("board", "Sélectionnez au maximum quatre cartes.")
    for s in sources:
        if not isinstance(s, dict) or set(s) != {"id", "version", "titre", "extrait"}:
            raise MissionError("board", "Carte source invalide.")
        _texte(s["titre"], 100, "titre")
        _texte(s["extrait"], 1200, "extrait")
    return board._sources_mission([{"id": s["id"], "version": s["version"]} for s in sources])


def creer(tenant_id: str, corps: dict) -> dict:
    """Valide les références et enregistre ensemble le tour, sa mission, sa tâche et le reçu de l'opération."""
    if set(corps) != {"espace", "operation_id", "fil", "question", "role", "sources", "contexte", "fournisseur"}:
        raise MissionError("board", "Paramètres de discussion incomplets ou inconnus.")
    espace = valider_espace(corps["espace"])
    operation = valider_operation(corps["operation_id"])
    question = _texte(corps["question"], 3000, "question")
    if not question.strip():
        raise MissionError("board", "Écrivez une question.")
    contexte = _texte(corps["contexte"], 8000, "contexte")
    versions = _sources(corps["sources"])
    fournisseur = corps["fournisseur"]
    if fournisseur not in ("auto", "claude", "codex"):
        raise MissionError("board", "Fournisseur inconnu.")
    if corps["fil"] is not None and not isinstance(corps["fil"], str):
        raise MissionError("board", "Identifiant de discussion invalide.")

    # L'exécutant reçoit exactement le contexte choisi, sans ouvrir de carte ni relire les échanges précédents.
    document = json.dumps({"question": question, "contexte": contexte,
                           "sources": [{"titre": s["titre"], "extrait": s["extrait"]} for s in corps["sources"]]},
                          ensure_ascii=False)
    with missions.transaction(tenant_id) as c:
        if missions.backend().nom == "postgres":
            c.execute("SELECT tenant_id FROM reglages_tenant WHERE tenant_id=? FOR UPDATE", (tenant_id,))
        now = time.time()

        def appliquer():
            specs = board._analyses_documentaires({"equipe": [corps["role"]]}, document, fournisseur)
            board._verifier_sources(c, tenant_id, espace, versions)
            fil = corps["fil"]
            if fil is None:
                fil = missions._id("FI")
                titre = " ".join(question.split())
                if len(titre) > 80:
                    titre = titre[:79].rstrip() + "…"
                c.execute("INSERT INTO conversation_fils (id, tenant_id, espace, titre, maj) VALUES (?,?,?,?,?)",
                          (fil, tenant_id, espace, titre, now))
            elif c.execute("UPDATE conversation_fils SET maj=? WHERE id=? AND tenant_id=? AND espace=?",
                           (now, fil, tenant_id, espace)).rowcount != 1:
                raise MissionError("inconnue", "Discussion introuvable dans ce projet.")
            # L'objectif apparaît au journal du tenant. La question privée reste dans le tour et le travail.
            m = missions._creer_mission(c, tenant_id, "Répondre à la question du projet", specs,
                                         source="board-conversation", demandeur="studio:humain",
                                         cle_idempotence=None, now=now)
            tour = missions._id("TR")
            c.execute("INSERT INTO conversation_tours (id, tenant_id, espace, fil, mission_id, analyse_id, "
                      "question, role, sources, cree) VALUES (?,?,?,?,?,?,?,?,?,?)",
                      (tour, tenant_id, espace, fil, m["mission_id"], m["taches"][0], question, corps["role"],
                       json.dumps(corps["sources"], ensure_ascii=False), now))
            return {"fil": fil, "id": tour, "mission_id": m["mission_id"]}

        return outbox.appliquer_une_fois(c, tenant_id, "studio.conversation", operation, corps, appliquer, now=now)


# Un essai refusé ou le travail d'une autre tâche ne doit jamais devenir la réponse d'un tour.
_TOURS = """
SELECT t.id, t.fil, t.question, t.role, t.cree, m.statut, t.mission_id, t.sources, t.tache_id, t.decision_id,
       CASE WHEN m.statut='SUCCEEDED' AND a.statut='SUCCEEDED' THEN (
          SELECT r.contenu FROM artefacts r
          WHERE r.tenant_id=t.tenant_id AND r.mission_id=t.mission_id AND r.tache_id=a.id AND r.revue='acceptee'
          ORDER BY r.cree DESC, r.id DESC LIMIT 1
       ) END AS reponse
FROM conversation_tours t
JOIN missions m ON m.tenant_id=t.tenant_id AND m.id=t.mission_id
JOIN taches a ON a.tenant_id=t.tenant_id AND a.mission_id=m.id AND a.id=t.analyse_id
WHERE t.tenant_id=? AND t.espace=?"""


def _public(ligne) -> dict:
    return {**dict(ligne), "sources": json.loads(ligne["sources"]), "reponse": ligne["reponse"] or ""}


def lire_tour(c, tenant_id: str, espace: str, tour_id: str, *, verrouiller: bool = False) -> dict:
    """Lecture pour la promotion en carte, dans la transaction de l'appelant."""
    verrou = " FOR UPDATE OF t" if verrouiller and missions.backend().nom == "postgres" else ""
    ligne = c.execute(_TOURS + " AND t.id=?" + verrou, (tenant_id, valider_espace(espace), tour_id)).fetchone()
    if ligne is None:
        raise MissionError("inconnue", "Échange introuvable dans ce projet.")
    return _public(ligne)


def lire(tenant_id: str, espace: str, *, fil: str | None = None, avant: str | None = None) -> dict:
    """Liste des discussions récentes et vingt échanges du fil sélectionné, du plus ancien au plus récent."""
    projet = (tenant_id, valider_espace(espace))
    with closing(missions._connecter(tenant_id)) as c:
        requete = "SELECT id, titre, maj FROM conversation_fils WHERE tenant_id=? AND espace=?"
        fils = [dict(r) for r in c.execute(requete + " ORDER BY maj DESC, id DESC LIMIT 100", projet)]
        if fil is None:
            fil = fils[0]["id"] if fils else None
        elif fil == "nouveau":
            fil = None
        elif not any(f["id"] == fil for f in fils):
            ancien = c.execute(requete + " AND id=?", (*projet, fil)).fetchone()
            if ancien is None:
                raise MissionError("inconnue", "Discussion introuvable dans ce projet.")
            fils.append(dict(ancien))
        if fil is None:
            if avant is not None:
                raise MissionError("board", "Sélectionnez une discussion pour consulter la suite.")
            return {"fils": fils, "fil": None, "tours": [], "avant": None}

        clause, params = "", (*projet, fil)
        if avant is not None:
            curseur = c.execute("SELECT cree FROM conversation_tours WHERE tenant_id=? AND espace=? AND fil=? AND id=?",
                                (*params, avant)).fetchone()
            if curseur is None:
                raise MissionError("inconnue", "Échange introuvable dans cette discussion.")
            clause = " AND (t.cree, t.id) < (?, ?)"
            params = (*params, curseur["cree"], avant)
        lignes = c.execute(_TOURS + " AND t.fil=?" + clause + " ORDER BY t.cree DESC, t.id DESC LIMIT 21", params).fetchall()
        tours = [_public(r) for r in reversed(lignes[:20])]
        return {"fils": fils, "fil": fil, "tours": tours, "avant": tours[0]["id"] if len(lignes) > 20 else None}
