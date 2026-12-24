import { createContext, useContext } from 'react';
import type { Session } from './api';

/** Motivo por el que se volvió al login: sesión vencida o cerrada en otra pestaña. */
export type SessionNotice = 'expired' | 'other-tab' | null;

export const SessionContext = createContext<{ session: Session | null; setSession: (s: Session | null) => void; notice: SessionNotice }>({ session: null, setSession: () => undefined, notice: null });
export const useSession = () => useContext(SessionContext);
