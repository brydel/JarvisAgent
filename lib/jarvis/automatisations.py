"""Automatisations du Board. Une règle par source, une seule exécution ouverte par règle.

Les événements préparent une validation et ne créent jamais de mission. Chaque feu vert
porte sur la version d'une étape précise. Les transactions de création et de clôture de
mission font aussi avancer l'exécution, sans minuteur, processus ni file supplémentaire.
"""
from __future__ import annotations

import json
import re
import time
from contextlib import closing

from . import automatisation_etapes as etapes
from . import board, board_relations, missions, specifications
from .missions import MissionError

CHAMPS_PLAN = ("source_id", "nom", "declencheur", "mode", "conditions", "roles", "active")
CHAMPS_ACTION = {"enregistrer": {"plan"}, "preparer": {"id", "operation_id"},
                 "approuver": {"id"}, "refuser": {"id"}}
OUVERTES = "statut IN ('validation', 'en_cours')"
LIMITE_PLANS = 64
HISTORIQUE = 20


def _verrou() -> str:
    return " FOR UPDATE" if missions.backend().nom == "postgres" else ""


def _identifiant(valeur, prefixe: str) -> None:
    if not isinstance(valeur, str) or not re.fullmatch(prefixe + r"-[0-9a-f]{12}", valeur):
        raise MissionError("board", "Identifiant invalide.")


def _valider(plan: dict) -> dict:
    if not isinstance(plan, dict) or set(plan) != set(CHAMPS_PLAN):
        raise MissionError("board", "Paramètres de l’automatisation invalides.")
    _identifiant(plan["source_id"], "BO")
    nom = plan["nom"]
    if not isinstance(nom, str) or not nom.strip() or len(nom) > 160 or not nom.isprintable():
        raise MissionError("board", "Indiquez un objectif de 1 à 160 caractères sur une seule ligne.")
    if (plan["declencheur"] not in ("manuel", "priorite", "termine")
            or plan["mode"] not in ("toutes", "une") or type(plan["active"]) is not bool):
        raise MissionError("board", "Déclencheur, mode ou état invalide.")
    roles, conditions = plan["roles"], plan["conditions"]
    if (not isinstance(roles, list) or not 1 <= len(roles) <= 4 or
            any(not isinstance(r, str) or r not in specifications.ROLES_EQUIPE for r in roles)
            or len(set(roles)) != len(roles)):
        raise MissionError("board", "Choisissez un à quatre rôles documentaires distincts.")
    if (not isinstance(conditions, list) or len(conditions) > 5 or
            any(k not in (*board_relations.CRITERES, "texte") for k in conditions)
            or len(set(conditions)) != len(conditions)):
        raise MissionError("board", "Conditions inconnues ou répétées.")
    if plan["mode"] == "toutes" and len({"p1", "p2", "p3"}.intersection(conditions)) > 1:
        raise MissionError("board", "Une carte ne peut pas avoir simultanément plusieurs priorités.")
    return {**plan, "nom": nom.strip()}


def _plan(a) -> dict:
    return {**{k: a[k] for k in CHAMPS_PLAN}, "active": bool(a["active"]),
            "conditions": json.loads(a["conditions"]), "roles": json.loads(a["roles"])}


def _empreinte(o) -> str:
    # Déplacer, redimensionner ou recolorer la carte n'altère pas le document à approuver.
    meta = board_relations._meta(o)
    return missions._empreinte([o["type"], o["contenu"], o["priorite"],
                                o["mission_id"] if o["type"] == "mission" else None,
                                [meta.get(k) for k in ("titre", "statut", "verdict", "description", "url")]])


def _termine(c, o) -> bool:
    if o["type"] == "mission" and o["mission_id"]:
        r = c.execute("SELECT statut FROM missions WHERE tenant_id=? AND id=?",
                      (o["tenant_id"], o["mission_id"])).fetchone()
        return bool(r and r["statut"] == missions.SUCCEEDED)
    return o["type"] == "tache" and board_relations.etat_prerequis(o, {})[1]


