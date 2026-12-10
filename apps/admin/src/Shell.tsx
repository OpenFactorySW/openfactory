import {
  ApiOutlined, AppstoreOutlined, CloudServerOutlined, CodeOutlined, FieldTimeOutlined, DatabaseOutlined, FolderOutlined, HomeOutlined,
  LogoutOutlined, SafetyOutlined, SettingOutlined, TableOutlined, TeamOutlined, UserOutlined, InboxOutlined, CrownOutlined,
} from '@ant-design/icons';
import { Avatar, Dropdown, Layout, Menu, Spin, Typography } from 'antd';
import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { del } from './api';
import { useSession } from './session';
import { t } from './i18n';

// Cada pantalla se carga al entrar en ella.
const ApiDocs = lazy(() => import('./pages/ApiDocs'));
const Apps = lazy(() => import('./pages/Apps'));
const Config = lazy(() => import('./pages/Config'));
const Data = lazy(() => import('./pages/Data'));
const Files = lazy(() => import('./pages/Files'));
const Home = lazy(() => import('./pages/Home'));
const Packages = lazy(() => import('./pages/Packages'));
const Profile = lazy(() => import('./pages/Profile'));
const Roles = lazy(() => import('./pages/Roles'));
const Schema = lazy(() => import('./pages/Schema'));
const Scripts = lazy(() => import('./pages/Scripts'));
const Scheduler = lazy(() => import('./pages/Scheduler'));
const Services = lazy(() => import('./pages/Services'));
const Admins = lazy(() => import('./pages/Users').then((m) => ({ default: m.Admins })));
const Users = lazy(() => import('./pages/Users').then((m) => ({ default: m.Users })));

const MENU = [
  { key: '/home', icon: <HomeOutlined />, label: t("Inicio") },
  { key: '/apps', icon: <AppstoreOutlined />, label: t("Apps") },
  { key: '/admins', icon: <CrownOutlined />, label: t("Administradores") },
  { key: '/users', icon: <TeamOutlined />, label: t("Usuarios") },
  { key: '/roles', icon: <SafetyOutlined />, label: t("Roles") },
  { key: '/services', icon: <CloudServerOutlined />, label: t("Servicios") },
  { key: '/schema', icon: <DatabaseOutlined />, label: t("Esquema") },
  { key: '/data', icon: <TableOutlined />, label: t("Datos") },
  { key: '/files', icon: <FolderOutlined />, label: t("Archivos") },
  { key: '/scripts', icon: <CodeOutlined />, label: t("Scripts") },
  { key: '/scheduler', icon: <FieldTimeOutlined />, label: t("Tareas programadas") },
  { key: '/api-docs', icon: <ApiOutlined />, label: t("API Docs") },
  { key: '/packages', icon: <InboxOutlined />, label: t("Paquetes") },
  { key: '/config', icon: <SettingOutlined />, label: t("Configuración") },
];

export default function Shell() {
  const { session, setSession } = useSession();
  const nav = useNavigate();
  const loc = useLocation();
  const selected = MENU.find((m) => loc.pathname.startsWith(m.key))?.key ?? '/home';
  const logout = async () => {
    try { await del('system/admin/session'); } catch { /* ya expirada */ }
    setSession(null);
  };
  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider width={220} breakpoint="lg" collapsedWidth={64} style={{ background: '#134e4a' }}>
        <div className="brand"><img src="/admin/logo.svg" alt="" /> OpenFactory</div>
        <Menu theme="dark" mode="inline" selectedKeys={[selected]} items={MENU} onClick={(e) => nav(e.key)}
          style={{ background: 'transparent', borderInlineEnd: 0 }} />
      </Layout.Sider>
      <Layout>
        <Layout.Header style={{ background: '#fff', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', padding: '0 24px', borderBottom: '1px solid #f0f0f0' }}>
          <Dropdown menu={{ items: [
            { key: 'profile', icon: <UserOutlined />, label: t("Mi perfil"), onClick: () => nav('/profile') },
            { key: 'launchpad', icon: <AppstoreOutlined />, label: t("Abrir launchpad"), onClick: () => window.open('/launchpad', '_blank') },
            { key: 'logout', icon: <LogoutOutlined />, label: t("Cerrar sesión"), onClick: logout },
          ] }}>
            <span style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Avatar style={{ background: '#0f766e' }}>{(session?.name ?? session?.email ?? '?').slice(0, 1).toUpperCase()}</Avatar>
              <Typography.Text>{session?.name ?? session?.email}</Typography.Text>
            </span>
          </Dropdown>
        </Layout.Header>
        <Layout.Content style={{ padding: 24 }}>
          <Suspense fallback={<div style={{ padding: 48, textAlign: 'center' }}><Spin /></div>}>
          <Routes>
            <Route path="/" element={<Navigate to="/home" replace />} />
            <Route path="/home" element={<Home />} />
            <Route path="/apps" element={<Apps />} />
            <Route path="/admins" element={<Admins />} />
            <Route path="/users" element={<Users />} />
            <Route path="/roles" element={<Roles />} />
            <Route path="/services/*" element={<Services />} />
            <Route path="/schema" element={<Schema />} />
            <Route path="/data" element={<Data />} />
            <Route path="/files" element={<Files />} />
            <Route path="/scripts" element={<Scripts />} />
            <Route path="/scheduler" element={<Scheduler />} />
            <Route path="/api-docs" element={<ApiDocs />} />
            <Route path="/packages" element={<Packages />} />
            <Route path="/config" element={<Config />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="*" element={<Navigate to="/home" replace />} />
          </Routes>
          </Suspense>
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
