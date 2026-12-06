from datetime import datetime
import re


def required_text(value, label, limit=100):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > limit:
        raise ValueError(f"请输入{label}，最多 {limit} 字。")
    return value.strip()


class Venue:
    def __init__(self, config):
        self.event = {key: required_text(config.get(key), label, limit) for key, label, limit in (
            ("name", "活动名称", 100), ("venue", "场地名称", 100), ("timezone", "时区", 50),
            ("opens_at", "选座开放时间", 40), ("starts_at", "活动开始时间", 40),
            ("protection_ends_at", "预约保护结束时间", 40),
        )}
        self.event["landmarks"] = {position: config["landmarks"].get(position, "").strip()
                                   for position in ("front", "back")}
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

        blocked = set(config["blocked_seats"])
        self.tables = []
        self.seats = {}
        table_ids = set()
        positions = set()
        for table in config["tables"]:
            table_id = table["id"]
            row, column, count = (table[key] for key in ("row", "column", "seat_count"))
            if not isinstance(table_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,24}", table_id):
                raise ValueError("桌位编号只能包含字母、数字、下划线和短横线，最多 24 字符。")
            if any(type(value) is not int or not 1 <= value <= 24 for value in (row, column, count)):
                raise ValueError("桌位的行、列和座位数须为 1 至 24 的整数。")
            if table_id in table_ids or (row, column) in positions:
                raise ValueError("桌位编号及其行列位置均不能重复。")
            table_ids.add(table_id)
            positions.add((row, column))
            seats = []
            for number in range(1, count + 1):
                seat_id = f"{table_id}-{number}"
                seat = {"id": seat_id, "number": number, "blocked": seat_id in blocked}
                seats.append(seat)
                self.seats[seat_id] = seat
            self.tables.append({"id": table_id, "label": required_text(table["label"], "桌名", 30),
                                "row": row, "column": column, "seat_count": count,
                                "features": table.get("features", "").strip(), "seats": seats})
        if not self.tables or len(self.tables) > 100:
            raise ValueError("场地请设置 1 至 100 张桌子。")
        if blocked - self.seats.keys():
            raise ValueError("保留座配置中包含不存在的座位。")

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
