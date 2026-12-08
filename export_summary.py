#!/usr/bin/env python3
"""Genera summary.json: la misma forma que /api/data, seudonimizado y validado.

Reutiliza la lógica de server.py (parseo, precios, facturación). Sin dependencias.
Uso: ./export_summary.py [--data-dir DIR] [--pricing FICHERO] [-o summary.json]
     ./export_summary.py --validate summary.json
Sale con código distinto de 0 si la validación detecta algún identificador.
"""
import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

import projects
import server

PSEUDO_USER = re.compile(r"^usr-[0-9a-f]{8}$")
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+\.[A-Za-z0-9.\-]+")
UUID_RE = re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.I)
ID_RE = re.compile(r"\b(?:org|user|acct|account|req|msg)_(?=[A-Za-z]*\d)[A-Za-z0-9]{8,}\b")
FORBIDDEN_KEYS = {"email", "user.email", "account_uuid", "user.account_uuid", "account_id",
                  "organization.id", "organization_id", "user.id", "user_id"}
REPO_URL_RE = re.compile(r"\b(?:github\.com|gitlab\.com|bitbucket\.org|codeberg\.org|dev\.azure\.com)[/:][\w.\-]+"
                         r"|\bgit@[\w.\-]+:|\b(?:ssh|git)://|https?://[^\s\"]+\.git\b", re.I)


def _hid(prefix, value):
    """Seudónimo estable (con la sal local) para sesiones y prompts."""
    if value is None:
        return None
    h = hashlib.sha256((server.get_salt() + "|" + prefix + "|" + str(value)).encode("utf-8")).hexdigest()
    return f"{prefix}-{h[:8]}"


def _error_class(status):
    try:
        n = int(status)
    except (TypeError, ValueError):
        return "desconocido"
    return f"{n // 100}xx" if 100 <= n < 600 else "desconocido"


def pseudonymize(doc):
    """Quita identificadores y textos de un resultado de api_data (misma forma)."""
    out = dict(doc)
    # Seudónimo → seudónimo: el mapeo real nunca sale.
    out["users"] = {u: u for u in doc["users"]}
    out["projects"] = {p: p for p in doc["projects"]}
    for key in ("requests", "tools", "errors", "prompts"):
        rows = []
        for r in doc[key]:
            r = dict(r)
            if "session" in r:
                r["session"] = _hid("ses", r["session"])
            if "prompt_id" in r:
                r["prompt_id"] = _hid("prm", r["prompt_id"])
            if key == "prompts":
                r["text"] = None
            if key == "errors":
                # Texto libre: puede llevar IDs de petición u organización. Solo la clase.
                r["error"] = _error_class(r.get("status"))
            rows.append(r)
        out[key] = rows
    out["prompt_text_available"] = False
    return out


def build(d_from=None, d_to=None):
    qs = {k: [v] for k, v in (("from", d_from), ("to", d_to)) if v}
    doc = server.api_data(qs)
    data = server.load_all()
    raw_ids = [v for v in data["users"].values() if v and v != "desconocido"]
    repos = data["repos"].values()
    raw_repos = {"names": {r["name"] for r in repos} | {o for r in repos for o in r["owners"]},
                 "urls": {u for r in repos for u in r["urls"]}}
    return pseudonymize(doc), raw_ids, raw_repos


def _walk_keys(o):
    if isinstance(o, dict):
        for k, v in o.items():
            yield k
            yield from _walk_keys(v)
    elif isinstance(o, list):
        for v in o:
            yield from _walk_keys(v)


def _walk_project_values(o):
    """Valores de todos los campos de proyecto (project y projects), a cualquier profundidad."""
    if isinstance(o, dict):
        for k, v in o.items():
            if k == "project":
                yield v
            elif k == "projects":
                if isinstance(v, dict):
                    for pk, pv in v.items():
                        yield pk
                        yield pv if pv == pk else f"{pk}={pv}"  # solo nombre ficticio → él mismo
                else:
                    yield v
            else:
                yield from _walk_project_values(v)
    elif isinstance(o, list):
        for v in o:
            yield from _walk_project_values(v)


def validate_projects(doc, text, raw_repos):
    errs = []
    if any(str(k).lower().startswith(("vcs.", "vcs_")) for k in _walk_keys(doc)):
        errs.append("aparece una clave vcs.*")
    real = {projects.normalize(n) for n in raw_repos.get("names", ())}
    for v in _walk_project_values(doc):
        if v is None:
            continue
        if isinstance(v, str) and projects.normalize(v) in real:
            errs.append("un campo de proyecto lleva un nombre real de repositorio o propietario")
            break
        if not projects.is_pseudonym(v):
            errs.append("un campo de proyecto lleva un nombre fuera de la lista de nombres ficticios")
            break
    if REPO_URL_RE.search(text) or any(u and u in text for u in raw_repos.get("urls", ())):
        errs.append("aparece la URL de un repositorio")
    return errs


def validate(doc, raw_ids=(), raw_repos=None):
    """Lista de problemas; vacía si el documento es publicable."""
    errs = []
    text = json.dumps(doc, ensure_ascii=False)
    for k in sorted(set(_walk_keys(doc)) & FORBIDDEN_KEYS):
        errs.append(f"clave prohibida: {k}")
    if EMAIL_RE.search(text):
        errs.append("aparece un email")
    if UUID_RE.search(text):
        errs.append("aparece un UUID (cuenta, organización o sesión sin seudonimizar)")
    if ID_RE.search(text):
        errs.append("aparece un identificador de cuenta/organización/petición")
    for ident in raw_ids:
        if len(str(ident)) >= 4 and str(ident) in text:
            errs.append("aparece un identificador real conocido")
            break
    for u, v in (doc.get("users") or {}).items():
        if not PSEUDO_USER.match(u) or v != u:
            errs.append(f"usuario sin seudonimizar: {u!r}")
            break
    if any(p.get("text") for p in doc.get("prompts", [])):
        errs.append("hay texto de prompts")
    errs += validate_projects(doc, text, raw_repos or {})
    return errs


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data-dir", help="directorio con logs.jsonl y metrics.jsonl (por defecto data/)")
    ap.add_argument("--pricing", help="pricing.json a usar (por defecto el del repo)")
    ap.add_argument("--from", dest="d_from")
    ap.add_argument("--to", dest="d_to")
    ap.add_argument("-o", "--output", default="summary.json")
    ap.add_argument("--validate", metavar="FICHERO", help="solo valida un summary.json existente")
    a = ap.parse_args()

    if a.validate:
        errs = validate(json.loads(Path(a.validate).read_text(encoding="utf-8")))
        for e in errs:
            print("ERROR:", e, file=sys.stderr)
        return 1 if errs else 0

    if a.data_dir:
        d = Path(a.data_dir).resolve()
        server.DATA, server.LOGS_FILE = d, d / "logs.jsonl"
        server.METRICS_FILE, server.SALT_FILE = d / "metrics.jsonl", d / ".salt"
    if a.pricing:
        server.PRICING_FILE = Path(a.pricing).resolve()
    doc, raw_ids, raw_repos = build(a.d_from, a.d_to)
    errs = validate(doc, raw_ids, raw_repos)
    if errs:
        for e in errs:
            print("ERROR:", e, file=sys.stderr)
        print("No se escribe el resumen.", file=sys.stderr)
        return 1
    out = Path(a.output)
    tmp = out.with_name(out.name + ".tmp")
    tmp.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, out)
    print(f"{out}: {len(doc['requests'])} consultas, {len(doc['users'])} usuarios")
    return 0


if __name__ == "__main__":
    sys.exit(main())