def _satisfait(c, plan: dict, o) -> bool:
    def tester(k):
        if k == "termine":
            return _termine(c, o)
        if k == "texte":
            return bool(o["contenu"].strip())
        return o["priorite"] == k.upper()

    combine = all if plan["mode"] == "toutes" else any
    return not plan["conditions"] or combine(tester(k) for k in plan["conditions"])


def _source(c, tenant, espace, oid):
    o = board._objet_modifiable(c, tenant, oid, None, espace=espace)
    if o["verrouille"]:
        raise MissionError("verrouille", "Déverrouillez la carte source pour continuer.")
    if o["type"] not in board_relations.SOURCES_AIGUILLAGE:
        raise MissionError("board", "Cette carte ne peut pas démarrer une automatisation.")
    return o


def _signaler(c, tenant, espace, aid, statut, now, *, execution=None, etape=None, par="moteur"):
    missions._evenement(c, tenant, "automatisation_etat", espace=espace, now=now, automatisation_id=aid,
                        execution_id=execution, statut=statut, etape=etape, par=par)


def _occupee(c, tenant, aid):
    return c.execute(f"SELECT 1 FROM board_executions WHERE tenant_id=? AND automatisation_id=? AND {OUVERTES}",
                     (tenant, aid)).fetchone() is not None


def _enregistrer(c, tenant, espace, plan, version, par, now):
    plan = _valider(plan)
    # Sérialise aussi deux créations sur des cartes distinctes à la limite du projet.
    if _verrou():
        c.execute("SELECT tenant_id FROM reglages_tenant WHERE tenant_id=? FOR UPDATE", (tenant,))
    o = _source(c, tenant, espace, plan["source_id"])
    if plan["declencheur"] == "termine" or "termine" in plan["conditions"]:
        if o["type"] != "tache" and not (o["type"] == "mission" and o["mission_id"] and c.execute(
                "SELECT 1 FROM missions WHERE tenant_id=? AND id=?", (tenant, o["mission_id"])).fetchone()):
            raise MissionError("board", "Le suivi de fin exige une tâche ou une mission suivie.")
    a = c.execute("SELECT * FROM board_automatisations WHERE tenant_id=? AND espace=? AND source_id=?" + _verrou(),
                  (tenant, espace, o["id"])).fetchone()
    if version != (a["version"] if a else 0):
        raise MissionError("conflit", "L’automatisation a changé. Actualisez avant de l’enregistrer.")
    if plan["active"] and not (a and a["active"]):
        n = c.execute("SELECT COUNT(*) AS n FROM board_automatisations WHERE tenant_id=? AND espace=? AND active=1",
                      (tenant, espace)).fetchone()["n"]
        if n >= LIMITE_PLANS:
            raise MissionError("board", f"Suspendez une automatisation pour rester sous la limite de {LIMITE_PLANS} actives.")
    valeurs = (plan["nom"], plan["declencheur"], plan["mode"], json.dumps(plan["conditions"]),
               json.dumps(plan["roles"]), int(plan["active"]), now)
    if a:
        aid = a["id"]
        if _occupee(c, tenant, aid):
            raise MissionError("conflit", "Terminez ou refusez l’exécution avant de modifier cette automatisation.")
        c.execute("UPDATE board_automatisations SET nom=?, declencheur=?, mode=?, conditions=?, roles=?, "
                  "active=?, maj=?, version=version+1 WHERE tenant_id=? AND espace=? AND id=?",
                  (*valeurs, tenant, espace, aid))
    else:
        aid = missions._id("AU")
        c.execute("INSERT INTO board_automatisations (id,tenant_id,espace,source_id,nom,declencheur,mode,conditions,"
                  "roles,active,maj,version,cree) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)",
                  (aid, tenant, espace, o["id"], *valeurs, now))
    _signaler(c, tenant, espace, aid, "enregistree" if plan["active"] else "suspendue", now, par=par)


