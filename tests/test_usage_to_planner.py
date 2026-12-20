import io
import json
import sys
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import usage_to_planner as u  # noqa: E402

S1 = "aaaaaaaa-0000-0000-0000-000000000001"
S2 = "bbbbbbbb-0000-0000-0000-000000000002"


def rec(session, model="m-a", agent=None, inp=10, out=5, cr=100, cw=7, cost=0.5, ms=1500,
        ts="2030-01-01T10:00:00.000Z", name="claude_code.api_request"):
    attrs = {"session.id": ("stringValue", session), "model": ("stringValue", model),
             "input_tokens": ("intValue", str(inp)), "output_tokens": ("intValue", out),
             "cache_read_tokens": ("intValue", cr), "cache_creation_tokens": ("intValue", cw),
             "cost_usd": ("doubleValue", cost), "duration_ms": ("intValue", ms),
             "event.timestamp": ("stringValue", ts)}
    if agent:
        attrs["agent_id"] = ("stringValue", agent)
    return {"body": {"stringValue": name},
            "attributes": [{"key": k, "value": {t: v}} for k, (t, v) in attrs.items()]}


def line(*recs):
    return json.dumps({"resourceLogs": [{"scopeLogs": [{"logRecords": list(recs)}]}]}) + "\n"


class Base(unittest.TestCase):
    def setUp(self):
        self._t = tempfile.TemporaryDirectory()
        self.d = Path(self._t.name)
        self.addCleanup(self._t.cleanup)
        self.log = self.d / "logs.jsonl"
        self.tasks = self.d / "tareas"; self.tasks.mkdir()
        self.proj = self.d / "projects"
        (self.d / "key").write_text("clave-falsa\n")
        self.calls = []
        self.fail = False

    def poster(self, task, payload, key):
        if self.fail:
            raise OSError("caído")
        self.calls.append((task, payload, key))
        return {}

    def args(self, **kw):
        a = dict(log_file=str(self.log), state_file=str(self.d / "state.json"),
                 tasks_dir=str(self.tasks), projects_dir=str(self.proj),
                 key_file=str(self.d / "key"), dry_run=False, session=None, since=None, until=None)
        a.update(kw)
        return Namespace(**a)

    def run_(self, **kw):
        out = io.StringIO()
        rc = u.run(self.args(**kw), poster=self.poster, out=out)
        return rc, out.getvalue()

    def write(self, *lines, mode="a"):
        with open(self.log, mode) as f:
            f.writelines(lines)

    def task(self, session, key):
        (self.tasks / session).write_text(key + "\n")

    def subagent(self, session, agent, content):
        p = self.proj / "proj-x" / session / "subagents"
        p.mkdir(parents=True, exist_ok=True)
        (p / f"agent-{agent}.jsonl").write_text(json.dumps({"message": {"role": "user", "content": content}}) + "\n")


