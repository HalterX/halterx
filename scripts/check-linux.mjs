#!/usr/bin/env node
// Runs every HalterX check inside the Linux image of ci/Dockerfile, on the current working tree (uncommitted changes
// included). Team machines are Windows, CI is Linux (spec 6.9, Q17): package 1a must be green on both.
//
// Usage: node scripts/check-linux.mjs        (needs Docker)
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const IMAGE = 'halterx-ci:local';
const run = (args) => spawnSync('docker', args, { stdio: 'inherit' }).status;

if (run(['build', '-q', '--target', 'base', '-t', IMAGE, '-f', join(ROOT, 'ci', 'Dockerfile'), join(ROOT, 'ci')]) !== 0) process.exit(2);
const status = run(['run', '--rm', '-v', `${ROOT.split('\\').join('/')}:/src:ro`, IMAGE, 'sh', '/src/ci/linux-check.sh']);
process.exit(status ?? 2);
