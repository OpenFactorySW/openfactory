import { App as AntApp, ConfigProvider } from 'antd';
import esES from 'antd/locale/es_ES';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import Root from './Root';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider locale={esES} theme={{ token: { colorPrimary: '#0f766e', borderRadius: 6, fontFamily: 'Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif' } }}>
      <AntApp>
        <BrowserRouter basename="/admin">
          <Root />
        </BrowserRouter>
      </AntApp>
    </ConfigProvider>
  </StrictMode>,
);
