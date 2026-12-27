const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

function syncInviteConfig(schedulePath) {
  if (!schedulePath) throw new Error('사용법: node sync-invite-config.cjs <초대 코드 JSON 경로>');

  let schedule;
  try {
    schedule = JSON.parse(fs.readFileSync(schedulePath, 'utf8'));
  } catch {
    throw new Error('관리용 JSON 파일을 읽을 수 없습니다. 경로와 JSON 형식을 확인해 주세요.');
  }
  const { currentCode, nextCode, changeAt } = schedule || {};
  const codeFormat = /^[A-Za-z0-9_-]{16,128}$/;
  if ([currentCode, nextCode].some(code => typeof code !== 'string' || !codeFormat.test(code))) {
    throw new Error('currentCode와 nextCode는 각각 16~128자의 영문자, 숫자, 하이픈, 밑줄로 입력해 주세요.');
  }
  if (currentCode === nextCode) throw new Error('현재 코드와 다음 코드는 서로 달라야 합니다.');
  const cutoff = Date.parse(changeAt);
  if (
    typeof changeAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/.test(changeAt) ||
    !Number.isFinite(cutoff) ||
    new Date(cutoff + 9 * 60 * 60 * 1000).toISOString().slice(0, 19) !== changeAt.slice(0, 19)
  ) {
    throw new Error('changeAt에는 실제 한국 날짜와 시각을 YYYY-MM-DDTHH:mm:ss+09:00 형식으로 입력해 주세요.');
  }

  const configPath = path.join(__dirname, 'portal-config.js');
  const config = fs.readFileSync(configPath, 'utf8');
  const block = /(invite: Object\.freeze\(\{\s*currentDigest: ')[a-f0-9]{64}(',\s*nextDigest: ')[a-f0-9]{64}(',\s*nextRotation: ')[^'\r\n]+('\s*\}\))/g;
  if ([...config.matchAll(block)].length !== 1) {
    throw new Error('portal-config.js에서 초대 코드 설정을 하나만 찾을 수 있어야 합니다.');
  }
  const hash = code => createHash('sha256').update(code).digest('hex');
  const updated = config.replace(block, (_, start, betweenHashes, beforeDate, end) =>
    start + hash(currentCode) + betweenHashes + hash(nextCode) + beforeDate + changeAt + end
  );
  if (updated !== config) fs.writeFileSync(configPath, updated, 'utf8');
  console.log('portal-config.js의 초대 코드 해시 및 교체 시각 확인 완료.');
}

try {
  syncInviteConfig(process.argv[2]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
