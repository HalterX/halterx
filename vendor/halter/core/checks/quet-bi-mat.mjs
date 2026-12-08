// K1 · quet-bi-mat: no passwords, keys or tokens may leak into the repo's files.
// Two ways to catch them:
//   1. Real values: read the values in .secrets.env (never printed) and search for them in every file.
//   2. Common key patterns: AWS, private key, GitHub, Anthropic, OpenAI, Google, Slack.
// Idea borrowed from quet-bi-mat.mjs (project DuAnB). Spec: C2, P1.
import { t } from '../lib/i18n.mjs';

// [catalog key naming the kind of key, pattern]
const MAU_KHOA = [
  ['k1.kind.awsKey', /AKIA[0-9A-Z]{16}/],
  ['k1.kind.privateKey', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['k1.kind.githubToken', /\bgh[pousr]_[A-Za-z0-9]{36,}/],
  ['k1.kind.anthropicKey', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['k1.kind.openaiKey', /\bsk-(?:proj-)?[A-Za-z0-9]{32,}/],
  ['k1.kind.googleApiKey', /\bAIza[0-9A-Za-z_-]{35}/],
  ['k1.kind.slackToken', /\bxox[baprs]-[0-9A-Za-z-]{10,}/],
];
const DO_DAI_TOI_THIEU = 8;
const KICH_THUOC_TOI_DA = 2 * 1024 * 1024;

function docGiaTriBiMat(noiDung) {
  if (!noiDung) return [];
  const ketQua = [];
  for (const dong of noiDung.split('\n')) {
    const m = dong.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const giaTri = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (giaTri.length >= DO_DAI_TOI_THIEU) ketQua.push({ ten: m[1], giaTri });
  }
  return ketQua;
}

export default {
  ma: 'K1',
  ten: 'quet-bi-mat',
  mo_ta: "No secret values or common key patterns in the repo's files",
  che_do: ['nhanh', 'day-du'],
  async kiem(ctx) {
    const biMat = docGiaTriBiMat(ctx.docTep('.secrets.env'));
    const cachSua = t('checks', 'k1.fix');
    const loi = [];
    for (const rel of ctx.tepDuocTheoDoi('K1')) {
      if (rel.split('/').pop() === '.secrets.env') continue;
      const noiDung = ctx.docTep(rel);
      if (noiDung == null || noiDung.length > KICH_THUOC_TOI_DA || noiDung.includes('\u0000')) continue;
      const cacDong = noiDung.split('\n');
      for (let i = 0; i < cacDong.length; i++) {
        const dong = cacDong[i];
        for (const { ten, giaTri } of biMat) {
          if (dong.includes(giaTri)) {
            loi.push({
              tep: `${rel}:${i + 1}`,
              ly_do: t('checks', 'k1.secretValue', { name: ten }),
              cach_sua: cachSua,
            });
          }
        }
        for (const [loai, re] of MAU_KHOA) {
          if (re.test(dong)) {
            loi.push({ tep: `${rel}:${i + 1}`, ly_do: t('checks', 'k1.keyPattern', { kind: t('checks', loai) }), cach_sua: cachSua });
          }
        }
      }
    }
    return loi;
  },
};
