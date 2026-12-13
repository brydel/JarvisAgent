#!/usr/bin/env python3
"""Vérifier tous les graphes de quatre rôles avec Python 3.11+ et Node 24, sans lancer de mission."""

import json
import subprocess
import sys
import tempfile
from itertools import permutations, product
from pathlib import Path

SCRIPT = Path(__file__).resolve()
sys.dont_write_bytecode = True
sys.path.insert(0, str(SCRIPT.parents[3] / "lib"))

from jarvis.orchestre import MissionError, calculer  # noqa: E402

ROLES = ["recherche", "conception", "redaction", "qualite"]
ARCS = list(product(ROLES, repeat=2))  # Inclure les dépendances d'un rôle envers lui-même.
GRAPHES = range(1 << len(ARCS))
CAS = [{"parallele": p, "budget": b, "autonomie": "vague"} for p, b in product(range(1, 5), range(4, 13))]
CHEMINS = [p for n in range(4, 0, -1) for p in permutations(ROLES, n)]


def graphe(masque):
    deps = {role: [] for role in ROLES}
    for i, (source, cible) in enumerate(ARCS):
        if masque & (1 << i):
            deps[cible].append(source)
    return deps


def reference(deps):
    """Chercher un ordre topologique parmi les 24 permutations, puis énumérer les chemins simples."""
    if any(r in deps[r] for r in ROLES):
        return None
    if not any(all(ordre.index(p) < ordre.index(r) for r in ROLES for p in deps[r])
               for ordre in permutations(ROLES)):
        return None
    # CHEMINS est déjà trié par longueur décroissante, puis selon l'ordre des rôles.
    chemins = [p for p in CHEMINS if all(a in deps[b] for a, b in zip(p, p[1:]))]
    priorite = list(dict.fromkeys(p[0] for p in chemins))
    return list(chemins[0]), priorite


def attendu(ref, deps, cas):
    critique, priorite = ref
    vagues, faits = [], set()
    while len(faits) < len(ROLES):
        prets = [r for r in priorite if r not in faits and faits.issuperset(deps[r])]
        vague = prets[:cas["parallele"]]
        if not vague:
            raise AssertionError(f"Aucun rôle disponible pour le graphe acyclique {deps}")
        vagues.append(vague)
        faits.update(vague)
    essais = dict.fromkeys(ROLES, 1)
    for i in range(cas["budget"] - len(ROLES)):
        essais[priorite[i % len(ROLES)]] += 1
    return {"vagues": vagues, "critique": critique, "essais": essais}


def verifier(masque, resultats):
    deps = graphe(masque)
    ref = reference(deps)
    for cas, ts in zip(CAS, resultats, strict=True):
        try:
            py = calculer(ROLES, {"dependances": deps, **cas})
            if py is None:
                raise AssertionError(f"Le calcul Python du graphe {masque} n'a renvoyé aucun résultat")
        except MissionError as exc:
            if exc.code != "board":
                raise
            py = None
        modele = attendu(ref, deps, cas) if ref else None
        if py != modele or ts != modele:
            raise AssertionError(f"Graphe {masque} {deps}, {cas} : Python {py}, TypeScript {ts}, attendu {modele}")
    return ref is not None


def main():
    # Une seule instance Node. Les deux moteurs reçoivent les mêmes graphes dans le même ordre.
    commande = ["node", str(SCRIPT.with_name("verifier-orchestre.mjs")), json.dumps([ROLES, CAS])]
    with tempfile.TemporaryFile(mode="w+", encoding="utf-8") as entree:
        for masque in GRAPHES:
            print(json.dumps([masque, graphe(masque)]), file=entree)
        entree.seek(0)
        with subprocess.Popen(commande, stdin=entree, stdout=subprocess.PIPE, text=True) as node:
            acycliques = 0
            for masque, ligne in zip(GRAPHES, node.stdout, strict=True):
                numero, resultats = json.loads(ligne)
                if numero != masque:
                    raise AssertionError(f"Graphe {numero} reçu à la place du graphe {masque}")
                acycliques += verifier(masque, resultats)
            if node.wait() != 0:
                raise subprocess.CalledProcessError(node.returncode, commande)
    if acycliques != 543:
        raise AssertionError(f"{acycliques} graphes acycliques trouvés au lieu de 543")
    total = len(GRAPHES) * len(CAS)
    valides = acycliques * len(CAS)
    print(json.dumps({"graphes": len(GRAPHES), "acycliques": acycliques, "cas_par_moteur": total,
                      "valides": valides, "refuses": total - valides, "divergences": 0}))


if __name__ == "__main__":
    main()
