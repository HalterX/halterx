// QA script of a project: finds Halter at run time (HALTER_HOME, otherwise .harness/halter.local), as D14 asks.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const halter = (process.env.HALTER_HOME || readFileSync('.harness/halter.local', 'utf8')).trim();
const { chupManHinh } = await import(pathToFileURL(join(halter, 'core/evidence/chup-anh.mjs')).href);

await chupManHinh({ ten: 'trang-chu' });
