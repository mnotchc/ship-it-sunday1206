"use strict";

const byId = (id) => document.getElementById(id);
const confirmation = byId("confirmation");
const aiDialog = byId("ai-dialog");
const aiPreviewPanel = byId("ai-preview-panel");
const aiPreview = byId("ai-preview");
const aiFeedback = byId("ai-feedback");
const aiReload = byId("ai-reload");
const aiCopy = byId("ai-copy");
const swapDialog = byId("swap-dialog");
const swapForm = byId("swap-form");
const popup = byId("map-popup");
const mapCanvas = byId("map-canvas");
const mapImage = byId("map-image");
const statusLabels = { free: "空座", occupied: "已预约", mine: "我的座位", blocked: "保留座" };
const statusIcons = { occupied: "●", mine: "✓", blocked: "×" };
let state;
let loginDefaults;
let selection;
let releaseSeat;
let linkedSeat = new URLSearchParams(location.search).get("seat");
let busy = false;
let refreshId = 0;
let stale = false;
let originalPrompt = "";
let swapTarget;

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

function profileLink(person, className = "quiet") {
  const link = node("a", className, "查看个人主页");
  link.href = person.id === state.me?.id ? "/profile" : `/profile/${person.id}`;
  link.setAttribute("aria-label", `查看${person.name}的个人主页`);
  return link;
}

function notice(message, isError = false) {
  const element = byId("notice");
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle("error", isError);
  if (selection) {
    const feedback = byId("map-feedback");
    feedback.textContent = message;
    feedback.hidden = !message;
    feedback.classList.toggle("error", isError);
    positionPopup();
  }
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
  render();
  openLinkedSeat();
}

function openLinkedSeat() {
  if (!state || !linkedSeat || !mapImage.naturalWidth) return;
  const seat = linkedSeat;
  linkedSeat = null;
  locateSeat(seat);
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
  if (people) closePopup();
}

function findSeat(id) {
  for (const table of state.tables) {
    const seat = table.seats.find((item) => item.id === id);
    if (seat) return { table, seat, label: `${table.label} · ${seat.number} 号座` };
  }
  return null;
}

function popupAnchor() {
  if (!selection) return null;
  return selection.seat ? byId(`chair-${selection.seat}`) : byId(`table-${selection.table}`);
}

function closePopup(restoreFocus = false) {
  const anchor = popupAnchor();
  popup.hidden = true;
  byId("map-feedback").hidden = true;
  if (selection) byId(`table-${selection.table}`)?.classList.remove("active");
  selection = null;
  anchor?.setAttribute("aria-expanded", "false");
  if (restoreFocus) anchor?.focus({ preventScroll: true });
}

function positionPopup() {
  const anchor = popupAnchor();
  if (popup.hidden || !anchor) return;
  const rect = anchor.getBoundingClientRect();
  const map = byId("map-view").querySelector(".map-scroll").getBoundingClientRect();
  const outsideX = rect.right <= map.left || rect.left >= map.right;
  const outsideY = rect.bottom <= Math.max(0, map.top) || rect.top >= Math.min(innerHeight, map.bottom);
  if (outsideX || outsideY) {
    closePopup();
    return;
  }
  const gap = 8;
  const left = rect.left + (rect.width - popup.offsetWidth) / 2;
  const top = rect.bottom + gap + popup.offsetHeight <= innerHeight ? rect.bottom + gap : rect.top - popup.offsetHeight - gap;
  popup.style.left = `${Math.max(gap, Math.min(left, innerWidth - popup.offsetWidth - gap))}px`;
  popup.style.top = `${Math.max(gap, Math.min(top, innerHeight - popup.offsetHeight - gap))}px`;
}

function openPopup(table, seat = null) {
  const alreadyOpen = selection?.table === table && selection.seat === seat;
  closePopup();
  if (alreadyOpen) return;
  selection = { table, seat };
  renderMapPopup();
  if (!popup.hidden) popup.focus({ preventScroll: true });
}

function locateSeat(id) {
  const location = findSeat(id);
  if (!location) return;
  showView(false);
  byId(`chair-${id}`).scrollIntoView({ block: "nearest", inline: "center" });
  openPopup(location.table.id, id);
}

