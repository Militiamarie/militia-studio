// MILITIA STUDIO — Netlify Function entry (routes /api/*). All logic lives in server/core.mjs.
import { createHandler } from '../../server/core.mjs';
import { netlifyDb, netlifyIp } from '../../server/netlify-store.mjs';
export const config = { path: ['/api/*'] };
export default createHandler({ db: netlifyDb, backend: 'netlify-functions+blobs', clientIp: netlifyIp });
