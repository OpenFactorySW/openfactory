import { useEffect, useState } from 'react';
import { loadSession, saveSession, setUnauthorizedHandler, type Session } from './api';
import Shell from './Shell';
import Login from './pages/Login';
import { SessionContext } from './session';

export default function Root() {
  const [session, setSessionState] = useState<Session | null>(loadSession());
  const setSession = (s: Session | null) => { saveSession(s); setSessionState(s); };
  useEffect(() => { setUnauthorizedHandler(() => setSession(null)); }, []);
  return (
    <SessionContext.Provider value={{ session, setSession }}>
      {session ? <Shell /> : <Login />}
    </SessionContext.Provider>
  );
}
