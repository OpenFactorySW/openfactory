import { AppstoreOutlined, ArrowLeftOutlined, ExportOutlined, FullscreenExitOutlined, FullscreenOutlined, LogoutOutlined } from '@ant-design/icons';
import { Alert, App as AntApp, Avatar, Button, Card, Col, Empty, Form, Input, Layout, Result, Row as GridRow, Space, Spin, Tabs, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { errorMessage, type Row } from '../api';
import { t } from '../i18n';

/**
 * Launchpad: la portada para usuarios finales (como el launchpad de DreamFactory).
 * Inicia sesión con user/session, lista las apps que su rol puede abrir (system/environment) y las abre.
 * Usa su propia sesión, separada de la del administrador.
 */
const KEY = 'openfactory.launchpad.session';

interface LpSession { session_token: string; name?: string; email?: string; is_sys_admin?: boolean }
interface LpApp { id: number; name: string; description?: string; url?: string | null; is_default?: boolean; requires_fullscreen?: boolean; allow_fullscreen_toggle?: boolean }

function load(): LpSession | null { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } }

async function call(path: string, opt: { method?: string; body?: unknown; token?: string } = {}): Promise<any> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opt.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opt.token) headers['X-DreamFactory-Session-Token'] = opt.token;
  const res = await fetch(`/api/v2/${path}`, { method: opt.method ?? 'GET', headers, body: opt.body !== undefined ? JSON.stringify(opt.body) : undefined });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) { const e = new Error(errorMessage(data, res.status)) as Error & { status: number }; e.status = res.status; throw e; }
  return data;
}

