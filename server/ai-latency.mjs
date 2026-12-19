import { AppError } from './files.mjs';

export function handshakeFailure(data) {
  if (!data || Object.keys(data).length !== 1 || data.error?.type !== 'server_error' ||
      data.error.code !== 'internal_server_error' || typeof data.error.message !== 'string' ||
      !/^Post "https:\/\/chatgpt\.com\/[^"\s]+": utls: TLS handshake: EOF$/.test(data.error.message)) return null;
  const error = new AppError('上游 TLS 握手失败，稍后重试', 502, 'ai_model_retry');
  error.upstreamHandshakeFailed = true;
  return error;
}

export function replyBackoffMs(error, count) {
  if (count === 1 && error?.code === 'ai_model_retry' && error.upstreamHandshakeFailed === true) return 8000;
  return Math.min(300000, 30000 * 2 ** Math.min(4, count - 1));
}

export async function inspectGatewayError(response) {
  if (!response.body?.getReader || Number(response.headers?.get?.('content-length')) > 8192) return null;
  const reader = response.body.getReader(), parts = [];
  let size = 0, expired = false;
  const timer = setTimeout(() => { expired = true; void reader.cancel().catch(() => {}); }, 500);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (expired) return null;
      if (done) break;
      size += value.length;
      if (size > 8192) return null;
      parts.push(Buffer.from(value));
    }
    return handshakeFailure(JSON.parse(Buffer.concat(parts).toString()));
  } catch { return null; }
  finally { clearTimeout(timer); void reader.cancel().catch(() => {}); }
}
