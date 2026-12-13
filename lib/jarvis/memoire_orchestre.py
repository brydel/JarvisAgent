"""Mémoire documentaire du Board. Le classement suggère, seule une preuve relue autorise la transmission."""
from __future__ import annotations

import re
from contextlib import closing

from . import automatisation_etapes, board, board_relations, memoire as hygiene, missions, rag, specifications
from .missions import MissionError

# Les compétences sont des critères d'analyse. Aucune instruction, extension ou permission chargée du disque.
COMPETENCES = {
    "recouper": ("Recouper les sources",
                 "Distingue les faits confirmés, les divergences et les points sans preuve.",
                 "faits données source preuve étude mesure enquête statistique entretien"),
    "comparer": ("Comparer les options",
                 "Compare les options selon leurs avantages, leurs contraintes et leurs compromis.",
                 "option avantage contrainte compromis alternative coût choix solution variante"),
    "synthetiser": ("Synthétiser",
                    "Résume les décisions, leurs motifs et les prochaines étapes.",
                    "décision motif étape priorité échéance synthèse objectif bilan calendrier"),
    "auditer": ("Vérifier les risques",
                "Relève les risques, les exigences non vérifiées et les contrôles à prévoir.",
                "risque contrôle sécurité test exigence anomalie conformité erreur blocage"),
}
SPECIALITES = {
    "recherche": "analyse chiffres recherche référence résultats méthode",
    "conception": "architecture parcours maquette conception expérience solution",
    "redaction": "message public rédaction ton publication annonce",
    "qualite": "qualité validation incident vérification accessibilité",
}
NOTES_MAX, FRAGMENTS_MAX, PREUVES_MAX = 160, 320, 3


def entete(competence: str) -> str:
    nom, consigne, _ = COMPETENCES[competence]
    return f"Compétence · {nom} — {consigne}"


def valider(roles: list[str], memoire: dict) -> None:
    if not isinstance(memoire, dict) or any(role not in roles for role in memoire):
        raise MissionError("board", "La mémoire est réservée aux rôles du plan.")
    for choix in memoire.values():
        if (not isinstance(choix, dict) or set(choix) != {"competence", "preuves"}
                or not isinstance(choix["competence"], str) or choix["competence"] not in COMPETENCES):
            raise MissionError("board", "Choisissez une compétence documentaire.")
        preuves = choix["preuves"]
        if not isinstance(preuves, list) or len(preuves) > PREUVES_MAX:
            raise MissionError("board", "Choisissez au plus trois passages par rôle.")
        ids = set()
        for p in preuves:
            if (not isinstance(p, dict) or set(p) != {"id", "empreinte"}
                    or not isinstance(p["id"], str) or not re.fullmatch(r"(?:BO|FR)-[0-9a-f]{12}", p["id"])
                    or not isinstance(p["empreinte"], str) or not re.fullmatch(r"[0-9a-f]{64}", p["empreinte"])
                    or p["id"] in ids):
                raise MissionError("board", "Référence de mémoire invalide ou répétée.")
            ids.add(p["id"])


