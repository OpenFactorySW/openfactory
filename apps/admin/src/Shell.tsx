import {
  ApiOutlined, AppstoreOutlined, CloudServerOutlined, CodeOutlined, DatabaseOutlined, FolderOutlined, HomeOutlined,
  LogoutOutlined, SafetyOutlined, SettingOutlined, TableOutlined, TeamOutlined, UserOutlined, InboxOutlined, CrownOutlined,
} from '@ant-design/icons';
import { Avatar, Dropdown, Layout, Menu, Typography } from 'antd';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { del } from './api';
import ApiDocs from './pages/ApiDocs';
import Apps from './pages/Apps';
import Config from './pages/Config';
import Data from './pages/Data';
import Files from './pages/Files';
import Home from './pages/Home';
import Packages from './pages/Packages';
import Profile from './pages/Profile';
import Roles from './pages/Roles';
import Schema from './pages/Schema';
import Scripts from './pages/Scripts';
import Services from './pages/Services';
import { Admins, Users } from './pages/Users';
import { useSession } from './session';

const MENU = [
  { key: '/home', icon: <HomeOutlined />, label: 'Inicio' },
  { key: '/apps', icon: <AppstoreOutlined />, label: 'Apps' },
  { key: '/admins', icon: <CrownOutlined />, label: 'Administradores' },
  { key: '/users', icon: <TeamOutlined />, label: 'Usuarios' },
  { key: '/roles', icon: <SafetyOutlined />, label: 'Roles' },
  { key: '/services', icon: <CloudServerOutlined />, label: 'Servicios' },
  { key: '/schema', icon: <DatabaseOutlined />, label: 'Esquema' },
  { key: '/data', icon: <TableOutlined />, label: 'Datos' },
  { key: '/files', icon: <FolderOutlined />, label: 'Archivos' },
  { key: '/scripts', icon: <CodeOutlined />, label: 'Scripts' },
  { key: '/api-docs', icon: <ApiOutlined />, label: 'API Docs' },
  { key: '/packages', icon: <InboxOutlined />, label: 'Paquetes' },
  { key: '/config', icon: <SettingOutlined />, label: 'Configuración' },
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
            { key: 'profile', icon: <UserOutlined />, label: 'Mi perfil', onClick: () => nav('/profile') },
            { key: 'launchpad', icon: <AppstoreOutlined />, label: 'Abrir launchpad', onClick: () => window.open('/launchpad', '_blank') },
            { key: 'logout', icon: <LogoutOutlined />, label: 'Cerrar sesión', onClick: logout },
          ] }}>
            <span style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Avatar style={{ background: '#0f766e' }}>{(session?.name ?? session?.email ?? '?').slice(0, 1).toUpperCase()}</Avatar>
              <Typography.Text>{session?.name ?? session?.email}</Typography.Text>
            </span>
          </Dropdown>
        </Layout.Header>
        <Layout.Content style={{ padding: 24 }}>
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
            <Route path="/api-docs" element={<ApiDocs />} />
            <Route path="/packages" element={<Packages />} />
            <Route path="/config" element={<Config />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="*" element={<Navigate to="/home" replace />} />
          </Routes>
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
