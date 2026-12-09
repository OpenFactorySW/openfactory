import type { Knex } from 'knex';
import { BadRequestException } from './errors.ts';

/**
 * Parser de la sintaxis "filter" de DreamFactory a cláusulas Knex.
 *
 * Soporta:  campo op valor | (expr) | expr and expr | expr or expr | not expr
 * Operadores: = != <> > >= < <= like, not like, in, not in, contains, starts with, ends with,
 *             is null, is not null, between ... and ...
 *             y sus alias en palabras: eq ne gt ge gte lt le lte
 * Valores: 'texto', "texto", números, true, false, null, (v1, v2) para in.
 */
type Tok = { t: 'id' | 'str' | 'num' | 'op' | '(' | ')' | ',' ; v: string };

const WORD_OPS: Record<string, string> = { eq: '=', ne: '!=', neq: '!=', gt: '>', ge: '>=', gte: '>=', lt: '<', le: '<=', lte: '<=' };

function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || c === ')' || c === ',') { out.push({ t: c, v: c }); i++; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1, v = '';
      while (j < s.length) {
        if (s[j] === '\\' && j + 1 < s.length) { v += s[j + 1]; j += 2; continue; }
        if (s[j] === c) { if (s[j + 1] === c) { v += c; j += 2; continue; } break; }
        v += s[j++];
      }
      if (j >= s.length) throw new BadRequestException(`Invalid filter, unterminated string in: ${s}`);
      out.push({ t: 'str', v }); i = j + 1; continue;
    }
    const op = /^(<>|!=|>=|<=|=|>|<)/.exec(s.slice(i));
    if (op) { out.push({ t: 'op', v: op[1] }); i += op[1].length; continue; }
    const num = /^-?\d+(\.\d+)?(?![^\s(),'"=<>!])/.exec(s.slice(i));
    if (num) { out.push({ t: 'num', v: num[0] }); i += num[0].length; continue; }
    // Parámetro con nombre (:param), se reemplaza con "params" del cuerpo.
    const prm = /^:[A-Za-z_]\w*/.exec(s.slice(i));
    if (prm) { out.push({ t: 'id', v: prm[0] }); i += prm[0].length; continue; }
    const id = /^[A-Za-z_][\w.]*(?![^\s(),'"=<>!])|^`[^`]+`|^\[[^\]]+\]/.exec(s.slice(i));
    if (id) { out.push({ t: 'id', v: id[0].replace(/^[`[]|[`\]]$/g, '') }); i += id[0].length; continue; }
    // Valor sin comillas con otros caracteres (imp@example.com, 2026-01-01): DF lo toma como texto.
    const bare = /^[^\s(),'"=<>!]+/.exec(s.slice(i));
    if (bare) { out.push({ t: 'id', v: bare[0] }); i += bare[0].length; continue; }
    throw new BadRequestException(`Invalid or unparsable filter request: ${s}`);
  }
  return out;
}

type Value = string | number | boolean | null;
type Node =
  | { k: 'and' | 'or'; l: Node; r: Node }
  | { k: 'not'; e: Node }
  | { k: 'cmp'; field: string; op: string; value?: Value | Value[] };

class Parser {
  private p = 0;
  constructor(private toks: Tok[], private src: string) {}
  private peek(): Tok | undefined { return this.toks[this.p]; }
  private word(): string | undefined { const t = this.peek(); return t && t.t === 'id' ? t.v.toLowerCase() : undefined; }
  private fail(): never { throw new BadRequestException(`Invalid or unparsable filter request: ${this.src}`); }

  parse(): Node { const n = this.or(); if (this.p < this.toks.length) this.fail(); return n; }
  private or(): Node { let l = this.and(); while (this.word() === 'or' || this.peek()?.v === '||') { this.p++; l = { k: 'or', l, r: this.and() }; } return l; }
  private and(): Node { let l = this.not(); while (this.word() === 'and' || this.peek()?.v === '&&') { this.p++; l = { k: 'and', l, r: this.not() }; } return l; }
  private not(): Node { if (this.word() === 'not' && this.toks[this.p + 1]?.t === '(') { this.p++; return { k: 'not', e: this.not() }; } return this.atom(); }
  private atom(): Node {
    const t = this.peek();
    if (!t) this.fail();
    if (t.t === '(') { this.p++; const n = this.or(); if (this.peek()?.t !== ')') this.fail(); this.p++; return n; }
    if (t.t !== 'id') this.fail();
    this.p++;
    const field = t.v;
    const op = this.operator();
    if (op === 'is null' || op === 'is not null') return { k: 'cmp', field, op };
    if (op === 'in' || op === 'not in') return { k: 'cmp', field, op, value: this.list() };
    if (op === 'between') {
      const a = this.value(); if (this.word() !== 'and') this.fail(); this.p++;
      return { k: 'cmp', field, op, value: [a, this.value()] };
    }
    return { k: 'cmp', field, op, value: this.value() };
  }
  private operator(): string {
    const t = this.peek(); if (!t) this.fail();
    if (t.t === 'op') { this.p++; return t.v === '<>' ? '!=' : t.v; }
    const w = this.word(); if (!w) this.fail();
    this.p++;
    if (WORD_OPS[w]) return WORD_OPS[w];
    if (w === 'like' || w === 'in' || w === 'contains' || w === 'between') return w;
    if (w === 'is') { if (this.word() === 'not') { this.p++; this.expectWord('null'); return 'is not null'; } this.expectWord('null'); return 'is null'; }
    if (w === 'not') { const n = this.word(); this.p++; if (n === 'like') return 'not like'; if (n === 'in') return 'not in'; this.fail(); }
    if (w === 'starts' || w === 'ends') { this.expectWord('with'); return `${w} with`; }
    this.fail();
  }
  private expectWord(w: string): void { if (this.word() !== w) this.fail(); this.p++; }
  private value(): Value {
    const t = this.peek(); if (!t) this.fail();
    this.p++;
    if (t.t === 'str') return t.v;
    if (t.t === 'num') return Number(t.v);
    if (t.t === 'id') {
      const w = t.v.toLowerCase();
      if (w === 'true') return true;
      if (w === 'false') return false;
      if (w === 'null') return null;
      // Valor sin comillas: DreamFactory toma como texto todo lo que sigue al operador
      // ("name = Plantilla Imp"), hasta el siguiente and/or.
      let v = t.v;
      while (this.peek()?.t === 'id' && !['and', 'or'].includes(this.word()!)) v += ' ' + this.toks[this.p++].v;
      return v;
    }
    this.fail();
  }
  private list(): Value[] {
    if (this.peek()?.t !== '(') return [this.value()];
    this.p++;
    const vals: Value[] = [];
    while (this.peek() && this.peek()!.t !== ')') { vals.push(this.value()); if (this.peek()?.t === ',') this.p++; }
    if (this.peek()?.t !== ')') this.fail();
    this.p++;
    return vals;
  }
}

export interface FilterOptions {
  /** Columnas permitidas; si el filtro usa otra, error 400. */
  columns: string[];
  /** Columnas booleanas: true/false se pasan como 1/0. */
  booleans?: string[];
  /** Sustituye {lookup} en los valores. */
  replaceLookups?: (v: string) => string;
  /** Parámetros con nombre (:param) provistos en "params". */
  params?: Record<string, unknown>;
  /** false si el motor tiene booleanos nativos (PostgreSQL): true/false no se convierten a 1/0. */
  booleanAsInt?: boolean;
  /** Nombre real de la columna para un campo (alias o tabla.columna). */
  column?: (field: string) => string;
}

export function parseFilter(filter: string): Node {
  return new Parser(tokenize(filter), filter).parse();
}

export function applyFilter(qb: Knex.QueryBuilder, filter: string | undefined, opts: FilterOptions): void {
  if (!filter || !filter.trim()) return;
  const node = parseFilter(filter);
  qb.where(function (this: Knex.QueryBuilder) { build(this, node, opts); });
}

function build(qb: Knex.QueryBuilder, n: Node, o: FilterOptions): void {
  if (n.k === 'and' || n.k === 'or') {
    qb.where(function (this: Knex.QueryBuilder) { build(this, n.l, o); });
    const method = n.k === 'and' ? 'andWhere' : 'orWhere';
    qb[method](function (this: Knex.QueryBuilder) { build(this, n.r, o); });
    return;
  }
  if (n.k === 'not') { qb.whereNot(function (this: Knex.QueryBuilder) { build(this, n.e, o); }); return; }
  const c = n as Extract<Node, { k: 'cmp' }>;
  if (!o.columns.includes(c.field)) throw new BadRequestException(`Invalid or unparsable field in filter request: '${c.field}'`);
  const conv = (v: Value): Value => {
    if (typeof v === 'string' && o.replaceLookups) v = o.replaceLookups(v);
    if (typeof v === 'string' && v.startsWith(':') && o.params) {
      // DreamFactory acepta las claves con o sin los dos puntos: {":n": 1} o {"n": 1}.
      if (v in o.params) v = o.params[v] as Value;
      else if (v.slice(1) in o.params) v = o.params[v.slice(1)] as Value;
    }
    if (o.booleans?.includes(c.field) && typeof v === 'boolean') return o.booleanAsInt === false ? v : v ? 1 : 0;
    return v;
  };
  const f = o.column ? o.column(c.field) : c.field;
  switch (c.op) {
    case 'is null': qb.whereNull(f); return;
    case 'is not null': qb.whereNotNull(f); return;
    case 'in': qb.whereIn(f, (c.value as Value[]).map(conv) as never[]); return;
    case 'not in': qb.whereNotIn(f, (c.value as Value[]).map(conv) as never[]); return;
    case 'between': { const [a, b] = c.value as Value[]; qb.whereBetween(f, [conv(a), conv(b)] as never); return; }
    case 'contains': qb.where(f, 'like', `%${conv(c.value as Value)}%`); return;
    case 'starts with': qb.where(f, 'like', `${conv(c.value as Value)}%`); return;
    case 'ends with': qb.where(f, 'like', `%${conv(c.value as Value)}`); return;
    case 'like': qb.where(f, 'like', conv(c.value as Value) as string); return;
    case 'not like': qb.whereNot(f, 'like', conv(c.value as Value) as string); return;
    default: {
      const v = conv(c.value as Value);
      if (v === null) { if (c.op === '=') qb.whereNull(f); else if (c.op === '!=') qb.whereNotNull(f); else qb.where(f, c.op, v as never); return; }
      qb.where(f, c.op, v as never);
    }
  }
}
