export const PORT = Number(process.env.E2E_PORT ?? 3900);
export const BASE = `http://127.0.0.1:${PORT}`;
export const ADMIN = { email: 'admin@e2e.test', password: 'Passw0rd!e2e' };
