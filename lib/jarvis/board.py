"""Board V2 : objets spatiaux (géométrie, priorité, métadonnées), relations, fichiers multimédias, commentaires.

Lecture : `objets()` rend tout un Board en un nombre CONSTANT de requêtes (agrégats groupés, jamais une requête
par carte) avec le curseur du journal ; `lire()` rend quelques objets ou relations par identifiant — c'est la
lecture ciblée qu'un client applique en delta quand le flux lui signale un changement.
Écriture : objets ET relations portent une version ; une écriture qui fournit une version périmée est refusée
(code `conflit`), et chaque événement board_* porte identifiant, espace et nouvelle version.

S'appuie sur le moteur de missions (mêmes transactions, mêmes backends SQLite / PostgreSQL, même journal
d'événements, contrôle du tenant à chaque requête). Règles :
- validation serveur de chaque champ (types, bornes, priorité P1–P3) ; versions pour détecter les conflits ;
- suppression douce (`supprime`) : annuler une suppression restaure l'objet et ses relations ;
- un fichier n'est accepté qu'après reconnaissance de son type par ses premiers octets (jamais par son nom), dans
  la limite de taille de sa famille ; stocké sous l'état de Jarvis, servi seulement par l'API authentifiée ;
- les événements ne contiennent ni contenu ni média (identifiants et champs modifiés seulement).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
import time
import unicodedata
from pathlib import Path

from . import board_relations, board_relectures, board_tableau, config, missions, outbox, specifications
from .missions import (MissionError, PRIORITES, TENANT_LOCAL, _connecter, _curseur, _evenement, _id, backend,
                       board_ajouter, reference_travail, transaction)

ESPACE_MAX = 80
MO = 1024 * 1024
LIMITES = {"image": 25 * MO, "audio": 150 * MO, "video": 500 * MO, "pdf": 60 * MO}
GEOMETRIE_MAX = 100_000.0
TAILLE_MIN, TAILLE_MAX = 40.0, 4000.0
CHAMPS_MAJ = ("x", "y", "largeur", "hauteur", "z", "priorite", "meta", "contenu", "verrouille", "parent_id")
STYLES_LIEN = ("defaut", "inspire", "alimente", "utilise", "depend")
CLES_CHEF = ("jarvis_resume", "propositions", "jarvis_mission", "brief_initial")  # écrites par le moteur seul
TYPES_TEXTE = ("note", "texte", "adhesif", "texte_libre")
VERSIONS_TEXTE_MAX = 10


# --- Reconnaissance du type par les octets ---------------------------------------------------------------

def reconnaitre(entete: bytes) -> tuple[str, str, str] | None:
    """(famille, mime, extension) d'après les premiers octets, ou None. Le nom de fichier n'est jamais cru."""
    e = entete
    if e.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image", "image/png", "png"
    if e[:3] == b"\xff\xd8\xff":
        return "image", "image/jpeg", "jpg"
    if e[:6] in (b"GIF87a", b"GIF89a"):
        return "image", "image/gif", "gif"
    if e[:4] == b"RIFF" and e[8:12] == b"WEBP":
        return "image", "image/webp", "webp"
    if e[:4] == b"\x00\x00\x01\x00":
        return "image", "image/x-icon", "ico"  # favicons ; le SVG est refusé exprès (il peut contenir du script)
    if e[:4] == b"RIFF" and e[8:12] == b"WAVE":
        return "audio", "audio/wav", "wav"
    if e[:3] == b"ID3" or (len(e) > 1 and e[0] == 0xFF and (e[1] & 0xE0) == 0xE0):
        return "audio", "audio/mpeg", "mp3"
    if e[:4] == b"OggS":
        return ("video", "video/ogg", "ogv") if b"theora" in e[:200] else ("audio", "audio/ogg", "ogg")
    if e[:4] == b"fLaC":
        return "audio", "audio/flac", "flac"
    if e[:4] == b"\x1aE\xdf\xa3":
        return "video", "video/webm", "webm"
    if e[4:8] == b"ftyp":
        marque = e[8:12]
        if marque in (b"M4A ", b"M4B "):
            return "audio", "audio/mp4", "m4a"
        if marque[:2] == b"qt":
            return "video", "video/quicktime", "mov"
        return "video", "video/mp4", "mp4"
    if e.startswith(b"%PDF-"):
        return "pdf", "application/pdf", "pdf"
    return None


def _dimensions_image(chemin: Path, mime: str) -> dict:
    """Largeur et hauteur lues dans l'en-tête (PNG, GIF, WebP, JPEG), sans décoder l'image."""
    try:
        with chemin.open("rb") as fh:
            d = fh.read(512 * 1024)
        if mime == "image/png":
            l, h = struct.unpack(">II", d[16:24])
        elif mime == "image/gif":
            l, h = struct.unpack("<HH", d[6:10])
        elif mime == "image/webp":
            if d[12:16] == b"VP8X":
                l = 1 + int.from_bytes(d[24:27], "little")
                h = 1 + int.from_bytes(d[27:30], "little")
            elif d[12:16] == b"VP8 ":
                l, h = (v & 0x3FFF for v in struct.unpack("<HH", d[26:30]))
            else:  # VP8L
                b = int.from_bytes(d[21:25], "little")
                l, h = (b & 0x3FFF) + 1, ((b >> 14) & 0x3FFF) + 1
        else:  # JPEG : premier marqueur SOFn
            i = 2
            while i < len(d) - 9:
                if d[i] != 0xFF:
                    i += 1
                    continue
                m = d[i + 1]
                if m in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    h, l = struct.unpack(">HH", d[i + 5:i + 9])
                    break
                i += 2 + struct.unpack(">H", d[i + 2:i + 4])[0]
            else:
                return {}
        return {"largeur": int(l), "hauteur": int(h)} if 0 < l < 100_000 and 0 < h < 100_000 else {}
    except (OSError, struct.error, ValueError, IndexError):
        return {}


def _sonder_media(chemin: Path) -> dict:
    """Durée et dimensions par ffprobe (si présent), borné à 20 s. Fichier non fiable : aucune option du fichier n'est
    interprétée, aucune sortie n'est exécutée."""
    if not shutil.which("ffprobe"):
        return {}
    try:
        r = subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams",
                            str(chemin)], capture_output=True, text=True, timeout=20)
        info = json.loads(r.stdout or "{}")
    except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError):
        return {}
    meta = {}
    try:
        meta["duree"] = round(float(info.get("format", {}).get("duration", 0)), 2)
    except (TypeError, ValueError):
        pass
    for s in info.get("streams", []):
        if s.get("codec_type") == "video" and s.get("width"):
            meta.update(largeur=int(s["width"]), hauteur=int(s["height"]), codec_video=str(s.get("codec_name", ""))[:20])
        if s.get("codec_type") == "audio":
            meta["codec_audio"] = str(s.get("codec_name", ""))[:20]
    return meta


def _vignette_video(chemin: Path, sortie: Path) -> bool:
    if not shutil.which("ffmpeg"):
        return False
    try:
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "1", "-i", str(chemin), "-frames:v", "1",
                        "-vf", "scale=640:-2", "-q:v", "4", str(sortie)], capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return sortie.exists() and sortie.stat().st_size > 0


def dossier_assets(tenant_id: str) -> Path:
    d = config.STATE_DIR / "board_assets" / hashlib.sha256(tenant_id.encode()).hexdigest()[:16]
    d.mkdir(parents=True, exist_ok=True)
    return d