function renderMap() {
  const layout = byId("tables");
  layout.replaceChildren();
  VenueMap.setRadius(mapCanvas, state.map.radius);
  if (mapImage.getAttribute("src") !== state.map.image_url) {
    mapImage.src = state.map.image_url;
  }

  let freeCount = 0;
  for (const table of state.tables) {
    const free = table.seats.filter((seat) => seat.status === "free").length;
    freeCount += free;
    const tableButton = node("button", "map-marker map-table", String(table.number).padStart(2, "0"));
    tableButton.type = "button";
    tableButton.id = `table-${table.id}`;
    tableButton.dataset.table = table.id;
    tableButton.title = `${table.label}，${free} 个空座`;
    tableButton.setAttribute("aria-label", tableButton.title);
    tableButton.setAttribute("aria-haspopup", "dialog");
    tableButton.setAttribute("aria-controls", popup.id);
    tableButton.setAttribute("aria-expanded", "false");
    VenueMap.place(tableButton, table);
    layout.append(tableButton);
    for (const seat of table.seats) {
      const chair = node("button", `map-marker seat map-seat ${seat.status}`, statusIcons[seat.status] ?? seat.number);
      chair.type = "button";
      const label = `${table.label} ${seat.number} 号座，${statusLabels[seat.status]}`;
      chair.title = label;
      chair.id = `chair-${seat.id}`;
      chair.dataset.table = table.id;
      chair.dataset.seat = seat.id;
      chair.setAttribute("aria-label", label);
      chair.setAttribute("aria-haspopup", "dialog");
      chair.setAttribute("aria-controls", popup.id);
      chair.setAttribute("aria-expanded", "false");
      VenueMap.place(chair, seat);
      layout.append(chair);
    }
  }
  byId("free-count").textContent = `全场 ${freeCount} 个空座`;
}

function personSummary(person, label) {
  const block = node("div", "popup-person");
  const role = person.profile?.roles?.join(" · ");
  block.append(node("strong", "", person.id === state.me?.id ? `${person.name}（我）` : person.name));
  if (label || role) block.append(node("p", "muted", [label, role].filter(Boolean).join(" · ")));
  if (person.profile?.bio) block.append(node("p", "profile-bio", person.profile.bio));
  block.append(profileLink(person));
  return block;
}

function occupantOf(seat) {
  return state.participants.find((person) => person.id === seat.occupant?.id);
}

function renderMapPopup() {
  if (!selection) return;
  const anchor = popupAnchor();
  if (!anchor) {
    closePopup();
    return;
  }
  const table = state.tables.find((item) => item.id === selection.table);
  const seat = table.seats.find((item) => item.id === selection.seat);
  const heading = node("h2", "", seat ? `${table.label} · ${seat.number} 号座` : table.label);
  heading.id = "map-popup-title";
  const content = byId("map-popup-content");
  content.replaceChildren(heading);
  if (!seat) {
    const free = table.seats.filter((item) => item.status === "free").length;
    const description = `${table.seats.length} 个座位 · ${free} 个空座`;
    content.append(node("p", "muted", description));
    const members = table.seats.flatMap((item) => {
      const person = occupantOf(item);
      return person ? [personSummary(person, `${item.number} 号座`)] : [];
    });
    content.append(...members);
    if (!members.length) {
      const occupied = table.seats.some((item) => item.status === "occupied");
      content.append(node("p", "muted", occupied ? "登录后可查看同桌参会者。" : "这桌还没有人预约。"));
    }
    const ownTable = findSeat(state.me?.seat_id)?.table;
    if (ownTable && ownTable.id !== table.id && state.phase !== "closed"
        && table.seats.some((item) => occupantOf(item)?.allow_swaps)) {
      content.append(button("secondary", "询问整桌换座", () => openSwap({ table_id: table.id },
        `向 ${table.label} 发送请求。第一个同意的人会与你交换座位。`)));
    }
  } else {
    content.append(node("p", "muted", statusLabels[seat.status]));
    const person = occupantOf(seat);
    if (person) content.append(personSummary(person));
    if (seat.status === "free" && state.phase !== "closed") {
      if (!state.me) {
        content.append(button("secondary", "登录后预约", () => {
          closePopup();
          byId("name").focus();
        }));
      } else {
        const current = state.me.seat_id;
        if (current) content.append(node("p", "muted", "换座成功后，原座位将自动释放。"));
        const select = button("primary", current ? "换到这里" : "预约这个座位", async () => {
          if (busy) return;
          select.disabled = true;
          await mutate("/api/seat", { seat_id: seat.id, expected_seat_id: current }, current ? "换座成功。" : "预约成功。");
          select.disabled = false;
        });
        content.append(select);
      }
    }
    if (seat.status === "occupied" && !state.me) {
      content.append(node("p", "muted", "登录后可查看参会者资料。"));
    }
    if (seat.status === "occupied" && person?.allow_swaps && state.phase !== "closed") {
      if (state.me?.seat_id) {
        content.append(button("secondary", "请求交换这个座位", () => openSwap({ seat_id: seat.id },
          `向 ${table.label} · ${seat.number} 号座的预约者发送请求。对方同意后，你们会交换座位。`)));
      } else if (state.me) {
        content.append(node("p", "muted", "先预约一个空座，再发起交换。"));
      }
    }
  }
  popup.hidden = false;
  anchor.setAttribute("aria-expanded", "true");
  byId(`table-${table.id}`).classList.add("active");
  positionPopup();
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
    if (person.profile?.roles?.length) heading.append(node("span", "", person.profile.roles.join(" · ")));
    row.append(heading);
    const location = findSeat(person.seat_id);
    if (location) {
      row.append(button("secondary", location.label, () => locateSeat(location.seat.id)));
    } else {
      row.append(node("span", "muted", "未选座"));
    }
    item.append(row);
    if (person.profile?.bio) item.append(node("p", "profile-bio", person.profile.bio));
    item.append(profileLink(person));
    if (state.phase !== "closed" && !state.me.seat_id && person.id !== state.me.id && !person.seat_id && person.allow_preferred) {
      const waiting = state.preferred?.status === "pending" && state.preferred.target_id === person.id;
      if (waiting) {
        item.append(node("span", "muted", "正在等待同桌"));
      } else {
        item.append(button("quiet", "优先同桌", () => {
          if (confirm(`等待 ${person.name} 选座？对方选座后，系统会在有空位时自动为你预约同桌座位。`)) {
            mutate("/api/preferred", { target_id: person.id }, "已设置优先同桌。可以在「我的座位」取消。");
          }
        }));
      }
    }
    container.append(item);
  }
}

