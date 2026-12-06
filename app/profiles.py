import re


TEXT_FIELDS = (
    "bio", "industry", "current_focus", "experience", "looking_for", "can_share",
    "participation", "exchange", "seat_preferences",
)
LIST_FIELDS = ("roles", "skills", "interests", "topics")
CONTACT = re.compile(r"[^\s,，;；()（）<>@]+@[^\s,，;；()（）<>@]+\.[a-zA-Z]{2,}|(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)")


def ai_text(value):
    return CONTACT.sub("", value).strip()


def text(value, length):
    if not isinstance(value, str) or len(value.strip()) > length:
        raise ValueError(f"资料的单项内容最多 {length} 个字符。")
    return value.strip()


def items(value):
    if not isinstance(value, list) or len(value) > 12:
        raise ValueError("每组标签最多填写 12 项。")
    return [tag for item in value if (tag := text(item, 60))]


def normalize_profile(data):
    if not isinstance(data, dict):
        raise ValueError("请检查资料格式。")
    profile = {key: text(data.get(key, ""), 600) for key in TEXT_FIELDS}
    profile.update({key: items(data.get(key, [])) for key in LIST_FIELDS})
    intents = data.get("intents", [])
    if not isinstance(intents, list) or len(intents) > 6:
        raise ValueError("本场活动诉求最多填写 6 项。")
    profile["intents"] = []
    for intent in intents:
        if not isinstance(intent, dict):
            raise ValueError("请检查活动诉求的格式。")
        title = text(intent.get("title", ""), 60)
        detail = text(intent.get("detail", ""), 600)
        if detail and not title:
            raise ValueError("请为填写了说明的活动诉求加上标题。")
        if title:
            private = intent.get("private", False)
            if type(private) is not bool:
                raise ValueError("请检查活动诉求的公开设置。")
            profile["intents"].append({"title": title, "detail": detail, **({"private": True} if private else {})})
    return profile


def shared_profile(profile):
    if "intents" not in profile:
        return profile
    return {**profile, "intents": [intent for intent in profile["intents"] if not intent.get("private")]}


def ai_profile(profile):
    result = {key: ai_text(profile[key]) for key in TEXT_FIELDS if profile.get(key)}
    for key in LIST_FIELDS:
        if profile.get(key):
            result[key] = [value for item in profile[key] if (value := ai_text(item))]
    if profile.get("intents"):
        result["intents"] = [{"title": title, **({"detail": ai_text(intent["detail"])} if "detail" in intent else {})}
                             for intent in profile["intents"] if (title := ai_text(intent["title"]))]
    return {key: value for key, value in result.items() if value}
