import { LockOutlined, MailOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Checkbox, Form, Input, Typography } from 'antd';
import { useState } from 'react';
import { post, type Session } from '../api';
import { useSession } from '../session';
import { t } from '../i18n';

export default function Login() {
  const { setSession, notice } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (v: { email: string; password: string; remember_me?: boolean }) => {
    setBusy(true);
    setError(null);
    try {
      const s = await post<Session>('system/admin/session', v);
      setSession(s);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="login-wrap">
      <Card style={{ width: 380 }}>
        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <img src="/admin/logo.svg" alt="" width={48} height={48} />
          <Typography.Title level={3} style={{ margin: '8px 0 0' }}>OpenFactory</Typography.Title>
          <Typography.Text type="secondary">{t("Administración")}</Typography.Text>
        </div>
        {!error && notice && (
          <Alert type="warning" showIcon style={{ marginBottom: 16 }}
            title={notice === 'expired' ? t("Tu sesión expiró. Vuelve a entrar para continuar.") : t("La sesión se cerró en otra pestaña.")} />
        )}
        {error && <Alert type="error" title={error} style={{ marginBottom: 16 }} showIcon />}
        <Form layout="vertical" onFinish={submit} requiredMark={false}>
          <Form.Item name="email" label={t("Correo")} rules={[{ required: true, message: t("Escribe tu correo") }]}>
            <Input prefix={<MailOutlined />} autoComplete="username" autoFocus />
          </Form.Item>
          <Form.Item name="password" label={t("Contraseña")} rules={[{ required: true, message: t("Escribe tu contraseña") }]}>
            <Input.Password prefix={<LockOutlined />} autoComplete="current-password" />
          </Form.Item>
          <Form.Item name="remember_me" valuePropName="checked"><Checkbox>{t("Recordarme")}</Checkbox></Form.Item>
          <Button type="primary" htmlType="submit" block loading={busy}>{t("Entrar")}</Button>
        </Form>
      </Card>
    </div>
  );
}