function renderLogin() {
  const demo = state.demo_registration;
  const name = byId("name");
  const email = byId("email");
  byId("login").hidden = Boolean(state.me);
  byId("resume-demo").hidden = Boolean(state.me) || !state.can_resume_demo;
  if (state.me) {
    loginDefaults = undefined;
    return;
  }
  if (demo && !loginDefaults) {
    const [surnameIndex, nameIndex, emailIndex] = crypto.getRandomValues(new Uint32Array(3));
    const surnames = ["林", "陈", "周", "许", "苏", "宋", "沈", "陆", "方", "程"];
    const names = ["小满", "予安", "知遥", "若宁", "青禾", "明川", "景行", "云舟", "舒然", "向晨"];
    loginDefaults = { name: surnames[surnameIndex % surnames.length] + names[nameIndex % names.length],
                      email: `guest-${emailIndex.toString(36)}@example.com` };
  }
  byId("login-description").textContent = demo
    ? "可以直接用下面的姓名和邮箱登录，也可以自行填写。"
    : "用报名姓名和邮箱登录后，即可查看座位和参会者。";
  byId("login-name-label").textContent = demo ? "姓名（活动内显示）" : "报名姓名";
  byId("login-email-label").textContent = demo ? "邮箱" : "报名邮箱";
  name.placeholder = demo ? loginDefaults.name : "";
  email.placeholder = demo ? loginDefaults.email : "";
  name.required = email.required = !demo;
  name.autocomplete = demo ? "off" : "name";
  email.autocomplete = demo ? "off" : "email";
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
  byId("event-phase").dataset.phase = state.phase;
  byId("event-rules").textContent = event.rules;
  byId("event-rules").hidden = !event.rules;
  byId("workspace").hidden = false;
  const me = state.me;
  byId("my-heading").textContent = me ? "我的座位" : "进入会场";
  const location = findSeat(me?.seat_id);
  renderLogin();
  byId("people-tab").hidden = !me;
  byId("free-count").hidden = !me;
  byId("map-login-hint").hidden = Boolean(me);
  byId("seat-legend").hidden = !me;
  if (!me) showView(false);
  byId("profile-link").hidden = !me;
  byId("logout").hidden = !me;
  byId("my-name").hidden = !me;
  byId("my-name").textContent = me?.name ?? "";
  byId("my-seat").hidden = !me;
  byId("my-seat").textContent = location?.label ?? "尚未选座";
  byId("release").hidden = !location || state.phase === "closed";
  byId("ai-entry").hidden = !me;
  renderMap();
  renderPeople();
  renderMapPopup();
  renderInteractions();
}

function openSwap(target, description) {
  swapTarget = target;
  swapForm.reset();
  byId("swap-feedback").hidden = true;
  byId("swap-description").textContent = `${description} 请求 15 分钟内有效。`;
  swapDialog.showModal();
}

