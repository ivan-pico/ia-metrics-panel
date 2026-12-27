#!/usr/bin/env python3
"""Panel local de métricas de IA (Claude Code + colector OpenTelemetry).

Sirve el frontend estático de web/ y una API JSON. Solo escucha en 127.0.0.1.
Sin dependencias: solo la biblioteca estándar de Python.
"""
import hashlib
import json
import os
import secrets
import re
import shutil
import subprocess
import sys
import threading
import time
from datetime import datetime, date
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

BASE = Path(__file__).resolve().parent
sys.path.append(str(BASE))  # run.sh usa -I, que no añade la carpeta del script
import projects  # noqa: E402

WEB = BASE / "web"
DATA = BASE / "data"
LOGS_FILE = DATA / "logs.jsonl"
METRICS_FILE = DATA / "metrics.jsonl"
USER_SETTINGS = Path.home() / ".claude" / "settings.json"
SALT_FILE = DATA / ".salt"
MANAGED_SETTINGS = Path("/etc/claude-code/managed-settings.json")
PRICING_FILE = BASE / "pricing.json"
PRICING_DEFAULTS = BASE / "pricing.defaults.json"
HOST = "127.0.0.1"
PORT = int(os.environ.get("IA_METRICS_PORT", "8765"))

# Atributos que identifican a la persona o la cuenta: nunca salen hacia el navegador.
PRIVATE_ATTRS = {
    "user.email", "user.account_uuid", "user.account_id", "organization.id", "user.id",
}
SECRET_KEY_RE = re.compile(r"(TOKEN|KEY|SECRET|PASSWORD|PASSWD|AUTH|HEADERS|CREDENTIAL)", re.I)
REDACTED = "<REDACTED>"

# Acciones permitidas sobre el colector: lista blanca fija, sin shell.
COMPOSE_ACTIONS = {
    "start": ["up", "-d"],
    "stop": ["stop"],
    "pause": ["pause"],
    "unpause": ["unpause"],
    "restart": ["restart"],
}


# ---------------------------------------------------------------- parsing OTLP
def otlp_value(v):
    """Convierte un AnyValue de OTLP/JSON en un valor Python."""
    if not isinstance(v, dict) or not v:
        return None
    if "stringValue" in v:
        return v["stringValue"]
    if "intValue" in v:
        try:
            return int(v["intValue"])
        except (TypeError, ValueError):
            return None
    if "doubleValue" in v:
        return float(v["doubleValue"])
    if "boolValue" in v:
        return bool(v["boolValue"])
    if "arrayValue" in v:
        return [otlp_value(x) for x in v["arrayValue"].get("values", [])]
    if "kvlistValue" in v:
        return attrs_to_dict(v["kvlistValue"].get("values", []))
    return None


def attrs_to_dict(attrs):
    out = {}
    for a in attrs or []:
        k = a.get("key")
        if k is not None:
            out[k] = otlp_value(a.get("value"))
    return out


def num(x, default=0):
    if x is None:
        return default
    try:
        return float(x)
    except (TypeError, ValueError):
        return default


def ns_to_dt(ns):
    try:
        return datetime.fromtimestamp(int(ns) / 1e9)
    except (TypeError, ValueError, OSError):
        return None


def iso_to_dt(s):
    if not s:
        return None
    try:
        d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        return d.astimezone().replace(tzinfo=None)  # hora local
    except ValueError:
        return None


def iter_jsonl(path):
    """Lee un .jsonl en streaming; ignora líneas corruptas o truncadas."""
    if not path.exists():
        return
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                yield json.loads(line)
            except json.JSONDecodeError:
                continue


# ------------------------------------------------------------------ usuarios
_salt = None
_pseudo_cache = {}