class TestParseAgg(Base):
    def test_parse_ignora_otros_eventos(self):
        cs = u.parse_line(line(rec(S1), rec(S1, name="claude_code.tool_result")).encode())
        self.assertEqual(len(cs), 1)
        c = cs[0]
        self.assertEqual((c["input"], c["output"], c["cache_read"], c["cache_write"]), (10, 5, 100, 7))
        self.assertEqual(c["cost"], 0.5)
        self.assertIsNone(c["agent_id"])

    def test_parse_linea_invalida(self):
        self.assertEqual(u.parse_line(b"claude_code.api_request {roto\n"), [])

    def test_agrupa_y_suma(self):
        self.task(S1, "ZZZ-1")
        r = u.TaskResolver(self.tasks, self.proj)
        cs = u.parse_line(line(rec(S1, ms=1200), rec(S1, ms=1300), rec(S1, model="m-b")).encode())
        g, none = u.aggregate(cs, r)
        self.assertEqual(len(g), 2)
        k = ("ZZZ-1", S1, "main", "m-a")
        self.assertEqual(g[k]["input"], 20)
        self.assertAlmostEqual(g[k]["cost"], 1.0)
        items = dict((p["model"], p) for _, p in u.build_payloads(g, 0, 99))
        self.assertEqual(items["m-a"]["active_seconds"], 2)  # 2.5 s, round() de Python
        self.assertEqual(items["m-a"]["source"], "auto")
        self.assertEqual(items["m-a"]["run_id"], f"{S1}:main:m-a:ZZZ-1:0-99")

    def test_subagente_por_encargo(self):
        self.task(S1, "ZZZ-1")
        self.subagent(S1, "ag1", "Tarea ZZZ-7: haz algo con ABC-9")
        r = u.TaskResolver(self.tasks, self.proj)
        cs = u.parse_line(line(rec(S1, agent="ag1"), rec(S1)).encode())
        g, _ = u.aggregate(cs, r)
        self.assertIn(("ZZZ-7", S1, "ag1", "m-a"), g)
        self.assertIn(("ZZZ-1", S1, "main", "m-a"), g)

    def test_subagente_contenido_lista(self):
        self.subagent(S1, "ag1", [{"type": "text", "text": "encargo QQ-12"}])
        r = u.TaskResolver(self.tasks, self.proj)
        self.assertEqual(r.agent_task(S1, "ag1"), "QQ-12")

    def test_subagente_fallback_a_sesion(self):
        self.task(S1, "ZZZ-1")
        self.subagent(S1, "ag1", "sin clave aquí")
        r = u.TaskResolver(self.tasks, self.proj)
        g, _ = u.aggregate(u.parse_line(line(rec(S1, agent="ag1"), rec(S1, agent="ag2")).encode()), r)
        self.assertEqual({k[0] for k in g}, {"ZZZ-1"})

    def test_sin_tarea(self):
        r = u.TaskResolver(self.tasks, self.proj)
        g, none = u.aggregate(u.parse_line(line(rec(S2, cost=2.0)).encode()), r)
        self.assertEqual(g, {})
        self.assertEqual(none["calls"], 1)
        self.assertAlmostEqual(none["cost"], 2.0)


