"""Lecture bornée des paires du laboratoire et journal des arbitrages humains du projet."""

from __future__ import annotations

import hashlib
import json
import math
import time
from contextlib import closing

from . import automatisations, board, laboratoire, memoire, missions, protocole_executant
from .missions import MissionError

HISTORIQUE = 40
RAPPORT_MAX = 24_000
CHOIX = ("a", "b", "egalite", "aucun")
MOTIFS = ("preuves", "pertinence", "consignes", "cout", "delai", "incertain")
# La carte de mission ET la carte d’origine doivent toujours appartenir à cet espace.
_PERIMETRE = """
 FROM board_evaluations e
 JOIN missions m ON m.tenant_id=e.tenant_id AND m.id=e.mission_id AND m.source='board-laboratoire'
 JOIN board_objets o ON o.tenant_id=e.tenant_id AND o.espace=e.espace AND o.id=e.carte_id
     AND o.mission_id=e.mission_id AND o.type='mission' AND o.supprime=0
 JOIN board_objets s ON s.tenant_id=e.tenant_id AND s.espace=e.espace AND s.id=e.source_id AND s.supprime=0
"""


def _conflit():
    return MissionError("conflit", "Les données de cette comparaison ne correspondent plus à l’essai validé.")


def _verdict(ligne):
    if ligne["choix"] not in CHOIX or ligne["motif"] not in MOTIFS:
        raise _conflit()
    return {k: ligne[k] for k in ("revision", "choix", "motif", "cree")}


def _protocole(ligne, *, resume=False):
    try:
        p = json.loads(ligne["protocole"])
        # Les objectifs des résumés sont expurgés en un seul lot. Les critères ne sortent pas dans la liste.
        plan = laboratoire._normaliser(p["plan"]) if resume else laboratoire.valider(p["plan"])
        if (plan["source_id"] != ligne["source_id"] or len(p["taches"]) != 2 or len(set(p["taches"])) != 2
                or not isinstance(p["modes"], list) or len(p["modes"]) != 2
                or any(m not in missions.ELIGIBILITE for m in p["modes"])
                or not isinstance(p["payants"], list) or len(p["payants"]) != 2
                or any(type(b) is not bool for b in p["payants"])):
            raise _conflit()
        for t in p["taches"]:
            automatisations._identifiant(t, "TA")
        return plan, p["taches"], p["payants"], p["modes"]
    except (KeyError, TypeError, ValueError, RecursionError, MissionError):
        raise _conflit() from None


def lire(tenant: str, espace: str) -> dict:
    """La liste ne révèle ni critères, ni documents, ni contenus de rapports."""
    board._espace_exact(espace)
    with closing(missions._connecter(tenant)) as c:
        fournisseurs = laboratoire.connexions(c, tenant)
        lignes = c.execute(
            """SELECT e.mission_id, e.source_id, e.protocole, m.statut, e.cree AS debut,
                v.revision, v.choix, v.motif, v.cree,
                EXISTS (SELECT 1 FROM artefacts a WHERE a.tenant_id=e.tenant_id AND a.mission_id=e.mission_id
                        AND a.factice=1) AS simulation""" + _PERIMETRE + """
            LEFT JOIN board_verdicts v ON v.tenant_id=e.tenant_id AND v.espace=e.espace
                AND v.mission_id=e.mission_id AND v.revision=(
                    SELECT MAX(x.revision) FROM board_verdicts x
                    WHERE x.tenant_id=e.tenant_id AND x.espace=e.espace AND x.mission_id=e.mission_id)
            WHERE e.tenant_id=? AND e.espace=? ORDER BY e.cree DESC, e.mission_id DESC LIMIT ?""",
            (tenant, espace, HISTORIQUE + 1)).fetchall()
    essais = []
    incomplet = len(lignes) > HISTORIQUE
    for ligne in lignes[:HISTORIQUE]:
        try:
            plan, _, _, _ = _protocole(ligne, resume=True)
            verdict = _verdict(ligne) if ligne["revision"] is not None else None
        except MissionError:
            incomplet = True
            continue
        essais.append({"mission_id": ligne["mission_id"], "source_id": ligne["source_id"], "cree": ligne["debut"],
                       "objectif": plan["objectif"], "variantes": plan["variantes"], "statut": ligne["statut"],
                       "simulation": bool(ligne["simulation"]) or plan["variantes"][0]["fournisseur"] == "factice",
                       "verdict": verdict})
    if essais:
        # Chaque objectif est validé sur une seule ligne. Consulter les secrets connus une fois par page.
        propres = memoire.expurger("\n".join(e["objectif"] for e in essais)).split("\n")
        visibles = ([e for e, texte in zip(essais, propres) if e["objectif"] == texte]
                    if len(propres) == len(essais) else [])
        incomplet |= len(visibles) != len(essais)
        essais = visibles
    return {"connexions": fournisseurs, "essais": essais, "incomplet": incomplet}


