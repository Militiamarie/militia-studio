// Netlify Blobs adapter for the Militia Studio API core.
import { getStore } from '@netlify/blobs';
const S = name => getStore({ name, consistency: 'strong' });
export const netlifyDb = () => ({ users: S('ms-users'), posts: S('ms-posts'), media: S('ms-media'), stories: S('ms-stories'), dm: S('ms-dm'), proj: S('ms-projects'), meta: S('ms-meta') });
export const netlifyIp = (req, ctx) => (ctx && ctx.ip) || req.headers.get('x-nf-client-connection-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';
