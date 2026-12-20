#!/usr/bin/env python3
"""Imputa el consumo de Claude Code (telemetría OTEL) a tareas del planner.

Sin dependencias (stdlib). Lee data/logs.jsonl de forma incremental (offset en
bytes), agrupa por (tarea, sesión, agente, modelo) y envía un POST por grupo a
<planner>/api/tasks/<CLAVE>/usage. Idempotente: run_id determinista y lote
pendiente que se reprocesa tal cual si el envío se interrumpe.
"""
import argparse
import fcntl
import json
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

BASE = Path(__file__).resolve().parent
HOME = Path.home()
DEFAULT_LOG = BASE / "data" / "logs.jsonl"
DEFAULT_STATE = BASE / "data" / "usage_state.json"
DEFAULT_TASKS = HOME / ".claude" / "tareas"
DEFAULT_PROJECTS = HOME / ".claude" / "projects"
DEFAULT_KEYFILE = HOME / ".config" / "personalplanner" / "apiKey"
PLANNER_URL = "https://planner.gohan.cat"
TASK_RE = re.compile(r"\b[A-Z]{2,10}-\d+\b")
MARK = b"claude_code.api_request"


def _val(v):
    if not isinstance(v, dict) or not v:
        return None
    for k in ("stringValue", "intValue", "doubleValue", "boolValue"):
        if k in v:
            x = v[k]
            if k == "intValue":
                try:
                    return int(x)
                except (TypeError, ValueError):
                    return 0
            if k == "doubleValue":
                return float(x)
            return x
    return None


def _num(x, cast=float):
    try:
        return cast(x)
    except (TypeError, ValueError):
        return cast(0)


def parse_ts(s):
    try:
        d = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def parse_line(line):
    """Devuelve la lista de llamadas (dict plano) de una línea OTLP."""
    if MARK not in line:
        return []
    try:
        doc = json.loads(line)
    except ValueError:
        return []
    out = []
    for rl in doc.get("resourceLogs", []):
        for sl in rl.get("scopeLogs", []):
            for rec in sl.get("logRecords", []):
                if (rec.get("body") or {}).get("stringValue") != "claude_code.api_request":
                    continue
                a = {x.get("key"): _val(x.get("value")) for x in rec.get("attributes", [])}
                out.append({
                    "session": a.get("session.id") or "",
                    "agent_id": a.get("agent_id") or None,
                    "model": a.get("model") or "unknown",
                    "input": _num(a.get("input_tokens"), int),
                    "output": _num(a.get("output_tokens"), int),
                    "cache_read": _num(a.get("cache_read_tokens"), int),
                    "cache_write": _num(a.get("cache_creation_tokens"), int),
                    "cost": _num(a.get("cost_usd")),
                    "ms": _num(a.get("duration_ms")),
                    "ts": parse_ts(a.get("event.timestamp")),
                })
    return out


def read_range(path, start, end=None):
    """Lee líneas completas desde start. Devuelve (llamadas, offset_final)."""
    calls = []
    pos = start
    with open(path, "rb") as f:
        f.seek(start)
        while end is None or pos < end:
            line = f.readline()
            if not line or not line.endswith(b"\n"):
                break  # línea incompleta: se deja para la próxima
            if end is not None and pos + len(line) > end:
                break
            pos += len(line)
            calls.extend(parse_line(line))
    return calls, pos


