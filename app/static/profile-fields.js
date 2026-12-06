"use strict";

const SeatingProfile = (() => {
  const fields = [
    ["bio", "个人简介", "text"], ["roles", "职业或角色", "list"], ["industry", "行业与背景", "text"],
    ["skills", "擅长技能", "list"], ["interests", "长期兴趣", "list"], ["current_focus", "最近在做", "text"],
    ["experience", "过往经历", "text"], ["looking_for", "希望遇见的人", "text"], ["topics", "想讨论的话题", "list"],
    ["can_share", "愿意分享的经验", "text"], ["participation", "今日参与方式", "short"],
    ["exchange", "交流偏好", "short"], ["seat_preferences", "座位偏好", "short"],
  ];

  function element(tag, value, className) {
    const result = document.createElement(tag);
    if (value) result.textContent = value;
    if (className) result.className = className;
    return result;
  }

  function render(profile, empty) {
    const wrapper = element("div", "", "profile-summary");
    const list = element("dl", "", "profile-fields");
    for (const [key, label, kind] of fields) {
      const value = kind === "list" ? profile[key]?.join("、") : profile[key];
      if (value) list.append(element("dt", label), element("dd", value));
    }
    if (profile.intents?.length) {
      const intents = element("ul", "", "profile-intents");
      for (const intent of profile.intents) {
        const item = element("li");
        item.append(element("strong", intent.title));
        if (intent.detail) item.append(element("p", intent.detail));
        intents.append(item);
      }
      wrapper.append(element("h3", "本场活动诉求"), intents);
    }
    if (list.children.length) wrapper.append(list);
    if (!wrapper.children.length) wrapper.append(element("p", empty, "muted"));
    return wrapper;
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

  class Editor {
    constructor(form) {
      this.form = form;
      this.inputs = form.querySelector("[data-profile-inputs]");
      this.intents = form.querySelector("[data-profile-intents]");
      this.add = form.querySelector("[data-add-intent]");
      this.add.addEventListener("click", () => this.addIntent().querySelector("input").focus());
    }

    updateIntentButton() { this.add.disabled = this.intents.children.length >= 6; }

    addIntent(intent = {}, example = {}) {
      const row = element("fieldset", "", "table-settings intent-editor");
      const remove = element("button", "移除此项", "quiet");
      remove.type = "button";
      remove.addEventListener("click", () => {
        row.remove();
        this.updateIntentButton();
      });
      const title = input("诉求标题", "intent_title", false, 60, intent.title);
      const detail = input("具体想聊或完成什么", "intent_detail", true, 600, intent.detail);
      if (example.title) title.querySelector("input").placeholder = example.title;
      if (example.detail) detail.querySelector("textarea").placeholder = example.detail;
      row.append(element("legend", "活动诉求"), title, detail, remove);
      this.intents.append(row);
      this.updateIntentButton();
      return row;
    }

    show(profile, example = {}) {
      this.inputs.replaceChildren();
      for (const [key, label, kind] of fields) {
        const value = kind === "list" ? profile[key]?.join("、") : profile[key];
        const control = input(label, key, kind === "text", kind === "list" ? 750 : 600, value);
        const hint = kind === "list" ? example[key]?.join("、") || "用顿号或逗号分隔" : example[key];
        if (hint) control.querySelector("input, textarea").placeholder = hint;
        this.inputs.append(control);
      }
      this.intents.replaceChildren();
      for (const intent of profile.intents ?? []) this.addIntent(intent);
      if (example.intents?.length) this.addIntent({}, example.intents[0]);
      this.updateIntentButton();
    }

    read() {
      const values = new FormData(this.form);
      const profile = {};
      for (const [key, , kind] of fields) {
        const value = values.get(key).trim();
        profile[key] = kind === "list" ? value.split(/[、，,]/).map((item) => item.trim()).filter(Boolean) : value;
      }
      const details = values.getAll("intent_detail");
      profile.intents = values.getAll("intent_title").map((title, index) => ({ title, detail: details[index] }));
      return profile;
    }
  }

  return { render, Editor };
})();
