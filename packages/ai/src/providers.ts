import Anthropic from '@anthropic-ai/sdk';
import { BadRequestException, RestException } from '@openfactory/core';

/**
 * Proveedores de IA del servicio "ai". Cada uno recibe la misma conversación normalizada y devuelve la misma
 * respuesta; con `onDelta` la respuesta llega en partes (streaming) y al final se devuelve completa.
 *
 * - anthropic: SDK oficial (@anthropic-ai/sdk), Messages API.
 * - openai, mistral, ollama, openai_compatible: API de Chat Completions (la que comparten todos ellos).
 * - gemini: API generateContent de Google.
 */

export type ProviderName = 'anthropic' | 'openai' | 'gemini' | 'mistral' | 'ollama' | 'openai_compatible';

export interface ChatMessage { role: 'user' | 'assistant'; content: string }

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  system?: string | null;
  maxTokens: number;
  temperature?: number | null;
  /** Solo Claude: low | medium | high | xhigh | max. */
  effort?: string | null;
}

export interface ChatResult {
  provider: ProviderName;
  model: string;
  content: string;
  stop_reason: string | null;
  usage: { input_tokens: number | null; output_tokens: number | null };
}

export interface ProviderConfig {
  provider: ProviderName;
  apiKey: string | null;
  baseUrl: string | null;
  timeoutMs: number;
}

export const PROVIDERS: { name: ProviderName; label: string; baseUrl: string | null; models: string[]; needsKey: boolean }[] = [
  // Modelos vigentes a diciembre de 2026 (verificados en la documentación de cada proveedor). El campo modelo
  // acepta cualquier id, así que un modelo nuevo no requiere cambiar el código.
  { name: 'anthropic', label: 'Anthropic Claude', baseUrl: null, needsKey: true, models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'] },
  { name: 'openai', label: 'OpenAI (ChatGPT)', baseUrl: 'https://api.openai.com/v1', needsKey: true, models: ['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'] },
  { name: 'gemini', label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', needsKey: true, models: ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'] },
  { name: 'mistral', label: 'Mistral AI', baseUrl: 'https://api.mistral.ai/v1', needsKey: true, models: ['mistral-large-4', 'mistral-medium-latest'] },
  { name: 'ollama', label: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1', needsKey: false, models: [] },
  { name: 'openai_compatible', label: 'OpenAI-compatible API', baseUrl: null, needsKey: false, models: [] },
];

export function providerInfo(name: string) {
  const p = PROVIDERS.find((x) => x.name === name);
  if (!p) throw new BadRequestException(`Unknown AI provider '${name}'. Use one of: ${PROVIDERS.map((x) => x.name).join(', ')}.`);
  return p;
}

/** Error del proveedor como RestException, con su código HTTP y sin datos de la petición (la API key nunca). */
function providerError(provider: string, status: number, detail: unknown): RestException {
  let msg = '';
  if (detail && typeof detail === 'object') {
    const d = detail as Record<string, any>;
    msg = d.error?.message ?? d.message ?? d.error ?? JSON.stringify(d);
  } else msg = String(detail ?? '');
  const code = status >= 400 && status < 600 ? status : 502;
  return new RestException(`${provider} error (${status}): ${String(msg).slice(0, 1000)}`, code === 401 || code === 403 ? 502 : code, code);
}

// ------------------------------------------------------------------ Anthropic (SDK oficial)

/** Modelos de Claude con respaldo del lado del servidor ante un rechazo (refusal): se activa por defecto. */
const CLAUDE_FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-fable-5-1']);

async function anthropicChat(cfg: ProviderConfig, req: ChatRequest, onDelta?: (t: string) => void): Promise<ChatResult> {
  const client = new Anthropic({ apiKey: cfg.apiKey ?? undefined, baseURL: cfg.baseUrl || undefined, timeout: cfg.timeoutMs });
  // temperature no se envía: los modelos actuales de Claude la rechazan. La profundidad se controla con effort.
  const params = {
    model: req.model,
    max_tokens: req.maxTokens,
    ...(req.system ? { system: req.system } : {}),
    messages: req.messages,
    ...(req.effort ? { output_config: { effort: req.effort as 'low' | 'medium' | 'high' | 'xhigh' | 'max' } } : {}),
  };
  const fallback = CLAUDE_FALLBACK_MODELS.has(req.model);
  try {
    let message: Anthropic.Beta.BetaMessage;
    const body = fallback
      ? { ...params, betas: ['server-side-fallback-2026-07-01'] as Anthropic.Beta.AnthropicBeta[], fallbacks: 'default' as const }
      : params;
    if (onDelta) {
      const stream = client.beta.messages.stream(body);
      stream.on('text', (t) => onDelta(t));
      message = await stream.finalMessage();
    } else {
      message = await client.beta.messages.create(body);
    }
    const text = message.content.filter((b) => b.type === 'text').map((b) => (b as Anthropic.Beta.BetaTextBlock).text).join('');
    return {
      provider: 'anthropic', model: message.model, content: text, stop_reason: message.stop_reason ?? null,
      usage: { input_tokens: message.usage.input_tokens ?? null, output_tokens: message.usage.output_tokens ?? null },
    };
  } catch (e) {
    if (e instanceof Anthropic.APIError) throw providerError('Anthropic', e.status ?? 502, e.error ?? e.message);
    if (e instanceof Anthropic.AnthropicError) throw providerError('Anthropic', 502, e.message);
    throw e;
  }
}

// ------------------------------------------------------------------ HTTP con SSE

async function postJson(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number, provider: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw providerError(provider, 502, `Could not reach ${new URL(url).host}: ${(e as Error).message}`);
  }
  if (!res.ok) {
    const text = await res.text();
    let detail: unknown = text;
    try { detail = JSON.parse(text); } catch { /* texto */ }
    throw providerError(provider, res.status, detail);
  }
  return res;
}