def get_salt():
    """Sal aleatoria persistente (data/.salt, permisos 600) para los seudónimos."""
    global _salt
    if _salt is None:
        try:
            _salt = SALT_FILE.read_text(encoding="utf-8").strip()
        except FileNotFoundError:
            _salt = ""
        if not _salt:
            _salt = secrets.token_hex(16)
            DATA.mkdir(parents=True, exist_ok=True)
            fd = os.open(SALT_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(_salt + "\n")
        try:
            os.chmod(SALT_FILE, 0o600)
        except OSError:
            pass
    return _salt


def user_of(a, users):
    """Seudónimo estable usr-xxxxxxxx del usuario de un registro; anota pseudo → identificador."""
    ident = a.get("user.email") or a.get("user.account_uuid") or a.get("user.id") or "desconocido"
    ident = str(ident)
    pseudo = _pseudo_cache.get(ident)
    if pseudo is None:
        pseudo = "usr-" + hashlib.sha256((get_salt() + ident).encode("utf-8")).hexdigest()[:8]
        _pseudo_cache[ident] = pseudo
    users.setdefault(pseudo, ident)
    return pseudo


def clean(attrs):
    return {k: v for k, v in attrs.items() if k not in PRIVATE_ATTRS}


def project_of(a, repos, ts):
    """Clave del repositorio de un registro (o None); anota nombre, propietario, URL y primer ts."""
    key = projects.repo_key(a)
    if key is None:
        return None
    r = repos.setdefault(key, {"name": str(a["vcs.repository.name"]).strip(), "first": ts,
                               "owners": set(), "urls": set()})
    r["first"] = min(r["first"], ts)
    if a.get("vcs.owner.name"):
        r["owners"].add(str(a["vcs.owner.name"]))
    if a.get("vcs.repository.url.full"):
        r["urls"].add(str(a["vcs.repository.url.full"]))
    return key


def parse_logs(path, users, meta, repos):
    """meta: seudónimo → {plan, plan_ts, first}: plan detectado (anthropic.plan) y primer día visto.
    Las filas llevan en "project" la clave real del repositorio: load_all la sustituye."""
    requests, prompts, tools, errors = [], [], [], []
    for doc in iter_jsonl(path):
        for rl in doc.get("resourceLogs", []):
            for sl in rl.get("scopeLogs", []):
                for rec in sl.get("logRecords", []):
                    a = attrs_to_dict(rec.get("attributes"))
                    res = attrs_to_dict((rl.get("resource") or {}).get("attributes"))
                    name = a.get("event.name") or (rec.get("body") or {}).get("stringValue", "")
                    name = name.replace("claude_code.", "")
                    dt = iso_to_dt(a.get("event.timestamp")) or ns_to_dt(rec.get("timeUnixNano"))
                    if dt is None:
                        continue
                    ts = dt.isoformat(timespec="seconds")
                    sid = a.get("session.id")
                    user = user_of(a, users)
                    project = project_of({**res, **a}, repos, ts)
                    um = meta.setdefault(user, {"plan": None, "plan_ts": "", "first": ts[:10]})
                    if ts[:10] < um["first"]:
                        um["first"] = ts[:10]
                    if a.get("anthropic.plan") and ts >= um["plan_ts"]:
                        um["plan"], um["plan_ts"] = str(a.get("anthropic.plan")), ts
                    if name == "api_request":
                        requests.append({
                            "ts": ts,
                            "model": a.get("model") or "desconocido",
                            "input": int(num(a.get("input_tokens"))),
                            "output": int(num(a.get("output_tokens"))),
                            "cache_read": int(num(a.get("cache_read_tokens"))),
                            "cache_creation": int(num(a.get("cache_creation_tokens"))),
                            # Desglose de escritura en caché por duración (None si no viene).
                            "cache_5m": None if a.get("cache_creation_5m_tokens") is None else int(num(a.get("cache_creation_5m_tokens"))),
                            "cache_1h": None if a.get("cache_creation_1h_tokens") is None else int(num(a.get("cache_creation_1h_tokens"))),
                            "cost_cc": num(a.get("cost_usd"), None),  # None si no viene
                            "duration_ms": num(a.get("duration_ms")),
                            "ttft_ms": num(a.get("ttft_ms"), None),
                            "session": sid,
                            "source": a.get("query_source") or "—",
                            "effort": a.get("effort"),
                            "prompt_id": a.get("prompt.id"),
                            "speed": a.get("speed"),
                            "user": user,
                            "project": project,
                        })
                    elif name == "api_error":
                        errors.append({
                            "ts": ts, "model": a.get("model"), "session": sid,
                            "status": a.get("status_code"), "error": a.get("error"),
                            "duration_ms": num(a.get("duration_ms")),
                            "user": user,
                            "project": project,
                        })
                    elif name == "user_prompt":
                        text = a.get("prompt")
                        if text == REDACTED:
                            text = None
                        prompts.append({
                            "ts": ts, "session": sid, "prompt_id": a.get("prompt.id"),
                            "length": int(num(a.get("prompt_length"))),
                            "text": text,
                            "user": user,
                            "project": project,
                        })
                    elif name in ("tool_result", "tool_decision"):
                        tools.append({
                            "ts": ts, "event": name, "session": sid,
                            "tool": a.get("tool_name"),
                            "success": a.get("success"),
                            "decision": a.get("decision"),
                            "source": a.get("source"),
                            "duration_ms": num(a.get("duration_ms"), None),
                            "user": user,
                            "project": project,
                        })
    return requests, prompts, tools, errors


METRIC_MAP = {
    "claude_code.session.count": "sessions",
    "claude_code.active_time.total": "active_time_s",
    "claude_code.commit.count": "commits",
    "claude_code.pull_request.count": "prs",
    "claude_code.cost.usage": "cost_metric",
    "claude_code.token.usage": "tokens_metric",
    "claude_code.code_edit_tool.decision": "edit_decisions",
}


def new_day():
    return {
        "sessions": 0, "active_time_s": 0, "active_user_s": 0, "active_cli_s": 0,
        "commits": 0, "prs": 0, "lines_added": 0, "lines_removed": 0,
        "edits_accept": 0, "edits_reject": 0,
    }


def parse_metrics(path, users, repos):
    """Agrega las métricas (temporalidad delta) por día local, en total y por usuario."""
    daily, by_user = {}, {}
    for doc in iter_jsonl(path):
        for rm in doc.get("resourceMetrics", []):
            for sm in rm.get("scopeMetrics", []):
                for m in sm.get("metrics", []):
                    name = m.get("name", "")
                    body = m.get("sum") or m.get("gauge") or {}
                    for dp in body.get("dataPoints", []):
                        dt = ns_to_dt(dp.get("timeUnixNano"))
                        if dt is None:
                            continue
                        val = num(dp.get("asDouble", dp.get("asInt")))
                        a = attrs_to_dict(dp.get("attributes"))
                        day = dt.date().isoformat()
                        full = {**attrs_to_dict((rm.get("resource") or {}).get("attributes")), **a}
                        user = user_of(full, users)
                        project_of(full, repos, dt.isoformat(timespec="seconds"))  # solo para el orden de aparición
                        for d in (daily.setdefault(day, new_day()),
                                  by_user.setdefault(user, {}).setdefault(day, new_day())):
                            add_metric(d, name, a, val)
    return daily, by_user


def add_metric(d, name, a, val):
    if name == "claude_code.lines_of_code.count":
        key = "lines_added" if a.get("type") == "added" else "lines_removed"
        d[key] += val
    elif name == "claude_code.active_time.total":
        d["active_time_s"] += val
        if a.get("type") == "user":
            d["active_user_s"] += val
        elif a.get("type") == "cli":
            d["active_cli_s"] += val
    elif name == "claude_code.code_edit_tool.decision":
        if a.get("decision") == "accept":
            d["edits_accept"] += val
        else:
            d["edits_reject"] += val
    elif name in METRIC_MAP and METRIC_MAP[name] in d:
        d[METRIC_MAP[name]] += val


_cache = {"key": None, "value": None}
_cache_lock = threading.Lock()


def load_all():
    """Parsea los ficheros con caché por (mtime, tamaño)."""
    def sig(p):
        try:
            s = p.stat()
            return (s.st_mtime_ns, s.st_size)
        except FileNotFoundError:
            return None
    key = (sig(LOGS_FILE), sig(METRICS_FILE))
    with _cache_lock:
        if _cache["key"] == key:
            return _cache["value"]
        users, meta, repos = {}, {}, {}
        requests, prompts, tools, errors = parse_logs(LOGS_FILE, users, meta, repos)
        daily, by_user = parse_metrics(METRICS_FILE, users, repos)
        pseudo = projects.assign(DATA, {k: r["first"] for k, r in repos.items()})
        for row in (*requests, *prompts, *tools, *errors):
            row["project"] = pseudo.get(row["project"])
        value = {"requests": requests, "prompts": prompts, "tools": tools,
                 "errors": errors, "metrics_daily": daily, "metrics_daily_by_user": by_user,
                 "users": users, "meta": meta, "repos": repos,
                 "projects": {pseudo[k]: r["name"] for k, r in repos.items()}}
        _cache.update(key=key, value=value)
        return value


def in_range(ts, d_from, d_to):
    day = ts[:10]
    return (d_from is None or day >= d_from) and (d_to is None or day <= d_to)


def valid_day(s):
    if not s:
        return None
    try:
        return date.fromisoformat(s).isoformat()
    except ValueError:
        return None


def api_data(qs):
    d_from = valid_day(qs.get("from", [None])[0])
    d_to = valid_day(qs.get("to", [None])[0])
    data = load_all()
    pricing = load_pricing()
    t_day = date.today().isoformat()
    # Coste de cada consulta: el que envía Claude Code; la tabla de precios solo si falta.
    meta = data["meta"]
    modes = {u: user_billing(pricing, u, meta.get(u, {}).get("plan")) for u in data["users"]}
    priced = []
    for r in data["requests"]:
        cost, source = price_request(pricing, r)
        b = modes.get(r["user"]) or {"mode": "api", "plan": None}
        plan = pricing["plans"].get(b["plan"] or "") or {}
        billed = b["mode"] == "api" or bool(plan.get("plus_api"))
        priced.append({**r, "cost": cost, "cost_cc": r["cost_cc"] or 0.0, "price_source": source, "billed_api": billed})
    filt = lambda rows: [r for r in rows if in_range(r["ts"], d_from, d_to)]
    reqs = filt(priced)

    # Serie diaria completa (sin filtro de fechas) para la previsión, con todos los días
    # desde el primero con datos hasta hoy: el coste real incluye la cuota de los días sin uso.
    all_daily = {}
    first_day = min((r["ts"][:10] for r in priced), default=None)
    if first_day:
        for dd in day_iter(first_day, max(t_day, first_day)):
            all_daily[dd] = {"cost": 0.0, "cost_cc": 0.0, "real_cost": 0.0, "requests": 0, "tokens": 0}
    for r in priced:
        d = all_daily.setdefault(r["ts"][:10], {"cost": 0.0, "cost_cc": 0.0, "real_cost": 0.0, "requests": 0, "tokens": 0})
        d["cost"] += r["cost"]
        d["cost_cc"] += r["cost_cc"]
        if r["billed_api"]:
            d["real_cost"] += r["cost"]
        d["requests"] += 1
        d["tokens"] += r["input"] + r["output"] + r["cache_read"] + r["cache_creation"]
    for u, b in modes.items():
        fee = daily_fee(pricing, b)
        first = meta.get(u, {}).get("first")
        if fee and first:
            for dd, d in all_daily.items():
                if dd >= first:
                    d["real_cost"] += fee

    prompts = filt(data["prompts"])
    day_ok = lambda k: (d_from is None or k >= d_from) and (d_to is None or k <= d_to)
    return {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "range": {"from": d_from, "to": d_to},
        "requests": reqs,
        "prompts": prompts,
        "prompt_text_available": any(p["text"] for p in data["prompts"]),
        "tools": filt(data["tools"]),
        "errors": filt(data["errors"]),
        "metrics_daily": {k: v for k, v in data["metrics_daily"].items() if day_ok(k)},
        "metrics_daily_by_user": {u: {k: v for k, v in days.items() if day_ok(k)}
                                  for u, days in data["metrics_daily_by_user"].items()},
        # Seudónimo → identificador real (email si existe). Solo sale hacia 127.0.0.1.
        "users": data["users"],
        # Nombre ficticio → nombre del repositorio. Igual que users: solo hacia 127.0.0.1.
        "projects": data["projects"],
        "billing": billing_summary(pricing, modes, meta, reqs, filt(data["errors"]), d_from, d_to, t_day),
        "pricing_meta": {
            "unpriced_models": sorted({r["model"] for r in reqs if r["price_source"] == "none"}),
            "plans": {k: {"label": v.get("label") or k, "monthly_usd": v.get("monthly_usd"), "plus_api": bool(v.get("plus_api"))}
                      for k, v in pricing["plans"].items()},
        },
        "all_daily": all_daily,
        "first_day": first_day,
    }


def day_iter(d_from, d_to):
    d, end = date.fromisoformat(d_from), date.fromisoformat(d_to)
    while d <= end:
        yield d.isoformat()
        d = date.fromordinal(d.toordinal() + 1)


# ------------------------------------------------------------------ precios y facturación
PRICE_FIELDS = ("input", "output", "cache_read", "cache_write_5m", "cache_write_1h")
MODEL_KEY_RE = re.compile(r"^[a-z0-9][a-z0-9._\-]{0,80}$")
PLAN_KEY_RE = re.compile(r"^[a-z0-9][a-z0-9_\-]{0,40}$")
PSEUDO_RE = re.compile(r"^usr-[0-9a-f]{8}$")
_pricing_lock = threading.Lock()


def read_json(path):
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def load_pricing():
    """pricing.json en uso; si no existe, se crea a partir de pricing.defaults.json."""
    with _pricing_lock:
        if not PRICING_FILE.exists():
            write_json_atomic(PRICING_FILE, read_json(PRICING_DEFAULTS), backup=False)
        try:
            doc = read_json(PRICING_FILE)
            errs = validate_pricing(doc)
            if errs:
                raise ValueError("; ".join(errs))
            return doc
        except (OSError, ValueError) as e:  # fichero dañado: se usan los oficiales sin tocar el fichero
            sys.stderr.write(f"pricing.json no válido ({e}); se usan los precios por defecto\n")
            return read_json(PRICING_DEFAULTS)


def write_json_atomic(path, doc, backup=True):
    """Escritura atómica (fichero temporal + rename) con copia .bak del anterior."""
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
        fh.flush()
        os.fsync(fh.fileno())
    if backup and path.exists():
        shutil.copy2(path, path.with_suffix(path.suffix + ".bak"))
    os.replace(tmp, path)


def _price(v, where, errs, allow_null=True):
    if v is None and allow_null:
        return
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v or v < 0 or v > 1e6:
        errs.append(f"{where}: debe ser un número ≥ 0" + (" o vacío" if allow_null else ""))


def _text(v, where, errs, maxlen=300):
    if v is not None and (not isinstance(v, str) or len(v) > maxlen):
        errs.append(f"{where}: texto de hasta {maxlen} caracteres")


def validate_pricing(doc):
    errs = []
    if not isinstance(doc, dict):
        return ["el documento debe ser un objeto JSON"]
    allowed_top = {"version", "currency", "note", "models", "plans", "plan_map", "users"}
    for k in doc:
        if k not in allowed_top:
            errs.append(f"clave no permitida: {k}")
    if doc.get("currency", "USD") != "USD":
        errs.append("currency: solo se admite USD")
    models, plans = doc.get("models"), doc.get("plans")
    if not isinstance(models, dict) or not isinstance(plans, dict):
        return errs + ["models y plans deben ser objetos"]
    if len(models) > 200 or len(plans) > 50:
        errs.append("demasiados modelos o planes")
    for key, m in models.items():
        w = f"models.{key}"
        if not MODEL_KEY_RE.match(str(key)):
            errs.append(f"{w}: id de modelo no válido")
        if not isinstance(m, dict):
            errs.append(f"{w}: debe ser un objeto"); continue
        for k in m:
            if k not in (*PRICE_FIELDS, "label", "source", "checked", "fast_multiplier", "long_context"):
                errs.append(f"{w}.{k}: clave no permitida")
        for f in PRICE_FIELDS:
            _price(m.get(f), f"{w}.{f}", errs)
        fm = m.get("fast_multiplier")
        if fm is not None:
            _price(fm, f"{w}.fast_multiplier", errs)
            if isinstance(fm, (int, float)) and not isinstance(fm, bool) and fm < 1:
                errs.append(f"{w}.fast_multiplier: debe ser ≥ 1")
        lc = m.get("long_context")
        if lc is not None:
            if not isinstance(lc, dict):
                errs.append(f"{w}.long_context: debe ser un objeto")
            else:
                th = lc.get("threshold_tokens")
                if isinstance(th, bool) or not isinstance(th, int) or th <= 0:
                    errs.append(f"{w}.long_context.threshold_tokens: entero > 0")
                for f in PRICE_FIELDS:
                    _price(lc.get(f), f"{w}.long_context.{f}", errs)
                for k in lc:
                    if k not in (*PRICE_FIELDS, "threshold_tokens"):
                        errs.append(f"{w}.long_context.{k}: clave no permitida")
        for f in ("label", "source", "checked"):
            _text(m.get(f), f"{w}.{f}", errs)
    for key, p in plans.items():
        w = f"plans.{key}"
        if not PLAN_KEY_RE.match(str(key)):
            errs.append(f"{w}: id de plan no válido")
        if not isinstance(p, dict):
            errs.append(f"{w}: debe ser un objeto"); continue
        for k in p:
            if k not in ("label", "monthly_usd", "plus_api", "note", "source", "checked"):
                errs.append(f"{w}.{k}: clave no permitida")
        _price(p.get("monthly_usd"), f"{w}.monthly_usd", errs)
        if not isinstance(p.get("plus_api", False), bool):
            errs.append(f"{w}.plus_api: true o false")
        for f in ("label", "note", "source", "checked"):
            _text(p.get(f), f"{w}.{f}", errs)
    pm = doc.get("plan_map", {})
    if not isinstance(pm, dict) or any(not isinstance(v, str) for v in pm.values()):
        errs.append("plan_map: objeto plan detectado → id de plan")
    users = doc.get("users", {})
    if not isinstance(users, dict):
        errs.append("users: debe ser un objeto")
    else:
        if len(users) > 5000:
            errs.append("users: demasiados usuarios")
        for u, b in users.items():
            w = f"users.{u}"
            if not PSEUDO_RE.match(str(u)):
                errs.append(f"{w}: solo seudónimos usr-xxxxxxxx (nunca emails)")
            if not isinstance(b, dict) or b.get("mode") not in ("api", "subscription"):
                errs.append(f"{w}.mode: api o subscription"); continue
            if b.get("mode") == "subscription" and b.get("plan") not in plans:
                errs.append(f"{w}.plan: debe ser uno de los planes definidos")
            for k in b:
                if k not in ("mode", "plan"):
                    errs.append(f"{w}.{k}: clave no permitida")
    return errs


def price_request(pricing, r):
    """Coste USD de una consulta. Devuelve (coste, origen): "claude_code" si el evento trae cost_usd,
    "table" si se calcula con la tabla de precios y "none" si no hay ni una cosa ni la otra."""
    if r["cost_cc"] is not None:
        return r["cost_cc"], "claude_code"
    m = pricing["models"].get(r["model"])
    if not m:
        return 0.0, "none"
    tier = m
    lc = m.get("long_context")
    prompt_tokens = r["input"] + r["cache_read"] + r["cache_creation"]
    if lc and prompt_tokens > lc.get("threshold_tokens", 0):
        tier = lc
    if any(tier.get(f) is None for f in PRICE_FIELDS):
        return 0.0, "none"  # precio sin confirmar
    if r.get("cache_5m") is not None or r.get("cache_1h") is not None:
        c5, c1 = r.get("cache_5m") or 0, r.get("cache_1h") or 0
    else:
        c5, c1 = r["cache_creation"], 0
    cost = (r["input"] * tier["input"] + r["output"] * tier["output"] + r["cache_read"] * tier["cache_read"]
            + c5 * tier["cache_write_5m"] + c1 * tier["cache_write_1h"]) / 1e6
    if r.get("speed") == "fast":
        cost *= m.get("fast_multiplier") or 1
    return cost, "table"


def user_billing(pricing, user, detected):
    """Modo de facturación de un usuario: el guardado en pricing.json o el deducido de anthropic.plan."""
    saved = pricing.get("users", {}).get(user)
    if saved:
        return {"mode": saved["mode"], "plan": saved.get("plan") if saved["mode"] == "subscription" else None,
                "source": "manual", "detected": detected}
    plan = pricing.get("plan_map", {}).get(str(detected or "").lower())
    if plan and plan in pricing["plans"]:
        return {"mode": "subscription", "plan": plan, "source": "detectado", "detected": detected}
    return {"mode": "api", "plan": None, "source": "por defecto", "detected": detected}


def daily_fee(pricing, b):
    """Cuota diaria en USD: mensual × 12 / 365 (0 si el usuario paga por API)."""
    if b["mode"] != "subscription":
        return 0.0
    return num((pricing["plans"].get(b["plan"]) or {}).get("monthly_usd")) * 12 / 365


def billing_summary(pricing, modes, meta, reqs, errors, d_from, d_to, t_day):
    """Coste real por usuario en el rango: cuota prorrateada (suscripción) o consumo (API)."""
    out, tot = {}, {"real_cost": 0.0, "api_value": 0.0, "cost_cc": 0.0, "subscription": 0.0, "api_billed": 0.0}
    by_user = {}
    for r in reqs:
        by_user.setdefault(r["user"], []).append(r)
    rl = {}
    for e in errors:
        if str(e.get("status")) == "429":
            rl[e["user"]] = rl.get(e["user"], 0) + 1
    for u, b in modes.items():
        rs = by_user.get(u, [])
        first = meta.get(u, {}).get("first")
        start = max(x for x in (d_from, first) if x) if (d_from or first) else None
        end = min(x for x in (d_to, t_day) if x)
        days = (date.fromisoformat(end) - date.fromisoformat(start)).days + 1 if start and start <= end else 0
        fee_day = daily_fee(pricing, b)
        sub = fee_day * days
        api_value = sum(r["cost"] for r in rs)
        api_billed = sum(r["cost"] for r in rs if r["billed_api"])
        real = sub + api_billed
        if not rs and not sub:
            continue
        plan = pricing["plans"].get(b["plan"] or "") or {}
        out[u] = {**b, "plan_label": plan.get("label"), "monthly_usd": plan.get("monthly_usd"),
                  "plus_api": bool(plan.get("plus_api")), "days_billed": days,
                  "subscription_cost": sub, "api_value": api_value, "api_billed": api_billed,
                  "cost_cc": sum(r["cost_cc"] for r in rs), "real_cost": real,
                  "rate_limited": rl.get(u, 0)}
        tot["real_cost"] += real
        tot["api_value"] += api_value
        tot["cost_cc"] += out[u]["cost_cc"]
        tot["subscription"] += sub
        tot["api_billed"] += api_billed
    return {"users": out, "totals": tot,
            "method": "Cuota mensual × 12 / 365 por cada día del rango desde el primer día con datos del usuario hasta hoy; "
                      "uso por API con el coste que envía Claude Code (tabla de precios si falta)."}


def pricing_payload():
    data = load_all()
    detected = {u: m.get("plan") for u, m in data["meta"].items()}
    pricing = load_pricing()
    seen_models = sorted({r["model"] for r in data["requests"]})
    return {"pricing": pricing, "defaults": read_json(PRICING_DEFAULTS), "detected_plans": detected,
            "users": data["users"], "seen_models": seen_models,
            "billing": {u: user_billing(pricing, u, p) for u, p in detected.items()}}


# ------------------------------------------------------------------ colector
def compose(args, timeout=60):
    try:
        p = subprocess.run(["docker", "compose", *args], cwd=BASE, capture_output=True,
                           text=True, timeout=timeout)
        return p.returncode, p.stdout, p.stderr
    except FileNotFoundError:
        return 127, "", "docker no está instalado o no está en el PATH"
    except subprocess.TimeoutExpired:
        return 124, "", "tiempo de espera agotado"


def dir_size(path):
    total, newest = 0, 0
    for root, _, files in os.walk(path):
        for f in files:
            try:
                s = os.stat(os.path.join(root, f))
            except OSError:
                continue
            total += s.st_size
            newest = max(newest, s.st_mtime)
    return total, newest


def collector_status():
    code, out, err = compose(["ps", "--all", "--format", "json"], timeout=20)
    containers = []
    if code == 0:
        out = out.strip()
        try:
            parsed = json.loads(out) if out.startswith("[") else [json.loads(l) for l in out.splitlines() if l.strip()]
        except json.JSONDecodeError:
            parsed = []
        for c in parsed:
            containers.append({
                "name": c.get("Name"), "service": c.get("Service"), "image": c.get("Image"),
                "state": c.get("State"), "status": c.get("Status"), "ports": c.get("Publishers") or c.get("Ports"),
                "created": c.get("CreatedAt"),
            })
    files = []
    for p in (LOGS_FILE, METRICS_FILE):
        if p.exists():
            s = p.stat()
            files.append({"name": p.name, "size": s.st_size,
                          "modified": datetime.fromtimestamp(s.st_mtime).isoformat(timespec="seconds")})
    total, newest = dir_size(DATA) if DATA.exists() else (0, 0)
    archives = sorted([d.name for d in (DATA / "archive").iterdir()] if (DATA / "archive").exists() else [])
    state = containers[0]["state"] if containers else "absent"
    return {
        "ok": code == 0, "error": err.strip() if code else None,
        "state": state, "containers": containers, "files": files,
        "data_size": total,
        "last_write": datetime.fromtimestamp(newest).isoformat(timespec="seconds") if newest else None,
        "archives": archives,
    }


def collector_rotate():
    """Detiene el colector, mueve los .jsonl a data/archive/<marca>/ y lo arranca de nuevo."""
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    dest = DATA / "archive" / stamp
    log = []
    code, out, err = compose(["stop"])
    log.append(f"stop → {code} {err.strip()}")
    moved = []
    dest.mkdir(parents=True, exist_ok=True)
    for p in (LOGS_FILE, METRICS_FILE):
        if p.exists():
            shutil.move(str(p), str(dest / p.name))
            moved.append(p.name)
    code2, out2, err2 = compose(["up", "-d"])
    log.append(f"up -d → {code2} {err2.strip()}")
    return {"ok": code2 == 0, "archive": f"data/archive/{stamp}", "moved": moved, "log": "\n".join(log)}


# ------------------------------------------------------------------ settings
def mask_secrets(obj, path=""):
    if isinstance(obj, dict):
        return {k: ("••••••" if (SECRET_KEY_RE.search(k) and isinstance(v, str)) else mask_secrets(v, k))
                for k, v in obj.items()}
    if isinstance(obj, list):
        return [mask_secrets(v) for v in obj]
    return obj


def read_settings(path):
    if not path.exists():
        return {"path": str(path), "exists": False}
    try:
        raw = path.read_text(encoding="utf-8")
        parsed = json.loads(raw)
        return {"path": str(path).replace(str(Path.home()), "~"), "exists": True,
                "settings": mask_secrets(parsed)}
    except (OSError, json.JSONDecodeError) as e:
        return {"path": str(path), "exists": True, "error": str(e)}


# ------------------------------------------------------------------ servidor
class Handler(SimpleHTTPRequestHandler):
    server_version = "ia-metrics/1.0"

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(WEB), **kw)

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        else:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_json(self, obj, status=HTTPStatus.OK):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def local_request(self):
        allowed = {f"127.0.0.1:{PORT}", f"localhost:{PORT}", f"ia-metrics.localhost:{PORT}"}
        if self.headers.get("Host") not in allowed:
            return False
        origin = self.headers.get("Origin")
        if origin and urlparse(origin).netloc not in allowed:
            return False
        return True

    def do_GET(self):
        if not self.local_request():
            return self.send_json({"error": "host no permitido"}, HTTPStatus.FORBIDDEN)
        u = urlparse(self.path)
        qs = parse_qs(u.query)
        try:
            if u.path == "/api/data":
                return self.send_json(api_data(qs))
            if u.path == "/api/collector/status":
                return self.send_json(collector_status())
            if u.path == "/api/collector/logs":
                try:
                    tail = max(1, min(2000, int(qs.get("tail", ["100"])[0])))
                except ValueError:
                    tail = 100
                code, out, err = compose(["logs", "--no-color", "--tail", str(tail)], timeout=20)
                return self.send_json({"ok": code == 0, "logs": out or err})
            if u.path == "/api/pricing":
                return self.send_json(pricing_payload())
            if u.path == "/api/settings":
                return self.send_json({"user": read_settings(USER_SETTINGS),
                                       "managed": read_settings(MANAGED_SETTINGS)})
            if u.path.startswith("/api/"):
                return self.send_json({"error": "no encontrado"}, HTTPStatus.NOT_FOUND)
        except Exception as e:  # noqa: BLE001 - la API nunca debe tumbar el servidor
            return self.send_json({"error": str(e)}, HTTPStatus.INTERNAL_SERVER_ERROR)
        return super().do_GET()

    def do_PUT(self):
        if not self.local_request():
            return self.send_json({"error": "origen no permitido"}, HTTPStatus.FORBIDDEN)
        if urlparse(self.path).path != "/api/pricing":
            return self.send_json({"error": "no encontrado"}, HTTPStatus.NOT_FOUND)
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip()
        if ctype != "application/json":
            return self.send_json({"error": "Content-Type debe ser application/json"}, HTTPStatus.UNSUPPORTED_MEDIA_TYPE)
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if length <= 0 or length > 512 * 1024:
            return self.send_json({"error": "cuerpo vacío o demasiado grande"}, HTTPStatus.BAD_REQUEST)
        try:
            doc = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return self.send_json({"error": "JSON no válido"}, HTTPStatus.BAD_REQUEST)
        errs = validate_pricing(doc)
        if errs:
            return self.send_json({"error": "Datos no válidos", "details": errs[:30]}, HTTPStatus.BAD_REQUEST)
        doc["currency"] = "USD"
        with _pricing_lock:
            write_json_atomic(PRICING_FILE, doc)
        return self.send_json({"ok": True, **pricing_payload()})

    def do_POST(self):
        if not self.local_request():
            return self.send_json({"error": "origen no permitido"}, HTTPStatus.FORBIDDEN)
        u = urlparse(self.path)
        m = re.fullmatch(r"/api/collector/(\w+)", u.path)
        if not m:
            return self.send_json({"error": "no encontrado"}, HTTPStatus.NOT_FOUND)
        action = m.group(1)
        if action == "rotate":
            return self.send_json(collector_rotate())
        if action not in COMPOSE_ACTIONS:
            return self.send_json({"error": "acción no permitida"}, HTTPStatus.BAD_REQUEST)
        code, out, err = compose(COMPOSE_ACTIONS[action])
        return self.send_json({"ok": code == 0, "action": action, "output": (out + err).strip()},
                              HTTPStatus.OK if code == 0 else HTTPStatus.INTERNAL_SERVER_ERROR)


def main():
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Panel IA metrics en http://{HOST}:{PORT}/", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
