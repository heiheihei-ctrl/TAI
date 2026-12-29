import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { assertTymModelEnabled, tymOrigin } from './tym-catalog';

const TYM_TEXT_MODELS = ['deepseek-v4-pro-0813', 'glm-5.2'] as const;
type TymTextModel = (typeof TYM_TEXT_MODELS)[number];

export function isTymTextModel(model: unknown): model is TymTextModel {
  return TYM_TEXT_MODELS.some((candidate) => candidate === model);
}

const logger = new Logger('TymText');
const safeId = (id: unknown) =>
  typeof id === 'string' && /^[\w.:-]{1,160}$/.test(id) ? id : undefined;

export async function generateTymText(model: TymTextModel, prompt: string) {
  const apiKey = await assertTymModelEnabled(model);
  const stream = model === 'glm-5.2';
  const origin = tymOrigin();
  const started = Date.now();
  const trace: Record<string, unknown> = {
    call: randomUUID(), model, origin, stream, started: new Date(started).toISOString(),
  };
  const signal = AbortSignal.timeout(stream ? 540_000 : 120_000);
  let response: Response | undefined;
  try {
    response = await fetch(origin + '/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(stream ? { Accept: 'text/event-stream' } : {}),
      },
      body: JSON.stringify({
        model, messages: [{ role: 'user', content: prompt }], temperature: 0.7,
        ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
      }),
    });
    trace.headersMs = Date.now() - started;
    trace.status = response.status;
    trace.requestId = safeId(response.headers.get('x-oneapi-request-id') || response.headers.get('x-request-id'));
    if (!response.ok) {
      throw new ServiceUnavailableException(`天亿马文本接口返回 HTTP ${response.status}`);
    }
    let text = '';
    let finish: string | undefined;
    function record(data: any) {
      if (data?.error) throw new ServiceUnavailableException('天亿马文本接口返回错误');
      trace.completionId ??= safeId(data?.id);
      if (data?.usage) {
        for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
          if (Number.isSafeInteger(data.usage[key])) trace[key] = data.usage[key];
        }
      }
      const choice = data?.choices?.[0];
      if (choice?.finish_reason) finish = choice.finish_reason;
      const part = choice?.delta?.content ?? choice?.message?.content;
      if (typeof part === 'string' && part.length) {
        trace.firstContentMs ??= Date.now() - started;
        text += part;
      }
    }
    if (stream && !response.headers.get('content-type')?.includes('application/json')) {
      const reader = response.body?.getReader();
      if (!reader) throw new ServiceUnavailableException('天亿马未返回响应流');
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let buffer = '';
      let complete = false;
      try {
        while (!complete) {
          const chunk = await reader.read();
          if (chunk.value?.length) trace.firstByteMs ??= Date.now() - started;
          buffer += decoder.decode(chunk.value, { stream: !chunk.done });
          const lines = buffer.split('\n');
          buffer = chunk.done ? '' : lines.pop()!;
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') { complete = true; break; }
            if (payload) record(JSON.parse(payload));
          }
          if (chunk.done) break;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      if (!complete || !finish) throw new ServiceUnavailableException('天亿马响应流中断，未收到完整正文');
    } else {
      record(await response.json());
    }
    trace.finish = safeId(finish);
    if (stream && finish !== 'stop') throw new ServiceUnavailableException('GLM 未正常完成输出');
    if (!text.trim()) throw new ServiceUnavailableException('天亿马文本接口返回空内容');
    trace.success = true;
    return { text: text.trim() };
  } catch (error) {
    trace.success = false;
    trace.failure = signal.aborted ? 'timeout' : (error as Error)?.name;
    if (error instanceof ServiceUnavailableException) throw error;
    throw new ServiceUnavailableException(signal.aborted ? '天亿马文本接口等待超时' : '天亿马文本请求或响应解析失败');
  } finally {
    if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
    if (stream) logger.log(JSON.stringify({ ...trace, elapsedMs: Date.now() - started }));
  }
}
