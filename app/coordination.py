from http import HTTPStatus
import time


SWAP_LIFETIME = 15 * 60
PREFERENCES = {"ai_export": False, "allow_preferred": True, "allow_swaps": True}

SCHEMA = """
CREATE TABLE IF NOT EXISTS participant_preferences (
    participant_id INTEGER PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
    ai_export INTEGER NOT NULL,
    allow_preferred INTEGER NOT NULL,
    allow_swaps INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS preferred_seating (
    participant_id INTEGER PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
    target_id INTEGER REFERENCES participants(id) ON DELETE SET NULL,
    submitted_at INTEGER NOT NULL,
    status TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS swap_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    requester_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
    from_seat TEXT NOT NULL,
    target_seat TEXT,
    target_table TEXT,
    note TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
);
CREATE TABLE IF NOT EXISTS swap_recipients (
    request_id INTEGER REFERENCES swap_requests(id) ON DELETE CASCADE,
    participant_id INTEGER REFERENCES participants(id) ON DELETE CASCADE,
    seat_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    PRIMARY KEY (request_id, participant_id)
);
"""


class RequestError(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


def preferences(db, person):
    row = db.execute("SELECT * FROM participant_preferences WHERE participant_id = ?", (person,)).fetchone()
    return {key: bool(row[key]) if row else default for key, default in PREFERENCES.items()}


def save_preferences(db, person, updates):
    prefs = {**preferences(db, person), **updates}
    db.execute("""INSERT INTO participant_preferences VALUES (?, ?, ?, ?)
        ON CONFLICT (participant_id) DO UPDATE SET ai_export = excluded.ai_export,
        allow_preferred = excluded.allow_preferred, allow_swaps = excluded.allow_swaps
    """, (person, prefs["ai_export"], prefs["allow_preferred"], prefs["allow_swaps"]))
    if not prefs["allow_preferred"]:
        invalidate_target(db, person)
    if not prefs["allow_swaps"]:
        refresh_swaps(db, int(time.time()))


def invalidate_target(db, person):
    db.execute("UPDATE preferred_seating SET status = 'unavailable' WHERE target_id = ? AND status = 'pending'", (person,))


def cancel_preferred(db, person):
    db.execute("UPDATE preferred_seating SET status = 'cancelled' WHERE participant_id = ? AND status = 'pending'", (person,))


def set_preferred(db, person, target):
    if target is None:
        cancel_preferred(db, person)
        return
    if type(target) is not int or not 0 < target < 2**63 or target == person:
        raise RequestError(HTTPStatus.BAD_REQUEST, "请选择另一位参会者。")
    if not db.execute("SELECT 1 FROM participants WHERE id = ?", (target,)).fetchone():
        raise RequestError(HTTPStatus.NOT_FOUND, "该参会者已不在活动中。")
    if db.execute("SELECT 1 FROM reservations WHERE participant_id = ?", (person,)).fetchone():
        raise RequestError(HTTPStatus.CONFLICT, "你已有座位，可以直接到地图查看同桌空位。")
    if db.execute("SELECT 1 FROM reservations WHERE participant_id = ?", (target,)).fetchone():
        raise RequestError(HTTPStatus.CONFLICT, "对方已选座，请到地图查看同桌空位。")
    if not preferences(db, target)["allow_preferred"]:
        raise RequestError(HTTPStatus.CONFLICT, "对方暂未开放优先同桌。")
    db.execute("""INSERT INTO preferred_seating VALUES (?, ?, ?, 'pending')
        ON CONFLICT (participant_id) DO UPDATE SET target_id = excluded.target_id,
        submitted_at = excluded.submitted_at, status = 'pending'
        WHERE preferred_seating.target_id IS NOT excluded.target_id OR preferred_seating.status <> 'pending'
    """, (person, target, time.time_ns()))


def assign_preferred(db, layout, person, seat_id):
    waiting = db.execute("""SELECT preferred_seating.participant_id FROM preferred_seating
        LEFT JOIN reservations USING (participant_id) WHERE target_id = ? AND status = 'pending'
        AND reservations.seat_id IS NULL ORDER BY submitted_at, preferred_seating.participant_id
    """, (person,)).fetchall()
    if not waiting:
        return
    table_id = seat_id.rsplit("-", 1)[0]
    table = next(table for table in layout.tables if table["id"] == table_id)
    occupied = {row["seat_id"] for row in db.execute("SELECT seat_id FROM reservations")}
    seats = iter(seat["id"] for seat in table["seats"] if not seat["blocked"] and seat["id"] not in occupied)
    for row in waiting:
        waiter = row["participant_id"]
        seat = next(seats, None)
        if seat is not None:
            db.execute("INSERT INTO reservations VALUES (?, ?)", (waiter, seat))
            invalidate_target(db, waiter)
        db.execute("UPDATE preferred_seating SET status = ? WHERE participant_id = ?",
                   ("assigned" if seat is not None else "full", waiter))


def refresh_swaps(db, now):
    db.execute("UPDATE swap_requests SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?", (now,))
    db.execute("""UPDATE swap_recipients SET status = 'unavailable' WHERE status = 'pending'
        AND request_id IN (SELECT id FROM swap_requests WHERE status = 'pending')
        AND (NOT EXISTS (SELECT 1 FROM reservations WHERE participant_id = swap_recipients.participant_id
                        AND seat_id = swap_recipients.seat_id)
             OR EXISTS (SELECT 1 FROM participant_preferences WHERE participant_id = swap_recipients.participant_id
                        AND allow_swaps = 0))
    """)
    db.execute("""UPDATE swap_requests SET status = 'unavailable' WHERE status = 'pending'
        AND (NOT EXISTS (SELECT 1 FROM reservations WHERE participant_id = requester_id AND seat_id = from_seat)
             OR NOT EXISTS (SELECT 1 FROM swap_recipients WHERE request_id = swap_requests.id AND status = 'pending'))
    """)


def request_swap(db, layout, person, data, now):
    target_seat, target_table = data.get("seat_id"), data.get("table_id")
    note = data.get("note", "")
    if ((target_seat is None) == (target_table is None) or set(data) - {"seat_id", "table_id", "note"}
            or any(value is not None and not isinstance(value, str) for value in (target_seat, target_table))
            or not isinstance(note, str) or len(note.strip()) > 160):
        raise RequestError(HTTPStatus.BAD_REQUEST, "请选择一个交换座位或一张桌，说明最多 160 字。")
    own = db.execute("SELECT seat_id FROM reservations WHERE participant_id = ?", (person,)).fetchone()
    if not own:
        raise RequestError(HTTPStatus.CONFLICT, "请先预约一个座位，再发起换座。")
    from_seat = own["seat_id"]
    if target_seat is not None:
        wanted = [layout.seats[target_seat]] if target_seat in layout.seats and target_seat != from_seat else []
    else:
        table = next((table for table in layout.tables if table["id"] == target_table), None)
        wanted = table["seats"] if table and target_table != from_seat.rsplit("-", 1)[0] else []
    occupants = {row["seat_id"]: row for row in db.execute("""SELECT seat_id, reservations.participant_id, allow_swaps
        FROM reservations LEFT JOIN participant_preferences USING (participant_id)
    """)}
    recipients = [occupants[seat["id"]] for seat in wanted if not seat["blocked"] and seat["id"] in occupants
                  and occupants[seat["id"]]["allow_swaps"] != 0]
    if not recipients:
        raise RequestError(HTTPStatus.CONFLICT, "该座位或桌当前没有可交换的参会者。")
    if db.execute("""SELECT 1 FROM swap_requests WHERE requester_id = ? AND target_seat IS ? AND target_table IS ?
        AND (status = 'pending' OR created_at > ?)""", (person, target_seat, target_table, now - 60)).fetchone():
        raise RequestError(HTTPStatus.CONFLICT, "你刚向这里发过换座请求，请稍后再试。")
    request_id = db.execute("""INSERT INTO swap_requests
        (requester_id, from_seat, target_seat, target_table, note, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)""", (person, from_seat, target_seat, target_table, note.strip(), now,
                                         now + SWAP_LIFETIME)).lastrowid
    db.executemany("INSERT INTO swap_recipients (request_id, participant_id, seat_id) VALUES (?, ?, ?)",
                   ((request_id, row["participant_id"], row["seat_id"]) for row in recipients))


def respond_to_swap(db, layout, person, action, request_id, now):
    if type(request_id) is not int or not 0 < request_id < 2**63:
        raise RequestError(HTTPStatus.BAD_REQUEST, "请选择换座请求。")
    request = db.execute("SELECT * FROM swap_requests WHERE id = ?", (request_id,)).fetchone()
    recipient = db.execute("SELECT * FROM swap_recipients WHERE request_id = ? AND participant_id = ?",
                           (request_id, person)).fetchone()
    if not request or (action == "cancel" and request["requester_id"] != person) or (action != "cancel" and not recipient):
        raise RequestError(HTTPStatus.NOT_FOUND, "没有找到换座请求。")
    if request["status"] != "pending" or (action != "cancel" and recipient["status"] != "pending"):
        raise RequestError(HTTPStatus.CONFLICT, "这条换座请求已结束，请查看最新座位。")
    if action == "cancel":
        db.execute("UPDATE swap_requests SET status = 'cancelled' WHERE id = ?", (request_id,))
        return
    if action == "decline":
        db.execute("UPDATE swap_recipients SET status = 'declined' WHERE request_id = ? AND participant_id = ?",
                   (request_id, person))
        db.execute("""UPDATE swap_requests SET status = 'declined' WHERE id = ? AND NOT EXISTS
            (SELECT 1 FROM swap_recipients WHERE request_id = ? AND status = 'pending')""", (request_id, request_id))
        return
    from_seat, to_seat = request["from_seat"], recipient["seat_id"]
    if any(seat not in layout.seats or layout.seats[seat]["blocked"] for seat in (from_seat, to_seat)):
        raise RequestError(HTTPStatus.CONFLICT, "座位已变更，无法完成交换。")
    requester = request["requester_id"]
    db.execute("DELETE FROM reservations WHERE participant_id IN (?, ?)", (requester, person))
    db.executemany("INSERT INTO reservations VALUES (?, ?)", ((requester, to_seat), (person, from_seat)))
    db.execute("UPDATE swap_requests SET status = 'accepted' WHERE id = ?", (request_id,))
    refresh_swaps(db, now)


def personal_state(db, viewer, now):
    preferred = db.execute("""SELECT p.target_id, p.status, t.public_name AS target_name,
        EXISTS (SELECT 1 FROM preferred_seating q WHERE q.participant_id = p.target_id
                AND q.target_id = p.participant_id AND q.status = 'pending') AS mutual
        FROM preferred_seating p LEFT JOIN participants t ON t.id = p.target_id WHERE p.participant_id = ?
    """, (viewer,)).fetchone()
    outgoing = db.execute("""SELECT id, from_seat, target_seat, target_table, note,
        CASE WHEN status = 'pending' AND expires_at <= ? THEN 'expired' ELSE status END AS status
        FROM swap_requests WHERE requester_id = ? AND created_at > ?
        ORDER BY (status = 'pending' AND expires_at > ?) DESC, id DESC
    """, (now, viewer, now - 2 * SWAP_LIFETIME, now)).fetchall()
    incoming = db.execute("""SELECT q.id, q.from_seat, r.seat_id AS target_seat, q.target_table, q.note,
        q.requester_id, p.public_name AS requester_name
        FROM swap_recipients r JOIN swap_requests q ON q.id = r.request_id
        JOIN participants p ON p.id = q.requester_id
        WHERE r.participant_id = ? AND r.status = 'pending' AND q.status = 'pending' AND q.expires_at > ?
        ORDER BY q.id DESC
    """, (viewer, now)).fetchall()
    return {"preferred": dict(preferred) if preferred else None,
            "outgoing_swaps": [dict(row) for row in outgoing], "incoming_swaps": [dict(row) for row in incoming]}
