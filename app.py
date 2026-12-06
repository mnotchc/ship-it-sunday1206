import argparse
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
from http import HTTPStatus
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import sqlite3
import time
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parent
VERSION = "0.0.1"
SESSION_SECONDS = 86400
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
}


class RequestError(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


def digest(value):
    return sha256(value.encode("utf-8")).hexdigest()


class Seating:
    def __init__(self, config, database):
        self.database = database
        public_fields = ("id", "name", "description", "venue", "demo", "timezone",
                         "opens_at", "starts_at", "protection_ends_at", "landmarks")
        self.event = {key: config[key] for key in public_fields}
        self.opens_at = datetime.fromisoformat(config["opens_at"])
        self.starts_at = datetime.fromisoformat(config["starts_at"])
        self.protection_ends_at = datetime.fromisoformat(config["protection_ends_at"])
        times = (self.opens_at, self.starts_at, self.protection_ends_at)
        if any(value.utcoffset() is None for value in times) or tuple(sorted(times)) != times:
            raise ValueError("时间顺序应为开放选座、活动开始、预约保护结束。")

        blocked = set(config["blocked_seats"])
        self.tables = []
        self.seats = {}
        table_ids = set()
        for table in config["tables"]:
            if table["id"] in table_ids or min(table["row"], table["column"], table["seat_count"]) < 1:
                raise ValueError("桌位 ID 必须唯一，行、列和座位数量必须为正整数。")
            table_ids.add(table["id"])
            seats = []
            for number in range(1, table["seat_count"] + 1):
                seat_id = f'{table["id"]}-{number}'
                seat = {"id": seat_id, "number": number, "blocked": seat_id in blocked}
                seats.append(seat)
                self.seats[seat_id] = seat
            self.tables.append({**table, "seats": seats})
        if not self.tables:
            raise ValueError("活动至少需要一张桌子。")
        if blocked - self.seats.keys():
            raise ValueError("保留座配置中包含不存在的座位。")

        database.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS event (id TEXT PRIMARY KEY);
                CREATE TABLE IF NOT EXISTS participants (
                    id INTEGER PRIMARY KEY,
                    public_name TEXT,
                    invite_hash TEXT UNIQUE
                );
                CREATE TABLE IF NOT EXISTS reservations (
                    participant_id INTEGER PRIMARY KEY REFERENCES participants(id),
                    seat_id TEXT NOT NULL UNIQUE
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    token_hash TEXT PRIMARY KEY,
                    participant_id INTEGER NOT NULL REFERENCES participants(id),
                    expires_at INTEGER NOT NULL
                );
            """)
            db.execute("BEGIN IMMEDIATE")
            stored_event = db.execute("SELECT id FROM event").fetchone()
            if stored_event is None:
                db.execute("INSERT INTO event VALUES (?)", (config["id"],))
                if config["demo"]:
                    for person in config.get("demo_participants", []):
                        row = db.execute("INSERT INTO participants (public_name) VALUES (?)", (person["name"],))
                        if person.get("seat"):
                            db.execute("INSERT INTO reservations VALUES (?, ?)", (row.lastrowid, person["seat"]))
            elif stored_event["id"] != config["id"]:
                raise ValueError("该数据库属于其他活动，请使用一个独立数据库。")
            reserved = {row["seat_id"] for row in db.execute("SELECT seat_id FROM reservations")}
            if reserved - self.seats.keys() or reserved & blocked:
                raise ValueError("场地配置移除或禁用了已有预约的座位。")

    def connect(self):
        db = sqlite3.connect(self.database)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        return db

    def invite(self, count):
        invites = []
        with closing(self.connect()) as db, db:
            for _ in range(count):
                invite = secrets.token_urlsafe(18)
                row = db.execute("INSERT INTO participants (invite_hash) VALUES (?)", (digest(invite),))
                invites.append((self.participant_name(row.lastrowid), invite))
        return invites

    @staticmethod
    def participant_name(participant_id):
        return f"参会者 {participant_id:03d}"

    def login(self, invite):
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with closing(self.connect()) as db, db:
            person = db.execute("SELECT id FROM participants WHERE invite_hash = ?", (digest(invite),)).fetchone()
            if person is None:
                raise RequestError(HTTPStatus.UNAUTHORIZED, "邀请码不正确，请向活动主办方确认。")
            db.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
            db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (digest(token), person["id"], now + SESSION_SECONDS))
        return token

    def logout(self, token):
        with closing(self.connect()) as db, db:
            db.execute("DELETE FROM sessions WHERE token_hash = ?", (digest(token),))

    @staticmethod
    def identity(db, token):
        if not token:
            return None
        row = db.execute("SELECT participant_id FROM sessions WHERE token_hash = ? AND expires_at > ?",
                         (digest(token), int(time.time()))).fetchone()
        return row["participant_id"] if row else None

    def phase(self, now):
        if now < self.opens_at:
            return "closed"
        if now < self.starts_at:
            return "advance"
        if now < self.protection_ends_at:
            return "protected"
        return "open"

    def snapshot(self, token):
        with closing(self.connect()) as db, db:
            db.execute("BEGIN")
            viewer = self.identity(db, token)
            people = []
            occupants = {}
            me = None
            for row in db.execute("""
                SELECT participants.id, public_name, seat_id
                FROM participants LEFT JOIN reservations ON participants.id = reservations.participant_id
                ORDER BY participants.id
            """):
                person = {"id": row["id"], "name": row["public_name"] or self.participant_name(row["id"]),
                          "seat_id": row["seat_id"]}
                if viewer is not None:
                    people.append(person)
                if person["id"] == viewer:
                    me = person
                if person["seat_id"]:
                    occupants[person["seat_id"]] = person if viewer is not None else None

        tables = []
        for table in self.tables:
            seats = []
            for seat in table["seats"]:
                status = "blocked" if seat["blocked"] else "free"
                if seat["id"] in occupants:
                    status = "mine" if me and me["seat_id"] == seat["id"] else "occupied"
                seats.append({**seat, "status": status, "occupant": occupants.get(seat["id"])})
            tables.append({**table, "seats": seats})
        now = datetime.now(timezone.utc)
        return {"event": self.event, "phase": self.phase(now), "tables": tables, "participants": people, "me": me}

    def change_seat(self, token, target, expected):
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            person = self.identity(db, token)
            if person is None:
                raise RequestError(HTTPStatus.UNAUTHORIZED, "请先用你的邀请码进入活动。")
            if self.phase(datetime.now(timezone.utc)) == "closed":
                raise RequestError(HTTPStatus.CONFLICT, "选座还未开放。")

            current = db.execute("SELECT seat_id FROM reservations WHERE participant_id = ?", (person,)).fetchone()
            current_seat = current["seat_id"] if current else None
            if target == current_seat:
                return
            if expected != current_seat:
                raise RequestError(HTTPStatus.CONFLICT, "你的座位已更新，请查看当前位置后再操作。")
            if target is None:
                db.execute("DELETE FROM reservations WHERE participant_id = ?", (person,))
                return
            seat = self.seats.get(target)
            if seat is None or seat["blocked"]:
                raise RequestError(HTTPStatus.CONFLICT, "这个座位不可预约，请选择其他空座。")
            if db.execute("SELECT 1 FROM reservations WHERE seat_id = ?", (target,)).fetchone():
                raise RequestError(HTTPStatus.CONFLICT, "这个座位刚被选走了，请查看其他空座。")
            db.execute("""
                INSERT INTO reservations VALUES (?, ?)
                ON CONFLICT (participant_id) DO UPDATE SET seat_id = excluded.seat_id
            """, (person, target))


class Handler(BaseHTTPRequestHandler):
    def log_request(self, code="-", size="-"):
        pass

    def token(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
        except CookieError:
            return ""
        session = cookie.get("seating_session")
        return session.value if session else ""

    def session_cookie(self, token, max_age):
        cookie = f"seating_session={token}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax"
        return cookie + ("; Secure" if self.server.secure_cookie else "")

    def reply(self, status, body, content_type, cookie=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src-attr 'unsafe-inline'; frame-ancestors 'none'")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def reply_json(self, status, data, cookie=None):
        self.reply(status, json.dumps(data, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", cookie)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in STATIC_FILES:
            filename, content_type = STATIC_FILES[path]
            self.reply(HTTPStatus.OK, (ROOT / "static" / filename).read_bytes(), content_type)
        elif path == "/api/state":
            self.reply_json(HTTPStatus.OK, self.server.seating.snapshot(self.token()))
        elif path == "/healthz":
            self.reply_json(HTTPStatus.OK, {"ok": True})
        else:
            self.reply_json(HTTPStatus.NOT_FOUND, {"error": "页面不存在。"})

    def read_json(self):
        if self.headers.get_content_type() != "application/json":
            raise RequestError(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "请求格式不正确。")
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 2048:
                raise ValueError
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError
        except ValueError:
            raise RequestError(HTTPStatus.BAD_REQUEST, "请求格式不正确。") from None
        return data

    def do_POST(self):
        path = urlsplit(self.path).path
        seating = self.server.seating
        try:
            data = self.read_json()
            token = self.token()
            cookie = None
            if path == "/api/login":
                invite = data.get("invite")
                if not isinstance(invite, str) or not invite.strip():
                    raise RequestError(HTTPStatus.BAD_REQUEST, "请输入你的个人邀请码。")
                token = seating.login(invite.strip())
                cookie = self.session_cookie(token, SESSION_SECONDS)
            elif path == "/api/logout":
                seating.logout(token)
                token = ""
                cookie = self.session_cookie("", 0)
            elif path == "/api/seat":
                if set(data) != {"seat_id", "expected_seat_id"} or any(
                    value is not None and not isinstance(value, str) for value in data.values()
                ):
                    raise RequestError(HTTPStatus.BAD_REQUEST, "座位信息不完整，请刷新后重试。")
                seating.change_seat(token, data["seat_id"], data["expected_seat_id"])
            else:
                raise RequestError(HTTPStatus.NOT_FOUND, "操作不存在。")
            self.reply_json(HTTPStatus.OK, seating.snapshot(token), cookie)
        except RequestError as error:
            self.reply_json(error.status, {"error": str(error)})


def main():
    parser = argparse.ArgumentParser(description="Social Seating 线下活动选座")
    parser.add_argument("--version", action="version", version=VERSION)
    parser.add_argument("--config", type=Path, default=ROOT / "event.json")
    parser.add_argument("--db", type=Path, default=ROOT / "data" / "seating.sqlite")
    commands = parser.add_subparsers(dest="command", required=True)
    serve = commands.add_parser("serve")
    serve.add_argument("--port", type=int, default=18766)
    serve.add_argument("--secure-cookie", action="store_true")
    invite = commands.add_parser("invite")
    invite.add_argument("count", type=int, nargs="?", default=1)
    args = parser.parse_args()

    config = json.loads(args.config.read_text(encoding="utf-8"))
    seating = Seating(config, args.db)
    if args.command == "invite":
        if args.count < 1:
            invite.error("邀请码数量至少为 1。")
        for name, code in seating.invite(args.count):
            print(f"{name}  {code}")
        return
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.seating = seating
        server.secure_cookie = args.secure_cookie
        print(f"Social Seating: http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
