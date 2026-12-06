"use strict";

const byId = (id) => document.getElementById(id);
const loginForm = byId("admin-login");
const eventForm = byId("event-form");
const registrationForm = byId("registration-form");
const venueEditor = new VenueEditor(byId("venue-editor"), notice, queueEventSave);
const profileDialog = byId("admin-profile-dialog");
const profileForm = byId("admin-profile-form");
const profileEditor = new SeatingProfile.Editor(profileForm);
const times = ["opens_at", "starts_at", "protection_ends_at"];
let current;
let busy = false;
let eventRevision;
let savingEvent = false;
let pendingEvent = false;
let editingParticipant;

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
  pendingEvent = false;
  if (profileDialog.open) profileDialog.close();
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
  eventRevision = settings.revision;
  for (const key of ["name", "venue", "timezone", "description", "rules"]) {
    eventForm.elements.namedItem(key).value = settings[key];
  }
  for (const key of times) eventForm.elements.namedItem(key).value = settings[key].slice(0, 16);
  eventForm.elements.namedItem("offset").value = settings.opens_at.slice(-6);
  venueEditor.configure(settings);
  eventStatus("更改后自动保存");
}

function showPeople() {
  venueEditor.showReservations(current.participants);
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
    const actions = box("div", "", "roster-actions");
    actions.append(action("编辑档案", () => editProfile(person, display), "secondary seat-action"));
    if (person.seat_id) {
      actions.append(action("释放座位", () => {
        if (confirm(`确认释放 ${display} 的预约（${seat}）？`)) {
          run(async () => {
            current = await api("release", { participant_id: person.id, seat_id: person.seat_id });
            showPeople();
          }, "座位已释放。");
        }
      }, "secondary seat-action"));
    }
    actions.append(action("删除账号", () => {
      if (!confirm(`删除「${display}」的参会账号？报名记录和个人档案会被删除，已登录的会话会失效，已有预约会释放。此操作无法在后台撤销。`)) return;
      run(async () => {
        current = await api("delete-participant", { participant_id: person.id });
        showPeople();
      }, "参会账号已删除。");
    }, "quiet seat-action delete-account"));
    row.append(info, actions);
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
  if (picker.selectedIndex < 0) picker.selectedIndex = 0;
}

function editProfile(person, display) {
  editingParticipant = person.id;
  byId("admin-profile-title").textContent = `编辑${display}的档案`;
  byId("admin-profile-visibility").textContent = person.visible
    ? "详细资料当前已向活动内参会者公开。" : "详细资料当前仅本人和主办方可见。";
  byId("admin-profile-error").hidden = true;
  profileForm.elements.namedItem("public_name").value = person.public_name ?? "";
  profileEditor.show(person.profile);
  profileDialog.showModal();
  profileDialog.scrollTop = 0;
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

function eventStatus(message, error = false, retry = false) {
  const status = byId("event-save-status");
  status.textContent = message;
  status.classList.toggle("error", error);
  byId("event-retry").hidden = !retry;
  byId("event-reload").hidden = !error;
}

function readEvent() {
  if (!eventForm.checkValidity()) throw Object.assign(new Error("请检查活动名称、时间和时区后重试。"), { status: 400 });
  const fields = Object.fromEntries(new FormData(eventForm));
  const { offset, ...settings } = fields;
  try {
    new Intl.DateTimeFormat("zh-CN", { timeZone: settings.timezone });
  } catch {
    throw Object.assign(new Error("活动时区无效，请填写 Asia/Shanghai 这类时区名称。"), { status: 400 });
  }
  for (const key of times) settings[key] += `:00${offset}`;
  return settings;
}

async function queueEventSave() {
  if (!current) return;
  pendingEvent = true;
  if (savingEvent) return;
  savingEvent = true;
  byId("admin-logout").disabled = true;
  eventStatus("保存中…");
  try {
    while (pendingEvent) {
      pendingEvent = false;
      const settings = readEvent();
      const { values, file } = await venueEditor.values().catch((error) => {
        error.status = 400;
        throw error;
      });
      const saved = await api("event", { ...settings, ...values, revision: eventRevision });
      eventRevision = saved.settings.revision;
      venueEditor.imageSaved(file, saved.settings.image_url);
      venueEditor.showReservations(saved.participants);
    }
    eventStatus("已自动保存");
  } catch (error) {
    pendingEvent = false;
    if (error.status === 401) displayLogin();
    else eventStatus(error.status ? error.message : "自动保存失败，请检查网络后重试。", true, error.status !== 409);
  } finally {
    savingEvent = false;
    byId("admin-logout").disabled = false;
  }
}

eventForm.addEventListener("submit", (event) => { event.preventDefault(); queueEventSave(); });
eventForm.addEventListener("change", (event) => {
  if (!event.target.closest("#venue-editor")) queueEventSave();
});
byId("event-retry").addEventListener("click", queueEventSave);
byId("event-reload").addEventListener("click", () => run(async () => {
  if (!savingEvent) showWorkspace(await api("state"));
}, "已重新加载活动与场地。"));

byId("admin-profile-cancel").addEventListener("click", () => profileDialog.close());
profileDialog.addEventListener("cancel", (event) => {
  if (profileForm.querySelector("button[type=submit]").disabled) event.preventDefault();
});
profileForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = profileForm.querySelector("button[type=submit]");
  if (submit.disabled) return;
  const cancel = byId("admin-profile-cancel");
  const errorBox = byId("admin-profile-error");
  errorBox.hidden = true;
  submit.disabled = cancel.disabled = true;
  try {
    current = await api("profile", { participant_id: editingParticipant,
      public_name: profileForm.elements.namedItem("public_name").value, profile: profileEditor.read() });
    profileDialog.close();
    showPeople();
    notice("参会者档案已保存。");
  } catch (error) {
    if (error.status === 401) displayLogin();
    else {
      errorBox.textContent = error.status ? error.message : "档案暂时无法保存，请重试。";
      errorBox.hidden = false;
      errorBox.scrollIntoView({ block: "nearest" });
    }
  } finally {
    submit.disabled = cancel.disabled = false;
  }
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