def _preparer(c, a, o, cle, now, *, par="moteur", version=None):
    tenant, aid = a["tenant_id"], a["id"]
    deja = c.execute("SELECT instantane FROM board_executions WHERE tenant_id=? AND automatisation_id=? AND cle=?",
                     (tenant, aid, cle)).fetchone()
    if deja:
        if version is not None and json.loads(deja["instantane"])["version"] != version:
            raise MissionError("conflit", "Cet identifiant désigne une autre version de l’automatisation.")
        return
    if not a["active"] or (version is not None and a["version"] != version) or _occupee(c, tenant, aid):
        if version is not None:
            raise MissionError("conflit", "Automatisation suspendue, modifiée ou déjà en cours. Actualisez la vue.")
        return
    plan = _plan(a)
    statut = "validation" if _satisfait(c, plan, o) else "ignoree"
    eid = missions._id("EX")
    instantane = {"plan": plan, "version": a["version"], "empreinte": _empreinte(o)}
    c.execute("INSERT INTO board_executions (id,tenant_id,espace,automatisation_id,cle,statut,etape,version,"
              "instantane,missions,cree,maj) VALUES (?,?,?,?,?,?,0,1,?,'[]',?,?)",
              (eid, tenant, a["espace"], aid, cle, statut, json.dumps(instantane), now, now))
    _signaler(c, tenant, a["espace"], aid, statut, now, execution=eid, etape=0, par=par)


def _avancer(c, e, statut, now, *, par="moteur", mission=None, suivante=False):
    ids = json.loads(e["missions"])
    if mission:
        ids.append(mission)
    etape = e["etape"] + int(suivante)
    n = c.execute("UPDATE board_executions SET statut=?,etape=?,version=version+1,missions=?,mission_id=?,maj=? "
                  "WHERE tenant_id=? AND espace=? AND id=? AND version=?",
                  (statut, etape, json.dumps(ids), mission, now, e["tenant_id"], e["espace"], e["id"], e["version"]))
    if n.rowcount != 1:
        raise MissionError("conflit", "L’exécution a changé. Actualisez la vue.")
    _signaler(c, e["tenant_id"], e["espace"], e["automatisation_id"], statut, now,
              execution=e["id"], etape=etape, par=par)


def _arguments(e, instantane) -> dict:
    plan = instantane["plan"]
    return dict(nom=plan["nom"], roles=plan["roles"], etape=e["etape"], missions_ids=json.loads(e["missions"]))


def _verifier_etape(c, o, instantane):
    if not o or o["supprime"]:
        raise MissionError("inconnue", "Carte source introuvable.")
    if o["verrouille"]:
        raise MissionError("verrouille", "Déverrouillez la carte source pour continuer.")
    if _empreinte(o) != instantane["empreinte"] or not _satisfait(c, instantane["plan"], o):
        raise MissionError("conflit", "La source a changé. Refusez cette exécution puis préparez-en une nouvelle.")


