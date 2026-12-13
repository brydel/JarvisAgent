"""Comparaisons manuelles du Board. Deux analyses L1 partagent la même source et les mêmes preuves.

Seuls les identifiants, critères de relecture et empreintes du protocole sont conservés ici. La mission
porte les documents figés et les réponses. Les attendus ne sont jamais envoyés aux exécutants.
"""
from __future__ import annotations

import json
import re
import time
import unicodedata
from contextlib import closing

from . import atelier, automatisation_etapes, automatisations, board, board_relations, memoire
from . import memoire_orchestre, missions, orchestre, specifications
from .missions import MissionError

FOURNISSEURS = ("claude", "codex", "factice")
ACTIONS = {"preparer": {"plan"}, "lancer": {"plan", "empreinte", "operation_id", "confirmer"},
           "ouvrir": {"mission_id"}, "decider": {"mission_id", "empreinte", "revision", "choix", "motif"}}


def _choix(variante: dict, preuves: list) -> dict:
    return {**{k: v for k, v in variante.items() if k in ("competence", "atelier")}, "preuves": preuves}


def _normaliser(plan: dict) -> dict:
    if not isinstance(plan, dict) or set(plan) != {"source_id", "objectif", "attendus", "variantes", "preuves"}:
        raise MissionError("board", "Indiquez la source, l’objectif, les critères, les preuves et deux variantes.")
    automatisations._identifiant(plan["source_id"], "BO")
    objectif = atelier._texte(plan["objectif"], 3, 160)
    if not isinstance(plan["attendus"], list) or not 1 <= len(plan["attendus"]) <= 8:
        raise MissionError("board", "Indiquez un à huit faits ou sujets à retrouver dans chaque réponse.")
    attendus = [atelier._texte(t, 3, 160) for t in plan["attendus"]]
    if len({t.casefold() for t in attendus}) != len(attendus):
        raise MissionError("board", "Chaque critère doit être distinct.")
    variantes = plan["variantes"]
    if not isinstance(variantes, list) or len(variantes) != 2:
        raise MissionError("board", "Deux variantes sont nécessaires à la comparaison.")
    for v in variantes:
        if (not isinstance(v, dict) or set(v) - {"atelier"} != {"role", "competence", "fournisseur"}
                or not isinstance(v["role"], str) or v["role"] not in specifications.ROLES_EQUIPE
                or v["fournisseur"] not in FOURNISSEURS):
            raise MissionError("board", "Variante documentaire invalide.")
        memoire_orchestre.valider([v["role"]], {v["role"]: _choix(v, plan["preuves"])})
    a, b = variantes
    if a == b:
        raise MissionError("board", "Modifiez le fournisseur, le rôle, la compétence ou la version à comparer.")
    if (a["fournisseur"] == "factice") != (b["fournisseur"] == "factice"):
        raise MissionError("board", "Un essai simulé exige deux variantes simulées.")
    return {**plan, "objectif": objectif, "attendus": attendus}


def valider(plan: dict) -> dict:
    p = _normaliser(plan)
    texte = "\n".join([p["objectif"], *p["attendus"]])
    if memoire.expurger(texte) != texte:
        raise MissionError("board", "Retirez les informations confidentielles des critères et de l’objectif.")
    return p


