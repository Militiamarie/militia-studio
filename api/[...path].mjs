// MILITIA STUDIO — Vercel Function entry (routes /api/*). All logic lives in server/core.mjs.
import { createHandler } from '../server/core.mjs';
import { vercelDb, vercelIp } from '../server/vercel-store.mjs';
const handler = createHandler({ db: vercelDb, backend: 'vercel-functions+blob', clientIp: vercelIp });
export default { fetch: req => handler(req) };