class TestRun(Base):
    def test_incremental(self):
        self.task(S1, "ZZZ-1")
        self.write(line(rec(S1)))
        self.assertEqual(self.run_()[0], 0)
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.calls[0][2], "clave-falsa")
        self.assertEqual(self.calls[0][0], "ZZZ-1")
        self.run_()
        self.assertEqual(len(self.calls), 1)  # nada nuevo
        self.write(line(rec(S1)))
        self.run_()
        self.assertEqual(len(self.calls), 2)
        st = u.load_state(self.d / "state.json")
        self.assertEqual(st["offset"], self.log.stat().st_size)
        self.assertIsNone(st["pending"])

    def test_linea_incompleta_no_se_consume(self):
        self.task(S1, "ZZZ-1")
        full = line(rec(S1))
        self.write(full, full[:20])
        self.run_()
        self.assertEqual(u.load_state(self.d / "state.json")["offset"], len(full.encode()))

    def test_rotacion(self):
        self.task(S1, "ZZZ-1")
        self.write(line(rec(S1), rec(S1), rec(S1)))
        self.run_()
        self.write(line(rec(S1)), mode="w")  # fichero nuevo, más pequeño
        self.run_()
        self.assertEqual(len(self.calls), 2)
        self.assertTrue(self.calls[1][1]["run_id"].endswith(":0-" + str(self.log.stat().st_size)))

    def test_fallo_no_avanza_y_pendiente_reprocesa(self):
        self.task(S1, "ZZZ-1")
        self.write(line(rec(S1)))
        self.fail = True
        rc, _ = self.run_()
        self.assertNotEqual(rc, 0)
        st = u.load_state(self.d / "state.json")
        self.assertEqual(st["offset"], 0)
        self.assertEqual(st["pending"]["start"], 0)
        end = st["pending"]["end"]
        # llegan datos nuevos mientras tanto; el pendiente se reprocesa exacto
        self.write(line(rec(S1)))
        self.fail = False
        self.run_()
        ids = [c[1]["run_id"] for c in self.calls]
        self.assertEqual(ids[0], f"{S1}:main:m-a:ZZZ-1:0-{end}")
        self.assertEqual(len(ids), 2)
        self.assertEqual(ids[1].split(":")[-1].split("-")[0], str(end))
        self.assertEqual(u.load_state(self.d / "state.json")["offset"], self.log.stat().st_size)

    def test_mismo_run_id_al_reintentar(self):
        self.task(S1, "ZZZ-1")
        self.write(line(rec(S1)))
        self.fail = True
        self.run_()
        self.fail = False
        self.run_()
        self.assertEqual(len(self.calls), 1)
        self.assertIn("ZZZ-1:0-", self.calls[0][1]["run_id"])

    def test_dry_run_sin_red_ni_estado(self):
        self.task(S1, "ZZZ-1")
        self.write(line(rec(S1)))
        self.fail = True  # si enviara, fallaría
        rc, out = self.run_(dry_run=True)
        self.assertEqual(rc, 0)
        self.assertEqual(self.calls, [])
        self.assertFalse((self.d / "state.json").exists())
        self.assertIn("ZZZ-1", out)

    def test_filtros_session_y_fechas(self):
        self.task(S1, "ZZZ-1"); self.task(S2, "ZZZ-2")
        self.write(line(rec(S1, ts="2030-01-01T10:00:00Z"), rec(S1, ts="2030-02-01T10:00:00Z"), rec(S2)))
        rc, out = self.run_(dry_run=True, session=S1, since="2030-01-15T00:00:00Z")
        self.assertIn("1 llamadas", out)
        self.assertNotIn("ZZZ-2", out)
        self.assertFalse((self.d / "state.json").exists())

    def test_filtros_envio_exige_until(self):
        self.task(S1, "ZZZ-1")
        self.write(line(rec(S1, ts="2030-01-01T10:00:00Z")))
        rc, _ = self.run_(session=S1)
        self.assertEqual(rc, 2)
        self.assertEqual(self.calls, [])

    def test_filtros_run_id_estable_aunque_crezca_el_fichero(self):
        self.task(S1, "ZZZ-1")
        self.write(line(rec(S1, ts="2030-01-01T10:00:00Z")))
        self.run_(session=S1, until="2030-01-02T00:00:00Z")
        self.write(line(rec(S1, ts="2030-03-01T10:00:00Z")))
        self.run_(session=S1, until="2030-01-02T00:00:00Z")
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(self.calls[0][1]["run_id"], self.calls[1][1]["run_id"])
        self.assertEqual(self.calls[0][1]["input_tokens"], self.calls[1][1]["input_tokens"])
        self.assertFalse((self.d / "state.json").exists())

    def test_subagente_encargo_tras_adjuntos(self):
        self.task(S1, "ZZZ-1")
        p = self.proj / "proj-x" / S1 / "subagents"
        p.mkdir(parents=True, exist_ok=True)
        (p / "agent-ag9.jsonl").write_text(
            json.dumps({"type": "attachment"}) + "\n" + json.dumps({"type": "attachment"}) + "\n"
            + json.dumps({"type": "user", "message": {"role": "user", "content": "Tarea ZZZ-7: algo"}}) + "\n")
        r = u.TaskResolver(str(self.tasks), str(self.proj))
        self.assertEqual(r.agent_task(S1, "ag9"), "ZZZ-7")

    def test_bloqueo_otra_ejecucion(self):
        import fcntl
        self.task(S1, "ZZZ-1")
        self.write(line(rec(S1)))
        with open(str(self.d / "state.json") + ".lock", "w") as f:
            fcntl.flock(f, fcntl.LOCK_EX)
            rc, out = self.run_()
        self.assertEqual(rc, 0)
        self.assertEqual(self.calls, [])
        self.assertIn("Otra ejecución", out)
        rc, _ = self.run_()
        self.assertEqual(len(self.calls), 1)

    def test_sin_tarea_no_se_envia(self):
        self.write(line(rec(S2)))
        rc, out = self.run_()
        self.assertEqual(rc, 0)
        self.assertEqual(self.calls, [])
        self.assertIn("sin tarea: 1", out)

    def test_duplicados_contados(self):
        self.task(S1, "ZZZ-1")
        self.write(line(rec(S1)))
        self.poster = lambda t, p, k: {"duplicate": True}
        _, out = self.run_()
        self.assertIn("duplicados 1", out)


if __name__ == "__main__":
    unittest.main()
