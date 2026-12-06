"use strict";

const byId = (id) => document.getElementById(id);
const form = byId("profile-form");
const logout = byId("profile-logout");
const editor = new SeatingProfile.Editor(form);
const endpoint = `/api${location.pathname}`;
const welcome = new URLSearchParams(location.search).has("welcome");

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

function showProfile(data) {
  byId("profile-signin").hidden = true;
  logout.hidden = false;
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
    view.append(SeatingProfile.render(data.profile, "暂无公开详细资料。"));
    return;
  }
  byId("profile-registration").textContent = `报名姓名 ${data.registered_name} · ${data.email}`;
  form.elements.namedItem("public_name").value = data.public_name;
  form.elements.namedItem("visible").checked = data.visible;
  for (const key of ["ai_export", "allow_preferred", "allow_swaps"]) form.elements.namedItem(key).checked = data[key];
  byId("profile-guide").hidden = byId("profile-skip").hidden = !welcome;
  byId("profile-demo-guide").hidden = !data.demo_profile_template;
  form.querySelector("button[type=submit]").textContent = welcome ? "保存并去选座" : "保存资料";
  editor.show(data.profile, data.demo_profile_template);
}

function importFeedback(message) {
  const feedback = byId("profile-import-feedback");
  feedback.textContent = message;
  feedback.hidden = false;
}

byId("copy-profile-prompt").addEventListener("click", async () => {
  const prompt = SeatingProfile.profilePrompt();
  try {
    await navigator.clipboard.writeText(prompt);
    byId("profile-prompt-fallback").hidden = true;
    importFeedback("已复制。发给你的 AI，再把返回的 JSON 粘贴回来。");
  } catch {
    const field = byId("profile-prompt");
    byId("profile-prompt-fallback").hidden = false;
    field.value = prompt;
    field.focus();
    field.select();
    importFeedback("已选中 Prompt，请手动复制。");
  }
});

byId("import-profile").addEventListener("click", () => {
  try {
    const imported = SeatingProfile.importProfile(byId("profile-json").value);
    const current = editor.read();
    if (imported.intents) {
      const existing = current.intents.filter((intent) => intent.title.trim() || intent.detail.trim());
      const titles = new Set(existing.map((intent) => intent.title.trim()));
      imported.intents = [...existing, ...imported.intents.filter((intent) => !titles.has(intent.title))].slice(0, 6);
    }
    editor.show({ ...current, ...imported });
    importFeedback("已填入表单。请检查内容和公开设置，再保存资料。");
  } catch (error) {
    importFeedback(error.message);
  }
});

function showError(error) {
  if (error.status === 401) {
    byId("profile-signin").hidden = false;
    byId("profile-workspace").hidden = true;
    logout.hidden = true;
  }
  showNotice(error.status ? error.message : "暂时无法读取或保存资料，请重试。", true);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = form.querySelector("button[type=submit]");
  if (submit.disabled) return;
  const values = new FormData(form);
  submit.disabled = true;
  try {
    const saved = await request("/api/profile", {
      public_name: values.get("public_name"), visible: values.has("visible"), profile: editor.read(),
      ai_export: values.has("ai_export"), allow_preferred: values.has("allow_preferred"), allow_swaps: values.has("allow_swaps"),
    });
    if (welcome) window.location.assign("/");
    else {
      showProfile(saved);
      showNotice("个人资料已保存。");
    }
  } catch (error) {
    showError(error);
  } finally {
    submit.disabled = false;
    byId("profile-notice").scrollIntoView({ block: "nearest" });
  }
});

logout.addEventListener("click", async () => {
  logout.disabled = true;
  try {
    await request("/api/logout", {});
    window.location.replace("/");
  } catch {
    showNotice("暂时无法退出登录，请重试。", true);
    logout.disabled = false;
  }
});

request(endpoint).then(showProfile).catch(showError);
