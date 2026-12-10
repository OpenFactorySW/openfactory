import { lazy, Suspense, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { loadSession, saveSession, setUnauthorizedHandler, type Session } from './api';
import Shell from './Shell';
import Login from './pages/Login';
import { SessionContext } from './session';

// Visor de archivos y logs en ventana aparte, sin el menú de la administración.
const Viewer = lazy(() => import('./pages/Viewer'));

export default function Root() {
  const [session, setSessionState] = useState<Session | null>(loadSession());
  const setSession = (s: Session | null) => { saveSession(s); setSessionState(s); };
  useEffect(() => { setUnauthorizedHandler(() => setSession(null)); }, []);
  const { pathname } = useLocation();
  return (
    <SessionContext.Provider value={{ session, setSession }}>
      {!session ? <Login /> : pathname.startsWith('/view/') ? <Suspense fallback={null}><Viewer /></Suspense> : <Shell />}
    </SessionContext.Provider>
  );
}