def enregistrer_fichier(tenant_id: str, source: Path, nom: str, *, auteur: str, now: float | None = None) -> dict:
    """Range un fichier téléversé (déjà écrit dans un fichier temporaire par l'API). Le source est consommé."""
    now = now or time.time()
    with source.open("rb") as fh:
        entete = fh.read(4096)
    sorte = reconnaitre(entete)
    if sorte is None:
        source.unlink(missing_ok=True)
        raise MissionError("fichier", "type de fichier non pris en charge (image, audio, vidéo ou PDF reconnus par "
                                      "leur contenu)")
    famille, mime, ext = sorte
    taille = source.stat().st_size
    if taille > LIMITES[famille]:
        source.unlink(missing_ok=True)
        raise MissionError("fichier", f"fichier trop volumineux pour un {famille} ({taille // MO} Mo, "
                                      f"{LIMITES[famille] // MO} Mo au plus)")
    h = hashlib.sha256()
    with source.open("rb") as fh:
        for bloc in iter(lambda: fh.read(MO), b""):
            h.update(bloc)
    sha = h.hexdigest()
    nom = "".join(ch for ch in os.path.basename(nom or "") if ch.isprintable())[:160] or f"fichier.{ext}"
    with transaction(tenant_id) as c:
        existant = c.execute("SELECT * FROM board_assets WHERE tenant_id=? AND sha256=?", (tenant_id, sha)).fetchone()
    if existant:  # même contenu déjà stocké : rien de dupliqué
        source.unlink(missing_ok=True)
        return _asset_public(dict(existant))
    dossier = dossier_assets(tenant_id)
    fichier = dossier / f"{sha}.{ext}"
    shutil.move(str(source), fichier)
    os.chmod(fichier, 0o600)
    meta = {"famille": famille}
    if famille == "image":
        meta.update(_dimensions_image(fichier, mime))
    elif famille in ("audio", "video"):
        meta.update(_sonder_media(fichier))
    vignette_id = None
    if famille == "video":
        vig = dossier / f"{sha}.vignette.jpg"
        if _vignette_video(fichier, vig):
            os.chmod(vig, 0o600)
            vignette_id = _id("AS")
            with transaction(tenant_id) as c:
                c.execute("INSERT INTO board_assets (id, tenant_id, sha256, mime, taille, nom, fichier, meta, cree) "
                          "VALUES (?,?,?,?,?,?,?,?,?)",
                          (vignette_id, tenant_id, hashlib.sha256(vig.read_bytes()).hexdigest(), "image/jpeg",
                           vig.stat().st_size, f"vignette de {nom}", vig.name,
                           json.dumps({"famille": "image", **_dimensions_image(vig, "image/jpeg")}), now))
    aid = _id("AS")
    with transaction(tenant_id) as c:
        c.execute("INSERT INTO board_assets (id, tenant_id, sha256, mime, taille, nom, fichier, meta, vignette_id, cree) "
                  "VALUES (?,?,?,?,?,?,?,?,?,?)",
                  (aid, tenant_id, sha, mime, taille, nom, fichier.name, json.dumps(meta), vignette_id, now))
        _evenement(c, tenant_id, "board_fichier", now=now, asset_id=aid, famille=famille, taille=taille, par=auteur)
        row = c.execute("SELECT * FROM board_assets WHERE id=?", (aid,)).fetchone()
    return _asset_public(dict(row))


def _asset_public(a: dict) -> dict:
    meta = json.loads(a.get("meta") or "{}")
    return {"id": a["id"], "mime": a["mime"], "taille": a["taille"], "nom": a["nom"], "famille": meta.get("famille"),
            "meta": meta, "vignette_id": a.get("vignette_id"), "url": f"/api/v2/fichiers/{a['id']}",
            "vignette_url": f"/api/v2/fichiers/{a['vignette_id']}" if a.get("vignette_id") else None}


def fichier(tenant_id: str, asset_id: str) -> tuple[Path, dict]:
    """Chemin et description d'un fichier du tenant. Le nom sur disque vient de la base, jamais de la requête."""
    c = _connecter(tenant_id)
    try:
        a = c.execute("SELECT * FROM board_assets WHERE id=? AND tenant_id=?", (asset_id, tenant_id)).fetchone()
    finally:
        c.close()
    if a is None:
        raise MissionError("inconnue", "fichier inconnu")
    chemin = dossier_assets(tenant_id) / a["fichier"]
    if not chemin.is_file():
        raise MissionError("inconnue", "fichier absent du stockage")
    return chemin, _asset_public(dict(a))


# --- Objets ------------------------------------------------------------------------------------------------

def _valider_maj(champs: dict) -> dict:
    propres = {}
    for k, v in champs.items():
        if k not in CHAMPS_MAJ:
            raise MissionError("board", f"champ non modifiable : {k}")
        if k in ("x", "y"):
            propres[k] = max(-GEOMETRIE_MAX, min(GEOMETRIE_MAX, float(v)))
        elif k in ("largeur", "hauteur"):
            propres[k] = max(TAILLE_MIN, min(TAILLE_MAX, float(v)))
        elif k == "z":
            propres[k] = max(-1_000_000, min(1_000_000, int(v)))
        elif k == "priorite":
            if v not in PRIORITES:
                raise MissionError("board", f"priorité inconnue : {v}")
            propres[k] = v
        elif k == "meta":
            if not isinstance(v, dict):
                raise MissionError("board", "meta doit être un objet")
            texte = json.dumps(v, ensure_ascii=False)
            if len(texte) > 20_000:
                raise MissionError("board", "métadonnées trop volumineuses")
            propres[k] = texte
        elif k == "contenu":
            if not isinstance(v, str) or len(v) > 50_000:
                raise MissionError("board", "contenu invalide (texte de 50 000 caractères au plus)")
            propres[k] = v
        elif k == "verrouille":
            propres[k] = 1 if v else 0
        elif k == "parent_id":
            propres[k] = v or None
    return propres


def _espace_exact(espace: str) -> None:
    # Le projet doit être explicite et exact. Aucun repli sur « accueil » ou nom tronqué.
    if not isinstance(espace, str) or not espace.strip() or len(espace) > ESPACE_MAX or not espace.isprintable():
        raise MissionError("board", "Indiquez le projet de la carte.")


def versions_texte(tenant_id: str, espace: str, objet_id: str) -> list[dict]:
    """Anciennes versions uniquement. Une seule lecture vérifie aussi que la carte est toujours accessible."""
    _espace_exact(espace)
    c = _connecter(tenant_id)
    try:
        lignes = c.execute(
            "SELECT o.type, v.version, v.cree, v.contenu FROM board_objets o LEFT JOIN board_versions_texte v "
            "ON v.tenant_id=o.tenant_id AND v.objet_id=o.id WHERE o.tenant_id=? AND o.espace=? AND o.id=? "
            "AND o.supprime=0 ORDER BY v.version DESC LIMIT ?", (tenant_id, espace, objet_id, VERSIONS_TEXTE_MAX)
        ).fetchall()
    finally:
        c.close()
    if not lignes:
        raise MissionError("inconnue", "Carte introuvable dans ce projet.")
    if lignes[0]["type"] not in TYPES_TEXTE:
        raise MissionError("board", "Cette carte ne possède pas d'historique de texte.")
    return [{"version": r["version"], "cree": r["cree"], "contenu": r["contenu"]}
            for r in lignes if r["version"] is not None]


def _historiser_texte(c, o) -> None:
    """Conserve le texte remplacé dans la transaction de la carte, avec sa version avant modification."""
    cle = (o["tenant_id"], o["id"])
    c.execute("INSERT INTO board_versions_texte (tenant_id, objet_id, version, cree, contenu) VALUES (?,?,?,?,?)",
              (*cle, o["version"], o["maj"] or o["cree"], o["contenu"]))
    # Les déplacements incrémentent aussi la version de la carte. Les numéros conservés peuvent donc avoir des trous.
    c.execute("DELETE FROM board_versions_texte WHERE tenant_id=? AND objet_id=? AND version < "
              "(SELECT version FROM board_versions_texte WHERE tenant_id=? AND objet_id=? "
              "ORDER BY version DESC LIMIT 1 OFFSET ?)", (*cle, *cle, VERSIONS_TEXTE_MAX - 1))