def connexions(c, tenant: str, *, verrou=False, interne=False) -> list[dict]:
    """La disponibilité d’une connexion ne garantit pas qu’un exécutant soit en ligne."""
    fin = " FOR SHARE" if verrou and missions.backend().nom == "postgres" else ""
    reglage = c.execute("SELECT * FROM reglages_tenant WHERE tenant_id=?" + fin, (tenant,)).fetchone()
    if not reglage:
        raise MissionError("inconnue", "Organisation introuvable.")
    solde = reglage["budget_inference_centimes"] - reglage["consomme_centimes"]
    lignes = c.execute("SELECT * FROM connexions WHERE tenant_id=? AND active=1 "
                       "AND fournisseur IN ('claude','codex','factice') ORDER BY fournisseur" + fin, (tenant,))
    resultat = []
    now = time.time()
    for f in lignes:
        if (f["mode_auth"] not in missions.ELIGIBILITE or
                (f["fournisseur"] == "factice") != (f["mode_auth"] == "factice")):
            continue
        raison = ""
        if reglage["arret_urgence"]:
            raison = "Arrêt d’urgence actif."
        elif f["payant"] and solde <= 0:
            raison = "Budget d’inférence épuisé."
        elif f["indisponible_jusqua"] > now:
            raison = "Fournisseur temporairement indisponible."
        resultat.append({"fournisseur": f["fournisseur"], "payant": bool(f["payant"]), "raison": raison})
        if interne:
            resultat[-1]["mode"] = f["mode_auth"]
    return resultat


def contexte(c, tenant, espace, o, plan, *, verrou: bool):
    """Une seule sélection, relue à l’approbation. Un rôle différent ne peut élargir la recherche."""
    def extrait(texte, limite=automatisation_etapes.EXTRAIT_MAX):
        # Expurger avant de tronquer, y compris si un secret chevauche la fin de l’extrait.
        return orchestre._extrait(memoire.expurger(texte), limite)

    source = automatisation_etapes._source(c, tenant, espace, o, extrait=extrait)
    if not source.strip() or any(unicodedata.category(ch) in ("Cc", "Cs") and ch not in "\n\r\t" for ch in source):
        raise MissionError("board", "Choisissez une carte avec du texte exploitable.")
    v = plan["variantes"][0]
    preuves = memoire_orchestre.resoudre(c, tenant, espace, o["id"],
                                        {v["role"]: _choix(v, plan["preuves"])}, verrou=verrou)[v["role"]]
    return source, preuves


def _preparer(c, tenant, espace, o, plan, *, verrou: bool):
    board.verifier_plafond_equipe(2)
    board_relations.verifier_lancement(c, tenant, o["id"])
    disponibles = {f["fournisseur"]: f for f in connexions(c, tenant, verrou=verrou, interne=True)}
    source, passages = contexte(c, tenant, espace, o, plan, verrou=verrou)
    documents, payants, modes = [], [], []
    for v in plan["variantes"]:
        f = disponibles.get(v["fournisseur"])
        if not f or f["raison"]:
            raise MissionError("bloquee", f["raison"] if f else "Cette connexion n’est plus disponible.")
        payants.append(f["payant"])
        modes.append(f["mode"])
        role = v["role"]
        fiche = atelier.resoudre(c, tenant, espace, {role: _choix(v, plan["preuves"])}).get(role)
        documents.append(orchestre.document_role(plan["objectif"], "1/1", role, orchestre._consigne("", fiche),
                                                 v["competence"], o["type"], source, passages, {}))
    empreinte = signer(tenant, espace, plan, o, source, passages, documents, payants, modes)
    apercu = {"documents": documents, "payants": payants, "empreinte": empreinte}
    if verrou:
        apercu["modes"] = modes
    return apercu


def signer(tenant, espace, plan, o, source, passages, documents, payants, modes):
    # Le contexte relu doit aussi correspondre au contexte transmis, notamment pour une carte de mission.
    return missions._empreinte([tenant, espace, plan, automatisations._empreinte(o),
                                source, passages, documents, payants, modes])


def _verrouiller(c, tenant, espace, cle):
    # Protéger aussi le premier envoi concurrent, sans exiger de droits UPDATE sur l’historique.
    if missions.backend().nom == "postgres":
        c.execute("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))",
                  (json.dumps(["laboratoire", tenant, espace, cle]),))


