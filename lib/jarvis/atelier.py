"""Spécialisations documentaires du projet. Chaque publication ajoute une version immuable."""

from __future__ import annotations

import json
import math
import re
import time
import unicodedata
from contextlib import closing

from . import board, memoire as hygiene, missions, specifications
from .missions import MissionError

FICHES_MAX = 32
VERSIONS_MAX = 20
_TEXTES = {"nom": (3, 56), "consigne": (8, 240), "mots": (0, 100), "requis": (0, 100), "interdits": (0, 100)}
# Certains sélecteurs de variante et caractères de remplissage sont considérés imprimables par Python.
_INVISIBLES = re.compile(r"[\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u3164\ufe00-\ufe0f\uffa0\U000e0100-\U000e01ef]")


def valider_reference(ref: dict) -> None:
    if (not isinstance(ref, dict) or set(ref) != {"id", "version"}
            or not isinstance(ref["id"], str) or not re.fullmatch(r"CP-[0-9a-f]{12}", ref["id"])
            or type(ref["version"]) is not int or not 1 <= ref["version"] <= VERSIONS_MAX):
        raise MissionError("board", "Référence de compétence invalide.")


def _texte(texte: str, minimum: int, maximum: int) -> str:
    if (not isinstance(texte, str) or not texte.isprintable() or _INVISIBLES.search(texte)
            or "<" in texte or ">" in texte):
        raise MissionError("board", "Utilisez du texte sur une ligne, sans chevrons ni caractères invisibles.")
    texte = unicodedata.normalize("NFC", texte.strip())
    if not minimum <= len(texte) <= maximum:
        raise MissionError("board", f"Ce champ doit contenir entre {minimum} et {maximum} caractères.")
    return texte


def _fiche(fiche: dict) -> dict:
    from . import memoire_orchestre

    if (not isinstance(fiche, dict) or set(fiche) != {*_TEXTES, "role", "competence", "maximum"}
            or not isinstance(fiche["role"], str) or fiche["role"] not in specifications.ROLES_EQUIPE
            or not isinstance(fiche["competence"], str) or fiche["competence"] not in memoire_orchestre.COMPETENCES):
        raise MissionError("board", "Indiquez une fiche complète avec un rôle et une compétence de base.")
    if type(fiche["maximum"]) is not int or not 0 <= fiche["maximum"] <= 1000:
        raise MissionError("board", "Le maximum de mots doit être un entier entre 0 et 1 000.")
    fiche = {**fiche, **{k: _texte(fiche[k], *bornes) for k, bornes in _TEXTES.items()}}
    if any(fiche["nom"].lower() == nom.lower() for nom, _, _ in memoire_orchestre.COMPETENCES.values()):
        raise MissionError("board", "Ce nom est réservé à une compétence de base.")
    termes = set()
    for champ in ("requis", "interdits"):
        liste = fiche[champ].split(",") if fiche[champ] else []
        if len(liste) > 6:
            raise MissionError("board", "Chaque liste accepte jusqu’à six expressions.")
        for terme in liste:
            cle = "".join(ch for ch in unicodedata.normalize("NFD", terme.strip().lower())
                          if not unicodedata.category(ch).startswith("M"))
            if not cle or cle in termes:
                raise MissionError("board", "Les expressions requises et interdites doivent être distinctes et non vides.")
            termes.add(cle)
    return fiche


def _verifier_secrets(fiches: list[dict]) -> None:
    # Une seule consultation du filtre, y compris pour l’historique complet du projet.
    texte = "\n".join(f[k] for f in fiches for k in _TEXTES if f[k])
    if texte and hygiene.expurger(texte) != texte:
        raise MissionError("board", "Retirez toute information confidentielle avant de partager cette compétence.")


