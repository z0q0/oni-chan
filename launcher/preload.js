// Runs before the game's own code. It only looks after the save; the game cannot reach anything else.
const { ipcRenderer } = require('electron');
if (location.protocol === 'oni:') {
  const KEY = 'onichan.save.v1';
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const put = ipcRenderer.sendSync('save:boot', read());
  if (typeof put === 'string') { try { localStorage.setItem(KEY, put); } catch {} }
  let last = read();
  const mirror = sync => {
    const now = read();
    if (!now || now === last) return;
    last = now;
    if (sync) ipcRenderer.sendSync('save:mirror-sync', now); else ipcRenderer.send('save:mirror', now);
  };
  setInterval(() => mirror(false), 5000);
  addEventListener('pagehide', () => mirror(true));
}
