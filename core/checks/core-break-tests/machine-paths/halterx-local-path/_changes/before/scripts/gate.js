const { execFileSync } = require('node:child_process');

execFileSync('node', ['.harness/run.mjs', 'gate', '--fast'], { stdio: 'inherit' });
