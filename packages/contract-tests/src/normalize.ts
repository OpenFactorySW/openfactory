/** Normaliza respuestas para compararlas entre instancias: quita valores que cambian en cada ejecución. */
const VOLATILE = new Set([
  'session_token', 'session_id', 'created_date', 'last_modified_date', 'last_login_date', 'host',
  'api_key', 'password', 'confirm_code', 'remember_token',
]);

/** Fecha y hora generadas por el servidor (timestamp_on_create/update): cambian en cada ejecución. */
const DATETIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;
/** Fechas HTTP (last_modified de archivos): "Wed, 09 Dec 2026 07:11:43 GMT". */
const HTTPDATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

export function normalize(value: unknown, key = ''): unknown {
  if (VOLATILE.has(key) && value !== null && value !== undefined) return `<${key}>`;
  if (typeof value === 'string' && (DATETIME.test(value) || HTTPDATE.test(value))) return '<datetime>';
  // ids generados por CouchDB (uuid de 32 hex)
  if (typeof value === 'string' && /^[0-9a-f]{32}$/.test(value)) return '<uuid>';
  if (Array.isArray(value)) return value.map((v) => normalize(v));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as object).sort()) out[k] = normalize((value as Record<string, unknown>)[k], k);
    return out;
  }
  // DF escapa los mensajes con htmlspecialchars; OpenFactory solo si DF_ESCAPE_ERROR_MESSAGES=true.
  if (typeof value === 'string') {
    return unescapeHtml(unescapeHtml(value)).replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<jwt>')
      // URLs absolutas que devuelve el servidor (paquetes, launch_url): cada instancia usa su puerto.
      .replace(/https?:\/\/(127\.0\.0\.1|localhost):(8080|3000)/g, '<base>')
      // fechas dentro de texto (XML, CSV)
      .replace(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/g, '<datetime>')
      // nombres con fecha u hora (exportes de paquetes, tablas de import CSV)
      .replace(/\d{4}-\d{2}-\d{2}_\d{2}\.\d{2}\.\d{2}/g, '<stamp>').replace(/import_\d{10}/g, 'import_<stamp>')
      // ObjectId de MongoDB
      .replace(/\b[0-9a-f]{24}\b/g, '<oid>')
      // state aleatorio de OAuth (Str::random(40)).
      .replace(/state=[A-Za-z0-9]{40}/g, 'state=<state>');
  }
  return value;
}

export function diff(a: unknown, b: unknown, path = '$'): string[] {
  if (a === b) return [];
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    return [`${path}: referencia ${JSON.stringify(a)} | openfactory ${JSON.stringify(b)}`];
  }
  if (Array.isArray(a) !== Array.isArray(b)) return [`${path}: tipo distinto`];
  const out: string[] = [];
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.push(`${path}: largo ${a.length} vs ${b.length}`);
    for (let i = 0; i < Math.min(a.length, b.length); i++) out.push(...diff(a[i], b[i], `${path}[${i}]`));
    return out;
  }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>;
  for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) {
    if (!(k in bo)) out.push(`${path}.${k}: falta en openfactory`);
    else if (!(k in ao)) out.push(`${path}.${k}: sobra en openfactory`);
    else out.push(...diff(ao[k], bo[k], `${path}.${k}`));
  }
  return out;
}

function unescapeHtml(s: string): string {
  return s.replace(/&#039;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
