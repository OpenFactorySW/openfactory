import { createContext, useContext } from 'react';
import type { Session } from './api';

export const SessionContext = createContext<{ session: Session | null; setSession: (s: Session | null) => void }>({ session: null, setSession: () => undefined });
export const useSession = () => useContext(SessionContext);