function seatLabel(id) { return findSeat(id)?.label ?? id; }

function renderInteractions() {
  const preference = byId("preferred-status");
  const inbox = byId("swap-inbox");
  const preferred = state.preferred;
  preference.replaceChildren();
  preference.hidden = !preferred;
  if (preferred) {
    const name = preferred.target_name || (preferred.target_id ? `参会者 ${String(preferred.target_id).padStart(3, "0")}` : "对方");
    const messages = {
      pending: preferred.mutual ? `你和 ${name} 都在等对方。你们可以让其中一人先选空座。` : `等待 ${name} 选座。有同桌空位时会自动预约一席。`,
      assigned: `已为你安排与 ${name} 同桌。`, full: `${name} 所在桌已满，请另选座位。`,
      cancelled: "已取消优先同桌。", unavailable: `${name} 的优先同桌等待已结束，请查看当前座位。`,
    };
    preference.append(node("h3", "", "优先同桌"), node("p", "muted", messages[preferred.status]));
    if (preferred.status === "pending") {
      preference.append(button("quiet", "取消等待", () => mutate("/api/preferred", { target_id: null }, "已取消等待。")));
    }
  }
  const incoming = state.incoming_swaps ?? [];
  const outgoing = state.outgoing_swaps ?? [];
  inbox.replaceChildren();
  inbox.hidden = !incoming.length && !outgoing.length;
  if (inbox.hidden) return;
  inbox.append(node("h3", "", "换座请求"));
  for (const request of incoming) {
    const name = request.requester_name || `参会者 ${String(request.requester_id).padStart(3, "0")}`;
    const item = node("div", "swap-item");
    item.append(node("p", "", `${name} 想用 ${seatLabel(request.from_seat)} 换你的 ${seatLabel(request.target_seat)}。`));
    if (request.note) item.append(node("p", "muted", request.note));
    item.append(button("secondary", "同意换座", () => {
      if (confirm(`确认换到 ${seatLabel(request.from_seat)}？`)) {
        mutate("/api/swap/accept", { request_id: request.id }, "已交换座位。");
      }
    }), button("quiet", "谢绝", () => mutate("/api/swap/decline", { request_id: request.id }, "已结束这条请求。")));
    inbox.append(item);
  }
  const statuses = { pending: "等待回应", accepted: "已交换", declined: "未获同意", cancelled: "已撤回",
    expired: "已过期", unavailable: "座位或接收状态已变更" };
  for (const request of outgoing) {
    const destination = request.target_seat ? seatLabel(request.target_seat)
      : state.tables.find((table) => table.id === request.target_table)?.label ?? request.target_table;
    const item = node("div", "swap-item");
    item.append(node("p", "muted", `发往 ${destination} · ${statuses[request.status]}`));
    if (request.status === "pending") {
      item.append(button("quiet", "撤回", () => mutate("/api/swap/cancel", { request_id: request.id }, "已撤回换座请求。")));
    }
    inbox.append(item);
  }
}

byId("swap-close").addEventListener("click", () => swapDialog.close());
swapForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const submit = swapForm.querySelector("[type=submit]");
  const feedback = byId("swap-feedback");
  const note = new FormData(swapForm).get("note");
  submit.disabled = feedback.hidden = true;
  try {
    if (await mutate("/api/swap/request", { ...swapTarget, note }, "已发送换座请求。")) swapDialog.close();
    else {
      feedback.textContent = byId("notice").textContent;
      feedback.hidden = false;
    }
  } finally {
    submit.disabled = false;
  }
});
byId("resume-demo").addEventListener("click", () => mutate("/api/demo/resume", {}, "已继续上次体验。"));

function confirmRelease() {
  if (busy || !state.me) return;
  releaseSeat = state.me.seat_id;
  byId("confirm-title").textContent = "取消预约";
  byId("confirm-text").textContent = `取消 ${findSeat(releaseSeat).label} 的预约后，该座位将向其他参会者开放。`;
  byId("confirm-button").textContent = "取消预约";
  confirmation.returnValue = "";
  confirmation.showModal();
}

async function loadAiPrompt() {
  if (aiReload.disabled) return;
  aiReload.disabled = true;
  aiCopy.disabled = true;
  aiPreview.disabled = true;
  aiFeedback.textContent = "正在生成最新的座位快照…";
  try {
    const { prompt, uses_demo_profile } = await request("/api/seating-prompt");
    originalPrompt = prompt;
    aiPreview.value = prompt;
    aiPreview.disabled = false;
    aiCopy.disabled = false;
    aiFeedback.textContent = uses_demo_profile ? "当前预览使用虚构的体验资料，你可以直接修改。" : "";
  } catch (error) {
    originalPrompt = "";
    aiPreview.value = "";
    aiPreviewPanel.open = true;
    aiFeedback.textContent = error.fromServer ? error.message : "加载失败，请重新生成预览。";
  } finally {
    aiReload.disabled = false;
  }
}