def _action(c, tenant, espace, d, par, now):
    action, version = d["action"], d["version"]
    if action == "enregistrer":
        _enregistrer(c, tenant, espace, d["plan"], version, par, now)
        return
    ident = d["id"]
    _identifiant(ident, "AU" if action == "preparer" else "EX")
    if action == "preparer":
        cle = d["operation_id"]
        if not isinstance(cle, str) or not re.fullmatch(r"[A-Za-z0-9._:-]{1,128}", cle):
            raise MissionError("board", "Identifiant d’opération invalide.")
        requete = "SELECT source_id FROM board_automatisations WHERE tenant_id=? AND espace=? AND id=?"
    else:
        requete = ("SELECT a.source_id FROM board_executions e JOIN board_automatisations a ON "
                   "a.id=e.automatisation_id AND a.tenant_id=e.tenant_id AND a.espace=e.espace "
                   "WHERE e.tenant_id=? AND e.espace=? AND e.id=?")
    params = (tenant, espace, ident)
    ligne = c.execute(requete, params).fetchone()
    if not ligne:
        raise MissionError("inconnue", "Automatisation ou exécution absente de ce projet.")
    # Même ordre de verrouillage que lors d'un événement de carte. La décision relit la version sous verrou.
    if action != "refuser":
        o = _source(c, tenant, espace, ligne["source_id"])
    if action == "preparer":
        a = c.execute("SELECT * FROM board_automatisations WHERE tenant_id=? AND espace=? AND id=?" + _verrou(),
                      params).fetchone()
        _preparer(c, a, o, "manuel:" + cle, now, par=par, version=version)
        return
    e = c.execute("SELECT * FROM board_executions WHERE tenant_id=? AND espace=? AND id=?" + _verrou(),
                  params).fetchone()
    if e["version"] != version or e["statut"] != "validation":
        raise MissionError("conflit", "Cette étape a déjà été traitée. Actualisez la vue.")
    if action == "refuser":
        _avancer(c, e, "refusee", now, par=par)
        return
    instantane = json.loads(e["instantane"])
    _verifier_etape(c, o, instantane)
    mid = etapes.lancer(c, tenant, espace, o, execution_id=ident, now=now, **_arguments(e, instantane))
    _avancer(c, e, "en_cours", now, par=par, mission=mid)


def _publique(c, e, sources):
    instantane = json.loads(e["instantane"])
    motif = {"ignoree": "Les conditions ne sont pas réunies.", "echec": "La mission a échoué.",
             "annulee": "La source a été supprimée ou la mission annulée."}.get(e["statut"], "")
    document = ""
    if e["statut"] == "validation":
        o = sources.get(instantane["plan"]["source_id"])
        try:
            _verifier_etape(c, o, instantane)
            document = etapes.apercu(c, e["tenant_id"], e["espace"], o, **_arguments(e, instantane))
        except MissionError as exc:
            motif = str(exc)
    return {**{k: e[k] for k in ("id", "automatisation_id", "statut", "etape", "version", "cree", "maj")},
            "missions": json.loads(e["missions"]), "plan": instantane["plan"], "motif": motif, "document": document}


def lire(tenant_id: str, espace: str) -> dict:
    """Historique borné, en plus des étapes en cours. Aucune transition à la lecture."""
    board._espace_exact(espace)
    p = (tenant_id, espace)
    with closing(missions._connecter(tenant_id)) as c:
        plans = c.execute("SELECT a.* FROM board_automatisations a JOIN board_objets o ON o.tenant_id=a.tenant_id "
                          "AND o.espace=a.espace AND o.id=a.source_id WHERE a.tenant_id=? AND a.espace=? "
                          "AND o.supprime=0 ORDER BY a.maj DESC,a.id", p).fetchall()
        sql = "SELECT * FROM board_executions WHERE tenant_id=? AND espace=? AND "
        # Une seule lecture afin qu'une clôture simultanée ne puisse pas dupliquer une ligne.
        lignes = c.execute(sql + OUVERTES + " UNION ALL SELECT * FROM (" + sql +
                           f"NOT ({OUVERTES}) ORDER BY maj DESC,id LIMIT ?) historique ORDER BY maj DESC,id",
                           (*p, *p, HISTORIQUE)).fetchall()
        sources = {}
        ids = [json.loads(e["instantane"])["plan"]["source_id"] for e in lignes if e["statut"] == "validation"]
        if ids:
            marques = ",".join("?" * len(ids))
            sources = {o["id"]: o for o in c.execute("SELECT * FROM board_objets WHERE tenant_id=? AND espace=? "
                                                      f"AND id IN ({marques})", (*p, *ids))}
        return {"automatisations": [{**_plan(a), "id": a["id"], "version": a["version"], "maj": a["maj"]}
                                    for a in plans],
                "executions": [_publique(c, e, sources) for e in lignes]}


