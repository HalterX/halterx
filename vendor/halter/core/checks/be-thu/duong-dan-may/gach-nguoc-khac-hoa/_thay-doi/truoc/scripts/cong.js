const { execFileSync } = require('node:child_process');

execFileSync('node', ['.harness/chay.mjs', 'gate', '--nhanh'], { stdio: 'inherit' });