class TaskResolver:
    def __init__(self, tasks_dir, projects_dir):
        self.tasks_dir = Path(tasks_dir)
        self.projects_dir = Path(projects_dir)
        self._sess = {}
        self._agent = {}

    def session_task(self, session):
        if session not in self._sess:
            t = None
            if session and "/" not in session:
                try:
                    txt = (self.tasks_dir / session).read_text().strip().splitlines()
                    m = TASK_RE.search(txt[0]) if txt else None
                    t = m.group(0) if m else None
                except OSError:
                    pass
            self._sess[session] = t
        return self._sess[session]

    def agent_task(self, session, agent_id):
        key = (session, agent_id)
        if key not in self._agent:
            t = None
            if session and agent_id and "/" not in session + agent_id:
                for p in self.projects_dir.glob(f"*/{session}/subagents/agent-{agent_id}.jsonl"):
                    t = self._first_key(p)
                    break
            self._agent[key] = t
        return self._agent[key]

    @staticmethod
    def _first_key(path):
        # El encargo es el primer mensaje de usuario; antes puede haber adjuntos.
        msg = ""
        try:
            with open(path, "r", encoding="utf-8") as f:
                for _, raw in zip(range(50), f):
                    try:
                        rec = json.loads(raw)
                    except ValueError:
                        continue
                    m = rec.get("message") if isinstance(rec, dict) else None
                    if isinstance(m, dict) and m.get("role") == "user":
                        msg = m.get("content", "")
                        break
        except OSError:
            return None
        if isinstance(msg, list):
            msg = " ".join(b.get("text", "") for b in msg if isinstance(b, dict))
        m = TASK_RE.search(msg if isinstance(msg, str) else "")
        return m.group(0) if m else None

    def resolve(self, call):
        if call["agent_id"]:
            return self.agent_task(call["session"], call["agent_id"]) or self.session_task(call["session"])
        return self.session_task(call["session"])


def aggregate(calls, resolver):
    """Devuelve (grupos por clave, resumen de sin tarea)."""
    groups, none = {}, {"calls": 0, "cost": 0.0}
    for c in calls:
        task = resolver.resolve(c)
        if not task:
            none["calls"] += 1
            none["cost"] += c["cost"]
            continue
        k = (task, c["session"], c["agent_id"] or "main", c["model"])
        g = groups.setdefault(k, {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0,
                                  "cost": 0.0, "ms": 0.0, "calls": 0})
        for f in ("input", "output", "cache_read", "cache_write", "cost", "ms"):
            g[f] += c[f]
        g["calls"] += 1
    return groups, none


def build_payloads(groups, start, end):
    items = []
    for (task, session, agent, model), g in sorted(groups.items()):
        items.append((task, {
            "model": model,
            "input_tokens": g["input"],
            "output_tokens": g["output"],
            "cache_read_tokens": g["cache_read"],
            "cache_write_tokens": g["cache_write"],
            "cost_usd": round(g["cost"], 6),
            "active_seconds": int(round(g["ms"] / 1000)),
            "source": "auto",
            "run_id": f"{session}:{agent}:{model}:{task}:{start}-{end}",
        }))
    return items


def read_key(keyfile):
    return Path(keyfile).read_text().strip()


def post_usage(task, payload, key, base_url=PLANNER_URL):
    req = urllib.request.Request(
        f"{base_url}/api/tasks/{task}/usage",
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        method="POST")
    with urllib.request.urlopen(req, timeout=30) as r:
        body = r.read()
    try:
        return json.loads(body)
    except ValueError:
        return {}


def load_state(path):
    try:
        s = json.loads(Path(path).read_text())
    except (OSError, ValueError):
        s = {}
    return {"offset": int(s.get("offset", 0)), "pending": s.get("pending")}


def save_state(path, state):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(json.dumps(state))
    tmp.replace(p)


def send_batch(items, key, poster, out):
    sent = dup = 0
    for task, payload in items:
        res = poster(task, payload, key)
        if isinstance(res, dict) and res.get("duplicate"):
            dup += 1
        else:
            sent += 1
    return sent, dup


def report(groups, none, dry, out):
    tot = {"input": 0, "output": 0, "cost": 0.0}
    for (task, session, agent, model), g in sorted(groups.items()):
        print(f"{task} {session[:8]} {agent[:8]} {model}: {g['calls']} llamadas, "
              f"in {g['input']} out {g['output']} cr {g['cache_read']} cw {g['cache_write']}, "
              f"${g['cost']:.4f}, {int(round(g['ms'] / 1000))}s", file=out)
        tot["input"] += g["input"]; tot["output"] += g["output"]; tot["cost"] += g["cost"]
    print(f"{'[dry-run] ' if dry else ''}grupos: {len(groups)}, coste imputado ${tot['cost']:.4f}; "
          f"sin tarea: {none['calls']} llamadas (${none['cost']:.4f}), no enviadas", file=out)