def ecrire(tenant_id: str, demande: dict, *, par: str = "studio", now: float | None = None) -> dict:
    if not isinstance(demande, dict) or not isinstance(demande.get("action"), str):
        raise MissionError("board", "Action attendue.")
    champs = CHAMPS_ACTION.get(demande["action"])
    if (not champs or set(demande) != champs | {"action", "espace", "version"}
            or type(demande["version"]) is not int or demande["version"] < 0):
        raise MissionError("board", "Action ou version d’automatisation invalide.")
    espace = demande["espace"]
    board._espace_exact(espace)
    with missions.transaction(tenant_id) as c:
        _action(c, tenant_id, espace, demande, par, time.time() if now is None else now)
    return lire(tenant_id, espace)


def carte_modifiee(c, avant, champs: dict, now: float) -> None:
    """Dans la transaction de la carte. Aucun accès à la base lors d'un déplacement."""
    priorite = "priorite" in champs and champs["priorite"] != avant["priorite"]
    tache = "meta" in champs and avant["type"] == "tache"
    if not (priorite or tache):
        return
    apres = {**dict(avant), **champs, "version": avant["version"] + 1}
    if apres["verrouille"] or apres["supprime"]:
        return
    a = c.execute("SELECT * FROM board_automatisations WHERE tenant_id=? AND espace=? AND source_id=? AND active=1"
                  + _verrou(), (avant["tenant_id"], avant["espace"], avant["id"])).fetchone()
    if not a:
        return
    if ((a["declencheur"] == "priorite" and priorite) or
            (a["declencheur"] == "termine" and tache and not _termine(c, avant) and _termine(c, apres))):
        _preparer(c, a, apres, f"carte:{apres['version']}", now)


def mission_finie(c, tenant: str, mid: str, final: str, now: float) -> None:
    """La revue des artefacts et la transition de la mission appartiennent à la même transaction."""
    e = c.execute("SELECT * FROM board_executions WHERE tenant_id=? AND mission_id=? AND statut='en_cours'"
                  + _verrou(), (tenant, mid)).fetchone()
    if e:
        reste = len(json.loads(e["instantane"])["plan"]["roles"]) > e["etape"] + 1
        if final == missions.SUCCEEDED:
            _avancer(c, e, "validation" if reste else "terminee", now, suivante=reste)
        else:
            _avancer(c, e, "annulee" if final == missions.CANCELLED else "echec", now)
    if final != missions.SUCCEEDED:
        return
    sources = c.execute("SELECT o.* FROM board_objets o JOIN board_automatisations a ON a.tenant_id=o.tenant_id "
                        "AND a.espace=o.espace AND a.source_id=o.id WHERE o.tenant_id=? AND o.mission_id=? "
                        "AND o.type='mission' AND o.supprime=0 AND o.verrouille=0 AND a.declencheur='termine' "
                        "AND a.active=1 ORDER BY o.id" + _verrou(), (tenant, mid)).fetchall()
    for o in sources:
        a = c.execute("SELECT * FROM board_automatisations WHERE tenant_id=? AND espace=? AND source_id=?",
                      (tenant, o["espace"], o["id"])).fetchone()
        _preparer(c, a, o, "mission:" + mid, now)


def sources_supprimees(c, tenant: str, espace: str, ids: list[str], now: float) -> None:
    """Aucune restauration ne doit réarmer une règle. Une mission déjà confiée conserve son propre cycle de vie."""
    marques = ",".join("?" * len(ids))
    plans = c.execute("SELECT id FROM board_automatisations WHERE tenant_id=? AND espace=? AND active=1 "
                      f"AND source_id IN ({marques}) ORDER BY id" + _verrou(), (tenant, espace, *ids)).fetchall()
    for a in plans:
        p = (tenant, espace, a["id"])
        c.execute("UPDATE board_automatisations SET active=0,version=version+1,maj=? "
                  "WHERE tenant_id=? AND espace=? AND id=?", (now, *p))
        e = c.execute("SELECT * FROM board_executions WHERE tenant_id=? AND espace=? AND automatisation_id=? "
                      "AND " + OUVERTES + _verrou(), p).fetchone()
        if e:
            _avancer(c, e, "annulee", now)
        _signaler(c, tenant, espace, a["id"], "suspendue", now)
