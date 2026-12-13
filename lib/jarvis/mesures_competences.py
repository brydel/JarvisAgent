"""Historique du registre documentaire, sans relire les preuves ni le contenu des rapports."""

from __future__ import annotations

import json
import re
from contextlib import closing
from dataclasses import dataclass

from . import board, memoire_orchestre, missions, specifications

LIMITE = 100


def _vagues(executions):
    """La mission n° i correspond à la vague n° i du plan figé, même après modification de la règle."""
    index = {}
    for e in executions:
        try:
            instantane = json.loads(e["instantane"])
            plan = instantane["plan"]
            memoire = plan["orchestre"]["memoire"]
            vagues = instantane["calcul"]["vagues"]
            ids = json.loads(e["missions"])
            if (plan["source_id"] != e["source_id"] or not isinstance(vagues, list) or not isinstance(ids, list)
                    or not 1 <= len(ids) <= len(vagues) <= 4
                    or any(not isinstance(mid, str) or not re.fullmatch(r"MI-[0-9a-f]{12}", mid) for mid in ids)
                    or len(set(ids)) != len(ids)
                    or any(not isinstance(v, list) or not 1 <= len(v) <= 4 for v in vagues)):
                continue
            roles = [r for v in vagues for r in v]
            if (any(not isinstance(r, str) or r not in specifications.ROLES_EQUIPE for r in roles)
                    or len(set(roles)) != len(roles) or not isinstance(plan["roles"], list)
                    or sorted(roles) != sorted(plan["roles"])):
                continue
            memoire_orchestre.valider(roles, memoire)
        except (KeyError, ValueError, TypeError, RecursionError, missions.MissionError):
            continue  # Anciennes exécutions sans mémoire ou instantané inexploitable.
        for i, mid in enumerate(ids):
            # Une version de l'atelier ne mesure pas les performances de la seule compétence native.
            choix = {r: memoire[r]["competence"] for r in vagues[i] if r in memoire and "atelier" not in memoire[r]}
            if choix:
                # Une même mission revendiquée par plusieurs exécutions est ambiguë.
                index[mid] = None if mid in index else (e["id"], i, choix)
    return {mid: vague for mid, vague in index.items() if vague}


@dataclass(frozen=True)
class _Tache:
    mission_id: str
    role: str
    competence: str
    derniere: str
    essais: int
    succes: bool


def _taches(c, tenant, espace, vagues) -> dict[str, _Tache]:
    """Vérifier le rattachement de chaque tâche principale à sa carte et à son rôle dans la vague."""
    marques = ",".join("?" * len(vagues))
    lignes = c.execute(
        "SELECT t.id, t.mission_id, t.travail, t.statut, t.essais, t.tentative_id, o.meta "
        "FROM missions m JOIN board_objets o ON o.tenant_id=m.tenant_id AND o.mission_id=m.id "
        "JOIN taches t ON t.tenant_id=m.tenant_id AND t.mission_id=m.id "
        f"WHERE m.tenant_id=? AND o.espace=? AND m.id IN ({marques}) "
        "AND o.type='mission' AND o.supprime=0 AND m.source='board-automatisation' AND m.statut<>'CANCELLED' "
        "AND t.parent_id IS NULL AND t.type='analyse_document' AND t.statut IN ('SUCCEEDED','FAILED') "
        "AND t.essais BETWEEN 1 AND 3", (tenant, espace, *vagues))
    taches, par_role = {}, {}
    for t in lignes:
        mid = t["mission_id"]
        execution, etape, choix = vagues[mid]
        try:
            meta = json.loads(t["meta"])
            if meta["execution_id"] != execution or type(meta["etape"]) is not int or meta["etape"] != etape:
                continue
            role = specifications.role_equipe({"type": "analyse_document", **json.loads(t["travail"])})
        except (KeyError, TypeError, ValueError, RecursionError):
            continue
        if role not in choix or t["id"] in taches:
            continue
        # Une carte dupliquée ne crée pas de travail. Deux tâches distinctes pour un rôle sont ambiguës.
        cle = mid, role
        par_role[cle] = None if cle in par_role else t["id"]
        taches[t["id"]] = _Tache(mid, role, choix[role], t["tentative_id"], t["essais"],
                                 t["statut"] == missions.SUCCEEDED)
    return {tid: taches[tid] for tid in par_role.values() if tid}


