// A JSON file kept in memory and written back atomically (write to a temp file, then rename).
import fs from 'node:fs';
import path from 'node:path';

export class JsonFile {
  constructor(file, defaults = {}) {
    this.file = file;
    this.timer = null;
    try {
      this.data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`Could not read ${file}: ${err.message}. Starting fresh.`);
      this.data = structuredClone(defaults);
    }
  }

  /** Save soon; many quick changes become one write. */
  save(delay = 500) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.saveNow(), delay);
  }

  saveNow() {
    clearTimeout(this.timer);
    this.timer = null;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }
}
