'use strict';
/**
 * 本地应用设置：落盘到 `<dataDir>/settings.json`。
 *
 * 目前只存 `downloadDir` —— 默认下载/导出 TXT 的保存目录。
 * 不设置时回落到 `<dataDir>/export`，与旧行为保持一致。
 * 存数据目录而不是 localStorage，是为了让 CLI 和桌面 GUI 改的是同一个设置。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

/** 展开开头的 ~ 为当前用户主目录（Node 的 path.resolve 不会自动展开） */
function expandHome(input) {
  if (input === '~') return os.homedir();
  if (input.startsWith('~' + path.sep) || input.startsWith('~/')) {
    return path.join(os.homedir(), input.slice(2));
  }
  return input;
}

class SettingsStore {
  /** @param {string} dataDir 数据根目录 */
  constructor(dataDir) {
    this.dir = path.resolve(dataDir);
    this.file = path.join(this.dir, 'settings.json');
  }

  read() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch (_) {
      return {};
    }
  }

  _write(obj) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  defaultDownloadDir() {
    return path.join(this.dir, 'export');
  }

  /** @returns {{dir:string, defaultDir:string, custom:boolean, autoExport:boolean}} */
  downloadDirInfo() {
    const s = this.read();
    const custom = typeof s.downloadDir === 'string' && s.downloadDir.trim() ? path.resolve(s.downloadDir) : '';
    return {
      dir: custom || this.defaultDownloadDir(),
      defaultDir: this.defaultDownloadDir(),
      custom: !!custom,
      autoExport: s.autoExport !== false,
    };
  }

  /** 下载任务完成后是否自动导出整本 TXT 到下载目录（默认开启） */
  autoExportOnDownload() {
    return this.read().autoExport !== false;
  }

  setAutoExportOnDownload(enabled) {
    const s = this.read();
    s.autoExport = !!enabled;
    this._write(s);
    return this.downloadDirInfo();
  }

  /** 当前生效的默认下载目录（绝对路径） */
  downloadDir() {
    return this.downloadDirInfo().dir;
  }

  /**
   * 设置默认下载目录。传空串 / null / undefined / 'default' 表示恢复默认目录。
   * 自定义目录不存在时自动创建；若已存在但为文件或无写权限则抛错且不覆盖原设置。
   */
  setDownloadDir(input) {
    const raw = input == null ? '' : String(input).trim();
    if (!raw || raw.toLowerCase() === 'default') {
      const s = this.read();
      delete s.downloadDir;
      this._write(s);
      return this.downloadDirInfo();
    }
    if (raw.includes('\0')) throw new Error('下载目录包含非法字符');
    const resolved = path.resolve(expandHome(raw));
    let st = null;
    try {
      st = fs.statSync(resolved);
    } catch (_) {
      /* 目录尚不存在，下面创建 */
    }
    if (st && !st.isDirectory()) {
      throw new Error('下载目录路径已存在且不是文件夹：' + resolved);
    }
    fs.mkdirSync(resolved, { recursive: true });
    fs.accessSync(resolved, fs.constants.W_OK);

    const s = this.read();
    s.downloadDir = resolved;
    this._write(s);
    return this.downloadDirInfo();
  }
}

module.exports = { SettingsStore, expandHome };