byId("ai-seating").addEventListener("click", () => {
  aiPreview.value = "";
  aiPreviewPanel.open = false;
  aiDialog.showModal();
  loadAiPrompt();
});
aiReload.addEventListener("click", loadAiPrompt);
aiPreview.addEventListener("input", () => {
  aiCopy.disabled = !aiPreview.value.trim();
  aiFeedback.textContent = "";
});
async function freshAiText() {
  const edited = aiPreview.value !== originalPrompt;
  const { prompt } = await request("/api/seating-prompt");
  const withoutTime = (text) => text.replace(/^  "generated_at": .*\n/m, "");
  if (edited && withoutTime(prompt) !== withoutTime(originalPrompt)) {
    throw new Error("选座数据已更新。你的编辑还在框里，请重新生成预览后再复制。");
  }
  if (!edited) aiPreview.value = prompt;
  originalPrompt = prompt;
  return aiPreview.value;
}

aiCopy.addEventListener("click", async () => {
  aiCopy.disabled = aiReload.disabled = aiPreview.readOnly = true;
  aiFeedback.textContent = "正在核对最新座位…";
  const ready = freshAiText();
  try {
    if (typeof ClipboardItem === "function" && navigator.clipboard?.write) {
      const content = ready.then((text) => new Blob([text], { type: "text/plain" }));
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": content })]);
    } else {
      await navigator.clipboard.writeText(await ready);
    }
    aiFeedback.textContent = "已复制。现在打开你常用的 AI，粘贴并发送。";
  } catch {
    try {
      await ready;
      aiPreviewPanel.open = true;
      aiPreview.focus();
      aiPreview.select();
      aiFeedback.textContent = "自动复制失败，已选中文本。请用键盘快捷键或长按手动复制。";
    } catch (error) {
      aiPreviewPanel.open = true;
      aiFeedback.textContent = error.fromServer || error.message.startsWith("选座数据已更新")
        ? error.message : "暂时无法获取最新座位，请重试。";
    }
  } finally {
    aiCopy.disabled = aiReload.disabled = aiPreview.readOnly = false;
  }
});

confirmation.addEventListener("close", () => {
  if (confirmation.returnValue !== "confirm") return;
  mutate("/api/seat", { seat_id: null, expected_seat_id: releaseSeat }, "预约已取消。");
});
byId("login").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.currentTarget.querySelector("button[type=submit]");
  submit.disabled = true;
  const name = byId("name").value.trim() || loginDefaults?.name || "";
  const email = byId("email").value.trim() || loginDefaults?.email || "";
  if (await mutate("/api/login", { name, email }, "已进入活动。")) {
    window.location.assign("/profile?welcome=1");
    return;
  }
  submit.disabled = false;
});
byId("logout").addEventListener("click", () => mutate("/api/logout", {}, "已退出活动。"));
byId("release").addEventListener("click", confirmRelease);
byId("map-tab").addEventListener("click", () => showView(false));
byId("people-tab").addEventListener("click", () => showView(true));
VenueMap.zoom(mapCanvas, byId("map-zoom"));
mapImage.addEventListener("load", () => { openLinkedSeat(); positionPopup(); });
mapCanvas.addEventListener("click", (event) => {
  if (event.detail > 0) {
    const hit = VenueMap.hit(state.tables, mapCanvas.getBoundingClientRect(), event, state.map.radius);
    if (hit) {
      openPopup(hit.table.id, hit.seat.id);
      return;
    }
  }
  const marker = event.target.closest("button[data-table]");
  if (marker && (!marker.dataset.seat || event.detail === 0)) {
    openPopup(marker.dataset.table, marker.dataset.seat ?? null);
  }
});
document.addEventListener("pointerdown", (event) => {
  if (!popup.hidden && !popup.contains(event.target) && !popupAnchor()?.contains(event.target)) closePopup();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !popup.hidden) closePopup(true);
});
document.addEventListener("scroll", (event) => {
  if (!popup.contains(event.target)) positionPopup();
}, true);
window.addEventListener("resize", positionPopup);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
window.addEventListener("online", () => refresh());
setInterval(() => { if (!document.hidden) refresh(); }, 15000);
refresh();
