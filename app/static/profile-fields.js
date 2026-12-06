"use strict";

const SeatingProfile = (() => {
  const fields = [
    ["bio", "个人简介", "text"], ["roles", "职业或角色", "list"], ["industry", "行业与背景", "text"],
    ["skills", "擅长技能", "list"], ["interests", "长期兴趣", "list"], ["current_focus", "最近在做", "text"],
    ["experience", "过往经历", "text"], ["looking_for", "希望遇见的人", "text"], ["topics", "想讨论的话题", "list"],
    ["can_share", "愿意分享的经验", "text"], ["participation", "今日参与方式", "short"],
    ["exchange", "交流偏好", "short"], ["seat_preferences", "座位偏好", "short"],
  ];
  const intentHints = new Map([
    ["来玩、体验活动", "有想看的作品或想聊的话题吗？可以留空。"],
    ["寻找合伙人", "你在探索什么方向？希望伙伴擅长什么？"],
    ["创业招募", "你在做什么项目？希望找哪类人才？"],
    ["寻找工作机会", "想了解哪些岗位、行业或团队？"],
    ["技术交流与学习", "想交流什么技术、工具或实际问题？"],
    ["寻找类似项目", "正在做什么？想参考类似项目的哪一部分？"],
    ["了解行业趋势", "最想了解哪个行业或问题？"],
    ["获取产品反馈", "希望谁试用？最想听哪部分反馈？"],
    ["分享经验", "你愿意交流哪些具体经验？"],
    ["认识不同背景的人", "对哪些领域或经历感兴趣？"],
    ["专注开发", "偏好安静做事，还是愿意休息时交流？"],
  ]);

  function importProfile(value) {
    const fenced = value.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    let data;
    try { data = JSON.parse(fenced ? fenced[1] : value); } catch { throw new Error("请粘贴完整的 JSON 对象。"); }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("请粘贴一个 JSON 对象。");
    function checkedText(value, limit, label) {
      if (typeof value !== "string" || [...value.trim()].length > limit) {
        throw new Error(`${label}须为文字，最多 ${limit} 个字。`);
      }
      return value.trim();
    }
    const imported = {};
    for (const [key, label, kind] of fields) {
      if (data[key] === undefined) continue;
      if (kind === "list") {
        if (!Array.isArray(data[key]) || data[key].length > 12) throw new Error(`${label}须为数组，最多 12 项。`);
        const tags = data[key].map((item) => checkedText(item, 60, label)).filter(Boolean);
        if (tags.length) imported[key] = tags;
      } else {
        const text = checkedText(data[key], 600, label);
        if (text) imported[key] = text;
      }
    }
    if (data.intents !== undefined) {
      if (!Array.isArray(data.intents) || data.intents.length > 6) throw new Error("活动诉求须为数组，最多 6 项。");
      const intents = data.intents.map((intent) => {
        if (!intent || typeof intent !== "object" || Array.isArray(intent)) throw new Error("请检查活动诉求格式。");
        const title = checkedText(intent.title ?? "", 60, "诉求标题");
        const detail = checkedText(intent.detail ?? "", 600, "诉求说明");
        if (detail && !title) throw new Error("请为填写了说明的诉求加上标题。");
        return { title, detail };
      }).filter((intent) => intent.title);
      if (intents.length) imported.intents = intents;
    }
    if (!Object.keys(imported).length) throw new Error("没有可导入的资料。请检查 AI 返回的字段。");
    return imported;
  }

  function profilePrompt() {
    const example = Object.fromEntries(fields.map(([key, , kind]) => [key, kind === "list" ? [] : ""]));
    example.intents = [{ title: "", detail: "" }];
    const labels = fields.map(([key, label]) => `${key} 对应${label}`).join("，");
    return `请把我主动提供的资料整理为活动参会档案，只输出下面格式的 JSON。${labels}。intents 填我明确说过的本场诉求，title 是标题，detail 是想交流或完成的事。不确定的字段留空，不要编造经历、诉求或联系方式。每组标签最多 12 项，活动诉求最多 6 项。\n\n${JSON.stringify(example, null, 2)}`;
  }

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
      const preset = form.querySelector("[data-intent-preset]");
      this.canEditIntentPrivacy = Boolean(preset);
      if (preset) preset.append(new Option("自定义诉求", ""), ...[...intentHints.keys()].map((title) => new Option(title)));
      this.add.addEventListener("click", () => {
        const title = preset?.value ?? "";
        this.addIntent({ title }).querySelector(title ? "textarea" : "input").focus();
        if (preset) preset.value = "";
      });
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
      const titleInput = title.querySelector("input");
      const detailInput = detail.querySelector("textarea");
      if (example.title) titleInput.placeholder = example.title;
      function updateHint() { detailInput.placeholder = intentHints.get(titleInput.value) || example.detail || ""; }
      titleInput.addEventListener("input", updateHint);
      updateHint();
      const privacy = element("label", "仅自己和主办方可见", "check-label");
      privacy.hidden = !this.canEditIntentPrivacy;
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.checked = Boolean(intent.private);
      checkbox.dataset.intentPrivate = "";
      privacy.prepend(checkbox);
      row.append(element("legend", "活动诉求"), title, detail, privacy, remove);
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
      profile.intents = values.getAll("intent_title").map((title, index) => ({ title, detail: details[index],
        ...(this.intents.children[index].querySelector("[data-intent-private]").checked ? { private: true } : {}),
      }));
      return profile;
    }
  }

  return { render, Editor, importProfile, profilePrompt };
})();