def _objet_modifiable(c, tenant_id: str, objet_id: str, version: int | None, *, espace: str | None = None):
    # SQLite tient déjà le verrou d'écriture. PostgreSQL doit sérialiser la lecture de la version et son remplacement.
    verrou = " FOR UPDATE" if missions.backend().nom == "postgres" else ""
    projet = " AND espace=?" if espace is not None else ""
    params = (objet_id, tenant_id, espace) if espace is not None else (objet_id, tenant_id)
    o = c.execute("SELECT * FROM board_objets WHERE id=? AND tenant_id=? AND supprime=0" + projet + verrou,
                  params).fetchone()
    if o is None:
        raise MissionError("inconnue", "Carte introuvable dans ce projet.")
    if version is not None and int(version) != o["version"]:
        raise MissionError("conflit", f"l'objet a été modifié ailleurs (version {o['version']}, reçue {version})")
    return o


def _enregistrer_modification(c, o, champs: dict, *, par: str, now: float, ref: str | None = None) -> dict:
    if o["type"] in TYPES_TEXTE and "contenu" in champs and champs["contenu"] != o["contenu"]:
        if o["verrouille"]:
            raise MissionError("verrouille", "Déverrouillez la carte pour modifier son texte.")
        _historiser_texte(c, o)
    colonnes = dict(champs)
    if "meta" in champs:  # la référence d'une carte de travail suit meta (colonne indexée, voir travail_board)
        colonnes["travail_ref"] = ref
    sets = ", ".join(f"{k}=?" for k in colonnes)
    c.execute(f"UPDATE board_objets SET {sets}, version=version+1, maj=? WHERE id=? AND tenant_id=?",
              (*colonnes.values(), now, o["id"], o["tenant_id"]))
    _evenement(c, o["tenant_id"], "board_maj", now=now, objet_id=o["id"], champs=sorted(champs), par=par,
               espace=o["espace"], version=o["version"] + 1)
    if "priorite" in champs or ("meta" in champs and o["type"] == "tache"):
        from . import automatisations
        automatisations.carte_modifiee(c, o, champs, now)
    return {"version": o["version"] + 1}


def ecrire_texte(tenant_id: str, espace: str, objet_id: str, *, version: int, par: str,
                 contenu: str | None = None, cible: int | None = None, now: float | None = None) -> dict:
    """Enregistre ou restaure seulement le texte d'une fiche, sans contextualisation ni lancement de mission."""
    _espace_exact(espace)
    if (contenu is None) == (cible is None):
        raise MissionError("board", "Indiquez soit le texte, soit la version à restaurer.")
    numeros = (version,) if cible is None else (version, cible)
    if any(type(v) is not int or not 1 <= v <= 2_147_483_647 for v in numeros):
        raise MissionError("board", "Numéro de version invalide.")
    with transaction(tenant_id) as c:
        o = _objet_modifiable(c, tenant_id, objet_id, version, espace=espace)
        if o["type"] not in TYPES_TEXTE:
            raise MissionError("board", "Cette carte ne permet pas l'édition de texte.")
        if o["verrouille"]:
            raise MissionError("verrouille", "Déverrouillez la carte pour modifier son texte.")
        if cible is not None:
            archive = c.execute("SELECT contenu FROM board_versions_texte WHERE tenant_id=? AND objet_id=? AND version=?",
                                (tenant_id, objet_id, cible)).fetchone()
            if archive is None:
                raise MissionError("inconnue", "Cette version du texte n'est plus disponible.")
            contenu = archive["contenu"]
        champs = _valider_maj({"contenu": contenu})
        if "\x00" in contenu:
            raise MissionError("board", "Le texte contient un caractère nul.")
        if contenu == o["contenu"]:
            return {"version": version}
        return _enregistrer_modification(c, o, champs, par=par, now=now or time.time())


def mettre_a_jour(tenant_id: str, objet_id: str, champs: dict, *, version: int | None = None, par: str,
                  now: float | None = None) -> dict:
    """Modifie un objet. `version` : si fournie et différente de la version en base, conflit (code `conflit`)."""
    now = now or time.time()
    propres = _valider_maj(champs)
    if not propres:
        raise MissionError("board", "rien à modifier")
    with transaction(tenant_id) as c:
        o = _objet_modifiable(c, tenant_id, objet_id, version)
        if o["verrouille"] and set(propres) & {"x", "y", "largeur", "hauteur"} and "verrouille" not in propres:
            raise MissionError("verrouille", "objet verrouillé : déverrouille-le avant de le déplacer")
        if propres.get("parent_id"):
            if propres["parent_id"] == objet_id or not c.execute(
                    "SELECT 1 FROM board_objets WHERE id=? AND tenant_id=? AND type='dossier' AND supprime=0",
                    (propres["parent_id"], tenant_id)).fetchone():
                raise MissionError("board", "dossier parent inconnu")
        ancienne = json.loads(o["meta"] or "{}") if "meta" in propres or "contenu" in propres else {}
        if "meta" in propres:
            nouvelle = json.loads(propres["meta"])
            nouvelle.pop("brief_initial", None)
            nouvelle.update({k: ancienne[k] for k in CLES_CHEF if k in ancienne})
            if o["verrouille"] and o["type"] == "tache" and ancienne.get("statut") != nouvelle.get("statut"):
                # La provenance inscrite dans la discussion fait foi, même si le client remplace les métadonnées.
                if c.execute("SELECT 1 FROM conversation_tours WHERE tenant_id=? AND espace=? AND tache_id=?",
                             (tenant_id, o["espace"], objet_id)).fetchone():
                    raise MissionError("verrouille", "Déverrouillez la tâche avant de changer son statut.")
            erreur = board_tableau.verifier(o["type"], nouvelle)  # formes, traits, flèches : apparence bornée
            if erreur:
                raise MissionError("board", erreur)
            propres["meta"] = json.dumps(nouvelle, ensure_ascii=False)
        ref = reference_travail(nouvelle) if "meta" in propres else None
        resultat = _enregistrer_modification(c, o, propres, par=par, now=now, ref=ref)
        # Le brief initial attend toujours la commande « Analyser avec Jarvis », même après renommage.
        a_contextualiser = ("contenu" in propres and o["type"] in ("note", "texte") and not o["mission_id"]
                            and not ancienne.get("brief_initial")
                            and propres["contenu"].strip() not in ("", "Nouvelle note"))
    if a_contextualiser:  # première vraie écriture d'une note créée vide : le chef la lit
        try:
            missions.lancer_contextualisation(tenant_id, objet_id, auteur=par, now=now)
        except MissionError as exc:  # carte bloquée par une dépendance : le texte est enregistré, l'analyse attend
            if exc.code != "bloquee":
                raise
    return resultat


def mettre_a_jour_lot(tenant_id: str, modifications: list[dict], *, par: str) -> list[dict]:
    """Plusieurs objets (déplacement d'une sélection) : une transaction par objet, échecs signalés un par un."""
    if len(modifications) > 500:
        raise MissionError("board", "500 modifications au plus par lot")
    sorties = []
    for m in modifications:
        try:
            v = mettre_a_jour(tenant_id, str(m.get("id")), m.get("champs") or {}, version=m.get("version"), par=par)
            sorties.append({"id": m.get("id"), "ok": True, **v})
        except MissionError as exc:  # `code` : le client distingue un conflit de version (il relit l'objet)
            sorties.append({"id": m.get("id"), "ok": False, "erreur": str(exc), "code": exc.code})
        except (TypeError, ValueError) as exc:
            sorties.append({"id": m.get("id"), "ok": False, "erreur": str(exc), "code": "invalide"})
    return sorties


def supprimer(tenant_id: str, ids: list[str], *, par: str, restaurer: bool = False, now: float | None = None,
              versions: dict | None = None) -> int:
    """Suppression douce (ou restauration) d'objets et des relations qui les touchent. Renvoie le nombre d'objets."""
    return supprimer_detail(tenant_id, ids, par=par, restaurer=restaurer, now=now, versions=versions)["n"]


