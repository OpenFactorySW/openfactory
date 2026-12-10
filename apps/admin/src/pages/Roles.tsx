import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { AutoComplete, Button, Card, Checkbox, Divider, Form, Input, Select, Space, Switch, Tag, type FormInstance } from 'antd';
import { useEffect, useState } from 'react';
import CrudPage from '../components/CrudPage';
import Lookups, { relatedPayload } from '../components/Lookups';
import { get, resources, type Row } from '../api';
import { REQUESTORS, VERBS, listToMask, maskToList } from '../data';
import { useLoad } from '../hooks';
import { t } from '../i18n';

/** Componentes de un servicio para la lista de acceso (?as_access_list=true). */
function ComponentInput({ service, value, onChange }: { service?: string; value?: string; onChange?: (v: string) => void }) {
  const [opts, setOpts] = useState<string[]>(['*']);
  useEffect(() => {
    if (!service) { setOpts(['*']); return; }
    get(service, { as_access_list: true }).then((d) => setOpts(resources<string>(d))).catch(() => setOpts(['*']));
  }, [service]);
  return <AutoComplete value={value} onChange={onChange} options={opts.map((o) => ({ value: o, label: o === '' ? t("(raíz del servicio)") : o }))} style={{ width: 220 }} placeholder="*" />;
}

function AccessRow({ form, field, services, remove }: { form: FormInstance; field: { key: number; name: number }; services: Row[]; remove: () => void }) {
  const serviceId = Form.useWatch(['role_service_access_by_role_id', field.name, 'service_id'], form);
  const svc = services.find((s) => s.id === serviceId);
  return (
    <Card size="small" style={{ marginBottom: 8 }} extra={<Button type="text" danger icon={<DeleteOutlined />} onClick={remove} aria-label={t("Quitar")} />}
      title={<Space>
        <Form.Item name={[field.name, 'service_id']} noStyle>
          <Select style={{ width: 200 }} placeholder={t("Servicio")} allowClear options={services.map((s) => ({ value: s.id, label: s.name }))} />
        </Form.Item>
        <Form.Item name={[field.name, 'component']} noStyle><ComponentInput service={svc?.name} /></Form.Item>
      </Space>}>
      <Form.Item name={[field.name, 'verbs']} label={t("Verbos")} style={{ marginBottom: 8 }}>
        <Checkbox.Group options={VERBS.map((v) => ({ value: v.bit, label: v.name }))} />
      </Form.Item>
      <Form.Item name={[field.name, 'requestors']} label={t("Origen de la petición")} style={{ marginBottom: 8 }}>
        <Checkbox.Group options={REQUESTORS.map((v) => ({ value: v.bit, label: v.name }))} />
      </Form.Item>
      <Form.Item label={t("Filtros del servidor (registros)")} style={{ marginBottom: 0 }}>
        <Space>
          <Form.Item name={[field.name, 'filter_op']} noStyle><Select style={{ width: 90 }} options={[{ value: 'AND' }, { value: 'OR' }]} /></Form.Item>
        </Space>
        <Form.List name={[field.name, 'filters']}>
          {(fs, { add, remove: rm }) => (
            <div style={{ marginTop: 6 }}>
              {fs.map((f) => (
                <Space key={f.key} style={{ display: 'flex', marginBottom: 4 }}>
                  <Form.Item name={[f.name, 'name']} noStyle><Input placeholder={t("campo")} style={{ width: 140 }} /></Form.Item>
                  <Form.Item name={[f.name, 'operator']} noStyle>
                    <Select style={{ width: 130 }} options={['=', '!=', '>', '<', '>=', '<=', 'in', 'not in', 'starts with', 'ends with', 'contains', 'is null', 'is not null'].map((o) => ({ value: o }))} />
                  </Form.Item>
                  <Form.Item name={[f.name, 'value']} noStyle><Input placeholder={t("valor o {lookup}")} style={{ width: 160 }} /></Form.Item>
                  <Button type="text" danger icon={<DeleteOutlined />} onClick={() => rm(f.name)} />
                </Space>
              ))}
              <Button size="small" type="dashed" icon={<PlusOutlined />} onClick={() => add({ operator: '=' })}>{t("Filtro")}</Button>
            </div>
          )}
        </Form.List>
      </Form.Item>
    </Card>
  );
}

export default function Roles() {
  const services = useLoad(() => get('system/service', { fields: 'id,name,label' }).then(resources));
  return (
    <CrudPage
      title={t("Roles")}
      description={t("Los roles definen qué servicios, componentes y verbos puede usar cada usuario o app.")}
      path="system/role"
      editQuery={{ related: 'role_service_access_by_role_id,lookup_by_role_id' }}
      newLabel={t("Nuevo rol")}
      drawerWidth={760}
      columns={[
        { title: t("Nombre"), dataIndex: 'name', sorter: (a, b) => String(a.name).localeCompare(String(b.name)) },
        { title: t("Descripción"), dataIndex: 'description', ellipsis: true },
        { title: t("Activo"), dataIndex: 'is_active', width: 90, render: (v: boolean) => (v ? <Tag color="green">{t("Sí")}</Tag> : <Tag>{t("No")}</Tag>) },
      ]}
      toForm={(r) => ({
        ...r,
        role_service_access_by_role_id: (r.role_service_access_by_role_id ?? []).map((a: Row) => ({
          ...a, verbs: maskToList(a.verb_mask ?? 0, VERBS), requestors: maskToList(a.requestor_mask ?? 0, REQUESTORS), filter_op: a.filter_op ?? 'AND',
        })),
      })}
      toPayload={(v, rec) => {
        const access = (v.role_service_access_by_role_id ?? []).map((a: Row) => {
          const out: Row = { ...a, verb_mask: listToMask(a.verbs), requestor_mask: listToMask(a.requestors), component: a.component ?? '*', filters: a.filters ?? [], filter_op: a.filter_op ?? 'AND' };
          delete out.verbs; delete out.requestors;
          return out;
        });
        return {
          ...v,
          role_service_access_by_role_id: relatedPayload(access, rec?.role_service_access_by_role_id, 'role_id', rec?.id),
          lookup_by_role_id: relatedPayload(v.lookup_by_role_id, rec?.lookup_by_role_id, 'role_id', rec?.id),
        };
      }}
      form={(form) => (
        <>
          <Form.Item name="name" label={t("Nombre")} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="description" label={t("Descripción")}><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="is_active" label={t("Activo")} valuePropName="checked" initialValue={true}><Switch /></Form.Item>
          <Divider titlePlacement="left" plain>{t("Acceso a servicios")}</Divider>
          <Form.List name="role_service_access_by_role_id">
            {(fields, { add, remove }) => (
              <div>
                {fields.map((f) => <AccessRow key={f.key} form={form} field={f} services={services.data ?? []} remove={() => remove(f.name)} />)}
                <Button icon={<PlusOutlined />} onClick={() => add({ component: '*', verbs: [1], requestors: [1], filter_op: 'AND', filters: [] })}>{t("Agregar acceso")}</Button>
              </div>
            )}
          </Form.List>
          <Divider titlePlacement="left" plain>{t("Claves de búsqueda")}</Divider>
          <Lookups name="lookup_by_role_id" />
        </>
      )}
    />
  );
}
