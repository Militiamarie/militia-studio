// Copies the static app into dist/ for Netlify (GitHub Pages keeps serving the repo root as-is).
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
rmSync('dist', { recursive: true, force: true }); mkdirSync('dist');
for (const f of ['index.html', 'styles.css', 'app.js', 'social.js', 'studio.js', 'mm-engine.js', 'vault-dsp.js', 'vault.js', 'sw.js', 'manifest.webmanifest', 'icons', '.nojekyll']) if (existsSync(f)) cpSync(f, 'dist/' + f, { recursive: true });
console.log('dist ready');