/** Recorre un cuerpo text/event-stream y entrega el JSON de cada línea "data:". */
async function* sseData(res: Response): AsyncGenerator<Record<string, any>> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try { yield JSON.parse(data) as Record<string, any>; } catch { /* línea incompleta o ajena */ }
    }
  }
}

// ------------------------------------------------------------------ Chat Completions (OpenAI y compatibles)

async function chatCompletions(cfg: ProviderConfig, req: ChatRequest, onDelta?: (t: string) => void): Promise<ChatResult> {
  const info = providerInfo(cfg.provider);
  const base = (cfg.baseUrl || info.baseUrl || '').replace(/\/+$/, '');
  if (!base) throw new BadRequestException('This AI service needs a Base URL.');
  const messages = [...(req.system ? [{ role: 'system', content: req.system }] : []), ...req.messages];
  const body: Record<string, unknown> = { model: req.model, messages };
  // OpenAI cambió max_tokens por max_completion_tokens; los demás siguen con max_tokens.
  body[cfg.provider === 'openai' ? 'max_completion_tokens' : 'max_tokens'] = req.maxTokens;
  if (req.temperature !== null && req.temperature !== undefined) body.temperature = req.temperature;
  if (onDelta) { body.stream = true; if (cfg.provider === 'openai') body.stream_options = { include_usage: true }; }
  const headers: Record<string, string> = cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {};
  const res = await postJson(`${base}/chat/completions`, headers, body, cfg.timeoutMs, info.label);
  if (!onDelta) {
    const j = (await res.json()) as Record<string, any>;
    const choice = j.choices?.[0] ?? {};
    return {
      provider: cfg.provider, model: j.model ?? req.model, content: String(choice.message?.content ?? ''),
      stop_reason: choice.finish_reason ?? null,
      usage: { input_tokens: j.usage?.prompt_tokens ?? null, output_tokens: j.usage?.completion_tokens ?? null },
    };
  }
  let content = '', stop: string | null = null, model = req.model;
  let usage: ChatResult['usage'] = { input_tokens: null, output_tokens: null };
  for await (const ev of sseData(res)) {
    if (ev.model) model = ev.model;
    const choice = ev.choices?.[0];
    const delta = choice?.delta?.content;
    if (typeof delta === 'string' && delta) { content += delta; onDelta(delta); }
    if (choice?.finish_reason) stop = choice.finish_reason;
    if (ev.usage) usage = { input_tokens: ev.usage.prompt_tokens ?? null, output_tokens: ev.usage.completion_tokens ?? null };
  }
  return { provider: cfg.provider, model, content, stop_reason: stop, usage };
}

// ------------------------------------------------------------------ Gemini

async function geminiChat(cfg: ProviderConfig, req: ChatRequest, onDelta?: (t: string) => void): Promise<ChatResult> {
  const base = (cfg.baseUrl || providerInfo('gemini').baseUrl!).replace(/\/+$/, '');
  const body: Record<string, unknown> = {
    contents: req.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    generationConfig: { maxOutputTokens: req.maxTokens, ...(req.temperature !== null && req.temperature !== undefined ? { temperature: req.temperature } : {}) },
  };
  if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };
  const headers: Record<string, string> = cfg.apiKey ? { 'x-goog-api-key': cfg.apiKey } : {};
  const model = encodeURIComponent(req.model);
  const textOf = (c: Record<string, any>) => ((c?.content?.parts ?? []) as Array<{ text?: string; thought?: boolean }>).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
  const usageOf = (j: Record<string, any>) => ({ input_tokens: j.usageMetadata?.promptTokenCount ?? null, output_tokens: j.usageMetadata?.candidatesTokenCount ?? null });
  if (!onDelta) {
    const res = await postJson(`${base}/models/${model}:generateContent`, headers, body, cfg.timeoutMs, 'Google Gemini');
    const j = (await res.json()) as Record<string, any>;
    const c = j.candidates?.[0] ?? {};
    return { provider: 'gemini', model: j.modelVersion ?? req.model, content: textOf(c), stop_reason: c.finishReason ?? j.promptFeedback?.blockReason ?? null, usage: usageOf(j) };
  }
  const res = await postJson(`${base}/models/${model}:streamGenerateContent?alt=sse`, headers, body, cfg.timeoutMs, 'Google Gemini');
  let content = '', stop: string | null = null, version = req.model;
  let usage: ChatResult['usage'] = { input_tokens: null, output_tokens: null };
  for await (const ev of sseData(res)) {
    const c = ev.candidates?.[0];
    const t = c ? textOf(c) : '';
    if (t) { content += t; onDelta(t); }
    if (c?.finishReason) stop = c.finishReason;
    if (ev.usageMetadata) usage = usageOf(ev);
    if (ev.modelVersion) version = ev.modelVersion;
  }
  return { provider: 'gemini', model: version, content, stop_reason: stop, usage };
}

export function chat(cfg: ProviderConfig, req: ChatRequest, onDelta?: (t: string) => void): Promise<ChatResult> {
  if (cfg.provider === 'anthropic') return anthropicChat(cfg, req, onDelta);
  if (cfg.provider === 'gemini') return geminiChat(cfg, req, onDelta);
  return chatCompletions(cfg, req, onDelta);
}
