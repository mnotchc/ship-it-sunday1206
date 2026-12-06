from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier, Thread
import unittest

from app import Handler, ROOT, Seating, ThreadingHTTPServer


class SeatingTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        config = json.loads((ROOT / "event.json").read_text(encoding="utf-8"))
        now = datetime.now(timezone.utc)
        config["opens_at"] = (now - timedelta(hours=2)).isoformat()
        config["starts_at"] = (now - timedelta(minutes=15)).isoformat()
        config["protection_ends_at"] = (now + timedelta(minutes=15)).isoformat()
        self.seating = Seating(config, Path(directory.name) / "test.sqlite")
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.seating = self.seating
        self.server.secure_cookie = True
        self.addCleanup(self.server.server_close)
        thread = Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def request(self, path, data=None, cookie=""):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            headers = {"Cookie": cookie}
            if data is None:
                connection.request("GET", path, headers=headers)
            else:
                headers["Content-Type"] = "application/json"
                connection.request("POST", path, json.dumps(data), headers)
            response = connection.getresponse()
            return response.status, json.loads(response.read()), response.getheader("Set-Cookie", "")
        finally:
            connection.close()

    def logins(self, count):
        cookies = []
        for _, invite in self.seating.invite(count):
            status, state, cookie = self.request("/api/login", {"invite": invite})
            self.assertEqual(status, 200)
            self.assertIsNone(state["me"]["seat_id"])
            self.assertTrue(all(flag in cookie for flag in ("HttpOnly", "SameSite=Lax", "Secure")))
            cookies.append(cookie.split(";", 1)[0])
        return cookies

    def change(self, cookie, target, expected=None):
        return self.request("/api/seat", {"seat_id": target, "expected_seat_id": expected}, cookie)

    def test_visibility_and_login(self):
        status, guest, _ = self.request("/api/state")
        self.assertEqual(status, 200)
        self.assertEqual(guest["participants"], [])
        self.assertIsNone(guest["me"])
        self.assertIsNone(guest["tables"][0]["seats"][1]["occupant"])
        self.assertEqual(self.change("", "T1-1")[0], 401)
        self.assertEqual(self.request("/api/login", {"invite": "invalid"})[0], 401)
        cookie, = self.logins(1)
        _, signed_in, _ = self.request("/api/state", cookie=cookie)
        self.assertEqual(signed_in["tables"][0]["seats"][1]["occupant"]["name"], "小岑（示例）")
        self.assertTrue(any(person["seat_id"] is None for person in signed_in["participants"]))
        self.assertEqual(self.request("/api/logout", {}, cookie)[0], 200)
        self.assertEqual(self.change(cookie, "T1-1")[0], 401)

    def test_simultaneous_move_keeps_losers_seat(self):
        first, second = self.logins(2)
        self.assertEqual(self.change(first, "T1-1")[0], 200)
        self.assertEqual(self.change(second, "T1-3")[0], 200)
        ready = Barrier(2)

        def move(cookie, old):
            ready.wait(timeout=5)
            return self.change(cookie, "T1-4", old)[0]

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = [pool.submit(move, first, "T1-1"), pool.submit(move, second, "T1-3")]
            self.assertEqual(sorted(result.result() for result in results), [200, 409])

        _, state, _ = self.request("/api/state", cookie=first)
        seats = {seat["id"]: seat["status"] for seat in state["tables"][0]["seats"]}
        self.assertIn(seats["T1-4"], {"mine", "occupied"})
        self.assertEqual([seats["T1-1"], seats["T1-3"]].count("free"), 1)

    def test_move_release_retry_and_phases(self):
        cookie, = self.logins(1)
        self.assertEqual(self.request("/api/state", cookie=cookie)[1]["phase"], "protected")
        self.assertEqual(self.change(cookie, "T2-3")[0], 409)
        self.assertEqual(self.change(cookie, "T1-1")[0], 200)
        self.assertEqual(self.change(cookie, "T1-3", "T1-1")[0], 200)
        self.assertEqual(self.change(cookie, "T1-3", "T1-1")[0], 200)
        self.assertEqual(self.change(cookie, None, "T1-1")[0], 409)

        self.seating.protection_ends_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        _, state, _ = self.request("/api/state", cookie=cookie)
        self.assertEqual(state["phase"], "open")
        self.assertEqual(state["me"]["seat_id"], "T1-3")
        self.assertEqual(self.change(cookie, None, "T1-3")[0], 200)
        self.assertEqual(self.change(cookie, None, "T1-3")[0], 200)

        self.seating.opens_at = datetime.now(timezone.utc) + timedelta(minutes=1)
        self.assertEqual(self.change(cookie, "T1-1")[0], 409)


if __name__ == "__main__":
    unittest.main()
