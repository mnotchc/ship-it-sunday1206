"use strict";

const byId = (id) => document.getElementById(id);
const loginForm = byId("admin-login");
const eventForm = byId("event-form");
const registrationForm = byId("registration-form");
const venueEditor = new VenueEditor(byId("venue-editor"), notice);
const times = ["opens_at", "starts_at", "protection_ends_at"];
let current;
let busy = false;

function notice(message, error = false) {
  const box = byId("admin-notice");
  box.textContent = message;
  box.hidden = !message;
  box.classList.toggle("error", error);
  if (message) box.scrollIntoView({ block: "nearest" });
}

async function api(action, data) {
  const options = data === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  };
  const response = await fetch(`/api/admin/${action}`, options);
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error);
    error.status = response.status;
    throw error;
  }
  return result;
}

function displayLogin() {
  current = undefined;
  registrationForm.reset();
  byId("admin-workspace").hidden = true;
  byId("admin-logout").hidden = true;
  loginForm.hidden = false;
}

function box(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function action(label, run, className = "secondary") {
  const button = box("button", label, className);
  button.type = "button";
  button.addEventListener("click", run);
  return button;
}

function showSettings(settings) {
  for (const key of ["name", "venue", "timezone", "description", "rules"]) {
    eventForm.elements.namedItem(key).value = settings[key];
  }
  for (const key of times) eventForm.elements.namedItem(key).value = settings[key].slice(0, 16);
  eventForm.elements.namedItem("offset").value = settings.opens_at.slice(-6);
  venueEditor.configure(settings);
}

function showPeople() {
  const picker = byId("registration-person");
  const selected = picker.value;
  picker.replaceChildren(new Option("添加报名记录", ""));
  const list = byId("roster");
  list.replaceChildren();
  for (const person of current.participants) {
    const display = person.name || person.public_name || `参会者 ${String(person.id).padStart(3, "0")}`;
    picker.append(new Option(display, person.id));
    const item = box("li", "", "participant");
    const row = box("div", "", "person");
    const info = box("div", "", "seat-info");
    const seatParts = person.seat_id?.split("-") ?? [];
    const number = seatParts.pop();
    const tableId = seatParts.join("-");
    const table = current.settings.tables.find((item) => item.id === tableId);
    const seat = table ? `${String(table.number).padStart(2, "0")} 桌 · ${number} 号座` : "未选座";
    info.append(box("strong", display), box("span", `${person.email || "未关联报名"} · ${seat}`));
    row.append(info);
    if (person.seat_id) {
      row.append(action("释放座位", () => {
        if (confirm(`确认释放 ${display} 的预约（${seat}）？`)) {
          run(async () => {
            current = await api("release", { participant_id: person.id, seat_id: person.seat_id });
            showPeople();
          }, "座位已释放。");
        }
      }, "secondary seat-action"));
    }
    const details = box("details", "", "participant-profile");
    const summary = box("summary", "查看完整档案");
    summary.setAttribute("aria-label", `查看${display}的完整档案`);
    const enrollment = box("dl", "", "profile-fields enrollment-fields");
    const account = [
      ["参会编号", String(person.id).padStart(3, "0")], ["报名姓名", person.name || "未关联"],
      ["报名邮箱", person.email || "未关联"], ["公开昵称", person.public_name || "未设置"],
      ["当前座位", seat], ["详细资料", person.visible ? "已向活动内参会者公开" : "仅本人和主办方可查看"],
    ];
    for (const [label, value] of account) enrollment.append(box("dt", label), box("dd", value));
    details.append(summary, enrollment, SeatingProfile.render(person.profile, "暂无填写的详细资料。"));
    item.append(row, details);
    list.append(item);
  }
  picker.value = selected;
}

function showWorkspace(state) {
  current = state;
  loginForm.hidden = true;
  byId("admin-logout").hidden = false;
  byId("admin-workspace").hidden = false;
  showSettings(state.settings);
  showPeople();
}

async function run(work, message) {
  if (busy) return;
  busy = true;
  try {
    await work();
    notice(message);
  } catch (error) {
    if (error.status === 401) displayLogin();
    notice(error.status ? error.message : "操作未完成，请重试。", true);
  } finally {
    busy = false;
  }
}

loginForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(loginForm));
  loginForm.reset();
  run(async () => showWorkspace(await api("login", data)), "");
});
byId("admin-logout").addEventListener("click", () => run(async () => {
  await api("logout", {});
  displayLogin();
}, "已退出后台。"));

eventForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const fields = Object.fromEntries(new FormData(eventForm));
  const { offset, ...settings } = fields;
  try {
    new Intl.DateTimeFormat("zh-CN", { timeZone: settings.timezone });
  } catch {
    notice("活动时区无效，请填写 Asia/Shanghai 这类时区名称。", true);
    return;
  }
  for (const key of times) settings[key] += `:00${offset}`;
  run(async () => {
    const layout = await venueEditor.values().catch((error) => {
      error.status = 400;
      throw error;
    });
    current = await api("event", { ...settings, ...layout });
    showSettings(current.settings);
    showPeople();
  }, "活动与场地已保存。");
});

byId("registration-person").addEventListener("change", (event) => {
  const person = current.participants.find((item) => item.id === Number(event.target.value));
  for (const key of ["name", "email", "public_name"]) registrationForm.elements.namedItem(key).value = person?.[key] ?? "";
});
registrationForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(registrationForm));
  data.participant_id = Number(data.participant_id) || null;
  run(async () => {
    current = await api("registration", data);
    registrationForm.reset();
    showPeople();
  }, "报名信息已保存。");
});

api("state").then(showWorkspace).catch((error) => {
  displayLogin();
  if (error.status !== 401) notice("暂时无法连接后台，请刷新后重试。", true);
});
