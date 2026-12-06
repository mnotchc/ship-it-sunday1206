from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.client import HTTPConnection
import json
from pathlib import Path
import sqlite3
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
        self.seating.set_admin("organizer", "a-test-only-password")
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
        admin = self.admin_cookie()
        for index in range(count):
            registration = {"name": f"参会者 {index + 1}", "email": f"p{index + 1}@example.com"}
            self.assertEqual(self.request("/api/admin/registration", registration, admin)[0], 200)
            status, state, cookie = self.request("/api/login", registration)
            self.assertEqual(status, 200)
            self.assertIsNone(state["me"]["seat_id"])
            self.assertTrue(all(flag in cookie for flag in ("HttpOnly", "SameSite=Lax", "Secure")))
            cookies.append(cookie.split(";", 1)[0])
        return cookies

    def admin_cookie(self):
        status, _, cookie = self.request("/api/admin/login", {"username": "organizer", "password": "a-test-only-password"})
        self.assertEqual(status, 200)
        self.assertTrue("HttpOnly" in cookie and "Path=/api/admin" in cookie)
        return cookie.split(";", 1)[0]

    def change(self, cookie, target, expected=None):
        return self.request("/api/seat", {"seat_id": target, "expected_seat_id": expected}, cookie)

    def test_visibility_and_login(self):
        status, guest, _ = self.request("/api/state")
        self.assertEqual(status, 200)
        self.assertEqual(guest["participants"], [])
        self.assertIsNone(guest["me"])
        self.assertIsNone(guest["tables"][0]["seats"][1]["occupant"])
        self.assertEqual(self.change("", "T1-1")[0], 401)
        self.assertEqual(self.request("/api/login", {"name": "陌生人", "email": "p1@example.com"})[0], 401)
        cookie, = self.logins(1)
        _, signed_in, _ = self.request("/api/state", cookie=cookie)
        self.assertEqual(signed_in["tables"][0]["seats"][1]["occupant"]["name"], "小岑")
        self.assertTrue(any(person["seat_id"] is None for person in signed_in["participants"]))
        self.assertNotIn("@example.com", json.dumps(signed_in))
        profiles = {person["name"]: person["profile"] for person in signed_in["participants"] if "profile" in person}
        self.assertEqual(set(profiles), {"小岑", "阿禾", "小林"})
        for details in profiles.values():
            self.assertTrue(details["bio"] and details["roles"] and details["seat_preferences"])
            self.assertTrue(all(intent["detail"] for intent in details["intents"]))
        self.assertNotIn("profile", guest["tables"][0]["seats"][1])
        self.assertEqual(self.request("/api/admin/state", cookie=cookie)[0], 401)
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

        admin = self.admin_cookie()
        settings = self.request("/api/admin/state", cookie=admin)[1]["settings"]
        settings["protection_ends_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
        self.assertEqual(self.request("/api/admin/event", settings, admin)[0], 200)
        _, state, _ = self.request("/api/state", cookie=cookie)
        self.assertEqual(state["phase"], "open")
        self.assertEqual(state["me"]["seat_id"], "T1-3")
        self.assertEqual(self.change(cookie, None, "T1-3")[0], 200)
        self.assertEqual(self.change(cookie, None, "T1-3")[0], 200)

        now = datetime.now(timezone.utc)
        for hours, key in enumerate(("opens_at", "starts_at", "protection_ends_at"), start=1):
            settings[key] = (now + timedelta(hours=hours)).isoformat()
        self.assertEqual(self.request("/api/admin/event", settings, admin)[0], 200)
        self.assertEqual(self.change(cookie, "T1-1")[0], 409)

    def test_admin_links_existing_identity_and_edits_layout(self):
        admin = self.admin_cookie()
        _, dashboard, _ = self.request("/api/admin/state", cookie=admin)
        person = next(item for item in dashboard["participants"] if item["seat_id"] == "T1-2")
        registration = {"participant_id": person["id"], "name": "报名姓名", "email": "a@example.com", "public_name": "小岑"}
        self.assertEqual(self.request("/api/admin/registration", registration)[0], 401)
        self.assertEqual(self.request("/api/admin/registration", registration, admin)[0], 200)
        self.assertEqual(self.request("/api/login", {"name": "冒用姓名", "email": "a@example.com"})[0], 401)
        status, state, _ = self.request("/api/login", {"name": " 报名姓名 ", "email": "A@EXAMPLE.COM"})
        self.assertEqual(status, 200)
        self.assertEqual(state["me"]["seat_id"], "T1-2")
        self.assertEqual(state["me"]["name"], "小岑")

        settings = dashboard["settings"]
        settings["blocked_seats"].append("T1-2")
        self.assertEqual(self.request("/api/admin/event", settings, admin)[0], 400)
        self.assertEqual(self.request("/api/admin/release", {"participant_id": person["id"], "seat_id": "T1-2"}, admin)[0], 200)
        settings["rules"] = "请从会场入口进入。"
        self.assertEqual(self.request("/api/admin/event", settings, admin)[0], 200)
        state = self.request("/api/state")[1]
        self.assertEqual(state["tables"][0]["seats"][1]["status"], "blocked")
        self.assertEqual(state["event"]["rules"], settings["rules"])


class ExistingDatabaseTest(unittest.TestCase):
    def test_existing_reservations_keep_their_identity(self):
        config = json.loads((ROOT / "event.json").read_text(encoding="utf-8"))
        with TemporaryDirectory() as directory:
            database = Path(directory) / "existing.sqlite"
            db = sqlite3.connect(database)
            try:
                db.executescript("""
                    CREATE TABLE event (id TEXT PRIMARY KEY);
                    CREATE TABLE participants (id INTEGER PRIMARY KEY, public_name TEXT, invite_hash TEXT UNIQUE);
                    CREATE TABLE reservations (participant_id INTEGER PRIMARY KEY, seat_id TEXT NOT NULL UNIQUE);
                """)
                db.execute("INSERT INTO event VALUES (?)", (config["id"],))
                db.execute("INSERT INTO participants (id, public_name) VALUES (7, '小岑（示例）')")
                db.execute("INSERT INTO reservations VALUES (7, 'T1-2')")
                db.commit()
            finally:
                db.close()

            app = Seating(config, database)
            app.set_admin("organizer", "a-test-only-password")
            token = app.admin_login("organizer", "a-test-only-password")
            people = app.admin_snapshot(token)["participants"]
            self.assertEqual([(p["id"], p["public_name"], p["seat_id"]) for p in people], [(7, "小岑", "T1-2")])


if __name__ == "__main__":
    unittest.main()
