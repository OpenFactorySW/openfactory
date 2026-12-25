import sqlite3, re, glob, sys, json
db, src, out = sys.argv[1], sys.argv[2], sys.argv[3]
c = sqlite3.connect(db)
# string lengths from Laravel migrations: (table, col) -> len
lens = {}
for f in sorted(glob.glob(f'{src}/*/database/migrations/*.php')):
    s = open(f).read()
    for m in re.finditer(r"Schema::(?:create|table)\(\s*'([a-z_]+)'(.*?)\n\s*\}\s*\)\s*;", s, re.S):
        t, body = m.group(1), m.group(2)
        for cm in re.finditer(r"->string\(\s*'([a-z_]+)'\s*(?:,\s*(\d+))?\)", body):
            lens[(t, cm.group(1))] = int(cm.group(2) or 255)
    # $output / variable table names
    for m in re.finditer(r"\$(\w+)\s*=\s*'([a-z_]+)';", s):
        pass
tables = [r[0] for r in c.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%' and name!='migrations' order by name")]
# order by FK dependency
deps = {t: {r[2] for r in c.execute(f'pragma foreign_key_list("{t}")') if r[2] != t} for t in tables}
order, seen = [], set()
def visit(t):
    if t in seen: return
    seen.add(t)
    for d in sorted(deps[t]): visit(d)
    order.append(t)
for t in tables: visit(t)
L = []
L.append("// Generado por tools/gen_migration.py desde las migraciones reales de DreamFactory 2.14.2.")
L.append("// Esquema de sistema: 54 tablas, mismos nombres, tipos, nulos, defaults, índices únicos y llaves foráneas.")
L.append("import type { Knex } from 'knex';")
L.append("import { missingTableCreator } from './existing-tables.ts';\n")
L.append("export const SYSTEM_TABLES = " + json.dumps(order) + " as const;\n")
L.append("export async function up(knex: Knex): Promise<void> {")
L.append("  // SQL Server no acepta varias rutas cascade/set null hacia la misma tabla: ahí las reglas de borrado")
L.append("  // las aplican los triggers de 20261225_0005_sqlsrv_delete_rules.")
L.append("  const mssql = knex.client.config?.client === 'mssql';")
L.append("  const setNull = mssql ? 'NO ACTION' : 'SET NULL';")
L.append("  const cascade = mssql ? 'NO ACTION' : 'CASCADE';")
L.append("  // Sobre una base de DreamFactory existente solo crea las tablas que falten.")
L.append("  const create = await missingTableCreator(knex, SYSTEM_TABLES);")
for t in order:
    cols = list(c.execute(f'pragma table_info("{t}")'))
    fks = {r[3]: r for r in c.execute(f'pragma foreign_key_list("{t}")')}
    pks = [r[1] for r in sorted(cols, key=lambda r: r[5]) if r[5]]
    sql = c.execute("select sql from sqlite_master where name=?", (t,)).fetchone()[0]
    uniques = []
    for (iname, isql) in c.execute("select name, sql from sqlite_master where type='index' and tbl_name=? and sql is not null", (t,)):
        if 'UNIQUE' in isql.upper():
            uniques.append(re.findall(r'"([a-z_0-9]+)"', isql.split(' on ')[1])[1:])
    L.append(f"  await create('{t}', (t) => {{")
    for cid, name, typ, notnull, dflt, pk in cols:
        T = typ.upper()
        auto = pk and 'autoincrement' in sql and f'"{name}" integer not null primary key autoincrement' in sql
        if auto:
            e = f"t.increments('{name}')"
        elif T.startswith('INTEGER'):
            e = f"t.integer('{name}')" + (".unsigned()" if name.endswith('_id') or name in ('id',) else "")
        elif T.startswith('VARCHAR'):
            e = f"t.string('{name}', {lens.get((t, name), 255)})"
        elif T in ('TEXT', 'CLOB'):
            e = f"t.text('{name}'" + (", 'mediumtext'" if name in ('content', 'value') and t in ('service_doc', 'system_config', 'system_custom', 'user_custom') else "") + ")"
        elif T in ('TINYINT(1)', 'BOOLEAN'):
            e = f"t.boolean('{name}')"
        elif T == 'DATETIME':
            e = f"t.timestamp('{name}', {{ useTz: false }})"
        else:
            raise SystemExit(f'tipo desconocido {t}.{name} {typ}')
        if not auto:
            e += ".notNullable()" if notnull else ".nullable()"
            if dflt is not None and dflt.upper() != "NULL":
                d = dflt.strip("'")
                if d.upper() == 'CURRENT_TIMESTAMP': e += ".defaultTo(knex.fn.now())"
                elif T in ('TINYINT(1)', 'BOOLEAN'): e += f".defaultTo({'true' if d in ('1','true') else 'false'})"
                elif T.startswith('INTEGER'): e += f".defaultTo({int(d)})"
                else: e += f".defaultTo({json.dumps(d)})"
        if name in fks:
            fk = fks[name]
            e += f".references('{fk[4]}').inTable('{fk[2]}')"
            if fk[6] and fk[6] != 'NO ACTION': e += ".onDelete(%s)" % {'SET NULL': 'setNull', 'CASCADE': 'cascade'}[fk[6]]
        L.append(f"    {e};")
    if len(pks) > 1 or (pks and not any(f'"{pks[0]}" integer not null primary key autoincrement' in sql for _ in [0])):
        L.append(f"    t.primary({json.dumps(pks)});")
    for u in uniques:
        L.append(f"    t.unique({json.dumps(u)});")
    L.append("  });")
L.append("}\n")
L.append("export async function down(knex: Knex): Promise<void> {")
for t in reversed(order):
    L.append(f"  await knex.schema.dropTableIfExists('{t}');")
L.append("}")
open(out, 'w').write("\n".join(L) + "\n")
print(len(order), 'tablas')

# ---- metadatos para el ORM de sistema: columnas, PK y FKs por tabla ----
meta = {}
for t in order:
    cols = list(c.execute(f'pragma table_info("{t}")'))
    fks = [{"column": r[3], "refTable": r[2], "refColumn": r[4], "onDelete": r[6]} for r in c.execute(f'pragma foreign_key_list("{t}")')]
    def kind(typ, name):
        T = typ.upper()
        if T.startswith('INTEGER'): return 'integer'
        if T in ('TINYINT(1)', 'BOOLEAN'): return 'boolean'
        if T == 'DATETIME': return 'datetime'
        if T.startswith('VARCHAR'): return 'string'
        return 'text'
    meta[t] = {
        "columns": [{"name": r[1], "type": kind(r[2], r[1]), "nullable": not r[3], "default": r[4]} for r in cols],
        "primaryKey": [r[1] for r in sorted(cols, key=lambda r: r[5]) if r[5]],
        "foreignKeys": fks,
    }
mo = out.rsplit('/', 2)[0] + '/src/schema-meta.ts'
open(mo, 'w').write("// Generado por tools/gen_migration.py. No editar a mano.\n"
    "export interface ColumnMeta { name: string; type: 'integer' | 'boolean' | 'datetime' | 'string' | 'text'; nullable: boolean; default: string | null }\n"
    "export interface ForeignKeyMeta { column: string; refTable: string; refColumn: string; onDelete: string }\n"
    "export interface TableMeta { columns: ColumnMeta[]; primaryKey: string[]; foreignKeys: ForeignKeyMeta[] }\n"
    "export const SYSTEM_SCHEMA: Record<string, TableMeta> = " + json.dumps(meta, indent=1) + ";\n")
print('meta ->', mo)
