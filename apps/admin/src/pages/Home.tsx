import { ApiOutlined, AppstoreOutlined, CloudServerOutlined, CodeOutlined, SafetyOutlined, TeamOutlined } from '@ant-design/icons';
import { Card, Col, Row as GridRow, Statistic, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { get } from '../api';
import { useLoad } from '../hooks';
import { t as tr } from '../i18n';

const count = (path: string) => get(path, { include_count: true, limit: 1, fields: 'id' }).then((d) => Number(d?.meta?.count ?? d?.resource?.length ?? 0)).catch(() => 0);

export default function Home() {
  const nav = useNavigate();
  const env = useLoad(() => get('system/environment'));
  const stats = useLoad(async () => {
    const [services, apps, users, roles, scripts] = await Promise.all([count('system/service'), count('system/app'), count('system/user'), count('system/role'), get('system/event_script', { fields: 'name' }).then((d) => d.resource?.length ?? 0)]);
    return { services, apps, users, roles, scripts };
  });
  const tiles = [
    { key: 'services', title: tr("Servicios"), icon: <CloudServerOutlined />, to: '/services' },
    { key: 'apps', title: tr("Apps"), icon: <AppstoreOutlined />, to: '/apps' },
    { key: 'users', title: tr("Usuarios"), icon: <TeamOutlined />, to: '/users' },
    { key: 'roles', title: tr("Roles"), icon: <SafetyOutlined />, to: '/roles' },
    { key: 'scripts', title: tr("Scripts"), icon: <CodeOutlined />, to: '/scripts' },
  ] as const;
  const p = env.data?.platform ?? {};
  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>{tr("Bienvenido a OpenFactory")}</Typography.Title>
      <Typography.Paragraph type="secondary">
        {tr("Versión")}{' '}{p.version ?? '…'}{' '}{tr("· base de sistema")}{' '}{p.db_driver ?? '…'}{' '}{tr("· caché")}{' '}{p.cache_driver ?? '…'}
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
      <Card style={{ marginTop: 16 }} title={<span><ApiOutlined />{' '}{tr("Para empezar")}</span>}>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
          <li>{tr("Crea un servicio de base de datos, archivos o remoto en")}{' '}<a onClick={() => nav('/services')}>{tr("Servicios")}</a>.</li>
          <li>{tr("Define qué puede hacer cada usuario en")}{' '}<a onClick={() => nav('/roles')}>{tr("Roles")}</a>.</li>
          <li>{tr("Crea una app en")}{' '}<a onClick={() => nav('/apps')}>{tr("Apps")}</a>{' '}{tr("para obtener su API key.")}</li>
          <li>{tr("Prueba los endpoints en")}{' '}<a onClick={() => nav('/api-docs')}>{tr("API Docs")}</a>.</li>
        </ol>
      </Card>
      <div style={{ marginTop: 32, textAlign: 'center' }}>
        <Typography.Text type="secondary" style={{ display: 'block' }}>{tr("Licencia: {0}", 'Apache License 2.0')}</Typography.Text>
        <Typography.Text type="secondary" style={{ display: 'block' }}>{tr("Creado por: {0}", 'Luis Ibarra Consiglieri @ Toobits')}</Typography.Text>
      </div>
    </div>
  );
}
