"""Enregistrer une réponse relue comme tâche manuelle ou décision sur le Board du projet."""

from __future__ import annotations

import json
import re
import time
import unicodedata

from . import board, conversations, missions, outbox
from .missions import MissionError


def creer(tenant_id: str, corps: dict) -> dict:
    """Une carte par nature et par tour. Rejouer une opération identique rend le même identifiant."""
    champs = {"espace", "operation_id", "tour", "nature", "titre", "contenu", "x", "y"}
    if not isinstance(corps, dict) or set(corps) != champs:
        raise MissionError("board", "Champs de la carte de discussion invalides.")
    espace = conversations.valider_espace(corps["espace"])
    operation = conversations.valider_operation(corps["operation_id"])
    tour_id, nature = corps["tour"], corps["nature"]
    if not isinstance(tour_id, str) or not re.fullmatch(r"TR-[0-9a-f]{12}", tour_id):
        raise MissionError("board", "Identifiant de réponse invalide.")
    if nature not in ("tache", "decision"):
        raise MissionError("board", "Choisissez une tâche ou une décision.")
    titre, contenu = corps["titre"], corps["contenu"]
    if not isinstance(titre, str) or not titre.strip() or len(titre) > 100:
        raise MissionError("board", "Le titre doit contenir entre 1 et 100 caractères.")
    if not isinstance(contenu, str) or not contenu.strip() or len(contenu) > 5000:
        raise MissionError("board", "Le contenu doit contenir entre 1 et 5 000 caractères.")
    if any(unicodedata.category(ch) in ("Cc", "Cs") for ch in titre) or any(
            unicodedata.category(ch) in ("Cc", "Cs") and ch not in "\r\n\t" for ch in contenu):
        raise MissionError("board", "Le titre et le contenu doivent être du texte brut.")
    x, y = corps["x"], corps["y"]
    if any(type(v) not in (int, float) or not -board.GEOMETRIE_MAX <= v <= board.GEOMETRIE_MAX for v in (x, y)):
        raise MissionError("board", "Position de la carte invalide.")

    with missions.transaction(tenant_id) as c:
        # La même clé d'opération peut arriver simultanément sur deux tours. Verrouiller le tenant avant
        # de vérifier le reçu, puis le tour pour la limite d'une carte par nature. SQLite sérialise les écritures.
        if missions.backend().nom == "postgres":
            c.execute("SELECT tenant_id FROM reglages_tenant WHERE tenant_id=? FOR UPDATE", (tenant_id,))
        tour = conversations.lire_tour(c, tenant_id, espace, tour_id, verrouiller=True)
        now = time.time()

        def appliquer():
            if tour["statut"] != missions.SUCCEEDED or not tour["reponse"].strip():
                raise MissionError("conflit", "La réponse doit être terminée avant de créer une carte.")
            tache = nature == "tache"
            colonne = "tache_id" if tache else "decision_id"
            if tour[colonne] is not None:
                libelle = "tâche" if tache else "décision"
                raise MissionError("conflit", f"Cette réponse a déjà été convertie en {libelle}.")
            meta = {"origine": "conversation", "conversation_id": tour["fil"], "tour_id": tour_id,
                    "nature": nature, "titre": titre.strip()}
            if tache:
                meta["statut"] = "à faire"
            largeur, hauteur = (332, 186) if tache else missions.TAILLES_BOARD["note"]
            px, py = missions.place_libre(c, tenant_id, espace, x, y, largeur, hauteur)
            # Seul le texte validé dans le formulaire est déposé, sans lancer d'analyse ni de mission.
            oid = missions._inserer_objet(c, tenant_id, espace, "tache" if tache else "note", contenu, auteur="studio",
                                          x=px, y=py, largeur=largeur, hauteur=hauteur, priorite="",
                                          meta_txt=json.dumps(meta, ensure_ascii=False), now=now)
            if c.execute(f"UPDATE conversation_tours SET {colonne}=? WHERE tenant_id=? AND espace=? AND id=? "
                         f"AND {colonne} IS NULL", (oid, tenant_id, espace, tour_id)).rowcount != 1:
                raise MissionError("conflit", "La discussion a changé. Actualisez le projet.")
            return {"objet_id": oid}

        return outbox.appliquer_une_fois(c, tenant_id, "studio.conversation.carte", operation, corps, appliquer, now=now)
