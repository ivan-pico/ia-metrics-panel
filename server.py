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
WEB = BASE / "web"
DATA = BASE / "data"
LOGS_FILE = DATA / "logs.jsonl"
METRICS_FILE = DATA / "metrics.jsonl"
USER_SETTINGS = Path.home() / ".claude" / "settings.json"
SALT_FILE = DATA / ".salt"
MANAGED_SETTINGS = Path("/etc/claude-code/managed-settings.json")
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


def parse_logs(path, users):
    requests, prompts, tools, errors = [], [], [], []
    for doc in iter_jsonl(path):
        for rl in doc.get("resourceLogs", []):
            for sl in rl.get("scopeLogs", []):
                for rec in sl.get("logRecords", []):
                    a = attrs_to_dict(rec.get("attributes"))
                    name = a.get("event.name") or (rec.get("body") or {}).get("stringValue", "")
                    name = name.replace("claude_code.", "")
                    dt = iso_to_dt(a.get("event.timestamp")) or ns_to_dt(rec.get("timeUnixNano"))
                    if dt is None:
                        continue
                    ts = dt.isoformat(timespec="seconds")
                    sid = a.get("session.id")
                    user = user_of(a, users)
                    if name == "api_request":
                        requests.append({
                            "ts": ts,
                            "model": a.get("model") or "desconocido",
                            "input": int(num(a.get("input_tokens"))),
                            "output": int(num(a.get("output_tokens"))),
                            "cache_read": int(num(a.get("cache_read_tokens"))),
                            "cache_creation": int(num(a.get("cache_creation_tokens"))),
                            "cost": num(a.get("cost_usd")),
                            "duration_ms": num(a.get("duration_ms")),
                            "ttft_ms": num(a.get("ttft_ms"), None),
                            "session": sid,
                            "source": a.get("query_source") or "—",
                            "effort": a.get("effort"),
                            "prompt_id": a.get("prompt.id"),
                            "speed": a.get("speed"),
                            "user": user,
                        })
                    elif name == "api_error":
                        errors.append({
                            "ts": ts, "model": a.get("model"), "session": sid,
                            "status": a.get("status_code"), "error": a.get("error"),
                            "duration_ms": num(a.get("duration_ms")),
                            "user": user,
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


def parse_metrics(path, users):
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
                        user = user_of({**attrs_to_dict((rm.get("resource") or {}).get("attributes")), **a}, users)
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
        users = {}
        requests, prompts, tools, errors = parse_logs(LOGS_FILE, users)
        daily, by_user = parse_metrics(METRICS_FILE, users)
        value = {"requests": requests, "prompts": prompts, "tools": tools,
                 "errors": errors, "metrics_daily": daily, "metrics_daily_by_user": by_user,
                 "users": users}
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
    filt = lambda rows: [r for r in rows if in_range(r["ts"], d_from, d_to)]
    # Serie diaria completa (sin filtro) para la previsión.
    all_daily = {}
    for r in data["requests"]:
        d = all_daily.setdefault(r["ts"][:10], {"cost": 0.0, "requests": 0, "tokens": 0})
        d["cost"] += r["cost"]
        d["requests"] += 1
        d["tokens"] += r["input"] + r["output"] + r["cache_read"] + r["cache_creation"]
    prompts = filt(data["prompts"])
    day_ok = lambda k: (d_from is None or k >= d_from) and (d_to is None or k <= d_to)
    return {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "range": {"from": d_from, "to": d_to},
        "requests": filt(data["requests"]),
        "prompts": prompts,
        "prompt_text_available": any(p["text"] for p in data["prompts"]),
        "tools": filt(data["tools"]),
        "errors": filt(data["errors"]),
        "metrics_daily": {k: v for k, v in data["metrics_daily"].items() if day_ok(k)},
        "metrics_daily_by_user": {u: {k: v for k, v in days.items() if day_ok(k)}
                                  for u, days in data["metrics_daily_by_user"].items()},
        # Seudónimo → identificador real (email si existe). Solo sale hacia 127.0.0.1.
        "users": data["users"],
        "all_daily": all_daily,
        "first_day": min(all_daily) if all_daily else None,
    }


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
        allowed = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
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
            if u.path == "/api/settings":
                return self.send_json({"user": read_settings(USER_SETTINGS),
                                       "managed": read_settings(MANAGED_SETTINGS)})
            if u.path.startswith("/api/"):
                return self.send_json({"error": "no encontrado"}, HTTPStatus.NOT_FOUND)
        except Exception as e:  # noqa: BLE001 - la API nunca debe tumbar el servidor
            return self.send_json({"error": str(e)}, HTTPStatus.INTERNAL_SERVER_ERROR)
        return super().do_GET()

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
