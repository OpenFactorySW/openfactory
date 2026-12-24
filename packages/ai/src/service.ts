import { PassThrough } from 'node:stream';
import {
  BadRequestException, BaseRestService, ForbiddenException, NotFoundException, ServiceResponse, VerbsMask, decrypt, encrypt, toBool,
  type ConfigHandler, type HandlerContext, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';
import { PROVIDERS, chat, providerInfo, type ChatMessage, type ChatRequest, type ChatResult, type ProviderConfig, type ProviderName } from './providers.ts';
import { ASSIST_ACTIONS, buildAssistPrompt, splitAnswer, type AssistAction } from './script-assist.ts';

/**
 * Servicio de IA (tipo "ai"), propio de OpenFactory: conecta con Claude, ChatGPT, Gemini, Mistral, Ollama o
 * cualquier API compatible con OpenAI, y lo publica como POST /api/v2/{servicio}/chat. Pasa por los roles, los
 * eventos de scripts ({servicio}.chat.post.pre_process / post_process) y tiene su documento en API Docs.
 *
 * La configuración va en service.config (como el servicio SOAP; no se agregan tablas). La API key se guarda
 * cifrada con APP_KEY y se devuelve enmascarada.
 */

export const MASK = '**********';
const FIELDS = ['provider', 'api_key', 'base_url', 'model', 'system_prompt', 'temperature', 'max_tokens', 'effort', 'allow_model_override', 'timeout'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const DEFAULT_MAX_TOKENS = 4096;
const DEFAULT_TIMEOUT = 300;
/** Para el asistente de scripts, si el servicio no fija un máximo: un script completo no cabe en 4096. */
const SCRIPT_MAX_TOKENS = 16000;

async function rawConfig(serviceId: number, ctx: HandlerContext): Promise<Row> {
  const row = (await ctx.db('service').where('id', serviceId).first()) as Row | undefined;
  if (typeof row?.config === 'string' && row.config) { try { return JSON.parse(row.config) as Row; } catch { /* vacío */ } }
  return {};
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export const aiConfigHandler: ConfigHandler = {
  async load(serviceId, ctx) {
    const cfg = await rawConfig(serviceId, ctx);
    const out: Row = { service_id: serviceId };
    for (const f of FIELDS) out[f] = cfg[f] ?? null;
    out.api_key = cfg.api_key ? MASK : null;
    return out;
  },
  async save(serviceId, config, ctx) {
    const cur = await rawConfig(serviceId, ctx);
    for (const f of FIELDS) {
      if (!(f in config)) continue;
      let v = config[f];
      if (f === 'api_key') {
        if (v === MASK) continue;
        cur.api_key = v ? encrypt(String(v), ctx.platform.config.appKey) : null;
        continue;
      }
      if (v === '') v = null;
      if (['temperature', 'max_tokens', 'timeout'].includes(f)) v = num(v);
      if (f === 'allow_model_override') v = toBool(v);
      cur[f] = v ?? null;
    }
    cur.provider ??= 'anthropic';
    const info = providerInfo(String(cur.provider));
    if (!cur.model) throw new BadRequestException('A model is required for an AI service.');
    if (info.name === 'openai_compatible' && !cur.base_url) throw new BadRequestException('A Base URL is required for an OpenAI-compatible provider.');
    if (info.needsKey && !cur.api_key) throw new BadRequestException(`An API key is required for ${info.label}.`);
    if (cur.effort && !EFFORTS.includes(String(cur.effort))) throw new BadRequestException(`Effort must be one of: ${EFFORTS.join(', ')}.`);
    const temp = cur.temperature === null || cur.temperature === undefined ? null : Number(cur.temperature);
    if (temp !== null && (temp < 0 || temp > 2)) throw new BadRequestException('Temperature must be between 0 and 2.');
    const maxTok = cur.max_tokens === null || cur.max_tokens === undefined ? null : Number(cur.max_tokens);
    if (maxTok !== null && maxTok < 1) throw new BadRequestException('Max tokens must be greater than 0.');
    await ctx.db('service').where('id', serviceId).update({ config: JSON.stringify(cur) });
  },
  async schema() { return (catalogEntry('ai')?.config_schema ?? []) as unknown[]; },
};

/** Convierte el cuerpo de la petición en mensajes: { messages: [...] } o el atajo { prompt: "..." }. */
function messagesFrom(body: Row): ChatMessage[] {
  if (typeof body.prompt === 'string' && body.prompt.trim() && body.messages === undefined) return [{ role: 'user', content: body.prompt }];
  if (!Array.isArray(body.messages) || !body.messages.length) throw new BadRequestException('Send "messages": [{"role": "user", "content": "..."}] or "prompt": "...".');
  return body.messages.map((m: unknown, i: number) => {
    const r = (m ?? {}) as Row;
    if (r.role !== 'user' && r.role !== 'assistant') throw new BadRequestException(`messages[${i}].role must be "user" or "assistant".`);
    const content = typeof r.content === 'string' ? r.content
      : Array.isArray(r.content) ? r.content.map((p: Row) => (typeof p === 'string' ? p : p?.text ?? '')).join('') : '';
    if (!content) throw new BadRequestException(`messages[${i}].content must be a non-empty string.`);
    return { role: r.role, content };
  });
}

function providerConfig(cfg: Row, provider: ProviderName): ProviderConfig {
  return {
    provider, apiKey: cfg.api_key ? String(cfg.api_key) : null, baseUrl: cfg.base_url ? String(cfg.base_url) : null,
    timeoutMs: (num(cfg.timeout) ?? DEFAULT_TIMEOUT) * 1000,
  };
}

export class AiService extends BaseRestService {
  private async settings(): Promise<Row> {
    const cfg = await rawConfig(this.info.id, this.ctx);
    if (cfg.api_key) { try { cfg.api_key = decrypt(String(cfg.api_key), this.ctx.platform.config.appKey); } catch { /* texto plano */ } }
    return cfg;
  }

  async accessList(ctx: HandlerContext): Promise<string[]> {
    const list: string[] = [];
    if (ctx.session.getServicePermissions(this.info.name)) list.push('', '*');
    if (ctx.session.getServicePermissions(this.info.name, 'chat')) list.push('chat');
    if (ctx.session.getServicePermissions(this.info.name, 'script')) list.push('script');
    return list;
  }

  protected eventTargets(): { name: string; resource: string }[] {
    if (this.resource) return [{ name: `${this.info.name}.${this.resource}`, resource: '' }];
    return super.eventTargets();
  }

  protected async handleGET(): Promise<unknown> {
    if (this.request.paramBool('as_access_list')) return { resource: await this.accessList(this.ctx) };
    if (!this.resourcePath) {
      const list = [
        { name: 'chat', label: 'Chat', description: 'Send messages to the configured AI model (POST).' },
        { name: 'script', label: 'Script assistant', description: 'Generate, fix or explain an event script (POST, administrators only).' },
      ];
      return { resource: this.request.paramBool('as_list') ? list.map((r) => r.name) : list };
    }
    if (this.resourcePath.toLowerCase() !== 'chat') throw new NotFoundException(`Resource '${this.resourcePath}' not found for service '${this.info.name}'.`);
    const cfg = await this.settings();
    const info = providerInfo(String(cfg.provider ?? 'anthropic'));
    return {
      provider: info.name, provider_label: info.label, model: cfg.model ?? null,
      allow_model_override: toBool(cfg.allow_model_override ?? false), suggested_models: info.models,
    };
  }

  protected async handlePOST(): Promise<unknown> {
    const res = this.resourcePath.toLowerCase();
    if (res === 'script') return this.scriptAssist();
    if (res !== 'chat') {
      if (!this.resourcePath) return false;
      throw new NotFoundException(`Resource '${this.resourcePath}' not found for service '${this.info.name}'.`);
    }
    const cfg = await this.settings();
    const body = (this.request.payload && typeof this.request.payload === 'object' ? this.request.payload : {}) as Row;
    const provider = providerInfo(String(cfg.provider ?? 'anthropic')).name as ProviderName;
    let model = String(cfg.model ?? '');
    if (body.model && body.model !== model) {
      if (!toBool(cfg.allow_model_override ?? false)) throw new BadRequestException('This AI service does not allow choosing the model per request.');
      model = String(body.model);
    }
    if (!model) throw new BadRequestException('The AI service has no model configured.');
    const maxCfg = num(cfg.max_tokens) ?? DEFAULT_MAX_TOKENS;
    const maxReq = num(body.max_tokens);
    // El prompt de sistema del servicio va siempre primero; el de la petición se agrega después.
    const system = [cfg.system_prompt, body.system].filter((s) => typeof s === 'string' && s.trim()).join('\n\n') || null;
    const req: ChatRequest = {
      model,
      messages: messagesFrom(body),
      system,
      maxTokens: maxReq ? Math.min(maxReq, maxCfg) : maxCfg,
      temperature: num(body.temperature) ?? num(cfg.temperature),
      effort: cfg.effort ? String(cfg.effort) : null,
    };
    const pc = providerConfig(cfg, provider);
    if (!this.wantsStream(body)) return chat(pc, req);
    return this.stream(pc, req);
  }

  private wantsStream(body: Row): boolean {
    return toBool(body.stream ?? false) || this.request.paramBool('stream') || (this.request.header('accept') ?? '').includes('text/event-stream');
  }

  /**
   * POST {servicio}/script: genera, corrige o explica un script de evento. Solo para administradores (el
   * esquema de las tablas se lee con su sesión) que además pueden guardar scripts (system/event_script).
   */
  private async scriptAssist(): Promise<unknown> {
    const session = this.ctx.session;
    if (!session.isSysAdmin) throw new ForbiddenException('Only administrators can use the script assistant.');
    const body = (this.request.payload && typeof this.request.payload === 'object' ? this.request.payload : {}) as Row;
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    // Script de un servicio tipo script (pantalla Servicios) o de un evento (pantalla Scripts).
    const service = body.service && typeof body.service === 'object' && str((body.service as Row).name)
      ? { name: str((body.service as Row).name), description: str((body.service as Row).description) || null, doc: str((body.service as Row).doc) || null }
      : null;
    if (service) {
      if (!(session.getServicePermissions('system', 'service') & (VerbsMask.POST | VerbsMask.PATCH))) throw new ForbiddenException('You do not have access to services.');
    } else if (!(session.getServicePermissions('system', 'event_script') & VerbsMask.POST)) throw new ForbiddenException('You do not have access to event scripts.');
    const action = String(body.action ?? 'generate') as AssistAction;
    if (!ASSIST_ACTIONS.includes(action)) throw new BadRequestException(`action must be one of: ${ASSIST_ACTIONS.join(', ')}.`);
    const input = {
      action, event: str(body.event) || null, type: str(body.type) || 'nodejs', code: str(body.code),
      prompt: str(body.prompt).trim(), error: str(body.error).trim() || null, locale: str(body.locale) || null,
      allTables: toBool(body.include_schema ?? false), service,
    };
    if (action === 'generate' && !input.prompt) throw new BadRequestException('Describe what the script must do in "prompt".');
    if (action !== 'generate' && !input.code.trim()) throw new BadRequestException('There is no script to fix or explain.');
    const cfg = await this.settings();
    const provider = providerInfo(String(cfg.provider ?? 'anthropic')).name as ProviderName;
    if (!cfg.model) throw new BadRequestException('The AI service has no model configured.');
    const { system, user } = await buildAssistPrompt(this.ctx, input);
    const req: ChatRequest = {
      model: String(cfg.model),
      messages: [{ role: 'user', content: user }],
      system: [cfg.system_prompt, system].filter((s) => typeof s === 'string' && s.trim()).join('\n\n'),
      maxTokens: num(cfg.max_tokens) ?? SCRIPT_MAX_TOKENS,
      temperature: num(cfg.temperature),
      effort: cfg.effort ? String(cfg.effort) : null,
    };
    const finish = (r: ChatResult) => ({ action, ...splitAnswer(r.content, action), provider: r.provider, model: r.model, stop_reason: r.stop_reason, usage: r.usage });
    const pc = providerConfig(cfg, provider);
    if (!this.wantsStream(body)) return finish(await chat(pc, req));
    return this.stream(pc, req, finish);
  }

  /**
   * Respuesta en text/event-stream: "data: {type: delta, text}" por cada parte y "data: {type: done, ...}" al
   * final. Un error antes de la primera parte responde con su código HTTP normal; después, como evento "error".
   */
  private async stream(pc: ProviderConfig, req: ChatRequest, finish: (r: ChatResult) => Row = (r) => ({ ...r })): Promise<ServiceResponse> {
    const out = new PassThrough();
    const send = (o: unknown) => out.write(`data: ${JSON.stringify(o)}\n\n`);
    let started = false;
    let markStarted!: () => void;
    const first = new Promise<void>((r) => { markStarted = r; });
    const run = chat(pc, req, (text) => { if (!started) { started = true; markStarted(); } send({ type: 'delta', text }); })
      .then((result) => { send({ type: 'done', ...finish(result) }); out.end(); })
      .catch((e: Error & { statusCode?: number }) => {
        if (!started) throw e;
        send({ type: 'error', error: { message: e.message, code: e.statusCode ?? 500 } });
        out.end();
      });
    // Se espera la primera parte o el final, para poder devolver un error con su código.
    await Promise.race([first, run]);
    return new ServiceResponse(out, 200, 'text/event-stream', { 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  }
}

export function aiServiceType(): ServiceTypeDef {
  const e = catalogEntry('ai');
  return {
    name: 'ai', label: e?.label ?? 'AI Service', description: e?.description ?? 'Chat with an AI model (Claude, ChatGPT, Gemini, Mistral, Ollama...).',
    group: e?.group ?? 'AI', singleton: false,
    dependenciesRequired: null, subscriptionRequired: null, serviceDefinitionEditable: false,
    config: aiConfigHandler,
    factory: (info: ServiceInfo) => new AiService(info),
  };
}

export { PROVIDERS };
