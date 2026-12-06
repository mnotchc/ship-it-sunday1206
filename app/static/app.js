"use strict";

const byId = (id) => document.getElementById(id);
const confirmation = byId("confirmation");
const statusLabels = { free: "空座", occupied: "已预约", mine: "我的座位", blocked: "保留座" };
const statusIcons = { occupied: "●", mine: "✓", blocked: "×" };
let state;
let tableId;
let seatId;
let pendingSeat;
let busy = false;
let refreshId = 0;
let stale = false;

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function button(className, label, onClick) {
  const element = node("button", className, label);
  element.type = "button";
  element.addEventListener("click", onClick);
  return element;
}

function notice(message, isError = false) {
  const element = byId("notice");
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle("error", isError);
}

async function request(path, data) {
  const options = data === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
  const response = await fetch(path, options);
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error);
    error.fromServer = true;
    throw error;
  }
  return result;
}

function setState(next) {
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  if (!state.tables.some((table) => table.id === tableId)) tableId = state.tables[0].id;
  if (!findSeat(seatId)) seatId = null;
  render();
}

async function refresh(recovering = false) {
  if (busy && !recovering) return;
  const id = ++refreshId;
  try {
    const next = await request("/api/state");
    if (id !== refreshId) return;
    setState(next);
    if (stale) {
      stale = false;
      notice("");
    }
  } catch {
    if (id !== refreshId) return;
    stale = true;
    notice("暂时无法获取最新座位。网络恢复后会自动刷新。", true);
  }
}

async function mutate(path, data, successMessage) {
  if (busy) return false;
  busy = true;
  ++refreshId;
  try {
    setState(await request(path, data));
    stale = false;
    notice(successMessage);
    return true;
  } catch (error) {
    const message = error.fromServer ? error.message : "暂时无法确认操作结果，请查看刷新后的座位。";
    await refresh(true);
    notice(message, true);
    return false;
  } finally {
    busy = false;
  }
}

function showView(people) {
  byId("map-tab").setAttribute("aria-pressed", String(!people));
  byId("people-tab").setAttribute("aria-pressed", String(people));
  byId("map-view").hidden = people;
  byId("people-view").hidden = !people;
}

function findSeat(id) {
  for (const table of state.tables) {
    const seat = table.seats.find((item) => item.id === id);
    if (seat) return { table, seat, label: `${table.label} · ${seat.number} 号座` };
  }
  return null;
}

function selectTable(id, selectedSeat = null) {
  tableId = id;
  seatId = selectedSeat;
  for (const table of byId("tables").children) {
    const active = table.dataset.id === tableId;
    table.classList.toggle("active", active);
    table.querySelector(".table-label").setAttribute("aria-pressed", String(active));
    for (const seat of table.querySelectorAll("button.seat")) {
      seat.setAttribute("aria-pressed", String(seat.dataset.id === seatId));
    }
  }
  renderTableDetails();
  if (matchMedia("(max-width: 720px)").matches) byId("table-detail").scrollIntoView({ block: "start" });
}

function renderMap() {
  const layout = byId("tables");
  layout.replaceChildren();
  layout.closest(".floor").style.setProperty("--columns", Math.max(...state.tables.map((table) => table.column)));
  for (const position of ["front", "back"]) {
    const name = state.event.landmarks[position];
    byId(position).textContent = name ?? "";
    byId(position).hidden = !name;
  }

  let freeCount = 0;
  for (const table of state.tables) {
    const free = table.seats.filter((seat) => seat.status === "free").length;
    freeCount += free;
    const active = table.id === tableId;
    const card = node("div", active ? "table active" : "table");
    card.dataset.id = table.id;
    card.style.gridColumn = table.column;
    card.style.gridRow = table.row;
    const tableButton = button("table-label", table.label, () => selectTable(table.id));
    tableButton.setAttribute("aria-pressed", String(active));
    tableButton.append(node("small", "", `${free} 个空座`));
    const chairs = table.seats.map((seat) => {
      const chair = button(`seat ${seat.status}`, statusIcons[seat.status] ?? seat.number, () => selectTable(table.id, seat.id));
      const label = `${table.label} ${seat.number} 号座，${statusLabels[seat.status]}`;
      chair.title = label;
      chair.dataset.id = seat.id;
      chair.setAttribute("aria-label", label);
      chair.setAttribute("aria-pressed", String(seat.id === seatId));
      return chair;
    });
    const top = node("div", "chairs");
    const bottom = node("div", "chairs");
    const midpoint = Math.ceil(chairs.length / 2);
    top.append(...chairs.slice(0, midpoint));
    bottom.append(...chairs.slice(midpoint));
    card.append(top, tableButton, bottom);
    layout.append(card);
  }
  byId("free-count").textContent = `全场 ${freeCount} 个空座`;
}