def supprimer_detail(tenant_id: str, ids: list[str], *, par: str, restaurer: bool = False, now: float | None = None,
                     versions: dict | None = None) -> dict:
    """Comme `supprimer`, avec le détail : {"n", "versions": {id: nouvelle version}, "liens": [ids touchés]}.

    `versions` ({id: version connue du client}) : si l'un des objets a changé depuis, RIEN n'est supprimé (code
    `conflit`) — on ne supprime pas une carte que quelqu'un vient de modifier sans l'avoir vue.
    Un événement par espace touché, avec tous les identifiants : un client retire ou relit exactement ces cartes."""
    now = now or time.time()
    if not ids or len(ids) > 500:
        raise MissionError("board", "1 à 500 objets")
    etat = 0 if restaurer else 1
    ids = list(dict.fromkeys(str(i) for i in ids))
    marques = ",".join("?" * len(ids))
    with transaction(tenant_id) as c:
        verrou = " FOR UPDATE" if backend().nom == "postgres" else ""
        if verrou:
            c.execute("SELECT tenant_id FROM reglages_tenant WHERE tenant_id=? FOR UPDATE", (tenant_id,))
        presents = {r["id"]: r for r in c.execute(
            f"SELECT id, espace, version, supprime FROM board_objets WHERE tenant_id=? AND id IN ({marques}) ORDER BY id"
            + verrou, (tenant_id, *ids))}
        for oid, connue in (versions or {}).items():
            o = presents.get(oid)
            if o is not None and connue is not None and int(connue) != o["version"]:
                raise MissionError("conflit", f"l'objet {oid} a été modifié ailleurs (version {o['version']}, reçue {connue})")
        c.execute(f"UPDATE board_objets SET supprime=?, version=version+1, maj=? WHERE tenant_id=? AND id IN ({marques})",
                  (etat, now, tenant_id, *ids))
        # Une suppression coupe le groupe entier. Restaurer sa carte ne réactive jamais de flux.
        touches = f"tenant_id=? AND (source_id IN ({marques}) OR cible_id IN ({marques}))"
        params = (tenant_id, *ids, *ids)
        if restaurer:
            # Une ancienne alimentation supprimée à la main ne doit pas réapparaître à côté d'une branche
            # plus récente sur la même paire, ni la doubler au rétablissement d'une carte.
            touches += (" AND regle='' AND id=(SELECT b.id FROM board_liens b WHERE b.tenant_id=board_liens.tenant_id "
                        "AND b.source_id=board_liens.source_id AND b.cible_id=board_liens.cible_id "
                        "ORDER BY b.supprime, b.maj DESC, b.cree DESC, b.id LIMIT 1)")
        liens = [r["id"] for r in c.execute("SELECT id FROM board_liens WHERE " + touches, params)]
        if not restaurer:
            branches = c.execute("SELECT * FROM board_liens WHERE tenant_id=? AND supprime=0 AND regle<>'' AND "
                                 f"source_id IN (SELECT source_id FROM board_liens WHERE {touches} AND supprime=0 "
                                 "AND regle<>'') ORDER BY id" + verrou, (tenant_id, *params)).fetchall()
            for lien in branches:
                retire = lien["source_id"] in presents or lien["cible_id"] in presents
                _changer_branche(c, lien, "", par=par, now=now, supprime=retire)
                if not retire:
                    liens.append(lien["id"])
        c.execute(f"UPDATE board_liens SET supprime=?, version=version+1, maj=? WHERE {touches} AND supprime<>?",
                  (etat, now, *params, etat))
        par_espace: dict[str, list[str]] = {}
        for oid in ids:
            if oid in presents:
                par_espace.setdefault(presents[oid]["espace"], []).append(oid)
        for espace, objets_espace in par_espace.items():
            if not restaurer:
                from . import automatisations
                automatisations.sources_supprimees(c, tenant_id, espace, objets_espace, now)
            _evenement(c, tenant_id, "board_restaure" if restaurer else "board_supprime", now=now, objets=objets_espace,
                       par=par, espace=espace)
        return {"n": len(presents), "versions": {oid: o["version"] + 1 for oid, o in presents.items()}, "liens": liens}


def nom_espace(v: object) -> str:
    """Nom d'espace (un Board par projet) : texte court, sans caractère de contrôle ; « accueil » par défaut."""
    propre = "".join(ch for ch in str(v or "") if ch.isprintable()).strip()[:ESPACE_MAX]
    return propre or "accueil"


def creer_espace(tenant_id: str, nom: object, brief: object) -> dict:
    """Un projet du Studio existe dès sa première carte, sans déclencher le chef."""
    if not isinstance(nom, str) or not nom.isprintable():
        raise MissionError("board", "Indiquez un nom de projet sans caractère de contrôle.")
    nom = unicodedata.normalize("NFC", nom.strip())
    if not 1 <= len(nom) <= ESPACE_MAX:
        raise MissionError("board", f"Le nom du projet doit contenir entre 1 et {ESPACE_MAX} caractères.")
    if nom.casefold() == "accueil":
        raise MissionError("board", "Le nom « accueil » est réservé.")
    if not isinstance(brief, str) or not brief.strip() or len(brief) > 4000:
        raise MissionError("board", "Le brief du projet doit contenir entre 1 et 4 000 caractères.")
    if any(unicodedata.category(ch) in ("Cc", "Cs") and ch not in "\r\n\t" for ch in brief):
        raise MissionError("board", "Le brief doit être du texte brut.")
    largeur, hauteur = missions.TAILLES_BOARD["note"]
    carte = board_ajouter(tenant_id, nom, "note", brief.strip(), auteur="studio", x=180, y=160,
                          largeur=largeur, hauteur=hauteur, meta={"titre": "Brief du projet"},
                          analyser=False, nouvel_espace=True)
    return {"espace": nom, "objet_id": carte["objet_id"]}


def _sources_mission(sources: object) -> dict[str, int]:
    if not isinstance(sources, list) or len(sources) > 12:
        raise MissionError("board", "Sélectionnez au maximum 12 cartes sources.")
    versions = {}
    for source in sources:
        if not isinstance(source, dict) or set(source) != {"id", "version"}:
            raise MissionError("board", "Chaque source doit indiquer son identifiant et sa version.")
        oid, version = source["id"], source["version"]
        if not isinstance(oid, str) or not re.fullmatch(r"BO-[0-9a-f]{12}", oid):
            raise MissionError("board", "Identifiant de carte source invalide.")
        if type(version) is not int or version < 1:
            raise MissionError("board", "La version de chaque source doit être un entier positif.")
        if oid in versions:
            raise MissionError("board", "Une même carte source ne peut figurer qu'une fois dans la sélection.")
        versions[oid] = version
    return versions


def _verifier_sources(c, tenant_id: str, espace: str, versions: dict[str, int]) -> None:
    """Ne lire que les références, sans consulter le contenu des cartes ou des fichiers."""
    if not versions:
        return
    verrou = " FOR UPDATE" if missions.backend().nom == "postgres" else ""
    marques = ",".join("?" * len(versions))
    lignes = c.execute("SELECT id, version FROM board_objets WHERE tenant_id=? AND espace=? AND supprime=0 "
                       f"AND id IN ({marques}) ORDER BY id" + verrou, (tenant_id, espace, *versions)).fetchall()
    if len(lignes) != len(versions):
        raise MissionError("inconnue", "Une carte source est introuvable dans ce projet. Vérifiez la sélection.")
    if any(ligne["version"] != versions[ligne["id"]] for ligne in lignes):
        raise MissionError("conflit", "Une carte source a changé. Vérifiez le contexte avant de relancer.")


def verifier_plafond_equipe(nombre: int) -> None:
    try:
        plafond = config.settings()["general"]["max_agents"]
    except (KeyError, TypeError, ValueError, OSError) as exc:
        raise MissionError("board", "Impossible de vérifier la limite d'agents du poste.") from exc
    if type(plafond) is not int or not 0 <= plafond <= 64:
        raise MissionError("board", "La limite d'agents du poste est invalide.")
    if nombre > plafond:
        raise MissionError("board", f"Le plafond d’agents du poste est fixé à {plafond}.")