def _versions(c, tenant, espace, *, courantes=False, references=None) -> list[dict]:
    """Lecture groupée et bornée. Revalider avant toute restitution au Board ou à une mission."""
    sql = "SELECT id, version, fiche, cree FROM board_competences b WHERE tenant_id=? AND espace=? "
    params = [tenant, espace]
    limite = FICHES_MAX * VERSIONS_MAX
    if courantes:
        sql += ("AND version=(SELECT MAX(v.version) FROM board_competences v "
                "WHERE v.tenant_id=b.tenant_id AND v.espace=b.espace AND v.id=b.id) ")
        limite = FICHES_MAX
    elif references:
        sql += "AND (id, version) IN (" + ",".join("(?,?)" for _ in references) + ") "
        for ref in references:
            params.extend((ref["id"], ref["version"]))
        limite = len(references)
    sql += "ORDER BY cree DESC, id, version DESC LIMIT ?"
    versions = []
    try:
        for ligne in c.execute(sql, (*params, limite + 1)):
            ref = {"id": ligne["id"], "version": ligne["version"]}
            valider_reference(ref)
            cree = ligne["cree"]
            if type(cree) not in (int, float) or not math.isfinite(cree) or cree < 0 or len(versions) >= limite:
                raise ValueError
            fiche = _fiche(json.loads(ligne["fiche"]))
            versions.append({**fiche, **ref, "cree": cree})
        _verifier_secrets(versions)
    except (MissionError, TypeError, ValueError, RecursionError):
        raise MissionError("conflit", "Une version de compétence est indisponible dans ce projet.") from None
    return versions


def lire(tenant_id: str, espace: str) -> dict:
    board._espace_exact(espace)
    with closing(missions._connecter(tenant_id)) as c:
        return {"versions": _versions(c, tenant_id, espace)}


def publier(tenant_id: str, demande: dict) -> dict:
    if not isinstance(demande, dict) or set(demande) - {"origine"} != {"espace", "fiche"}:
        raise MissionError("board", "Demande de publication invalide.")
    espace = demande["espace"]
    board._espace_exact(espace)
    if "origine" in demande:
        valider_reference(demande["origine"])
    origine = demande.get("origine")
    fiche = _fiche(demande["fiche"])
    _verifier_secrets([fiche])
    with missions.transaction(tenant_id) as c:
        # SQLite prend déjà le verrou d’écriture au BEGIN IMMEDIATE. Sous PostgreSQL, protéger aussi
        # la première publication, quand aucune ligne du projet ne permet encore un FOR UPDATE.
        if missions.backend().nom == "postgres":
            cle = json.dumps(["atelier", tenant_id, espace])
            c.execute("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", (cle,))
        courantes = {v["id"]: v for v in _versions(c, tenant_id, espace, courantes=True)}
        if origine is None:
            if len(courantes) >= FICHES_MAX:
                raise MissionError("conflit", "Le projet contient déjà 32 compétences partagées.")
            ident, version = missions._id("CP"), 1
        else:
            ident = origine["id"]
            if ident not in courantes or courantes[ident]["version"] != origine["version"]:
                raise MissionError("conflit", "Ouvrez la dernière version de cette compétence avant de publier.")
            if origine["version"] == VERSIONS_MAX:
                raise MissionError("conflit", "Cette compétence a atteint la limite de 20 versions.")
            version = origine["version"] + 1
        if any(v["nom"].lower() == fiche["nom"].lower() for i, v in courantes.items() if i != ident):
            raise MissionError("conflit", "Une compétence de ce projet porte déjà ce nom.")
        cree = max(time.time(), courantes[ident]["cree"]) if origine else time.time()
        c.execute("INSERT INTO board_competences (tenant_id, espace, id, version, fiche, cree) VALUES (?,?,?,?,?,?)",
                  (tenant_id, espace, ident, version, json.dumps(fiche, ensure_ascii=False), cree))
    return {**fiche, "id": ident, "version": version, "cree": cree}


def resoudre(c, tenant: str, espace: str, memoire: dict) -> dict[str, dict]:
    """Seule la version explicitement épinglée par le rôle peut compléter son document."""
    board._espace_exact(espace)
    if not isinstance(memoire, dict):
        raise MissionError("board", "Mémoire de l’atelier invalide.")
    references = {}
    for role, choix in memoire.items():
        if role not in specifications.ROLES_EQUIPE or not isinstance(choix, dict):
            raise MissionError("board", "Rôle documentaire invalide.")
        if "atelier" in choix:
            valider_reference(choix["atelier"])
            references[role] = choix["atelier"]
    if not references:
        return {}
    versions = _versions(c, tenant, espace, references=list(references.values()))
    index = {(v["id"], v["version"]): v for v in versions}
    resultat = {}
    for role, ref in references.items():
        v = index.get((ref["id"], ref["version"]))
        if not v or v["role"] != role or v["competence"] != memoire[role].get("competence"):
            raise MissionError("conflit", "Cette version est indisponible pour ce rôle dans ce projet.")
        resultat[role] = v
    return resultat
