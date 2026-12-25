'use strict';
/**
 * 默认下载目录（导出 TXT 保存目录）设置单元测试：纯离线。
 *
 * 覆盖：
 *   1) 默认回落 <dataDir>/export，custom=false
 *   2) 自定义目录后持久化到 settings.json，新 App 实例仍生效
 *   3) exportBook / exportShelf 未传 outDir 时落到自定义目录
 *   4) 显式传 outDir 时优先于默认下载目录
 *   5) 恢复默认（null / 'default'）回到 <dataDir>/export
 *   6) 目标路径是普通文件时抛错且不破坏原设置
 *   7) 相对路径归一化为绝对路径、~ 展开为用户主目录（只校验路径归一化，不写到主目录）
 *   8) info().downloadDir 同步反映设置
 *
 * 跑法：node test/unit-download-dir.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const { App } = require('../src/app');
const { expandHome } = require('../src/store/settings');

let pass = 0;
let fail = 0;

function eq(name, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  const okFlag = g === w;
  if (okFlag) pass++;
  else fail++;
  console.log(`  ${okFlag ? '✓' : '✗'} ${name}${okFlag ? '' : `\n      got  = ${g}\n      want = ${w}`}`);
}

function ok(name, cond, detail) {
  if (cond) pass++;
  else fail++;
  console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '  ' + (detail || '')}`);
}

function throws(name, fn, match) {
  let msg = null;
  try {
    fn();
  } catch (e) {
    msg = e && e.message ? e.message : String(e);
  }
  ok(name, msg !== null && (!match || msg.includes(match)), msg || '未抛错');
}

function tmpDir(tag) {
  const d = path.join(os.tmpdir(), `shuyuan-ddl-${tag}-${process.pid}-${Date.now()}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

async function main() {
  const dataDir = tmpDir('data');
  const customDir = tmpDir('custom');
  const adhocDir = tmpDir('adhoc');

  const app = new App({ dataDir });

  /* ---------- 1. 默认行为 ---------- */
  const init = app.getDownloadDir();
  eq('初始默认目录为 <dataDir>/export', init.dir, path.join(dataDir, 'export'));
  eq('初始 custom=false', init.custom, false);
  eq('initial defaultDir', init.defaultDir, path.join(dataDir, 'export'));

  // 准备一本书离线数据
  const { id } = app.library.add({ sourceKey: 'src1', bookUrl: 'https://example.com/b/1', name: '目录测试书', author: '作者甲' });
  app.library.saveToc(id, [{ name: '第一章', url: 'https://example.com/b/1/1.html' }]);
  app.library.saveChapter(id, 0, '这是第一章的正文内容，用于校验导出落盘位置。');

  const defExp = app.exportBook(id, { layout: 'single', encoding: 'utf-8' });
  ok('未改设置时导出到默认目录', defExp.files.every((f) => path.dirname(f.path) === init.defaultDir));

  /* ---------- 2. 设置自定义目录并持久化 ---------- */
  const customTarget = path.join(customDir, 'books-out');
  const set1 = app.setDownloadDir(customTarget);
  eq('setDownloadDir 返回新目录', set1.dir, customTarget);
  eq('设置后 custom=true', set1.custom, true);
  ok('目标目录自动创建', fs.existsSync(customTarget) && fs.statSync(customTarget).isDirectory());
  ok('settings.json 已落盘', fs.existsSync(path.join(dataDir, 'settings.json')));

  const appRestart = new App({ dataDir });
  eq('新 App 实例读到持久化目录', appRestart.getDownloadDir().dir, customTarget);
  eq('info().downloadDir 同步', appRestart.info().downloadDir, customTarget);

  /* ---------- 3. 导出默认走自定义目录 ---------- */
  const exp1 = appRestart.exportBook(id, { layout: 'single', encoding: 'utf-8' });
  ok('exportBook 默认落到自定义目录', exp1.files.length > 0 && exp1.files.every((f) => path.dirname(f.path) === customTarget));
  const shelf1 = await appRestart.exportShelf({ layout: 'single', encoding: 'utf-8' });
  ok(
    'exportShelf 默认落到自定义目录（批量按书名建子目录）',
    Array.isArray(shelf1) && shelf1.every((r) => r.ok && r.result.files.every((f) => path.dirname(f.path) === path.join(customTarget, '目录测试书'))),
    JSON.stringify(shelf1)
  );

  /* ---------- 4. 显式 outDir 优先 ---------- */
  const exp2 = appRestart.exportBook(id, { outDir: adhocDir, layout: 'single', encoding: 'utf-8' });
  ok('显式 outDir 优先于默认下载目录', exp2.files.every((f) => path.dirname(f.path) === adhocDir));

  /* ---------- 5. 恢复默认 ---------- */
  const back = appRestart.setDownloadDir('default');
  eq("setDownloadDir('default') 恢复默认", back.dir, path.join(dataDir, 'export'));
  eq('恢复后 custom=false', back.custom, false);
  appRestart.setDownloadDir(adhocDir);
  eq('setDownloadDir(null) 也恢复默认', appRestart.setDownloadDir(null).dir, path.join(dataDir, 'export'));

  /* ---------- 6. 目标为普通文件时报错且不覆盖原设置 ---------- */
  const filePath = path.join(customDir, 'not-a-dir.txt');
  fs.writeFileSync(filePath, 'x', 'utf8');
  appRestart.setDownloadDir(customTarget);
  throws('文件路径被拒绝', () => appRestart.setDownloadDir(filePath), '不是文件夹');
  eq('报错后原设置保留', new App({ dataDir }).getDownloadDir().dir, customTarget);
  throws('空字符路径被拒绝', () => appRestart.setDownloadDir('bad\0path'), '非法字符');

  /* ---------- 7. 路径归一化 ---------- */
  eq('~ 展开', expandHome('~/Books'), path.join(os.homedir(), 'Books'));
  const rel = path.relative(process.cwd(), customDir);
  eq('相对路径 resolve 为绝对路径', new App({ dataDir: tmpDir('rel') }).setDownloadDir(rel).dir, path.resolve(rel));

  /* ---------- 8. 下载完成自动导出到下载目录 ---------- */
  {
    const aeData = tmpDir('ae-data');
    const aeTarget = tmpDir('ae-target');
    const appAe = new App({ dataDir: aeData });
    appAe.setDownloadDir(aeTarget);
    eq('自动导出默认开启', appAe.getDownloadDir().autoExport, true);
    appAe.setAutoExport(false);
    eq('关闭自动导出已持久化', new App({ dataDir: aeData }).getDownloadDir().autoExport, false);
    appAe.setAutoExport(true);

    const { id } = appAe.library.add({ sourceKey: 's', bookUrl: 'https://example.com/ae', name: '自动导出书', author: '测试' });

    // 透传检查（stub enqueue 与书源查找，避免真实下载）
    const origEnqueue = appAe.downloads.enqueue.bind(appAe.downloads);
    const origGetSrc = appAe.sources.get.bind(appAe.sources);
    appAe.sources.get = () => ({ bookSourceUrl: 'https://example.com', bookSourceName: 's' });
    let captured = null;
    appAe.downloads.enqueue = (o) => ((captured = o), { id: 'stub' });
    appAe.enqueueDownload(id, {});
    eq('未指定 autoExport 时取全局默认', captured.autoExport, true);
    appAe.enqueueDownload(id, { autoExport: false });
    eq('显式 autoExport=false 优先', captured.autoExport, false);
    appAe.downloads.enqueue = origEnqueue;
    appAe.sources.get = origGetSrc;
    appAe.library.saveToc(id, [{ name: '第一章', url: 'u1' }, { name: '第二章', url: 'u2' }]);
    appAe.library.saveChapter(id, 0, '自动导出正文甲');
    appAe.library.saveChapter(id, 1, '自动导出正文乙');

    let exportedEvents = 0;
    const origSetInfo = appAe.downloads.setExportInfo.bind(appAe.downloads);
    appAe.downloads.setExportInfo = (jobId, info) => {
      exportedEvents += 1;
      return origSetInfo(jobId, info);
    };
    appAe.downloads.jobs.push({ id: 'job-auto-1', bookId: id, bookName: '自动导出书', status: 'done', finishedAt: 111, autoExport: true, exportInfo: null });
    // 与 DownloadQueue._emit 一致的真实信封格式（防裸快照与信封结构不一致漏检）
    const wrap = (jobSnap) => ({ type: 'job', job: jobSnap, summary: appAe.downloads.summary() });
    const ev = wrap({ id: 'job-auto-1', bookId: id, status: 'done', finishedAt: 111, autoExport: true, exportInfo: null });
    appAe._onQueueChange(ev);
    await new Promise((r) => setTimeout(r, 200));
    eq('任务完成后触发一次导出回写', exportedEvents, 1);
    const exportedTxt = fs.readdirSync(aeTarget).filter((f) => f.endsWith('.txt'));
    ok('下载目录生成了整本 TXT', exportedTxt.length === 1 && exportedTxt[0].includes('自动导出书'));
    if (exportedTxt.length) {
      const content = fs.readFileSync(path.join(aeTarget, exportedTxt[0]), 'utf8');
      ok('导出 TXT 含已下载章节正文', content.includes('自动导出正文甲') && content.includes('自动导出正文乙'));
    }

    // 同一任务重复回调不应再次导出
    appAe._onQueueChange(ev);
    await new Promise((r) => setTimeout(r, 100));
    eq('同一任务不会重复导出', exportedEvents, 1);

    // autoExport=false 的任务完成后不自动导出
    appAe._onQueueChange(wrap({ id: 'job-auto-2', bookId: id, status: 'done', finishedAt: 222, autoExport: false, exportInfo: null }));
    await new Promise((r) => setTimeout(r, 100));
    eq('autoExport=false 不自动导出', exportedEvents, 1);
    eq('测试任务 exportInfo 已挂到快照', (appAe.downloads.list().find((j) => j.id === 'job-auto-1') || {}).exportInfo.dir, aeTarget);

    for (const d of [aeData, aeTarget]) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch (_) {}
    }
  }

  /* ---------- 收尾 ---------- */
  for (const d of [dataDir, customDir, adhocDir]) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch (_) {
      /* 临时目录清理失败不影响结论 */
    }
  }
  console.log(`\n通过 ${pass} · 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