def _analyses_documentaires(demande: dict, document: str, fournisseur: str) -> list[dict]:
    """Un travail par rôle choisi. Aucun profil de code, mandat ou outil ne vient de la requête."""
    travaux = [{"document": document}]
    if "equipe" in demande:
        if set(demande) - {"objectif", "contexte", "espace", "fournisseur", "priorite", "sources",
                           "operation_id", "x", "y", "equipe"}:
            raise MissionError("board", "Paramètre inconnu pour une mission en équipe.")
        equipe = demande["equipe"]
        if not isinstance(equipe, list) or not 1 <= len(equipe) <= 4:
            raise MissionError("board", "Choisissez entre un et quatre rôles documentaires.")
        if any(not isinstance(role, str) or role not in specifications.ROLES_EQUIPE for role in equipe):
            raise MissionError("board", "Rôle documentaire inconnu.")
        if len(set(equipe)) != len(equipe):
            raise MissionError("board", "Chaque rôle ne peut être choisi qu'une fois.")
        verifier_plafond_equipe(len(equipe))
        travaux = [{"document": document, "role_documentaire": role} for role in equipe]
    return [missions._valider_spec({"type": "analyse_document", "niveau": "L1", "capacites": ["analyse"],
                                    "fournisseur": fournisseur, "travail": travail}) for travail in travaux]


def creer_mission(tenant_id: str, demande: dict) -> dict:
    """Crée le cadrage L1, sa carte et ses liens dans une seule transaction du Studio."""
    objectif, contexte = demande.get("objectif"), demande.get("contexte", "")
    fournisseur, priorite = demande.get("fournisseur", "auto"), demande.get("priorite", "P1")
    if not isinstance(objectif, str) or not objectif.strip():
        raise MissionError("board", "Indiquez l'objectif de la mission.")
    if not isinstance(contexte, str) or len(objectif) > 500 or len(contexte) > 20_000:
        raise MissionError("board", "Objectif (500 caractères) ou contexte (20 000 caractères) invalide.")
    if any(unicodedata.category(ch) in ("Cc", "Cs") and ch not in "\r\n\t" for ch in objectif + contexte):
        raise MissionError("board", "L'objectif et le contexte doivent être du texte brut.")
    if fournisseur not in ("auto", "claude", "codex") or priorite not in ("P1", "P2", "P3"):
        raise MissionError("board", "Fournisseur ou priorité invalide.")
    espace = demande.get("espace", "accueil")
    if not isinstance(espace, str) or not espace.isprintable() or len(espace) > ESPACE_MAX:
        raise MissionError("board", "Nom de projet invalide.")
    espace = nom_espace(espace)
    x, y = demande.get("x", 0), demande.get("y", 0)
    if any(type(v) not in (int, float) or not -GEOMETRIE_MAX <= v <= GEOMETRIE_MAX for v in (x, y)):
        raise MissionError("board", "Position de la mission invalide.")
    versions = _sources_mission(demande.get("sources", []))
    operation = demande.get("operation_id")
    if "operation_id" in demande and not (isinstance(operation, str) and
                                          re.fullmatch(r"[A-Za-z0-9._:-]{1,128}", operation)):
        raise MissionError("board", "Identifiant d'opération invalide.")

    # Le contexte prévisualisé est transmis tel quel. Les sources attestent la provenance, sans accorder d'outil.
    objectif = objectif.strip()
    document = f"Objectif : {objectif}\n\n{contexte}" if contexte else objectif
    meta = json.dumps({"description": contexte[:400]} if contexte else {}, ensure_ascii=False)
    now = time.time()
    with transaction(tenant_id) as c:
        def appliquer():
            # Un reçu déjà enregistré reste rejouable si la limite d'agents change ensuite.
            specs = _analyses_documentaires(demande, document, fournisseur)
            _verifier_sources(c, tenant_id, espace, versions)
            mi = missions._creer_mission(c, tenant_id, objectif, specs, source="studio", demandeur="studio:humain",
                                         cle_idempotence=None, now=now)
            largeur, hauteur = missions.TAILLES_BOARD["mission"]
            oid = missions._inserer_objet(c, tenant_id, espace, "mission", "", auteur="studio", x=x, y=y,
                                          largeur=largeur, hauteur=hauteur, priorite=priorite, meta_txt=meta,
                                          mission_id=mi["mission_id"], now=now)
            # Une provenance est navigable. Un lien « alimente » réinjecterait le texte complet
            # lors d'une nouvelle analyse, y compris les passages retirés par la personne.
            for source_id in versions:
                _inserer_lien(c, tenant_id, espace, source_id, oid, libelle="Source du brief", style="defaut",
                              par="studio", now=now)
            return {"mission_id": mi["mission_id"], "taches": mi["taches"], "objet_id": oid}

        if not operation:
            return appliquer()
        # Avant le premier reçu, deux requêtes simultanées doivent prendre le même verrou (SQLite : BEGIN IMMEDIATE).
        if missions.backend().nom == "postgres":
            c.execute("SELECT tenant_id FROM reglages_tenant WHERE tenant_id=? FOR UPDATE", (tenant_id,))
        return outbox.appliquer_une_fois(c, tenant_id, "studio.mission", operation, demande, appliquer, now=now)


def espaces(tenant_id: str) -> list[dict]:
    """Boards existants + projets Jarvis connus (chacun a son Board, créé au premier dépôt)."""
    from . import config
    c = _connecter(tenant_id)
    try:
        comptes = {r["espace"]: r["n"] for r in c.execute(
            "SELECT espace, COUNT(*) AS n FROM board_objets WHERE tenant_id=? AND supprime=0 GROUP BY espace", (tenant_id,))}
    finally:
        c.close()
    try:
        projets = config.projects() if tenant_id == TENANT_LOCAL else {}
    except Exception:  # noqa: BLE001 — un fichier de projets illisible ne bloque pas le Board
        projets = {}
    noms = {"accueil", *comptes, *projets}
    return sorted(({"nom": n, "objets": comptes.get(n, 0), "projet": n in projets,
                    "description": str(projets.get(n, {}).get("description", ""))[:200]} for n in noms),
                  key=lambda e: (e["nom"] != "accueil", not e["projet"], e["nom"].lower()))