def _mesures(c, tenant, mid, tid, fournisseur, factice):
    """Temps de bail cumulé hors attente. Une tentative sans relevé rend le total correspondant inconnu."""
    tentatives = c.execute(
        "SELECT id, debut, fin, fournisseur FROM tentatives WHERE tenant_id=? AND tache_id=? ORDER BY bail_jeton",
        (tenant, tid)).fetchall()
    releves = {}
    if not factice:
        for e in c.execute("SELECT donnees FROM evenements WHERE tenant_id=? AND mission_id=? AND tache_id=? "
                           "AND type='consommation'", (tenant, mid, tid)):
            try:
                d = json.loads(e["donnees"])
                ident, mesure = d["tentative_id"], d["consommation"]
                releves[ident] = mesure if ident not in releves and protocole_executant.consommation_valide(mesure) else {}
            except (KeyError, TypeError, ValueError, RecursionError):
                continue
    if any(t["fournisseur"] != fournisseur for t in tentatives):
        raise _conflit()
    duree = None
    if tentatives and all(t["fin"] is not None and math.isfinite(t["fin"] - t["debut"])
                          and t["fin"] >= t["debut"] for t in tentatives):
        duree = round(sum(t["fin"] - t["debut"] for t in tentatives) * 1000)
    resultat = {"tentatives": len(tentatives), "duree_ms": duree}
    for champ in ("entree", "sortie", "cache_lu", "cache_ecrit", "micro_usd"):
        valeurs = [releves.get(t["id"], {}).get(champ) for t in tentatives]
        resultat[champ] = sum(valeurs) if valeurs and None not in valeurs else None
    return resultat


def _rapport(c, tenant, mid, t, variante):
    fournisseur = variante["fournisseur"]
    if t["fournisseur"] != fournisseur:
        raise _conflit()
    factice = fournisseur == "factice" or bool(t["factice"])
    texte, empreinte, revue = "", None, None
    if t["contenu"] is not None:
        empreinte, revue = t["empreinte"], t["revue"]
        if (hashlib.sha256(t["contenu"].encode()).hexdigest() != empreinte or t["auteur"] != fournisseur
                or revue not in ("acceptee", "refusee") or (t["statut"] == missions.SUCCEEDED) != (revue == "acceptee")):
            raise _conflit()
        texte = memoire.expurger(t["contenu"])
    elif t["statut"] == missions.SUCCEEDED:
        raise _conflit()
    return {"statut": t["statut"], "revue": revue, "empreinte": empreinte, "texte": texte[:RAPPORT_MAX],
            "tronque": len(texte) > RAPPORT_MAX, "factice": factice,
            "mesures": _mesures(c, tenant, mid, t["id"], fournisseur, factice)}


def _dossier(c, tenant: str, espace: str, mid: str, *, verrou: bool):
    cle = (tenant, espace, mid)
    fin = " FOR SHARE OF s, o" if verrou and missions.backend().nom == "postgres" else ""
    ligne = c.execute("SELECT e.*, m.statut " + _PERIMETRE
                      + " WHERE e.tenant_id=? AND e.espace=? AND e.mission_id=?" + fin, cle).fetchone()
    if not ligne:
        raise MissionError("inconnue", "Comparaison introuvable dans ce projet.")
    plan, ids, payants, modes = _protocole(ligne)
    o = c.execute("SELECT * FROM board_objets WHERE tenant_id=? AND espace=? AND id=? AND supprime=0",
                  (tenant, espace, plan["source_id"])).fetchone()
    if not o:
        raise _conflit()
    source, passages = laboratoire.contexte(c, tenant, espace, o, plan, verrou=verrou)
    taches = {t["id"]: t for t in c.execute(
        """SELECT t.id, t.travail, t.statut, t.fournisseur, a.contenu, a.empreinte, a.revue, a.factice,
                  a.fournisseur AS auteur
            FROM taches t
            LEFT JOIN artefacts a ON a.tenant_id=t.tenant_id AND a.mission_id=t.mission_id
                AND a.tache_id=t.id AND a.tentative_id=t.tentative_id AND a.type='evaluation'
            WHERE t.tenant_id=? AND t.mission_id=? AND t.parent_id IS NULL AND t.type='analyse_document'
                AND t.niveau='L1' LIMIT 3""", (tenant, mid))}
    if set(taches) != set(ids):
        raise _conflit()
    documents = []
    for tid, v in zip(ids, plan["variantes"], strict=True):
        try:
            travail = json.loads(taches[tid]["travail"])
            if (set(travail) != {"document", "role_documentaire"} or travail["role_documentaire"] != v["role"]
                    or taches[tid]["fournisseur"] != v["fournisseur"]):
                raise _conflit()
            documents.append(travail["document"])
        except (ValueError, TypeError, KeyError, RecursionError):
            raise _conflit() from None
    empreinte = laboratoire.signer(tenant, espace, plan, o, source, passages, documents, payants, modes)
    if empreinte != ligne["empreinte"]:
        raise _conflit()
    return ligne, plan, ids, source, passages, taches, payants, modes


