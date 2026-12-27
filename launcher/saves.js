// The player's progress: a mirror outside the browser storage, plus dated backups.
const fs = require('fs'), path = require('path');
const KEEP = 20;
const parse = raw => { try { const s = JSON.parse(raw); return s && typeof s === 'object' && s.units && typeof s.units === 'object' ? s : null; } catch { return null; } };
function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp', fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
module.exports = root => {
  const dir = path.join(root, 'saves'), cur = path.join(dir, 'current.json'), bdir = path.join(dir, 'backups');
  const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  return {
    dir: bdir, parse, writeAtomic,
    current() { const r = read(cur); return parse(r) ? r : null; },
    mirror(raw) { if (parse(raw)) writeAtomic(cur, raw); },
    backup(raw, tag) {
      if (!parse(raw)) return;
      const stamp = new Date().toISOString().slice(0, tag === 'daily' ? 10 : 19).replace(/:/g, '-');
      const f = path.join(bdir, `${stamp}_${tag}.json`);
      if (tag === 'daily' && fs.existsSync(f)) return;
      writeAtomic(f, raw);
      for (const kind of ['daily', 'before-update']) {
        const all = fs.readdirSync(bdir).filter(n => n.endsWith(`_${kind}.json`)).sort();
        for (const n of all.slice(0, -KEEP)) fs.rmSync(path.join(bdir, n), { force: true });
      }
    },
    // Did the game lose progress while merely opening? Nothing is spent on opening, so any drop is damage.
    lost(before, after) {
      const a = parse(before), b = after;
      if (!a) return false;
      if (!b) return true;
      if ((a.best || 0) > (b.best || 0)) return true;
      if ((a.coins || 0) > 0 && !(b.coins > 0)) return true;
      const n = Object.keys(a.units).length;
      return n > 6 && b.units < n / 2;
    }
  };
};
