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

  return { element, fields, render };
})();
