import { App as AntApp, ConfigProvider } from 'antd';
import esES from 'antd/locale/es_ES';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { lazy, Suspense } from 'react';

// El launchpad y la administración se cargan por separado: un usuario final no descarga la administración.
const Root = lazy(() => import('./Root'));
const Launchpad = lazy(() => import('./pages/Launchpad'));
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider locale={esES} theme={{ token: { colorPrimary: '#0f766e', borderRadius: 6, fontFamily: 'Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif' } }}>
      <AntApp>
        {/* /launchpad es la portada de usuarios finales; /admin, la administración. Mismo build. */}
        <Suspense fallback={null}>
          {window.location.pathname.startsWith('/launchpad') ? <Launchpad /> : (
            <BrowserRouter basename="/admin">
              <Root />
            </BrowserRouter>
          )}
        </Suspense>
      </AntApp>
    </ConfigProvider>
  </StrictMode>,
);