def _resumes_missions(c, tenant_id: str, choix: str, params: tuple) -> tuple[dict, dict]:
    """Résumés ({mission_id: résumé}) et artefacts ({mission_id: [artefacts]}) des missions des objets choisis, en
    six requêtes groupées quel que soit le nombre de missions. `choix` : sous-requête rendant les mission_id."""
    premiere = ("CAST(e.protocole AS json) -> 'taches' ->> 0" if backend().nom == "postgres"
                else "CASE WHEN json_valid(e.protocole) THEN json_extract(e.protocole, '$.taches[0]') END")
    missions = {m["id"]: {**dict(m), "taches": [], "agents": [], "approbations_en_attente": 0} for m in c.execute(
        f"SELECT id, objectif, statut, cree, CASE WHEN source='board-laboratoire' THEN (SELECT {premiere} "
        "FROM board_evaluations e WHERE e.tenant_id=missions.tenant_id AND e.mission_id=missions.id) END AS variante_a "
        f"FROM missions WHERE tenant_id=? AND id IN ({choix})", (tenant_id, *params))}
    artefacts: dict[str, list] = {}
    if not missions:
        return missions, artefacts
    # Le résumé ne charge pas les documents. Le rôle est une propriété du travail, jamais un extrait du texte.
    role_sql = ("CAST(travail AS json) ->> 'role_documentaire'" if backend().nom == "postgres"
                else "json_extract(travail, '$.role_documentaire')")
    roles = {}
    for t in c.execute("SELECT id, mission_id, type, niveau, statut, fournisseur_choisi, fournisseur, essais, raison, "
                       f"CASE WHEN type='analyse_document' AND travail LIKE ? THEN {role_sql} END AS equipe FROM taches "
                       f"WHERE tenant_id=? AND mission_id IN ({choix}) ORDER BY cree, id",
                       ('%"role_documentaire"%', tenant_id, *params)):
        d = dict(t)
        role = d.pop("equipe")
        if role in specifications.ROLES_EQUIPE:
            roles[d["id"]] = role
            d["libelle"] = specifications.ROLES_EQUIPE[role]
        m = missions.get(d.pop("mission_id"))
        if m is not None:
            m["taches"].append(d)
    for a in c.execute(
            "SELECT a.id, a.tache_id, a.fournisseur, a.issue, a.debut, a.fin, e.nom AS executant, t.type AS role, "
            "t.statut AS statut_tache, t.mission_id AS mission_id FROM tentatives a JOIN taches t ON t.id=a.tache_id "
            f"LEFT JOIN executants e ON e.id=a.executant_id WHERE a.tenant_id=? AND t.mission_id IN ({choix}) "
            "ORDER BY a.debut DESC", (tenant_id, *params)):
        d = dict(a)
        m = missions.get(d.pop("mission_id"))
        if m is not None:
            if d["tache_id"] in roles:
                d["role"] = roles[d["tache_id"]]
            d["outils"] = []
            m["agents"].append(d)
    for r in c.execute("SELECT t.mission_id AS mission_id, COUNT(*) AS n FROM approbations a JOIN taches t ON t.id=a.tache_id "
                       f"WHERE a.tenant_id=? AND a.statut='en_attente' AND t.mission_id IN ({choix}) GROUP BY t.mission_id",
                       (tenant_id, *params)):
        if r["mission_id"] in missions:
            missions[r["mission_id"]]["approbations_en_attente"] = r["n"]
    outils: dict[str, list] = {}
    for e in c.execute(f"SELECT donnees FROM evenements WHERE tenant_id=? AND type='outils' AND mission_id IN ({choix}) "
                       "ORDER BY seq", (tenant_id, *params)):
        d = json.loads(e["donnees"])
        outils[d.get("tentative_id", "")] = d.get("outils") or []
    for m in missions.values():
        # Les deux tâches ont la même heure et des identifiants aléatoires. Rétablir l’ordre du protocole.
        premiere_id = m.pop("variante_a")
        if premiere_id and len(m["taches"]) == 2 and any(t["id"] == premiere_id for t in m["taches"]):
            m["laboratoire"] = True
            m["taches"].sort(key=lambda t: t["id"] != premiere_id)
        faites = sum(1 for t in m["taches"] if t["statut"] == "SUCCEEDED")
        m.update(faites=faites, total=len(m["taches"]),
                 progression=round(100 * faites / len(m["taches"])) if m["taches"] else 0)
        for a in m["agents"]:
            a["outils"] = outils.get(a["id"], [])
    for a in c.execute(f"SELECT id, mission_id, fournisseur, factice, revue, contenu FROM artefacts WHERE tenant_id=? "
                       f"AND type<>'evaluation' AND mission_id IN ({choix}) ORDER BY cree", (tenant_id, *params)):
        d = dict(a)
        artefacts.setdefault(d.pop("mission_id"), []).append(d)
    return missions, artefacts


def _mission_resume(c, tenant_id: str, mission_id: str) -> dict | None:
    """Résumé d'une mission (compatibilité : même forme que les résumés groupés)."""
    return _resumes_missions(c, tenant_id, "?", (mission_id,))[0].get(mission_id)


def _completer(c, tenant_id: str, lignes: list, filtre: str, params: tuple) -> list[dict]:
    """Objets enrichis (fichier, mission, artefacts, nombre de commentaires). `filtre` désigne les mêmes lignes de
    board_objets que `lignes` : il sert de sous-requête aux agrégats — une requête par SORTE de donnée, pas par carte."""
    objs = [dict(o) for o in lignes]
    assets = {a["id"]: _asset_public(dict(a)) for a in c.execute(
        f"SELECT * FROM board_assets WHERE tenant_id=? AND id IN (SELECT asset_id FROM board_objets WHERE {filtre} "
        "AND asset_id IS NOT NULL)", (tenant_id, *params))} if any(o.get("asset_id") for o in objs) else {}
    commentaires = {r["objet_id"]: r["n"] for r in c.execute(
        f"SELECT objet_id, COUNT(*) AS n FROM board_commentaires WHERE tenant_id=? AND objet_id IN "
        f"(SELECT id FROM board_objets WHERE {filtre}) GROUP BY objet_id", (tenant_id, *params))} if objs else {}
    missions, artefacts = _resumes_missions(
        c, tenant_id, f"SELECT mission_id FROM board_objets WHERE {filtre} AND mission_id IS NOT NULL", params) \
        if any(o.get("mission_id") for o in objs) else ({}, {})
    for d in objs:
        d["meta"] = json.loads(d.get("meta") or "{}")
        d.pop("travail_ref", None)  # détail de stockage : la référence reste lisible dans meta
        if d.get("asset_id"):
            d["asset"] = assets.get(d["asset_id"])
        if d.get("mission_id"):
            d["mission"] = missions.get(d["mission_id"])
            d["artefacts"] = artefacts.get(d["mission_id"], [])
        d["commentaires"] = commentaires.get(d["id"], 0)
    # effets des relations (bloquée par, alimentée par, débloque) et dernière demande de relecture : calculés ici,
    # jamais stockés sur la carte — une requête pour les relations, trois de plus seulement s'il y en a à effet
    if objs:
        choisis = f"SELECT id FROM board_objets WHERE {filtre}"
        liens_effet = c.execute(
            "SELECT id, espace, source_id, cible_id, style, regle FROM board_liens WHERE tenant_id=? AND supprime=0 AND style IN "
            f"('depend', 'alimente', 'inspire') AND (source_id IN ({choisis}) OR cible_id IN ({choisis}))",
            (tenant_id, *params, *params)).fetchall()
        relations = board_relations.resumes(c, tenant_id, liens_effet)
        relectures = board_relectures.pour_objets(c, tenant_id, filtre, params)
        for d in objs:
            if d["id"] in relations:
                d["relations"] = relations[d["id"]]
            if d["id"] in relectures:
                d["relecture"] = relectures[d["id"]]
    return objs


def objets(tenant_id: str, espace: str) -> dict:
    """Tout le Board d'un espace : objets (avec fichier et résumé de mission réels), relations, compteurs, et le
    `curseur` du journal lu AVANT les données (le flux d'un client repart de là : rien n'est rejoué, rien n'est perdu).
    Nombre de requêtes constant, quel que soit le nombre de cartes (test : tests/test_board_fondations.py)."""
    c = _connecter(tenant_id)
    try:
        curseur = _curseur(c, tenant_id)
        filtre, params = "tenant_id=? AND espace=? AND supprime=0", (tenant_id, espace)
        lignes = c.execute(f"SELECT * FROM board_objets WHERE {filtre} ORDER BY z, cree", params).fetchall()
        objs = _completer(c, tenant_id, lignes, filtre, params)
        liens = [dict(l) for l in c.execute(
            "SELECT * FROM board_liens WHERE tenant_id=? AND espace=? AND supprime=0 ORDER BY cree",
            (tenant_id, espace))]
        return {"espace": espace, "objets": objs, "liens": liens, "curseur": curseur}
    finally:
        c.close()


LIRE_MAX = 200