def _lancer(c, tenant, espace, plan, d):
    operation = d["operation_id"]
    if d["confirmer"] is not True or not isinstance(operation, str) or not re.fullmatch(r"[a-f0-9]{32}", operation):
        raise MissionError("board", "Relisez et confirmez les deux documents de cet essai.")
    _verrouiller(c, tenant, espace, operation)
    ancienne = c.execute("SELECT mission_id, empreinte, protocole FROM board_evaluations "
                         "WHERE tenant_id=? AND espace=? AND operation_id=?", (tenant, espace, operation)).fetchone()
    if ancienne:
        if ancienne["empreinte"] != d["empreinte"] or json.loads(ancienne["protocole"])["plan"] != plan:
            raise MissionError("conflit", "Cet identifiant correspond déjà à une autre comparaison.")
        return {"mission_id": ancienne["mission_id"], "doublon": True}
    o = automatisations._source(c, tenant, espace, plan["source_id"])
    apercu = _preparer(c, tenant, espace, o, plan, verrou=True)
    if d["empreinte"] != apercu["empreinte"]:
        raise MissionError("conflit", "Le protocole ou les données ont changé. Relisez les deux documents.")
    now = time.time()
    specs = []
    for v, document in zip(plan["variantes"], apercu["documents"], strict=True):
        spec = board._analyses_documentaires({"equipe": [v["role"]]}, document, v["fournisseur"])[0]
        specs.append({**spec, "essais_max": 1})
    m = missions._creer_mission(c, tenant, plan["objectif"], specs, source="board-laboratoire",
                                demandeur="studio:humain", cle_idempotence=None, now=now)
    mid = m["mission_id"]
    l, h = missions.TAILLES_BOARD["mission"]
    x, y = missions.place_libre(c, tenant, espace, o["x"] + (o["largeur"] or 400) + 120, o["y"], l, h)
    carte = missions._inserer_objet(c, tenant, espace, "mission", "", auteur="studio", x=x, y=y,
                                    largeur=l, hauteur=h, priorite=o["priorite"], meta_txt="{}",
                                    mission_id=mid, now=now)
    board._inserer_lien(c, tenant, espace, o["id"], carte, libelle="Comparaison du laboratoire",
                        style="defaut", par="studio:humain", now=now)
    protocole = {"plan": plan, "taches": m["taches"], "payants": apercu["payants"], "modes": apercu["modes"]}
    c.execute("INSERT INTO board_evaluations "
              "(tenant_id, espace, mission_id, source_id, carte_id, operation_id, empreinte, protocole, cree) "
              "VALUES (?,?,?,?,?,?,?,?,?)", (tenant, espace, mid, o["id"], carte, operation, d["empreinte"],
                                              json.dumps(protocole, ensure_ascii=False), now))
    return {"mission_id": mid, "doublon": False}


def traiter(tenant: str, demande: dict) -> dict:
    from . import laboratoire_resultats as resultats

    action = demande.get("action") if isinstance(demande, dict) else None
    if (not isinstance(action, str) or action not in ACTIONS
            or set(demande) != ACTIONS[action] | {"espace", "action"}):
        raise MissionError("board", "Demande de laboratoire invalide.")
    espace = demande["espace"]
    board._espace_exact(espace)
    if "mission_id" in demande:
        automatisations._identifiant(demande["mission_id"], "MI")
    if "empreinte" in demande and (not isinstance(demande["empreinte"], str)
                                   or not re.fullmatch(r"[a-f0-9]{64}", demande["empreinte"])):
        raise MissionError("board", "Empreinte de comparaison invalide.")
    if action in ("preparer", "lancer"):
        plan = valider(demande["plan"])
        if action == "preparer":
            with closing(missions._connecter(tenant)) as c:
                o = automatisations._source(c, tenant, espace, plan["source_id"])
                return _preparer(c, tenant, espace, o, plan, verrou=False)
        with missions.transaction(tenant) as c:
            return _lancer(c, tenant, espace, plan, demande)
    if action == "ouvrir":
        with closing(missions._connecter(tenant)) as c:
            return resultats.ouvrir(c, tenant, espace, demande["mission_id"])
    with missions.transaction(tenant) as c:
        _verrouiller(c, tenant, espace, demande["mission_id"])
        return resultats.decider(c, tenant, espace, demande)
