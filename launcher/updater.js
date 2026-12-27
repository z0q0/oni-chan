// Keeps the game page up to date. The previous page is always kept, so a bad update can be undone.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const SAVE_KEY = 'onichan.save.v1';
module.exports = ({ root, bundled, base, fetch, writeAtomic, log }) => {
  const dir = path.join(root, 'game'), F = n => path.join(dir, n);
  const cur = F('current.html'), prev = F('previous.html'), next = F('next.html'), st = F('state.json');
  let state = {}; try { state = JSON.parse(fs.readFileSync(st, 'utf8')) || {}; } catch {}
  const keep = () => writeAtomic(st, JSON.stringify(state));
  const page = () => fs.existsSync(cur) ? cur : bundled;
  function problem(buf) {
    const t = buf.toString('utf8');
    if (buf.length < 200000) return 'too small';
    if (!/^\uFEFF?\s*<!doctype html/i.test(t)) return 'not a web page';
    if (!/<\/html>\s*$/i.test(t)) return 'cut off';
    if (!t.includes(SAVE_KEY)) return 'does not use the same save key';
    return null;
  }
  // An edited page no longer matches the fingerprint kept here, so the real one is downloaded again.
  const seal = () => { state.sha = sha(fs.readFileSync(page())); };
  return {
    page,
    get waiting() { return fs.existsSync(next); },
    get unproven() { return !!state.unproven; },
    async check(signal) {
      if (!base) return 'off';
      const r = await fetch(`${base}/game/index.html`, { signal, cache: 'no-store', headers: state.etag && state.sha === sha(fs.readFileSync(page())) ? { 'If-None-Match': state.etag } : {} });
      if (r.status === 304) return 'same';
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer()), h = sha(buf), etag = r.headers.get('etag') || '';
      if ((state.bad || []).includes(h)) { state.etag = etag; if (!state.sha) seal(); keep(); return 'skipped'; }
      const bad = problem(buf);
      if (bad) { log('update refused: ' + bad); return 'refused'; }
      if (h === sha(fs.readFileSync(page()))) { fs.rmSync(next, { force: true }); state.etag = etag; state.sha = h; keep(); return 'same'; }
      writeAtomic(next, buf); state.etag = etag; keep();
      return 'ready';
    },
    apply() {
      if (!fs.existsSync(next)) return false;
      writeAtomic(prev, fs.readFileSync(page()));
      state.unproven = true; keep();
      fs.renameSync(next, cur);
      seal(); keep();
      log('update installed ' + sha(fs.readFileSync(cur)).slice(0, 10));
      return true;
    },
    approve() { if (state.unproven) { state.unproven = false; keep(); log('update approved'); } },
    undo(why) {
      log('update undone: ' + why);
      state.bad = [...(state.bad || []), sha(fs.readFileSync(cur))].slice(-20);
      if (fs.existsSync(prev)) writeAtomic(cur, fs.readFileSync(prev)); else fs.rmSync(cur, { force: true });
      state.unproven = false; seal(); keep();
    }
  };
};
