// Copy the single-file build to docs/ so GitHub Pages can serve it.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('docs', { recursive: true });
copyFileSync('release/TheTradingGame.html', 'docs/index.html');
writeFileSync('docs/.nojekyll', '');
console.log('docs/index.html');