def verifier_envoi(c, tache, connexion):
    """Dans la transaction du bail, vérifier à nouveau le périmètre ET le mode de facturation."""
    tenant, mid = tache["tenant_id"], tache["mission_id"]
    e = c.execute("SELECT espace FROM board_evaluations WHERE tenant_id=? AND mission_id=?", (tenant, mid)).fetchone()
    if not e:
        raise _conflit()
    ligne, _, ids, _, _, _, payants, modes = _dossier(c, tenant, e["espace"], mid, verrou=True)
    if tache["id"] not in ids or ligne["statut"] != "OPEN":
        raise _conflit()
    i = ids.index(tache["id"])
    if payants[i] != bool(connexion["payant"]) or modes[i] != connexion["mode_auth"]:
        raise _conflit()


def ouvrir(c, tenant: str, espace: str, mid: str, *, verrou=False) -> dict:
    cle = (tenant, espace, mid)
    ligne, plan, ids, source, passages, taches, _, _ = _dossier(c, tenant, espace, mid, verrou=verrou)
    rapports = [_rapport(c, tenant, mid, taches[tid], v) for tid, v in zip(ids, plan["variantes"], strict=True)]
    signature = missions._empreinte([mid, ligne["empreinte"], rapports])
    verdicts = []
    for v in c.execute("SELECT * FROM board_verdicts WHERE tenant_id=? AND espace=? AND mission_id=? "
                       "ORDER BY revision DESC LIMIT 10", cle):
        if v["empreinte"] != signature:
            raise _conflit()
        verdicts.append(_verdict(v))
    return {"mission_id": mid, "plan": plan, "cree": ligne["cree"], "source": source, "passages": passages,
            "statut": ligne["statut"], "rapports": rapports, "empreinte": signature, "verdicts": verdicts}


def decider(c, tenant: str, espace: str, d: dict) -> dict:
    if (type(d["revision"]) is not int or d["revision"] < 0 or d["choix"] not in CHOIX or d["motif"] not in MOTIFS):
        raise MissionError("board", "Indiquez votre décision et son motif.")
    mid = d["mission_id"]
    essai = ouvrir(c, tenant, espace, mid, verrou=True)
    rapports = essai["rapports"]
    if (essai["empreinte"] != d["empreinte"] or essai["statut"] != missions.SUCCEEDED
            or any(r["revue"] != "acceptee" or r["tronque"] or not r["texte"] for r in rapports)
            or rapports[0]["factice"] != rapports[1]["factice"]):
        raise MissionError("conflit", "Deux rapports complets et comparables sont nécessaires pour décider.")
    indicateur = {"cout": "micro_usd", "delai": "duree_ms"}.get(d["motif"])
    if indicateur and any(r["mesures"][indicateur] is None for r in rapports):
        raise MissionError("board", "Cette mesure manque pour au moins une variante.")
    dernier = essai["verdicts"][0] if essai["verdicts"] else None
    revision = dernier["revision"] if dernier else 0
    if dernier and d["revision"] in (revision, revision - 1) and all(d[k] == dernier[k] for k in ("choix", "motif")):
        return dernier
    if d["revision"] != revision:
        raise MissionError("conflit", "Une décision a déjà été prise. Actualisez avant de la réviser.")
    now = time.time()
    c.execute("INSERT INTO board_verdicts (tenant_id, espace, mission_id, revision, empreinte, choix, motif, cree) "
              "VALUES (?,?,?,?,?,?,?,?)", (tenant, espace, mid, revision + 1, d["empreinte"], d["choix"], d["motif"], now))
    missions._evenement(c, tenant, "laboratoire_decision", mission_id=mid, espace=espace, now=now,
                        revision=revision + 1, par="studio:humain")
    return {"revision": revision + 1, "choix": d["choix"], "motif": d["motif"], "cree": now}
