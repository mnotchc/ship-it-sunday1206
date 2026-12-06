for (const form of document.querySelectorAll('[data-counter-form]')) {
  const input = form.querySelector('[data-counter-input]');
  const output = form.querySelector('[data-counter]');
  const minimum = Number(output.dataset.min);
  if (minimum > 1) {
    const update = () => {
      const count = Array.from(input.value.replace(/\s/gu, '')).length;
      output.textContent = count + ' / ' + minimum + ' 个非空白字符';
    };
    input.addEventListener('input', update);
    update();
  }
}

const writingHint = document.querySelector('[data-writing-hint]');
if (writingHint) {
  const prompts = document.querySelectorAll('[data-writing-prompt]');
  for (const prompt of prompts) {
    prompt.addEventListener('click', () => {
      for (const option of prompts) option.setAttribute('aria-pressed', String(option === prompt));
      writingHint.textContent = prompt.dataset.writingPrompt;
    });
  }
}

for (const form of document.querySelectorAll('[data-confirm]')) {
  form.addEventListener('submit', (event) => {
    if (!window.confirm(form.dataset.confirm)) event.preventDefault();
  });
}
for (const button of document.querySelectorAll('[data-confirm-button]')) {
  button.addEventListener('click', (event) => {
    if (!window.confirm(button.dataset.confirmButton)) event.preventDefault();
  });
}

const insights = document.querySelector('[data-refresh]');
if (insights) {
  let refreshing = false;
  const refresh = async () => {
    if (document.hidden || refreshing) return;
    refreshing = true;
    try {
      const response = await fetch(insights.dataset.refresh, { cache: 'no-store' });
      if (response.ok) {
        const content = await response.text();
        if (insights.lastResponse !== content && !insights.contains(document.activeElement)) {
          insights.innerHTML = content;
          insights.lastResponse = content;
        }
      } else if (response.status === 401 || response.status === 403) {
        window.location.reload();
      }
    } catch {
      // 保留当前内容，下次轮询自动重试。
    } finally {
      refreshing = false;
    }
  };
  window.setInterval(refresh, 25_000);
  document.addEventListener('visibilitychange', refresh);
}
