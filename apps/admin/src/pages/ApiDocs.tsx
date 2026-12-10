import { ArrowLeftOutlined, SearchOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Empty, Input, Space, Spin, Tag, Typography } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import SwaggerUIBundle from 'swagger-ui-dist/swagger-ui-bundle.js';
import 'swagger-ui-dist/swagger-ui.css';
import { apiUrl, get, loadSession, resources, type Row } from '../api';
import { serviceTypes } from '../data';
import { useLoad } from '../hooks';
import { t as tr } from '../i18n';

/** Swagger UI de un servicio, con "Try it out" usando la sesión actual. */
function ServiceDoc({ service }: { service: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.innerHTML = '';
    SwaggerUIBundle({
      domNode: ref.current,
      url: apiUrl(`api_docs/${service}`),
      deepLinking: false,
      docExpansion: 'list',
      requestInterceptor: (req: { headers: Record<string, string> }) => {
        const t = loadSession()?.session_token;
        if (t) req.headers['X-DreamFactory-Session-Token'] = t;
        return req;
      },
    });
  }, [service]);
  return <Card className="doc-view" styles={{ body: { padding: 0 } }}><div ref={ref} /></Card>;
}

/**
 * Documentación OpenAPI (servicio api_docs). Primero una lista compacta de servicios, agrupada por tipo y con
 * buscador; al elegir uno se ven solo sus endpoints, con "Volver". El servicio elegido va en la URL (?service=),
 * así que el botón Atrás del navegador también vuelve a la lista.
 */
export default function ApiDocs() {
  const [params, setParams] = useSearchParams();
  const service = params.get('service') ?? '';
  const [q, setQ] = useState('');
  const data = useLoad(async () => {
    const [types, services] = await Promise.all([
      serviceTypes().catch(() => []),
      get('system/service', { fields: 'name,label,type,description,is_active' }).then(resources),
    ]);
    return { types, services: services.filter((s) => s.is_active) };
  });
  const groups = useMemo(() => {
    if (!data.data) return [];
    const byType = new Map(data.data.types.map((t) => [t.name, t]));
    const needle = q.trim().toLowerCase();
    const list = data.data.services.filter((s) => !needle || [s.name, s.label, s.type, byType.get(s.type)?.label]
      .some((v) => String(v ?? '').toLowerCase().includes(needle)));
    const out = new Map<string, Row[]>();
    for (const s of list) {
      const g = byType.get(s.type)?.group ?? 'Other';
      out.set(g, [...(out.get(g) ?? []), { ...s, type_label: byType.get(s.type)?.label ?? s.type }]);
    }
    return [...out.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([g, items]) => [g, items.sort((a, b) => String(a.name).localeCompare(String(b.name)))] as const);
  }, [data.data, q]);
  const current = data.data?.services.find((s) => s.name === service);
  const open = (name: string) => setParams({ service: name });
  const back = () => setParams({});

  if (service) {
    return (
      <div>
        <div className="page-head">
          <Space align="center" size={12}>
            <Button icon={<ArrowLeftOutlined />} onClick={back}>{tr("Volver")}</Button>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
              <Typography.Title level={3} style={{ margin: 0 }}>{current?.label || service}</Typography.Title>
              <Typography.Text type="secondary"><span className="mono">/api/v2/{service}</span>{current?.description ? ` · ${current.description}` : ''}</Typography.Text>
            </div>
          </Space>
        </div>
        <ServiceDoc service={service} />
      </div>
    );
  }

  const total = groups.reduce((n, [, items]) => n + items.length, 0);
  return (
    <div>
      <div className="page-head">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>{tr("API Docs")}</Typography.Title>
          <Typography.Text type="secondary">{tr("Elige un servicio para ver y probar sus endpoints; las pruebas usan tu sesión de administrador.")}</Typography.Text>
        </div>
        <Input allowClear autoFocus prefix={<SearchOutlined />} placeholder={tr("Buscar servicio")} style={{ width: 260 }}
          value={q} onChange={(e) => setQ(e.target.value)}
          onPressEnter={() => { const first = groups[0]?.[1][0]; if (total === 1 && first) open(String(first.name)); }} />
      </div>
      {data.error && <Alert type="error" showIcon title={data.error} />}
      {data.loading && <Spin />}
      {!data.loading && !total && <Empty description={tr("Sin servicios")} />}
      {groups.map(([group, items]) => (
        <section key={group} className="doc-group">
          <Typography.Text type="secondary" className="doc-group-title">{group} · {items.length}</Typography.Text>
          <div className="doc-grid">
            {items.map((s) => (
              <button key={s.name} type="button" className="doc-tile" onClick={() => open(String(s.name))} title={s.description || undefined}>
                <span className="doc-tile-name">{s.label || s.name}</span>
                <span className="doc-tile-meta"><span className="mono">{s.name}</span><Tag bordered={false}>{s.type_label}</Tag></span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
