import { ApiOutlined, AppstoreOutlined, CloudServerOutlined, CodeOutlined, SafetyOutlined, TeamOutlined } from '@ant-design/icons';
import { Card, Col, Row as GridRow, Statistic, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { get } from '../api';
import { useLoad } from '../hooks';

const count = (path: string) => get(path, { include_count: true, limit: 1, fields: 'id' }).then((d) => Number(d?.meta?.count ?? d?.resource?.length ?? 0)).catch(() => 0);

export default function Home() {
  const nav = useNavigate();
  const env = useLoad(() => get('system/environment'));
  const stats = useLoad(async () => {
    const [services, apps, users, roles, scripts] = await Promise.all([count('system/service'), count('system/app'), count('system/user'), count('system/role'), get('system/event_script', { fields: 'name' }).then((d) => d.resource?.length ?? 0)]);
    return { services, apps, users, roles, scripts };
  });
  const tiles = [
    { key: 'services', title: 'Servicios', icon: <CloudServerOutlined />, to: '/services' },
    { key: 'apps', title: 'Apps', icon: <AppstoreOutlined />, to: '/apps' },
    { key: 'users', title: 'Usuarios', icon: <TeamOutlined />, to: '/users' },
    { key: 'roles', title: 'Roles', icon: <SafetyOutlined />, to: '/roles' },
    { key: 'scripts', title: 'Scripts', icon: <CodeOutlined />, to: '/scripts' },
  ] as const;
  const p = env.data?.platform ?? {};
  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>Bienvenido a OpenFactory</Typography.Title>
      <Typography.Paragraph type="secondary">
        Versión {p.version ?? '…'} · base de sistema {p.db_driver ?? '…'} · caché {p.cache_driver ?? '…'}
      </Typography.Paragraph>
      <GridRow gutter={[16, 16]}>
        {tiles.map((t) => (
          <Col key={t.key} xs={12} md={8} xl={4}>
            <Card hoverable onClick={() => nav(t.to)} loading={stats.loading}>
              <Statistic title={t.title} value={stats.data?.[t.key] ?? 0} prefix={t.icon} />
            </Card>
          </Col>
        ))}
      </GridRow>
      <Card style={{ marginTop: 16 }} title={<span><ApiOutlined /> Para empezar</span>}>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
          <li>Crea un servicio de base de datos, archivos o remoto en <a onClick={() => nav('/services')}>Servicios</a>.</li>
          <li>Define qué puede hacer cada usuario en <a onClick={() => nav('/roles')}>Roles</a>.</li>
          <li>Crea una app en <a onClick={() => nav('/apps')}>Apps</a> para obtener su API key.</li>
          <li>Prueba los endpoints en <a onClick={() => nav('/api-docs')}>API Docs</a>.</li>
        </ol>
      </Card>
    </div>
  );
}
