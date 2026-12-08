const { execFileSync } = require('node:child_process');

execFileSync('node', ['c:\halterx-test\core\cli.mjs', 'gate', '--fast'], { stdio: 'inherit' });
