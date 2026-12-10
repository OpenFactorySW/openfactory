import { MailOutlined } from '@ant-design/icons';
import { Button, Checkbox, Col, Divider, Form, Input, Row as GridRow, Select, Space, Switch, Tag, Tooltip } from 'antd';
import CrudPage from '../components/CrudPage';
import Lookups, { relatedPayload } from '../components/Lookups';
import { get, resources, type Row } from '../api';
import { useAction, useLoad } from '../hooks';
import { t } from '../i18n';

function UserFields({ withRoles, apps, roles, creating }: { withRoles: boolean; apps: Row[]; roles: Row[]; creating: boolean }) {
  return (
    <>
      <Form.Item name="email" label={t("Correo")} rules={[{ required: true, type: 'email', message: t("Correo válido") }]}><Input /></Form.Item>
      <Form.Item name="name" label={t("Nombre para mostrar")}><Input /></Form.Item>
      <GridRow gutter={12}>
        <Col span={12}><Form.Item name="first_name" label={t("Nombre")}><Input /></Form.Item></Col>
        <Col span={12}><Form.Item name="last_name" label={t("Apellido")}><Input /></Form.Item></Col>
      </GridRow>
      <Form.Item name="phone" label={t("Teléfono")}><Input /></Form.Item>
      <Form.Item name="is_active" label={t("Activo")} valuePropName="checked" initialValue={true}><Switch /></Form.Item>
      <Divider titlePlacement="left" plain>{t("Contraseña")}</Divider>
      {creating && <Form.Item name="send_invite" valuePropName="checked"><Checkbox>{t("Enviar invitación por correo en lugar de fijar la contraseña")}</Checkbox></Form.Item>}
      <Form.Item name="password" label={creating ? t("Contraseña") : t("Nueva contraseña (dejar vacío para no cambiarla)")} rules={[{ min: 6, message: t("Mínimo 6 caracteres") }]}>
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      {withRoles && (
        <>
          <Divider titlePlacement="left" plain>{t("Rol por app")}</Divider>
          <Form.List name="user_to_app_to_role_by_user_id">
            {(fields, { add, remove }) => (
              <div>
                {fields.map((f) => (
                  <Space key={f.key} align="baseline" style={{ display: 'flex' }}>
                    <Form.Item name={[f.name, 'app_id']} rules={[{ required: true, message: t("App") }]}><Select style={{ width: 200 }} placeholder={t("App")} options={apps.map((a) => ({ value: a.id, label: a.name }))} /></Form.Item>
                    <Form.Item name={[f.name, 'role_id']} rules={[{ required: true, message: t("Rol") }]}><Select style={{ width: 200 }} placeholder={t("Rol")} options={roles.map((r) => ({ value: r.id, label: r.name }))} /></Form.Item>
                    <Button type="link" danger onClick={() => remove(f.name)}>{t("Quitar")}</Button>
                  </Space>
                ))}
                <Button size="small" onClick={() => add()}>{t("Asignar rol en una app")}</Button>
              </div>
            )}
          </Form.List>
        </>
      )}
      <Divider titlePlacement="left" plain>{t("Claves de búsqueda")}</Divider>
      <Lookups name="lookup_by_user_id" />
    </>
  );
}

function UserCrud({ kind }: { kind: 'admin' | 'user' }) {
  const path = `system/${kind}`;
  const apps = useLoad(() => (kind === 'user' ? get('system/app', { fields: 'id,name' }).then(resources) : Promise.resolve([])), [kind]);
  const roles = useLoad(() => (kind === 'user' ? get('system/role', { fields: 'id,name' }).then(resources) : Promise.resolve([])), [kind]);
  const { run } = useAction();
  const related = kind === 'user' ? 'lookup_by_user_id,user_to_app_to_role_by_user_id' : 'lookup_by_user_id';
  return (
    <CrudPage
      title={kind === 'admin' ? t("Administradores") : t("Usuarios")}
      description={kind === 'admin' ? t("Cuentas con acceso completo a la administración.") : t("Usuarios de las apps; su acceso depende del rol en cada app.")}
      path={path}
      editQuery={{ related }}
      searchFields={['email', 'name', 'first_name', 'last_name']}
      newLabel={kind === 'admin' ? t("Nuevo administrador") : t("Nuevo usuario")}
      columns={[
        { title: t("Correo"), dataIndex: 'email', sorter: (a, b) => String(a.email).localeCompare(String(b.email)) },
        { title: t("Nombre"), dataIndex: 'name' },
        { title: t("Estado"), dataIndex: 'is_active', width: 120, render: (v: boolean, r: Row) => (
          <Space size={4}>{v ? <Tag color="green">{t("Activo")}</Tag> : <Tag>{t("Inactivo")}</Tag>}{r.confirmed === false && <Tag color="orange">{t("Sin confirmar")}</Tag>}</Space>
        ) },
        { title: t("Último acceso"), dataIndex: 'last_login_date', width: 180 },
      ]}
      rowActions={(r) => r.confirmed === false ? (
        <Tooltip title={t("Reenviar invitación")}>
          <Button size="small" icon={<MailOutlined />} onClick={() => run(() => import('../api').then((m) => m.patch(`${path}/${r.id}`, {}, { send_invite: true })), t("Invitación enviada"))} />
        </Tooltip>
      ) : null}
      saveQuery={(p): Record<string, boolean> => (p.__invite ? { send_invite: true } : {})}
      toForm={(r) => ({ ...r, password: undefined })}
      toPayload={(v, rec) => {
        const out: Row = { ...v };
        if (!out.password) delete out.password;
        const invite = out.send_invite; delete out.send_invite;
        out.lookup_by_user_id = relatedPayload(v.lookup_by_user_id, rec?.lookup_by_user_id, 'user_id', rec?.id);
        if (kind === 'user') out.user_to_app_to_role_by_user_id = relatedPayload(v.user_to_app_to_role_by_user_id, rec?.user_to_app_to_role_by_user_id, 'user_id', rec?.id);
        if (invite) (out as Row).__invite = true;
        return out;
      }}
      form={(_f, rec) => <UserFields withRoles={kind === 'user'} apps={apps.data ?? []} roles={roles.data ?? []} creating={!rec} />}
    />
  );
}

export const Admins = () => <UserCrud kind="admin" />;
export const Users = () => <UserCrud kind="user" />;
