import { Card, Select, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import SwaggerUIBundle from 'swagger-ui-dist/swagger-ui-bundle.js';
import 'swagger-ui-dist/swagger-ui.css';
import { apiUrl, get, loadSession, resources } from '../api';
import { useLoad } from '../hooks';
import { t as tr } from '../i18n';

/** Documentación OpenAPI de cada servicio (servicio api_docs), con "Try it out" usando la sesión actual. */
export default function ApiDocs() {
  const services = useLoad(() => get('system/service', { fields: 'name,label,is_active' }).then(resources));
  const [service, setService] = useState<string>('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.innerHTML = '';
    SwaggerUIBundle({
      domNode: ref.current,
      url: apiUrl(service ? `api_docs/${service}` : 'api_docs'),
      deepLinking: false,
      docExpansion: 'none',
      requestInterceptor: (req: { headers: Record<string, string> }) => {
        const t = loadSession()?.session_token;
        if (t) req.headers['X-DreamFactory-Session-Token'] = t;
        return req;
      },
    });
  }, [service]);
  return (
    <div>
      <div className="page-head">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>{tr("API Docs")}</Typography.Title>
          <Typography.Text type="secondary">{tr("Documentación interactiva de la API; las pruebas usan tu sesión de administrador.")}</Typography.Text>
        </div>
        <Space>
          <Select showSearch style={{ width: 260 }} value={service} onChange={setService}
            options={[{ value: '', label: tr("Todos los servicios") }, ...(services.data ?? []).filter((s) => s.is_active).map((s) => ({ value: s.name as string, label: `${s.label || s.name} (${s.name})` }))]} />
        </Space>
      </div>
      <Card styles={{ body: { padding: 0 } }}><div ref={ref} /></Card>
    </div>
  );
}