function renderTableDetails() {
  const detail = byId("table-detail");
  const table = state.tables.find((item) => item.id === tableId);
  const heading = node("h2", "", table.label);
  heading.id = "table-title";
  const free = table.seats.filter((seat) => seat.status === "free").length;
  const description = [table.features, `${table.seats.length} 个座位 · ${free} 个空座`].filter(Boolean).join(" · ");
  const rows = node("ul", "seat-list");
  for (const seat of table.seats) {
    const row = node("li", seat.id === seatId ? "seat-row active" : "seat-row");
    const info = node("div", "seat-info");
    const status = seat.status === "occupied" && seat.occupant ? seat.occupant.name : statusLabels[seat.status];
    info.append(node("strong", "", `${seat.number} 号座`), node("span", "", status));
    row.append(info);
    if (seat.status === "free" && state.me && state.phase !== "closed") {
      const action = state.me.seat_id ? "换到这里" : "预约";
      const select = button("secondary seat-action", action, () => confirmSeat(seat.id));
      select.setAttribute("aria-label", `${action}，${table.label} ${seat.number} 号座`);
      row.append(select);
    }
    const person = state.participants.find((item) => item.id === seat.occupant?.id);
    if (person?.profile) {
      row.append(button("quiet seat-action", "查看资料", () => {
        showView(true);
        const details = byId(`profile-${person.id}`);
        details.open = true;
        details.querySelector("summary").focus();
      }));
    }
    rows.append(row);
  }
  detail.replaceChildren(heading, node("p", "muted", description), rows);
}

function renderProfile(person) {
  const profile = person.profile;
  const details = node("details", "participant-profile");
  details.id = `profile-${person.id}`;
  const summary = node("summary", "", "查看完整资料");
  summary.setAttribute("aria-label", `查看${person.name}的完整资料`);
  const fields = node("dl", "profile-fields");
  const values = [
    ["行业与背景", profile.industry], ["擅长技能", profile.skills.join("、")],
    ["长期兴趣", profile.interests.join("、")], ["最近在做", profile.current_focus],
    ["过往经历", profile.experience], ["希望遇见", profile.looking_for],
    ["想讨论的话题", profile.topics.join("、")], ["愿意分享", profile.can_share],
    ["今日参与方式", profile.participation], ["交流偏好", profile.exchange],
    ["座位偏好", profile.seat_preferences],
  ];
  for (const [label, value] of values) fields.append(node("dt", "", label), node("dd", "", value));
  const intents = node("ul", "profile-intents");
  for (const intent of profile.intents) {
    const item = node("li");
    item.append(node("strong", "", intent.title), node("p", "", intent.detail));
    intents.append(item);
  }
  details.append(summary, node("h3", "", "本场活动诉求"), intents, fields);
  return details;
}