def _lignes(c, tenant, espace, source_id, *, ids=None, verrou=False):
    """Deux lectures groupées. Une sélection explicite reste vérifiable au-delà de la fenêtre de recherche."""
    pg = missions.backend().nom == "postgres"
    # Une autre exécution peut retenir une preuve en tant que source. En cas de conflit, échouer sans attendre.
    fin = " FOR SHARE SKIP LOCKED" if verrou and pg else ""
    params = (tenant, espace, source_id)
    scope = "o.tenant_id=? AND o.espace=? AND o.id<>? AND o.supprime=0"
    lignes, incomplets = {}, False
    for fichier, limite in ((False, NOTES_MAX), (True, FRAGMENTS_MAX)):
        cle = "f.id" if fichier else "o.id"
        filtre, valeurs = "", ()
        if ids is not None:
            valeurs = tuple(i for i in ids if i.startswith("FR-" if fichier else "BO-"))
            if not valeurs:
                continue
            filtre = f" AND {cle} IN ({','.join('?' * len(valeurs))})"
        if fichier:
            # L'index SQLite est facultatif et sa création à la lecture aurait des effets de bord.
            if not pg and not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' "
                                        "AND name='board_reference_fragments'").fetchone():
                continue
            sql = f"""SELECT f.id, o.id AS carte_id, o.asset_id, r.id AS reference_id, r.empreinte, r.titre,
                      f.section, f.texte, f.version_index, o.contenu, o.meta
                      FROM board_objets o JOIN board_references r ON r.tenant_id=o.tenant_id AND r.source='board:'||o.id
                      JOIN board_reference_fragments f ON f.tenant_id=r.tenant_id AND f.reference_id=r.id
                      WHERE {scope} AND o.type IN ('image','capture','audio','video','pdf','document')
                      AND r.collection=o.espace AND r.type='carte'
                      AND r.statut='prete' AND r.supprime=0 AND f.actif=1 {filtre}
                      ORDER BY f.position, r.maj DESC, f.id LIMIT ?"""
        else:
            sql = f"""SELECT o.id, o.id AS carte_id, o.meta, o.contenu, o.type,
                      EXISTS(SELECT 1 FROM conversation_tours t WHERE t.tenant_id=o.tenant_id
                             AND t.espace=o.espace AND t.decision_id=o.id) AS decision
                      FROM board_objets o WHERE {scope} AND o.type IN ('note','texte')
                      AND trim(o.contenu)<>'' {filtre} ORDER BY o.maj DESC, o.id LIMIT ?"""
        lot = c.execute(sql + fin, (*params, *valeurs, limite + 1)).fetchall()
        incomplets |= len(lot) > limite
        for ligne in lot[:limite]:
            meta = board_relations._meta(ligne)
            if fichier:
                # Les métadonnées Board peuvent contenir du JSON que PostgreSQL refuse de convertir en jsonb.
                if meta.get("reference_id") != ligne["reference_id"]:
                    continue
                nature = "fichier"
                titre, section, texte = ligne["titre"], ligne["section"], ligne["texte"]
                version = [ligne[k] for k in ("reference_id", "empreinte", "version_index", "asset_id")]
            else:
                nature = "decision" if ligne["decision"] else "note"
                texte = ligne["contenu"]
                titre = str(meta.get("titre") or texte.strip().split("\n", 1)[0][:64])
                section, version = "", [ligne["type"]]
            if not texte.strip():
                continue
            # Un déplacement du post-it ne change pas la preuve. L'intégralité du texte et l'origine comptent.
            signature = [tenant, espace, ligne["carte_id"], ligne["id"], version, nature, titre, section,
                         texte, ligne["contenu"] if fichier else "", meta.get("titre"), meta.get("description")]
            lignes[ligne["id"]] = {"id": ligne["id"], "carte_id": ligne["carte_id"], "nature": nature,
                                   "titre": titre, "section": section, "texte": texte,
                                   "signature": signature}
    return lignes, incomplets


def _passage(ligne: dict, raisons=()) -> dict:
    from .orchestre import _extrait

    def propre(texte, limite, multilignes=False):
        texte = hygiene.expurger(texte)
        if not multilignes:
            texte = " ".join(texte.split())
        return _extrait("".join(ch for ch in texte if ch.isprintable() or ch in "\n\t"), limite)

    titre = propre(ligne["titre"], 100) or "Sans titre"
    section = propre(ligne["section"], 80) if ligne["section"] else ""
    extrait = propre(ligne["texte"], rag.FRAGMENT_MAX, True)
    citation = f"[{ligne['id']}] {titre}" + (f" · {section}" if section else "")
    return {"id": ligne["id"], "carte_id": ligne["carte_id"], "nature": ligne["nature"],
            "empreinte": missions._empreinte([ligne["signature"], citation, extrait]),
            "titre": titre, "section": section, "extrait": extrait, "citation": citation, "raisons": list(raisons)}


def _selection(lignes, memoire):
    passages = {i: _passage(ligne) for i, ligne in lignes.items()}
    return {role: [passages[p["id"]] for p in choix["preuves"]
                   if p["id"] in passages and passages[p["id"]]["empreinte"] == p["empreinte"]]
            for role, choix in memoire.items()}


