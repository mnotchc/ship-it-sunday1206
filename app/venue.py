from datetime import datetime
import re


def required_text(value, label, limit=100):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > limit:
        raise ValueError(f"请输入{label}，最多 {limit} 字。")
    return value.strip()


def map_point(item):
    x, y = item["x"], item["y"]
    if any(type(value) not in (int, float) or not 0 <= value <= 1 for value in (x, y)):
        raise ValueError("桌号和座位都须放在底图范围内。")
    return {"x": round(x, 6), "y": round(y, 6)}


def upgrade_grid(settings, defaults):
    """Place existing seat IDs on the default map without changing reservations."""
    if "radius" in settings:
        return settings
    legacy = settings["tables"]
    slots = defaults["tables"]
    original_ids = {f"T{number}" for number in range(1, 7)}
    stock = {table["id"] for table in legacy} == original_ids
    blocked = set(settings["blocked_seats"])
    tables = []
    for index, table in enumerate(legacy):
        number = int(table["id"][1:]) if stock else index + 1
        if number <= len(slots):
            slot = slots[number - 1]
        else:
            slot = {"x": (table["column"] - 0.5) / 24, "y": (table["row"] - 0.5) / 24, "seats": []}
        positions = {seat["number"]: seat for seat in slot["seats"]}
        seats = []
        for chair in range(1, table["seat_count"] + 1):
            row, column = divmod(chair - 1, 6)
            position = positions.get(chair) or {
                "x": min(0.98, max(0.02, slot["x"] + (column - 2.5) * 0.02)),
                "y": min(0.98, max(0.02, slot["y"] + (row - 1.5) * 0.04)),
            }
            seats.append({**map_point(position), "number": chair, "blocked": f'{table["id"]}-{chair}' in blocked})
        tables.append({**map_point(slot), "id": table["id"], "number": number, "seats": seats})
    if stock:
        tables.extend(slots[6:])
    return {**settings, "radius": defaults["radius"], "tables": tables}


class Venue:
    def __init__(self, config):
        self.event = {key: required_text(config.get(key), label, limit) for key, label, limit in (
            ("name", "活动名称", 100), ("venue", "场地名称", 100), ("timezone", "时区", 50),
            ("opens_at", "选座开放时间", 40), ("starts_at", "活动开始时间", 40),
            ("protection_ends_at", "预约保护结束时间", 40),
        )}
        for key in ("description", "rules"):
            value = config.get(key, "")
            if not isinstance(value, str) or len(value) > 1000:
                raise ValueError("活动介绍和预约须知每项最多 1000 字。")
            self.event[key] = value.strip()
        try:
            self.opens_at, self.starts_at, self.protection_ends_at = times = tuple(
                datetime.fromisoformat(self.event[key])
                for key in ("opens_at", "starts_at", "protection_ends_at")
            )
        except ValueError:
            raise ValueError("时间格式错误，请填写日期、时间和 UTC 偏移。") from None
        if any(value.utcoffset() is None for value in times) or tuple(sorted(times)) != times:
            raise ValueError("请填写 UTC 偏移，时间顺序为选座开放、活动开始、预约保护结束。")

        self.radius = config["radius"]
        if type(self.radius) not in (int, float) or not 0.006 <= self.radius <= 0.05:
            raise ValueError("点击半径须为底图宽度的 0.6% 至 5%。")
        self.tables = []
        self.seats = {}
        table_ids = set()
        table_numbers = set()
        for table in config["tables"]:
            table_id = table["id"]
            number = table["number"]
            if not isinstance(table_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,24}", table_id):
                raise ValueError("桌子的内部编号格式不正确。")
            if type(number) is not int or not 1 <= number <= 9999:
                raise ValueError("桌号须为 1 至 9999 的整数。")
            if table_id in table_ids or number in table_numbers:
                raise ValueError("桌号不能重复。")
            table_ids.add(table_id)
            table_numbers.add(number)
            seats = []
            for raw in table["seats"]:
                seat_number = raw["number"]
                if type(seat_number) is not int or not 1 <= seat_number <= 9999:
                    raise ValueError("座号须为 1 至 9999 的整数。")
                seat_id = f"{table_id}-{seat_number}"
                if seat_id in self.seats or type(raw.get("blocked", False)) is not bool:
                    raise ValueError("同一张桌的座号不能重复，且保留状态须明确。")
                seat = {**map_point(raw), "id": seat_id, "number": seat_number, "blocked": raw.get("blocked", False)}
                seats.append(seat)
                self.seats[seat_id] = seat
            self.tables.append({**map_point(table), "id": table_id, "number": number, "label": f"{number:02d} 桌",
                                "seats": sorted(seats, key=lambda seat: seat["number"])})
        self.tables.sort(key=lambda table: table["number"])

    def settings(self):
        tables = [{key: value for key, value in table.items() if key != "label"} for table in self.tables]
        return {**self.event, "radius": self.radius, "tables": tables}

    def phase(self, now):
        if now < self.opens_at:
            return "closed"
        if now < self.starts_at:
            return "advance"
        if now < self.protection_ends_at:
            return "protected"
        return "open"

    def check_reservations(self, db):
        seat_ids = {row["seat_id"] for row in db.execute("SELECT seat_id FROM reservations")}
        if any(seat_id not in self.seats or self.seats[seat_id]["blocked"] for seat_id in seat_ids):
            raise ValueError("改动涉及已有预约的座位，请先处理对应预约。")