def run(args, poster=post_usage, out=sys.stdout):
    log = Path(args.log_file)
    if not log.exists():
        print(f"No existe {log}", file=out)
        return 0
    resolver = TaskResolver(args.tasks_dir, args.projects_dir)
    since, until = parse_ts(args.since) if args.since else None, parse_ts(args.until) if args.until else None
    filtered = bool(args.session or since or until)

    if filtered or args.dry_run:
        # Sin tocar estado: filtros → fichero completo; dry-run sin filtros → tramo pendiente de procesar.
        state = load_state(args.state_file)
        start = 0 if filtered else (state["pending"]["start"] if state["pending"] else min(state["offset"], log.stat().st_size))
        calls, end = read_range(log, start)
        calls = [c for c in calls
                 if (not args.session or c["session"] == args.session)
                 and (not since or (c["ts"] and c["ts"] >= since))
                 and (not until or (c["ts"] and c["ts"] <= until))]
        groups, none = aggregate(calls, resolver)
        report(groups, none, args.dry_run, out)
        if args.dry_run or not filtered:
            return 0
        if not until:
            print("Con filtros, enviar exige --until (tramo fijo, run_id estable)", file=out)
            return 2
        # run_id según los filtros, no según el tamaño del fichero: repetir no duplica.
        label = f"f{args.since or ''}~{args.until}"
        key = read_key(args.key_file)
        try:
            sent, dup = send_batch(build_payloads(groups, label, ""), key, poster, out)
            print(f"enviados {sent}, duplicados {dup}", file=out)
        except Exception as e:  # noqa: BLE001
            print(f"Error de envío: {type(e).__name__}", file=out)
            return 1
        return 0

    # Un solo proceso a la vez (varias sesiones pueden terminar a la vez).
    lock_path = Path(str(args.state_file) + ".lock")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    lock = open(lock_path, "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("Otra ejecución en curso; se recogerá en la siguiente", file=out)
        lock.close()
        return 0
    try:
        return _run_incremental(args, log, resolver, poster, out)
    finally:
        lock.close()


def _run_incremental(args, log, resolver, poster, out):
    state = load_state(args.state_file)
    size = log.stat().st_size
    if state["offset"] > size or (state["pending"] and state["pending"]["end"] > size):
        state = {"offset": 0, "pending": None}  # rotación
    key = read_key(args.key_file)
    try:
        if state["pending"]:
            p = state["pending"]
            calls, _ = read_range(log, p["start"], p["end"])
            groups, none = aggregate(calls, resolver)
            send_batch(build_payloads(groups, p["start"], p["end"]), key, poster, out)
            state = {"offset": p["end"], "pending": None}
            save_state(args.state_file, state)
        calls, end = read_range(log, state["offset"])
        start = state["offset"]
        if end == start:
            print("Nada nuevo", file=out)
            return 0
        groups, none = aggregate(calls, resolver)
        state["pending"] = {"start": start, "end": end}
        save_state(args.state_file, state)
        sent, dup = send_batch(build_payloads(groups, start, end), key, poster, out)
        save_state(args.state_file, {"offset": end, "pending": None})
    except Exception as e:  # noqa: BLE001
        print(f"Error de envío (offset sin avanzar): {type(e).__name__}", file=out)
        return 1
    report(groups, none, False, out)
    print(f"enviados {sent}, duplicados {dup}", file=out)
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--log-file", default=str(DEFAULT_LOG))
    ap.add_argument("--state-file", default=str(DEFAULT_STATE))
    ap.add_argument("--tasks-dir", default=str(DEFAULT_TASKS))
    ap.add_argument("--projects-dir", default=str(DEFAULT_PROJECTS))
    ap.add_argument("--key-file", default=str(DEFAULT_KEYFILE))
    ap.add_argument("--dry-run", action="store_true", help="solo muestra la imputación")
    ap.add_argument("--session")
    ap.add_argument("--since", help="ISO; con filtros no se usa ni toca el estado")
    ap.add_argument("--until")
    return run(ap.parse_args(argv))


if __name__ == "__main__":
    sys.exit(main())