def resoudre(c, tenant: str, espace: str, source_id: str, memoire: dict, *, verrou: bool = False) -> dict:
    """Relire les preuves en transaction. Aucune substitution, même si une meilleure suggestion est apparue."""
    ids = {p["id"] for choix in memoire.values() for p in choix["preuves"]}
    lignes, _ = _lignes(c, tenant, espace, source_id, ids=ids, verrou=verrou)
    selection = _selection(lignes, memoire)
    if any(len(selection[r]) != len(choix["preuves"]) for r, choix in memoire.items()):
        raise MissionError("conflit", "Un passage a changé ou est indisponible. Revois la mémoire du plan.")
    return selection

def _classer(lignes, d, source, selection):
    """Fusion pondérée des rangs BM25. La recherche explicite restreint les propositions sans élargir l'accès."""
    retenus = {p["id"] for p in selection}
    documents = [(i, rag.normaliser(l["titre"][:100] + " " + l["section"][:80] + " "
                                    + l["texte"][:rag.FRAGMENT_MAX])) for i, l in lignes.items() if i not in retenus]
    axes = [("Recherche", d["recherche"], 8), ("Objectif", d["nom"], 5),
            ("Consigne", d["consigne"], 4), ("Carte source", source[:500], 2),
            ("Compétence", COMPETENCES[d["competence"]][2], 3), ("Rôle", SPECIALITES[d["role"]], 1)]
    jetons = rag.preparer_bm25(documents)
    scores, raisons = {}, {}
    for nom, texte, poids in axes:
        if not texte.strip():
            continue
        classement = rag.classer_bm25(jetons, texte, limite=len(jetons))
        for rang, (ident, _) in enumerate(classement, 1):
            scores[ident] = scores.get(ident, 0) + poids / (8 + rang)
            raisons.setdefault(ident, []).append(nom)
        if nom == "Recherche":
            jetons = [doc for doc in jetons if doc[0] in scores]
    # D'abord le meilleur passage de chaque carte. Les passages complémentaires peuvent ensuite remplir la liste.
    vus, textes, prioritaires, autres = set(), set(), [], []
    for ident in sorted(scores, key=lambda i: (-scores[i], i)):
        ligne = lignes[ident]
        extrait = ligne["texte"][:rag.FRAGMENT_MAX].strip()
        if extrait in textes:
            continue
        textes.add(extrait)
        (autres if ligne["carte_id"] in vus else prioritaires).append(ident)
        vus.add(ligne["carte_id"])
    return [_passage(lignes[i], raisons[i][:3]) for i in (prioritaires + autres)[:6]]


def chercher(tenant: str, demande: dict) -> dict:
    champs = {"espace", "source_id", "nom", "consigne", "role", "recherche", "competence", "preuves"}
    d = demande
    if (not isinstance(d, dict) or set(d) != champs
            or not isinstance(d["source_id"], str) or not re.fullmatch(r"BO-[0-9a-f]{12}", d["source_id"])
            or not isinstance(d["role"], str) or d["role"] not in specifications.ROLES_EQUIPE
            or any(not isinstance(d[k], str) or len(d[k]) > maximum or not d[k].isprintable()
                   for k, maximum in (("nom", 160), ("consigne", 360), ("recherche", 120)))):
        raise MissionError("board", "Paramètres de recherche en mémoire invalides.")
    espace, oid, role = d["espace"], d["source_id"], d["role"]
    board._espace_exact(espace)
    memoire = {role: {"competence": d["competence"], "preuves": d["preuves"]}}
    valider([role], memoire)
    with closing(missions._connecter(tenant)) as c:
        o = c.execute("SELECT * FROM board_objets WHERE tenant_id=? AND espace=? AND id=? AND supprime=0",
                      (tenant, espace, oid)).fetchone()
        if not o:
            raise MissionError("inconnue", "Carte introuvable dans ce projet.")
        source = automatisation_etapes._source(c, tenant, espace, o)
        lignes, incomplets = _lignes(c, tenant, espace, oid)
        ids = {p["id"] for p in d["preuves"]}
        absents = ids.difference(lignes)
        hors_fenetre, _ = _lignes(c, tenant, espace, oid, ids=absents)
    selection = _selection({i: lignes[i] for i in ids if i in lignes} | hors_fenetre, memoire)[role]
    return {"propositions": _classer(lignes, d, source, selection), "selection": selection, "incomplets": incomplets}