def lire(tenant_id: str, espace: str, *, objets: list[str] | None = None, liens: list[str] | None = None) -> dict:
    """Lecture ciblée (delta) : quelques objets et relations d'un espace, par identifiant.

    Rend les objets demandés encore présents dans CET espace (même forme que `objets()`), les relations demandées
    et toutes celles qui touchent un objet demandé, et dans `absents` les identifiants qui n'y sont plus (supprimés,
    inconnus, d'un autre espace) : pour un objet demandé, la réponse fait foi. Nombre de requêtes constant."""
    ids = list(dict.fromkeys(str(i) for i in objets or []))
    ids_liens = list(dict.fromkeys(str(i) for i in liens or []))
    if len(ids) > LIRE_MAX or len(ids_liens) > LIRE_MAX:
        raise MissionError("board", f"{LIRE_MAX} identifiants au plus par lecture")
    c = _connecter(tenant_id)
    try:
        curseur = _curseur(c, tenant_id)
        objs: list[dict] = []
        trouves: list[dict] = []
        if ids:
            marques = ",".join("?" * len(ids))
            filtre, params = f"tenant_id=? AND espace=? AND supprime=0 AND id IN ({marques})", (tenant_id, espace, *ids)
            lignes = c.execute(f"SELECT * FROM board_objets WHERE {filtre} ORDER BY z, cree", params).fetchall()
            objs = _completer(c, tenant_id, lignes, filtre, params)
            trouves = [dict(l) for l in c.execute(
                f"SELECT * FROM board_liens WHERE tenant_id=? AND espace=? AND supprime=0 AND "
                f"(source_id IN ({marques}) OR cible_id IN ({marques})) ORDER BY cree", (tenant_id, espace, *ids, *ids))]
        if ids_liens:
            marques = ",".join("?" * len(ids_liens))
            deja = {l["id"] for l in trouves}
            trouves += [dict(l) for l in c.execute(
                f"SELECT * FROM board_liens WHERE tenant_id=? AND espace=? AND supprime=0 AND id IN ({marques}) "
                "ORDER BY cree", (tenant_id, espace, *ids_liens)) if l["id"] not in deja]
        presents, liens_presents = {o["id"] for o in objs}, {l["id"] for l in trouves}
        return {"espace": espace, "objets": objs, "liens": trouves, "curseur": curseur,
                "absents": {"objets": [i for i in ids if i not in presents],
                            "liens": [i for i in ids_liens if i not in liens_presents]}}
    finally:
        c.close()


# --- Relations ---------------------------------------------------------------------------------------------

def _cartes_relation(c, tenant_id: str, espace: str, ids: list[str]) -> dict:
    """Verrouiller dans un ordre stable, même quand aucune flèche ne relie encore les cartes."""
    verrou = " FOR UPDATE" if backend().nom == "postgres" else ""
    marques = ",".join("?" * len(ids))
    cartes = {o["id"]: o for o in c.execute(
        "SELECT id, type, mission_id, verrouille FROM board_objets WHERE tenant_id=? AND espace=? AND supprime=0 "
        f"AND id IN ({marques}) ORDER BY id" + verrou, (tenant_id, espace, *ids))}
    if len(cartes) != len(ids):
        raise MissionError("inconnue", "Une carte est introuvable dans ce projet.")
    return cartes


def _changer_branche(c, lien, regle: str, *, par: str, now: float, supprime: bool = False) -> None:
    """Une branche retirée reste un repère visuel sans transfert de contexte."""
    style = "alimente" if regle else "defaut"
    c.execute("UPDATE board_liens SET style=?, regle=?, supprime=?, version=version+1, maj=? WHERE tenant_id=? AND id=?",
              (style, regle, int(supprime), now, lien["tenant_id"], lien["id"]))
    _evenement(c, lien["tenant_id"], "board_lien_maj", now=now, lien_id=lien["id"], par=par, espace=lien["espace"],
               version=lien["version"] + 1, supprime=supprime, source_id=lien["source_id"], cible_id=lien["cible_id"],
               style=style)


def aiguiller(tenant_id: str, demande: dict, *, par: str, now: float | None = None) -> dict:
    """Remplace en une transaction les branches d'une source. Aucune analyse n'est déclenchée."""
    champs = {"espace", "source_id", "critere", "oui_id", "non_id", "versions"}
    if not isinstance(demande, dict) or set(demande) != champs:
        raise MissionError("board", "Champs de l’aiguillage invalides.")
    espace, source, critere = demande["espace"], demande["source_id"], demande["critere"]
    oui, non, versions = demande["oui_id"], demande["non_id"], demande["versions"]
    _espace_exact(espace)
    if critere is None:
        if oui is not None or non is not None:
            raise MissionError("board", "Pour retirer l’aiguillage, retirez ses deux destinations.")
    elif critere not in board_relations.CRITERES or oui is None:
        raise MissionError("board", "Choisissez un critère et la destination de la branche Oui.")
    ids = [source] + [oid for oid in (oui, non) if oid is not None]
    if (any(not isinstance(i, str) or not re.fullmatch(r"BO-[a-f0-9]{12}", i) for i in ids)
            or len(set(ids)) != len(ids)):
        raise MissionError("board", "Les cartes de l’aiguillage doivent être valides et distinctes.")
    if not isinstance(versions, dict) or any(
            not isinstance(i, str) or not re.fullmatch(r"BL-[a-f0-9]{12}", i) or type(v) is not int or v < 1
            for i, v in versions.items()):
        raise MissionError("board", "Versions de relations invalides.")
    branches = {oid: f"{critere}:{nom}" for oid, nom in ((oui, "oui"), (non, "non")) if oid}
    now = now or time.time()
    with transaction(tenant_id) as c:
        # La suppression d'une ancienne cible peut aussi défaire le groupe sans toucher la nouvelle cible.
        if backend().nom == "postgres":
            c.execute("SELECT tenant_id FROM reglages_tenant WHERE tenant_id=? FOR UPDATE", (tenant_id,))
        cartes = _cartes_relation(c, tenant_id, espace, ids)
        if any(o["verrouille"] for o in cartes.values()):
            raise MissionError("verrouille", "Déverrouillez les cartes avant de modifier l’aiguillage.")
        origine = cartes[source]
        if origine["type"] not in board_relations.SOURCES_AIGUILLAGE or any(
                cartes[i]["type"] in board_relations.SANS_MATIERE for i in branches):
            raise MissionError("board", "Ce type de carte ne convient pas à l’aiguillage.")
        if critere == "termine" and origine["type"] != "tache" and not (
                origine["type"] == "mission" and origine["mission_id"] and c.execute(
                    "SELECT 1 FROM missions WHERE tenant_id=? AND id=?", (tenant_id, origine["mission_id"])).fetchone()):
            raise MissionError("board", "Le critère Terminé exige une tâche ou une mission suivie.")
        verrou = " FOR UPDATE" if backend().nom == "postgres" else ""
        liens = c.execute("SELECT * FROM board_liens WHERE tenant_id=? AND espace=? AND source_id=? AND supprime=0 "
                          "AND (regle<>'' OR cible_id IN (?,?)) ORDER BY id" + verrou,
                          (tenant_id, espace, source, oui, non)).fetchall()
        if versions != {l["id"]: l["version"] for l in liens}:
            raise MissionError("conflit", "Les relations ont changé. Actualisez l’aiguillage.")
        if len({l["cible_id"] for l in liens}) != len(liens) or any(
                l["style"] not in ("defaut", "alimente") for l in liens):
            raise MissionError("conflit", "Seules les relations simples ou « alimente » peuvent être converties.")
        touches = []
        for lien in liens:
            _changer_branche(c, lien, branches.pop(lien["cible_id"], ""), par=par, now=now)
            touches.append(lien["id"])
        for cible, regle in branches.items():
            touches.append(_inserer_lien(c, tenant_id, espace, source, cible, libelle="", style="alimente",
                                         regle=regle, par=par, now=now))
        return {"liens": touches}