function Login({ env, onLogin }: { env: Row; onLogin: (s: LpSession) => void }) {
  const { message } = AntApp.useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [tab, setTab] = useState('login');
  const allowRegister = !!env?.authentication?.allow_open_registration;

  const login = async (v: Row) => {
    setBusy(true); setError(undefined);
    try {
      // Los usuarios entran por user/session; si la cuenta es de administrador, por system/admin/session.
      let s: LpSession;
      try { s = await call('user/session', { method: 'POST', body: v }); }
      catch (e) { if ((e as { status?: number }).status !== 401) throw e; s = await call('system/admin/session', { method: 'POST', body: v }); }
      onLogin(s);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const register = async (v: Row) => {
    setBusy(true); setError(undefined);
    try {
      const r = await call('user/register?login=true', { method: 'POST', body: v });
      if (r?.session_token) onLogin(r); else { message.success(t("Cuenta creada. Revisa tu correo para confirmarla.")); setTab('login'); }
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const reset = async (v: Row) => {
    setBusy(true); setError(undefined);
    try { await call('user/password?reset=true', { method: 'POST', body: v }); message.success(t("Te enviamos un correo para restablecer la contraseña.")); setTab('login'); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const items = [
    { key: 'login', label: t("Entrar"), children: (
      <Form layout="vertical" onFinish={login} requiredMark={false}>
        <Form.Item name="email" label={t("Correo")} rules={[{ required: true }]}><Input autoComplete="username" autoFocus /></Form.Item>
        <Form.Item name="password" label={t("Contraseña")} rules={[{ required: true }]}><Input.Password autoComplete="current-password" /></Form.Item>
        <Button type="primary" htmlType="submit" block loading={busy}>{t("Entrar")}</Button>
        <Button type="link" block onClick={() => setTab('reset')} style={{ marginTop: 8 }}>{t("¿Olvidaste tu contraseña?")}</Button>
      </Form>
    ) },
    ...(allowRegister ? [{ key: 'register', label: t("Crear cuenta"), children: (
      <Form layout="vertical" onFinish={register} requiredMark={false}>
        <Form.Item name="email" label={t("Correo")} rules={[{ required: true, type: 'email' }]}><Input autoComplete="email" /></Form.Item>
        <GridRow gutter={12}>
          <Col span={12}><Form.Item name="first_name" label={t("Nombre")}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="last_name" label={t("Apellido")}><Input /></Form.Item></Col>
        </GridRow>
        <Form.Item name="password" label={t("Contraseña")} rules={[{ required: true, min: 6 }]}><Input.Password autoComplete="new-password" /></Form.Item>
        <Form.Item name="password_confirmation" label={t("Repite la contraseña")} dependencies={['password']}
          rules={[{ required: true }, ({ getFieldValue }) => ({ validator: (_r, v) => (v === getFieldValue('password') ? Promise.resolve() : Promise.reject(new Error(t("No coincide")))) })]}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Button type="primary" htmlType="submit" block loading={busy}>{t("Crear cuenta")}</Button>
      </Form>
    ) }] : []),
    { key: 'reset', label: t("Recuperar"), children: (
      <Form layout="vertical" onFinish={reset} requiredMark={false}>
        <Form.Item name="email" label={t("Correo")} rules={[{ required: true, type: 'email' }]}><Input autoComplete="email" /></Form.Item>
        <Button type="primary" htmlType="submit" block loading={busy}>{t("Enviar correo")}</Button>
      </Form>
    ) },
  ];
  return (
    <div className="login-wrap">
      <Card className="login-card">
        <Space align="center" style={{ marginBottom: 12 }}>
          <img src="/admin/logo.svg" width={36} height={36} alt="" />
          <Typography.Title level={3} style={{ margin: 0 }}>OpenFactory</Typography.Title>
        </Space>
        <Typography.Paragraph type="secondary">{t("Entra para ver tus aplicaciones.")}</Typography.Paragraph>
        {error && <Alert type="error" title={error} style={{ marginBottom: 16 }} showIcon />}
        <Tabs activeKey={tab} onChange={setTab} items={items} />
      </Card>
    </div>
  );
}

function AppFrame({ app, onBack }: { app: LpApp; onBack: () => void }) {
  const [full, setFull] = useState(false);
  return (
    <div className={full ? 'lp-frame lp-frame-full' : 'lp-frame'}>
      {!full && (
        <div className="lp-frame-bar">
          <Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack}>{t("Apps")}</Button>
          <Typography.Text strong>{app.name}</Typography.Text>
          <span style={{ flex: 1 }} />
          {app.allow_fullscreen_toggle !== false && <Tooltip title={t("Pantalla completa")}><Button type="text" icon={<FullscreenOutlined />} onClick={() => setFull(true)} /></Tooltip>}
          <Tooltip title={t("Abrir en otra pestaña")}><Button type="text" icon={<ExportOutlined />} href={app.url ?? undefined} target="_blank" /></Tooltip>
        </div>
      )}
      {full && <Button className="lp-exit-full" shape="circle" icon={<FullscreenExitOutlined />} onClick={() => setFull(false)} />}
      <iframe title={app.name} src={app.url ?? 'about:blank'} />
    </div>
  );
}

export default function Launchpad() {
  const [session, setSession] = useState<LpSession | null>(load());
  const [env, setEnv] = useState<Row | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<LpApp | null>(null);

  const save = (s: LpSession | null) => { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); setSession(s); };
  const refresh = useCallback(async (token?: string) => {
    setError(undefined);
    try { setEnv(await call('system/environment', { token })); }
    catch (e) { if ((e as { status?: number }).status === 401) { save(null); setEnv(await call('system/environment')); } else setError((e as Error).message); }
  }, []);
  useEffect(() => { void refresh(session?.session_token); }, [session?.session_token, refresh]);

  useEffect(() => { document.title = 'OpenFactory · Apps'; }, []);

  if (!env) return error ? <Result status="error" title={t("No se pudo contactar el servidor")} subTitle={error} /> : <div className="login-wrap"><Spin size="large" /></div>;
  if (!session) return <Login env={env} onLogin={save} />;

  const apps = (env.apps ?? []) as LpApp[];
  const launch = (a: LpApp) => {
    if (!a.url) return;
    if (a.requires_fullscreen) window.location.href = a.url; else setOpen(a);
  };
  const logout = async () => { await call('user/session', { method: 'DELETE', token: session.session_token }).catch(() => undefined); save(null); };

  if (open) return <AppFrame app={open} onBack={() => setOpen(null)} />;
  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Header className="lp-header">
        <Space><img src="/admin/logo.svg" width={28} height={28} alt="" /><Typography.Text strong style={{ fontSize: 17 }}>OpenFactory</Typography.Text></Space>
        <Space>
          {session.is_sys_admin && <Button href="/admin/">{t("Administración")}</Button>}
          <Avatar style={{ background: '#0f766e' }}>{(session.name ?? session.email ?? '?').slice(0, 1).toUpperCase()}</Avatar>
          <Typography.Text>{session.name ?? session.email}</Typography.Text>
          <Tooltip title={t("Salir")}><Button type="text" icon={<LogoutOutlined />} onClick={logout} /></Tooltip>
        </Space>
      </Layout.Header>
      <Layout.Content style={{ padding: 32, maxWidth: 1200, width: '100%', margin: '0 auto' }}>
        <Typography.Title level={3}>{t("Tus aplicaciones")}</Typography.Title>
        {error && <Alert type="error" title={error} style={{ marginBottom: 16 }} />}
        {apps.length === 0 ? <Card><Empty description={t("Tu rol todavía no tiene aplicaciones asignadas.")} /></Card> : (
          <GridRow gutter={[16, 16]}>
            {apps.map((a) => (
              <Col key={a.id} xs={24} sm={12} md={8} lg={6}>
                <Card hoverable={!!a.url} className="lp-app" onClick={() => launch(a)} data-app={a.name}>
                  <Space align="start">
                    <Avatar shape="square" size={44} style={{ background: '#ccfbf1', color: '#0f766e' }} icon={<AppstoreOutlined />} />
                    <div>
                      <Typography.Text strong>{a.name}</Typography.Text>{a.is_default && <Typography.Text type="secondary">{' '}{t("· predeterminada")}</Typography.Text>}
                      <Typography.Paragraph type="secondary" ellipsis={{ rows: 2 }} style={{ margin: 0 }}>{a.description || (a.url ? a.url : t("Sin URL de inicio"))}</Typography.Paragraph>
                    </div>
                  </Space>
                </Card>
              </Col>
            ))}
          </GridRow>
        )}
      </Layout.Content>
    </Layout>
  );
}
