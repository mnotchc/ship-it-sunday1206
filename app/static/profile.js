"use strict";

const byId = (id) => document.getElementById(id);
const { element, fields, render } = SeatingProfile;
const form = byId("profile-form");
const intents = byId("profile-intents-edit");
const endpoint = `/api${location.pathname}`;

function showNotice(message, error = false) {
  const notice = byId("profile-notice");
  notice.textContent = message;
  notice.hidden = !message;
  notice.classList.toggle("error", error);
}

async function request(path, data) {
  const options = data === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  };
  const response = await fetch(path, options);
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error);
    error.status = response.status;
    throw error;
  }
  return result;
}

function input(label, name, multiline, limit, value = "") {
  const wrapper = element("label", label);
  const control = element(multiline ? "textarea" : "input");
  control.name = name;
  control.maxLength = limit;
  control.value = value;
  if (multiline) control.rows = 2;
  wrapper.append(control);
  return wrapper;
}

function syncIntentButton() {
  byId("add-intent").disabled = intents.children.length >= 6;
}

function addIntent(intent = {}) {
  const row = element("fieldset", "", "table-settings intent-editor");
  const remove = element("button", "移除此项", "quiet");
  remove.type = "button";
  remove.addEventListener("click", () => {
    row.remove();
    syncIntentButton();
  });
  row.append(element("legend", "活动诉求"), input("诉求标题", "intent_title", false, 60, intent.title),
    input("具体想聊或完成什么", "intent_detail", true, 600, intent.detail), remove);
  intents.append(row);
  syncIntentButton();
  return row;
}

function showProfile(data) {
  byId("profile-signin").hidden = true;
  byId("profile-workspace").hidden = false;
  byId("profile-title").textContent = data.owner ? "我的主页" : data.display_name;
  document.title = `${data.owner ? "我的主页" : data.display_name} · Social Seating`;
  const seat = byId("profile-seat");
  seat.hidden = !data.seat;
  if (data.seat) {
    seat.textContent = data.seat.label;
    seat.href = `/?seat=${encodeURIComponent(data.seat.id)}`;
  }
  form.hidden = !data.owner;
  const view = byId("profile-public");
  view.hidden = data.owner;
  view.replaceChildren();
  if (!data.owner) {
    view.append(render(data.profile, "暂无公开详细资料。"));
    return;
  }
  byId("profile-registration").textContent = `报名姓名 ${data.registered_name} · ${data.email}`;
  form.elements.namedItem("public_name").value = data.public_name;
  form.elements.namedItem("visible").checked = data.visible;
  const inputs = byId("profile-inputs");
  inputs.replaceChildren();
  for (const [key, label, kind] of fields) {
    const value = kind === "list" ? data.profile[key]?.join("、") : data.profile[key];
    const control = input(label, key, kind === "text", kind === "list" ? 750 : 600, value);
    if (kind === "list") control.querySelector("input").placeholder = "用顿号或逗号分隔";
    inputs.append(control);
  }
  intents.replaceChildren();
  for (const intent of data.profile.intents ?? []) addIntent(intent);
  syncIntentButton();
}

function showError(error) {
  if (error.status === 401) byId("profile-signin").hidden = false;
  showNotice(error.status ? error.message : "暂时无法读取或保存资料，请重试。", true);
}

byId("add-intent").addEventListener("click", () => addIntent().querySelector("input").focus());
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = form.querySelector("button[type=submit]");
  if (submit.disabled) return;
  const values = new FormData(form);
  const profile = {};
  for (const [key, , kind] of fields) {
    const value = values.get(key).trim();
    profile[key] = kind === "list" ? value.split(/[、，,]/).map((item) => item.trim()).filter(Boolean) : value;
  }
  const details = values.getAll("intent_detail");
  profile.intents = values.getAll("intent_title").map((title, index) => ({ title, detail: details[index] }));
  submit.disabled = true;
  try {
    showProfile(await request("/api/profile", {
      public_name: values.get("public_name"), visible: values.has("visible"), profile,
    }));
    showNotice("个人资料已保存。");
  } catch (error) {
    showError(error);
  } finally {
    submit.disabled = false;
    byId("profile-notice").scrollIntoView({ block: "nearest" });
  }
});

request(endpoint).then(showProfile).catch(showError);
