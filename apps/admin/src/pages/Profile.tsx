import { Button, Card, Col, Form, Input, Row as GridRow, Typography } from 'antd';
import { get, post } from '../api';
import { useAction, useLoad } from '../hooks';
import { useSession } from '../session';
import { t } from '../i18n';

export default function Profile() {
  const profile = useLoad(() => get('system/admin/profile'));
  const { session, setSession } = useSession();
  const { run, busy } = useAction();
  const [pf] = Form.useForm();
  const [pw] = Form.useForm();
  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>{t("Mi perfil")}</Typography.Title>
      <GridRow gutter={16}>
        <Col xs={24} lg={12}>
          <Card title={t("Datos")} loading={profile.loading}>
            {profile.data && (
              <Form form={pf} layout="vertical" initialValues={profile.data} onFinish={async (v) => {
                if (await run(() => post('system/admin/profile', v), t("Perfil guardado")) && session) setSession({ ...session, name: v.name ?? session.name, email: v.email ?? session.email });
              }}>
                <Form.Item name="email" label={t("Correo")} rules={[{ required: true, type: 'email' }]}><Input /></Form.Item>
                <Form.Item name="name" label={t("Nombre para mostrar")}><Input /></Form.Item>
                <Form.Item name="first_name" label={t("Nombre")}><Input /></Form.Item>
                <Form.Item name="last_name" label={t("Apellido")}><Input /></Form.Item>
                <Form.Item name="phone" label={t("Teléfono")}><Input /></Form.Item>
                <Button type="primary" htmlType="submit" loading={busy}>{t("Guardar")}</Button>
              </Form>
            )}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title={t("Cambiar contraseña")}>
            <Form form={pw} layout="vertical" onFinish={async (v) => {
              const r = await run(() => post('system/admin/password', { old_password: v.old_password, new_password: v.new_password }, { login: true }), t("Contraseña cambiada"));
              if (r) { pw.resetFields(); if (r.session_token && session) setSession({ ...session, session_token: r.session_token }); }
            }}>
              <Form.Item name="old_password" label={t("Contraseña actual")} rules={[{ required: true }]}><Input.Password autoComplete="current-password" /></Form.Item>
              <Form.Item name="new_password" label={t("Nueva contraseña")} rules={[{ required: true, min: 6 }]}><Input.Password autoComplete="new-password" /></Form.Item>
              <Form.Item name="confirm" label={t("Repite la nueva contraseña")} dependencies={['new_password']} rules={[{ required: true }, ({ getFieldValue }) => ({ validator: (_, v) => (v === getFieldValue('new_password') ? Promise.resolve() : Promise.reject(new Error(t("No coincide")))) })]}>
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Button type="primary" htmlType="submit" loading={busy}>{t("Cambiar contraseña")}</Button>
            </Form>
          </Card>
        </Col>
      </GridRow>
    </div>
  );
}
