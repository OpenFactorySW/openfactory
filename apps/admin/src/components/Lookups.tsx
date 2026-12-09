import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Checkbox, Form, Input, Space } from 'antd';

/** Editor de claves de búsqueda (lookups) dentro de un formulario: name, value, private. */
export default function Lookups({ name }: { name: string }) {
  return (
    <Form.List name={name}>
      {(fields, { add, remove }) => (
        <div>
          {fields.map((f) => (
            <Space key={f.key} align="baseline" style={{ display: 'flex', marginBottom: 4 }}>
              <Form.Item name={[f.name, 'name']} rules={[{ required: true, message: 'Nombre' }]} style={{ marginBottom: 0 }}><Input placeholder="Nombre" /></Form.Item>
              <Form.Item name={[f.name, 'value']} style={{ marginBottom: 0 }}><Input placeholder="Valor" /></Form.Item>
              <Form.Item name={[f.name, 'private']} valuePropName="checked" style={{ marginBottom: 0 }}><Checkbox>Privada</Checkbox></Form.Item>
              <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(f.name)} aria-label="Quitar" />
            </Space>
          ))}
          <Button size="small" icon={<PlusOutlined />} onClick={() => add({ private: false })}>Agregar clave</Button>
        </div>
      )}
    </Form.List>
  );
}

/**
 * Prepara una relación "has many" para guardar: los registros quitados se mandan con la clave foránea en null,
 * como hace la app de DreamFactory, para que el servidor los borre.
 */
export function relatedPayload(current: any[] | undefined, original: any[] | undefined, fk: string, ownerId: unknown): any[] {
  const now = (current ?? []).map((r) => ({ ...r, ...(ownerId !== undefined && ownerId !== null ? { [fk]: ownerId } : {}) }));
  const keep = new Set(now.filter((r) => r.id).map((r) => r.id));
  const removed = (original ?? []).filter((r) => r.id && !keep.has(r.id)).map((r) => ({ id: r.id, [fk]: null }));
  return [...now, ...removed];
}
