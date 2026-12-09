// Rename the single-file build so the download has a clear name.
import { renameSync } from 'node:fs';
renameSync('release/index.html', 'release/TheTradingGame.html');
console.log('release/TheTradingGame.html');
