export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function redirect(response, path) {
  response.writeHead(303, { Location: path });
  response.end();
}

export function send(response, status, html) {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(html);
}

export async function readForm(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    throw new HttpError(415, '请用网站表单提交。');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= 65_536) chunks.push(chunk);
  }
  if (size > 65_536) throw new HttpError(413, '提交内容太长，请缩短后重试。');
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}
