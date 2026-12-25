'use strict';
/**
 * 打包当前版本并归档一份到版本目录（默认 D:\书源版本\）。
 *
 * 用法：
 *   node tools/archive-version.js                      # 打包并复制到 D:\书源版本\
 *   node tools/archive-version.js --dest "D:\其它目录"  # 指定归档目录
 *   node tools/archive-version.js --skip-build         # 不重新打包，直接归档 dist/ 里已有的 zip
 *
 * 归档规则：
 *   - 标准文件名：书源阅读器-<version>-win64.zip
 *   - 目标已存在但内容不同：追加 -YYYYMMDD-HHmm 时间后缀，保留旧包不覆盖
 *   - 目标已存在且内容完全一致：跳过复制（直接复用）
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DEFAULT_DEST = process.env.SHUYUAN_ARCHIVE_DIR || 'D:\\书源版本';

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  if (i !== -1 && process.argv[i + 1]) return process.argv[i + 1];
  const hit = process.argv.find((a) => a.startsWith(flag + '='));
  return hit ? hit.slice(flag.length + 1) : null;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function main() {
  const dest = path.resolve(argValue('--dest') || DEFAULT_DEST);
  fs.mkdirSync(dest, { recursive: true });

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const stageDir = path.join(ROOT, 'dist', `书源阅读器-${pkg.version}`);

  if (!process.argv.includes('--skip-build')) {
    // 旧暂存目录含上千文件，直接 rmSync 会触发安全工具的批量删除确认。
    // 这里只改名移动到 dist/_previous/ 让位（不删除），并给 build-dist 传 --keep 免收尾清理。
    if (fs.existsSync(stageDir)) {
      const prevRoot = path.join(ROOT, 'dist', '_previous');
      fs.mkdirSync(prevRoot, { recursive: true });
      let movedTo = path.join(prevRoot, `书源阅读器-${pkg.version}-${stamp()}`);
      let n = 1;
      while (fs.existsSync(movedTo)) movedTo = `${movedTo}-${++n}`;
      fs.renameSync(stageDir, movedTo);
      console.log('[archive] 旧构建暂存目录已移至：' + movedTo);
    }
    console.log('[archive] 开始构建绿色版分发包…');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'build-dist.js'), '--keep'], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (r.status !== 0) {
      throw new Error('build-dist.js 失败，退出码 ' + r.status);
    }
  }

  const baseName = `书源阅读器-${pkg.version}-win64`;
  const builtZip = path.join(ROOT, 'dist', baseName + '.zip');
  if (!fs.existsSync(builtZip)) {
    throw new Error('找不到构建产物：' + builtZip);
  }

  let target = path.join(dest, baseName + '.zip');
  if (fs.existsSync(target)) {
    if (sha256(target) === sha256(builtZip)) {
      console.log('[archive] 同名归档包内容一致，已是最新：' + target);
      return { version: pkg.version, file: target, copied: false };
    }
    target = path.join(dest, `${baseName}-${stamp()}.zip`);
  }
  fs.copyFileSync(builtZip, target);
  const mb = (fs.statSync(target).size / 1024 / 1024).toFixed(1);
  console.log(`[archive] v${pkg.version} 已归档：${target}（${mb} MB）`);
  return { version: pkg.version, file: target, copied: true };
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    console.error('[archive] 失败：' + (e && e.message ? e.message : e));
    process.exit(1);
  }
}

module.exports = { main };
