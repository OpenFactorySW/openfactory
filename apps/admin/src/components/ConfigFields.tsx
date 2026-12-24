import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import type { ReactNode } from 'react';
import { Button, Checkbox, Form, Input, InputNumber, Select, Space, Switch, Table, Tooltip } from 'antd';
import type { Row } from '../api';
import { VERBS } from '../data';
import CodeEditor, { scriptLanguage } from './CodeEditor';
import { t } from '../i18n';

export interface Lists { roles: Row[]; apps: Row[]; fileServices: Row[] }

function options(field: Row, lists: Lists): { value: any; label: string }[] | null {
  const vals = field.values as Row[] | undefined;
  if (vals && vals.length) return vals.map((v) => ({ value: v.name ?? v.value, label: String(v.label ?? v.name) }));
  const name = String(field.name);
  if (field.ref_table === 'role' || /(^|_)role(_id)?$/.test(name)) return lists.roles.map((r) => ({ value: r.id, label: r.name }));
  if (field.ref_table === 'app' || /(^|_)app(_id)?$/.test(name)) return lists.apps.map((r) => ({ value: r.id, label: r.name }));
  if (name === 'storage_service_id') return lists.fileServices.map((r) => ({ value: r.id, label: r.label || r.name }));
  return null;
}

/** Máscara de verbos (verb_mask) como casillas. */
function VerbMask({ value, onChange }: { value?: number; onChange?: (v: number) => void }) {
  const list = VERBS.filter((v) => ((value ?? 0) & v.bit) !== 0).map((v) => v.bit);
  return <Checkbox.Group value={list} onChange={(l) => onChange?.((l as number[]).reduce((a, b) => a | b, 0))} options={VERBS.map((v) => ({ value: v.bit, label: v.name }))} />;
}

/** Objeto clave/valor (tipo "object" del esquema). */
function KeyValue({ value, onChange }: { value?: Row | null; onChange?: (v: Row) => void }) {
  const pairs = Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {});
  const set = (list: [string, unknown][]) => onChange?.(Object.fromEntries(list));
  return (
    <div>
      {pairs.map(([k, v], i) => (
        <Space key={i} style={{ display: 'flex', marginBottom: 4 }}>
          <Input value={k} placeholder={t("Nombre")} style={{ width: 180 }} onChange={(e) => { const l = [...pairs]; l[i] = [e.target.value, v]; set(l); }} />
          <Input value={typeof v === 'string' ? v : JSON.stringify(v)} placeholder={t("Valor")} style={{ width: 240 }} onChange={(e) => { const l = [...pairs]; l[i] = [k, e.target.value]; set(l); }} />
          <Button type="text" danger icon={<DeleteOutlined />} onClick={() => set(pairs.filter((_, j) => j !== i))} />
        </Space>
      ))}
      <Button size="small" icon={<PlusOutlined />} onClick={() => set([...pairs, ['', '']])}>{t("Agregar")}</Button>
    </div>
  );
}

/** Arreglo de textos. */
function StringList({ value, onChange }: { value?: string[] | null; onChange?: (v: string[]) => void }) {
  const list = Array.isArray(value) ? value : [];
  return (
    <div>
      {list.map((v, i) => (
        <Space key={i} style={{ display: 'flex', marginBottom: 4 }}>
          <Input value={v} style={{ width: 360 }} onChange={(e) => { const l = [...list]; l[i] = e.target.value; onChange?.(l); }} />
          <Button type="text" danger icon={<DeleteOutlined />} onClick={() => onChange?.(list.filter((_, j) => j !== i))} />
        </Space>
      ))}
      <Button size="small" icon={<PlusOutlined />} onClick={() => onChange?.([...list, ''])}>{t("Agregar")}</Button>
    </div>
  );
}

function Cell({ item, value, onChange, lists }: { item: Row; value: any; onChange: (v: any) => void; lists: Lists }) {
  const opts = options(item, lists);
  if (item.type === 'boolean') return <Checkbox checked={!!value} onChange={(e) => onChange(e.target.checked)} />;
  if (item.type === 'verb_mask') return <VerbMask value={value} onChange={onChange} />;
  if (opts) return <Select value={value} onChange={onChange} options={opts} style={{ minWidth: 140 }} allowClear />;
  if (item.type === 'integer') return <InputNumber value={value} onChange={onChange} />;
  return <Input value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
}

