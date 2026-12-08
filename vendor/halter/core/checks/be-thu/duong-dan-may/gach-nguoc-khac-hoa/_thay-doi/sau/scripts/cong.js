const { execFileSync } = require('node:child_process');

execFileSync('node', ['c:\halter-thu\core\gate.mjs', '--nhanh'], { stdio: 'inherit' });
