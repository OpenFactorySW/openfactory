import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { loadSession, refreshSession, saveSession, setUnauthorizedHandler, SESSION_STORAGE_KEY, tokenTimes, type Session } from './api';
import Shell from './Shell';
import Login from './pages/Login';
import { SessionContext, type SessionNotice } from './session';

// Visor de archivos y logs en ventana aparte, sin el menú de la administración.
const Viewer = lazy(() => import('./pages/Viewer'));

/** Eventos que cuentan como actividad del usuario para renovar el token. */
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
/** Como mucho una comprobación de renovación por minuto. */
const ACTIVITY_THROTTLE_MS = 60_000;

export default function Root() {
  const [session, setSessionState] = useState<Session | null>(loadSession());
  const [notice, setNotice] = useState<SessionNotice>(null);
  const setSession = useCallback((s: Session | null) => {
    saveSession(s);
    setSessionState(s);
    if (s) setNotice(null);
  }, []);
  const expire = useCallback(() => {
    saveSession(null);
    setSessionState((prev) => { if (prev) setNotice('expired'); return null; });
  }, []);

  // Sesión perdida (401, token revocado o sin token): volver al login con aviso.
  useEffect(() => { setUnauthorizedHandler(expire); }, [expire]);

  // Sincronizar pestañas: cierre de sesión, login o token renovado en otra pestaña.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SESSION_STORAGE_KEY && e.key !== null) return;
      const next = loadSession();
      setSessionState((prev) => {
        if (!next && prev) setNotice('other-tab');
        if (next) setNotice(null);
        return next;
      });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Renovación automática con actividad y vencimiento proactivo.
  const token = session?.session_token;
  const lastCheck = useRef(0);
  useEffect(() => {
    if (!token) return;
    const times = tokenTimes(token);
    if (!times) return;
    const nowSec = () => Date.now() / 1000;

    // Con actividad, renovar pasada la mitad de la vida del token (antes de que venza).
    const onActivity = () => {
      if (Date.now() - lastCheck.current < ACTIVITY_THROTTLE_MS) return;
      lastCheck.current = Date.now();
      const current = loadSession();
      const t = tokenTimes(current?.session_token);
      if (!current || !t) return;
      // Otra pestaña ya lo renovó: tomar ese token.
      if (current.session_token !== token) { setSessionState(current); return; }
      const half = t.iat + (t.exp - t.iat) / 2;
      if (nowSec() >= half && nowSec() < t.exp) {
        void refreshSession().then((s) => { if (s) setSessionState(s); });
      }
    };
    // Al vencer sin renovar (inactividad), ir al login sin esperar a otra petición.
    const checkExpired = () => {
      const current = loadSession();
      if (current && current.session_token !== token) { setSessionState(current); return; }
      if (nowSec() >= times.exp) expire();
    };
    const ms = Math.max(0, times.exp * 1000 - Date.now()) + 1000;
    // setTimeout no admite más de ~24,8 días; con tokens "forever" no programar.
    const timer = ms < 2 ** 31 - 1 ? window.setTimeout(checkExpired, ms) : undefined;
    // Tras suspender el equipo los timers se atrasan: revisar al volver a la pestaña.
    const onVisible = () => { if (document.visibilityState === 'visible') checkExpired(); };
    for (const ev of ACTIVITY_EVENTS) window.addEventListener(ev, onActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timer) window.clearTimeout(timer);
      for (const ev of ACTIVITY_EVENTS) window.removeEventListener(ev, onActivity);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, expire]);

  const { pathname } = useLocation();
  return (
    <SessionContext.Provider value={{ session, setSession, notice }}>
      {!session ? <Login /> : pathname.startsWith('/view/') ? <Suspense fallback={null}><Viewer /></Suspense> : <Shell />}
    </SessionContext.Provider>
  );
}