/** Arreglo de objetos (tipo "array" con items definidos): una tabla editable. */
function ObjectList({ items, value, onChange, lists }: { items: Row[]; value?: Row[] | null; onChange?: (v: Row[]) => void; lists: Lists }) {
  const list = Array.isArray(value) ? value : [];
  const set = (i: number, k: string, v: unknown) => { const l = list.map((r) => ({ ...r })); l[i][k] = v; onChange?.(l); };
  return (
    <div>
      <Table size="small" pagination={false} rowKey={(_, i) => String(i)} dataSource={list}
        columns={[
          ...items.map((it) => ({ title: <Tooltip title={it.description}>{it.label ?? it.name}</Tooltip>, key: it.name, render: (_: unknown, _r: Row, i: number) => <Cell item={it} value={list[i]?.[it.name]} onChange={(v) => set(i, it.name, v)} lists={lists} /> })),
          { title: '', key: '_del', width: 40, render: (_: unknown, _r: Row, i: number) => <Button type="text" danger icon={<DeleteOutlined />} onClick={() => onChange?.(list.filter((_, j) => j !== i))} /> },
        ]} />
      <Button size="small" style={{ marginTop: 6 }} icon={<PlusOutlined />} onClick={() => onChange?.([...list, Object.fromEntries(items.map((it) => [it.name, it.default ?? null]))])}>{t("Agregar fila")}</Button>
    </div>
  );
}

/** Campos de configuración de un tipo de servicio, a partir de su config_schema. */
export default function ConfigFields({ schema, lists, scriptType, scriptEditor }: {
  schema: Row[]; lists: Lists; scriptType?: string;
  /** Editor del campo "content" de los servicios tipo script; por omisión, solo el editor de código. */
  scriptEditor?: ReactNode;
}) {
  return (
    <>
      {schema.map((f) => {
        const name = ['config', f.name];
        const label = f.label ?? f.name;
        const common = { key: f.name, name, label, tooltip: f.description || undefined, rules: f.required ? [{ required: true, message: t("{0} es obligatorio", label) }] : undefined };
        const opts = options(f, lists);
        if (f.name === 'content' && scriptType) {
          return <Form.Item {...common} label="Script">{scriptEditor ?? <CodeEditor language={scriptLanguage(scriptType)} height={360} />}</Form.Item>;
        }
        switch (f.type) {
          case 'boolean': return <Form.Item {...common} valuePropName="checked"><Switch /></Form.Item>;
          case 'integer': return opts ? <Form.Item {...common}><Select allowClear options={opts} /></Form.Item> : <Form.Item {...common}><InputNumber style={{ width: 200 }} /></Form.Item>;
          case 'password': return <Form.Item {...common}><Input.Password autoComplete="new-password" /></Form.Item>;
          case 'picklist': return <Form.Item {...common}><Select allowClear showSearch optionFilterProp="label" options={opts ?? []} /></Form.Item>;
          case 'multi_picklist': return <Form.Item {...common}><Select mode="multiple" options={opts ?? []} /></Form.Item>;
          case 'verb_mask': return <Form.Item {...common}><VerbMask /></Form.Item>;
          case 'object': return <Form.Item {...common}><KeyValue /></Form.Item>;
          case 'array':
            if (Array.isArray(f.items)) return <Form.Item {...common}><ObjectList items={f.items} lists={lists} /></Form.Item>;
            if (f.items === 'string' || !f.items) {
              if (f.name === 'group_role_map') return <Form.Item {...common}><ObjectList items={[{ name: 'dn', label: t("Grupo (DN)"), type: 'string' }, { name: 'role_id', label: t("Rol"), type: 'picklist', ref_table: 'role' }]} lists={lists} /></Form.Item>;
              return <Form.Item {...common}><StringList /></Form.Item>;
            }
            return <Form.Item {...common}><StringList /></Form.Item>;
          case 'text': return <Form.Item {...common}><Input.TextArea autoSize={{ minRows: 1, maxRows: 8 }} /></Form.Item>;
          default: return opts ? <Form.Item {...common}><Select allowClear options={opts} /></Form.Item> : <Form.Item {...common}><Input /></Form.Item>;
        }
      })}
    </>
  );
}
