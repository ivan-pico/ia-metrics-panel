import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402

PRICING = {"models": {
    "m-a": {"input": 2, "output": 10, "cache_read": 0.1, "cache_write_5m": 2.5, "cache_write_1h": 4},
    "m-sin-confirmar": {"input": 2, "output": None, "cache_read": 0.1, "cache_write_5m": 2.5, "cache_write_1h": 4},
}}


def req(model="m-a", cost_cc=None):
    return {"model": model, "input": 1_000_000, "output": 100_000, "cache_read": 0, "cache_creation": 0,
            "cache_5m": None, "cache_1h": None, "speed": "normal", "cost_cc": cost_cc}


class PriceRequest(unittest.TestCase):
    def test_usa_el_coste_de_claude_code(self):
        self.assertEqual(server.price_request(PRICING, req(cost_cc=0.5)), (0.5, "claude_code"))

    def test_modelo_nuevo_con_coste(self):
        self.assertEqual(server.price_request(PRICING, req("m-nuevo", 0.5)), (0.5, "claude_code"))

    def test_coste_cero_es_valido(self):
        self.assertEqual(server.price_request(PRICING, req(cost_cc=0.0)), (0.0, "claude_code"))

    def test_sin_coste_usa_la_tabla(self):
        cost, source = server.price_request(PRICING, req())
        self.assertAlmostEqual(cost, 3.0)
        self.assertEqual(source, "table")

    def test_sin_coste_ni_precio(self):
        for model in ("m-nuevo", "m-sin-confirmar"):
            self.assertEqual(server.price_request(PRICING, req(model)), (0.0, "none"))


if __name__ == "__main__":
    unittest.main()