function renderPeople() {
  const container = byId("people");
  container.replaceChildren();
  byId("people-count").textContent = state.me ? `${state.participants.length} 人` : "";
  byId("people-empty").textContent = state.me ? "" : "进入活动后可以查看参会者及其座位。";
  for (const person of state.participants) {
    const item = node("li", "participant");
    const row = node("div", "person");
    const name = person.id === state.me.id ? `${person.name}（我）` : person.name;
    const heading = node("div", "seat-info");
    heading.append(node("strong", "", name));
    if (person.profile) heading.append(node("span", "", person.profile.roles.join(" · ")));
    row.append(heading);
    const location = findSeat(person.seat_id);
    if (location) {
      row.append(button("secondary", location.label, () => {
        showView(false);
        selectTable(location.table.id, location.seat.id);
      }));
    } else {
      row.append(node("span", "muted", "未选座"));
    }
    item.append(row);
    if (person.profile) {
      item.append(node("p", "profile-bio", person.profile.bio), renderProfile(person));
    } else {
      item.append(node("p", "profile-bio muted", "暂无公开详细资料"));
    }
    container.append(item);
  }
}

function render() {
  const event = state.event;
  let timeZone = event.timezone;
  try {
    new Intl.DateTimeFormat("zh-CN", { timeZone });
  } catch {
    timeZone = "UTC";
  }
  const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeZone });
  const clock = new Intl.DateTimeFormat("zh-CN", { timeStyle: "short", timeZone });
  const phases = {
    closed: `选座将于 ${date.format(new Date(event.opens_at))} ${clock.format(new Date(event.opens_at))} 开放`,
    advance: "提前预约已开放 · 入场后按最新预约入座",
    protected: `预约保护至 ${clock.format(new Date(event.protection_ends_at))} · 仍可换到空座`,
    open: "预约保护已结束 · 仍可选座或换座，入座前请现场确认",
  };
  byId("event-meta").textContent = `${date.format(new Date(event.starts_at))} · ${event.venue}`;
  byId("event-name").textContent = event.name;
  byId("event-description").textContent = event.description;
  byId("event-phase").textContent = phases[state.phase];
  byId("event-rules").textContent = event.rules;
  byId("event-rules").hidden = !event.rules;
  byId("workspace").hidden = false;
  const me = state.me;
  const location = findSeat(me?.seat_id);
  byId("login").hidden = Boolean(me);
  byId("logout").hidden = !me;
  byId("my-name").hidden = !me;
  byId("my-name").textContent = me?.name ?? "";
  byId("my-seat").hidden = !me;
  byId("my-seat").textContent = location?.label ?? "尚未选座";
  byId("release").hidden = !location || state.phase === "closed";
  renderMap();
  renderPeople();
  renderTableDetails();
}

function confirmSeat(target) {
  if (busy || !state.me) return;
  const current = state.me.seat_id;
  const destination = findSeat(target);
  const label = destination?.label;
  const action = !target ? "取消预约" : current ? "确认换座" : "确认预约";
  byId("confirm-title").textContent = action;
  byId("confirm-text").textContent = !target
    ? `取消 ${findSeat(current).label} 的预约后，该座位将向其他参会者开放。`
    : current ? `换到 ${label} 后，原座位将自动释放。` : `你将预约 ${label}。`;
  byId("confirm-button").textContent = action;
  confirmation.returnValue = "";
  pendingSeat = { seat_id: target, expected_seat_id: current };
  confirmation.showModal();
}

confirmation.addEventListener("close", () => {
  if (confirmation.returnValue !== "confirm") return;
  const message = pendingSeat.seat_id ? "座位已更新。" : "预约已取消。";
  mutate("/api/seat", pendingSeat, message);
});
byId("login").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.currentTarget.querySelector("button[type=submit]");
  submit.disabled = true;
  if (await mutate("/api/login", { name: byId("name").value, email: byId("email").value }, "已进入活动。")) {
    byId("login").reset();
  }
  submit.disabled = false;
});
byId("logout").addEventListener("click", () => mutate("/api/logout", {}, "已退出活动。"));
byId("release").addEventListener("click", () => confirmSeat(null));
byId("map-tab").addEventListener("click", () => showView(false));
byId("people-tab").addEventListener("click", () => showView(true));
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
window.addEventListener("online", () => refresh());
setInterval(() => { if (!document.hidden) refresh(); }, 15000);
refresh();