def _echecs_simules(c, tenant, ids):
    """Un exécutant peut déclarer une simulation en échec sans produire d'artefact."""
    if not ids:
        return set()
    marques = ",".join("?" * len(ids))
    lignes = c.execute(
        f"SELECT tache_id, donnees FROM evenements WHERE tenant_id=? AND mission_id IN ({marques}) "
        "AND type='tache_etat' AND donnees LIKE ?", (tenant, *ids, '%"factice"%'))
    simulations = set()
    for e in lignes:
        try:
            d = json.loads(e["donnees"])
            if isinstance(d, dict) and d.get("factice") is True and isinstance(d.get("tentative_id"), str):
                simulations.add((e["tache_id"], d["tentative_id"]))
        except (ValueError, TypeError, RecursionError):
            continue
    return simulations


def _mesures(c, tenant, taches: dict[str, _Tache]) -> list[dict]:
    """Une seule issue par tâche. Une indisponibilité ne consomme jamais un essai."""
    marques = ",".join("?" * len(taches))
    lignes = c.execute(
        "SELECT p.id, p.tache_id, p.fournisseur, p.issue, a.revue, a.factice FROM tentatives p "
        "JOIN taches t ON t.tenant_id=p.tenant_id AND t.id=p.tache_id "
        "LEFT JOIN artefacts a ON a.tenant_id=p.tenant_id AND a.tache_id=p.tache_id "
        "AND a.mission_id=t.mission_id AND a.tentative_id=p.id AND a.type='rapport' "
        f"WHERE p.tenant_id=? AND p.tache_id IN ({marques}) AND p.issue IN ('reussi','echec','bail_expire')",
        (tenant, *taches))
    essais, sans_rapport = {}, set()
    for p in lignes:
        tid = p["tache_id"]
        essais.setdefault(tid, {})[p["id"]] = p
        if p["issue"] == "echec" and p["fournisseur"] != "factice":
            sans_rapport.add(taches[tid].mission_id)
    simulations = _echecs_simules(c, tenant, sans_rapport)
    mesures = {}
    for tid, tentatives in essais.items():
        t = taches[tid]
        fin = tentatives.get(t.derniere)
        if not fin or len(tentatives) != t.essais:
            continue
        # Un rapport remis peut avoir été refusé par le contrôle serveur.
        if fin["issue"] == "reussi":
            if fin["revue"] != ("acceptee" if t.succes else "refusee"):
                continue
        elif t.succes:
            continue
        reels = {p["id"] for p in tentatives.values() if p["fournisseur"] != "factice" and not p["factice"]
                 and (tid, p["id"]) not in simulations}
        cle = t.competence, t.role
        m = mesures.setdefault(cle, {"competence": t.competence, "role": t.role, "acceptes": 0, "echecs": 0,
                                    "reprises": 0, "simulations": 0})
        if fin["id"] not in reels:
            m["simulations"] += 1
        else:
            m["acceptes" if t.succes else "echecs"] += 1
            m["reprises"] += len(reels) - 1
    return [mesures[cle] for cle in sorted(mesures)]


def lire(tenant_id: str, espace: str) -> dict:
    """Dernières exécutions effectivement lancées dans ce projet, hors annulations."""
    board._espace_exact(espace)
    with closing(missions._connecter(tenant_id)) as c:
        executions = c.execute(
            "SELECT e.id, e.instantane, e.missions, a.source_id FROM board_executions e "
            "JOIN board_automatisations a ON a.tenant_id=e.tenant_id AND a.espace=e.espace AND a.id=e.automatisation_id "
            "JOIN board_objets o ON o.tenant_id=a.tenant_id AND o.espace=a.espace AND o.id=a.source_id "
            "WHERE e.tenant_id=? AND e.espace=? AND e.missions<>'[]' AND e.statut<>'annulee' AND o.supprime=0 "
            "ORDER BY e.maj DESC, e.id LIMIT ?", (tenant_id, espace, LIMITE + 1)).fetchall()
        vagues = _vagues(executions[:LIMITE])
        taches = _taches(c, tenant_id, espace, vagues) if vagues else {}
        return {"limite": LIMITE, "incomplet": len(executions) > LIMITE,
                "mesures": _mesures(c, tenant_id, taches) if taches else []}
