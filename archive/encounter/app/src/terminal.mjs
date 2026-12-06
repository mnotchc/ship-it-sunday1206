import { emitKeypressEvents } from 'node:readline';

export async function readSecret(prompt) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) throw new Error('请在交互终端运行此命令，以便隐藏密码输入。');
  emitKeypressEvents(stdin);
  const wasRaw = stdin.isRaw;
  stdout.write(prompt);
  stdin.setRawMode(true);

  let onKey;
  try {
    return await new Promise((resolve, reject) => {
      let secret = '';
      onKey = (text, key) => {
        if (key.ctrl && key.name === 'c') reject(new Error('已取消设置管理员。'));
        else if (key.name === 'return' || key.name === 'enter') resolve(secret);
        else if (key.name === 'backspace') secret = Array.from(secret).slice(0, -1).join('');
        else if (text && !key.ctrl && !key.meta && !/[\u0000-\u001f\u007f]/u.test(text)) secret += text;
      };
      stdin.on('keypress', onKey);
      stdin.resume();
    });
  } finally {
    stdin.off('keypress', onKey);
    stdin.setRawMode(wasRaw);
    stdin.pause();
    stdout.write('\n');
  }
}