def lier(tenant_id: str, espace: str, source_id: str, cible_id: str, *, libelle: str = "", style: str = "defaut",
         par: str, now: float | None = None) -> str:
    """Relation entre deux cartes du même espace. Une relation posée par le moteur porte l'auteur « jarvis »."""
    now = now or time.time()
    if source_id == cible_id:
        raise MissionError("board", "une relation relie deux objets différents")
    if style not in STYLES_LIEN:
        raise MissionError("board", f"style de relation inconnu : {style}")
    with transaction(tenant_id) as c:
        _cartes_relation(c, tenant_id, espace, [source_id, cible_id])
        existant = c.execute("SELECT id FROM board_liens WHERE tenant_id=? AND source_id=? AND cible_id=? AND supprime=0",
                             (tenant_id, source_id, cible_id)).fetchone()
        if existant:
            return existant["id"]
        if style == "depend":  # une dépendance qui ferme une boucle bloquerait toutes ses cartes : refusée (code `cycle`)
            board_relations.verifier_cycle(c, tenant_id, espace, source_id, cible_id)
        return _inserer_lien(c, tenant_id, espace, source_id, cible_id, libelle=libelle, style=style, par=par, now=now)


def _inserer_lien(c, tenant_id: str, espace: str, source_id: str, cible_id: str, *, libelle: str, style: str,
                  par: str, now: float, regle: str = "") -> str:
    """Insère une relation déjà validée et son événement dans la transaction de l'appelant."""
    lid = _id("BL")
    c.execute("INSERT INTO board_liens (id, tenant_id, espace, source_id, cible_id, libelle, style, cree, maj, auteur, regle) "
              "VALUES (?,?,?,?,?,?,?,?,?,?,?)", (lid, tenant_id, espace, source_id, cible_id, libelle[:60], style, now, now,
                                                  "jarvis" if par.startswith("jarvis") else "humain", regle))
    _evenement(c, tenant_id, "board_lien", now=now, lien_id=lid, source_id=source_id, cible_id=cible_id, par=par,
               espace=espace, version=1, style=style)
    return lid


def modifier_lien(tenant_id: str, lien_id: str, *, libelle: str | None = None, style: str | None = None,
                  supprime: bool | None = None, version: int | None = None, par: str, now: float | None = None) -> dict:
    """Renomme, change le type, supprime ou restaure une relation. Le type a un effet (board_relations.py). `version` : si fournie et périmée, conflit (code
    `conflit`), comme pour un objet. Renvoie {"version": nouvelle version}."""
    now = now or time.time()
    if style is not None and style not in STYLES_LIEN:
        raise MissionError("board", f"style de relation inconnu : {style}")
    with transaction(tenant_id) as c:
        verrou = " FOR UPDATE" if backend().nom == "postgres" else ""
        if supprime is False and verrou:
            c.execute("SELECT tenant_id FROM reglages_tenant WHERE tenant_id=? FOR UPDATE", (tenant_id,))
        l = c.execute("SELECT * FROM board_liens WHERE id=? AND tenant_id=?" + verrou, (lien_id, tenant_id)).fetchone()
        if l is None:
            raise MissionError("inconnue", "relation inconnue")
        if version is not None and int(version) != l["version"]:
            raise MissionError("conflit", f"la relation a été modifiée ailleurs (version {l['version']}, reçue {version})")
        etat = int(supprime) if supprime is not None else l["supprime"]
        nouveau = style or l["style"]
        if l["regle"] and (nouveau != l["style"] or etat != l["supprime"]):
            raise MissionError("conflit", "Modifiez l’aiguillage pour changer ou retirer cette branche.")
        if l["supprime"] and not etat and c.execute(
                "SELECT 1 FROM board_liens WHERE tenant_id=? AND source_id=? AND cible_id=? AND supprime=0",
                (tenant_id, l["source_id"], l["cible_id"])).fetchone():
            raise MissionError("conflit", "Une relation existe déjà entre ces cartes.")
        # devient (ou redevient) une dépendance vivante : même refus des boucles qu'à la création
        if nouveau == "depend" and not etat and (l["style"] != "depend" or l["supprime"]):
            board_relations.verifier_cycle(c, tenant_id, l["espace"], l["source_id"], l["cible_id"], sauf=lien_id)
        c.execute("UPDATE board_liens SET libelle=?, style=?, supprime=?, version=version+1, maj=? WHERE id=? AND tenant_id=?",
                  (str(libelle if libelle is not None else l["libelle"])[:60], nouveau, etat, now, lien_id, tenant_id))
        # les deux bouts : leur résumé calculé (bloquée par, alimentée par…) change avec le type de la relation
        _evenement(c, tenant_id, "board_lien_maj", now=now, lien_id=lien_id, par=par, espace=l["espace"],
                   version=l["version"] + 1, supprime=bool(etat), source_id=l["source_id"], cible_id=l["cible_id"],
                   style=nouveau)
        return {"version": l["version"] + 1}


# --- Commentaires ------------------------------------------------------------------------------------------

def commenter(tenant_id: str, objet_id: str, texte: str, *, auteur: str, now: float | None = None) -> str:
    now = now or time.time()
    texte = texte.strip()
    if not texte or len(texte) > 4000:
        raise MissionError("board", "commentaire vide ou trop long (4 000 caractères au plus)")
    with transaction(tenant_id) as c:
        o = c.execute("SELECT espace FROM board_objets WHERE id=? AND tenant_id=? AND supprime=0",
                      (objet_id, tenant_id)).fetchone()
        if o is None:
            raise MissionError("inconnue", f"objet inconnu : {objet_id}")
        cid = _id("CM")
        c.execute("INSERT INTO board_commentaires (id, tenant_id, objet_id, auteur, texte, cree) VALUES (?,?,?,?,?,?)",
                  (cid, tenant_id, objet_id, auteur, texte, now))
        # sans version : le compteur de commentaires change, pas l'objet — un client relit quand même la carte
        _evenement(c, tenant_id, "board_commentaire", now=now, objet_id=objet_id, commentaire_id=cid, par=auteur,
                   espace=o["espace"])
        return cid


def commentaires(tenant_id: str, objet_id: str) -> list[dict]:
    c = _connecter(tenant_id)
    try:
        return [dict(r) for r in c.execute("SELECT * FROM board_commentaires WHERE tenant_id=? AND objet_id=? "
                                           "ORDER BY cree", (tenant_id, objet_id))]
    finally:
        c.close()


def fichier_temporaire() -> Path:
    d = config.STATE_DIR / "board_assets" / "televersements"
    d.mkdir(parents=True, exist_ok=True)
    fd, nom = tempfile.mkstemp(dir=d)
    os.close(fd)
    return Path(nom)


def nettoyer_orphelins(tenant_id: str, *, age_s: float = 86_400, now: float | None = None) -> int:
    """Supprime les fichiers du tenant qu'aucun objet (même supprimé) ne référence depuis plus d'un jour, et les
    téléversements interrompus. Les objets supprimés gardent leurs fichiers : l'annulation doit les retrouver."""
    now = now or time.time()
    n = 0
    c = _connecter(tenant_id)
    try:
        utilises = {r["asset_id"] for r in c.execute("SELECT asset_id FROM board_objets WHERE tenant_id=? "
                                                     "AND asset_id IS NOT NULL", (tenant_id,))}
        vignettes = {r["vignette_id"] for r in c.execute("SELECT vignette_id FROM board_assets WHERE tenant_id=? "
                                                         "AND vignette_id IS NOT NULL", (tenant_id,))}
        orphelins = [dict(a) for a in c.execute("SELECT * FROM board_assets WHERE tenant_id=? AND cree < ?",
                                                (tenant_id, now - age_s))
                     if a["id"] not in utilises and a["id"] not in vignettes]
    finally:
        c.close()
    for a in orphelins:
        (dossier_assets(tenant_id) / a["fichier"]).unlink(missing_ok=True)
        n += 1
    if orphelins:
        with transaction(tenant_id) as c:
            for a in orphelins:
                c.execute("UPDATE board_assets SET fichier=? WHERE id=? AND tenant_id=?",
                          (f"supprime-{a['id']}", a["id"], tenant_id))
    tmp = config.STATE_DIR / "board_assets" / "televersements"
    if tmp.is_dir():
        for f in tmp.iterdir():
            if f.is_file() and f.stat().st_mtime < now - 3600:
                f.unlink(missing_ok=True)
    return n
