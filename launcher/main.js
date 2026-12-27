const { app, BrowserWindow, Menu, protocol, net, ipcMain, shell, dialog, session } = require('electron');
const fs = require('fs'), path = require('path');
const { pathToFileURL } = require('url');

// Outside programs (trainers) get in by starting the game with a debugging port open. The real game never uses these.
const DOORS = ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'remote-allow-origins', 'inspect', 'inspect-brk', 'inspect-port', 'js-flags'];
if (app.isPackaged && DOORS.some(d => app.commandLine.hasSwitch(d))) app.exit(0);

// The save lives under this folder and this address. Never change either one: players would start from zero.
app.setPath('userData', process.env.ONI_TEST_DATA && !app.isPackaged ? process.env.ONI_TEST_DATA : path.join(app.getPath('appData'), 'OniChanGame'));
const PAGE = 'oni://game/';
protocol.registerSchemesAsPrivileged([{ scheme: 'oni', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
app.setAppUserModelId('com.onichan.game');

const root = app.getPath('userData'), here = path.join(__dirname, '..');
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const log = m => { try { const f = path.join(root, 'launcher.log'); if (fs.existsSync(f) && fs.statSync(f).size > 200000) fs.rmSync(f); fs.appendFileSync(f, `${new Date().toISOString()} ${m}\n`); } catch {} };
const info = json(path.join(__dirname, 'build-info.json')) || {};
const base = !app.isPackaged && process.env.ONI_TEST_BASE ? process.env.ONI_TEST_BASE : info.repo ? `https://raw.githubusercontent.com/${info.repo}/${info.branch}` : '';
const download = info.repo ? `https://github.com/${info.repo}/releases/latest` : '';
const saves = require('./saves')(root);
const updater = require('./updater')({ root, bundled: path.join(here, 'game/index.html'), base, fetch: (u, o) => net.fetch(u, o), writeAtomic: saves.writeAtomic, log });
const presence = require('./presence')({ log });

const cfgFile = path.join(root, 'config.json');
const bundledCfg = json(path.join(here, 'config.json')) || {};
let cfg = { ...bundledCfg, ...(json(cfgFile) || {}) };
if (!cfg.discordAppId) cfg.discordAppId = bundledCfg.discordAppId;
cfg.text = { ...bundledCfg.text, ...cfg.text };

let win = null, bootSave = null, restore = null, trusted = false, pageError = '';
const wait = ms => new Promise(r => setTimeout(r, ms));

ipcMain.on('save:boot', (e, raw) => {
  let out = null;
  if (restore) { out = restore; restore = null; }
  else if (!saves.parse(raw)) out = saves.current();   // browser storage got cleaned or damaged: bring the mirror back
  else if (updater.unproven) {   // closed or crashed before an update was approved: the mirror is the trusted copy
    const cur = saves.current(), now = saves.parse(raw);
    if (cur && saves.lost(cur, { best: now.best, coins: now.coins, units: Object.keys(now.units).length })) out = cur;
  }
  bootSave = out || (saves.parse(raw) ? raw : null);
  if (bootSave) { try { if (updater.unproven) saves.backup(bootSave, 'before-update'); else saves.backup(bootSave, 'daily'); saves.mirror(bootSave); } catch (x) { log('backup: ' + x.message); } }
  e.returnValue = out;
});
const mirror = raw => { if (trusted) { try { saves.mirror(raw); } catch (x) { log('mirror: ' + x.message); } } };
ipcMain.on('save:mirror', (e, raw) => mirror(raw));
ipcMain.on('save:mirror-sync', (e, raw) => { mirror(raw); e.returnValue = true; });

const ask = js => win.webContents.executeJavaScript(js, true);
async function openGame() {
  trusted = false; pageError = '';
  await win.loadURL(PAGE);
  if (!updater.unproven) { trusted = true; return; }
  const before = bootSave;
  await wait(2500);
  let s = null;
  try { s = await ask(`(()=>{try{const s=SAVE;return{best:s.best||0,coins:s.coins||0,units:Object.keys(s.units||{}).length}}catch(e){return null}})()`); } catch {}
  const why = pageError ? 'the page has an error: ' + pageError : !s ? 'the game did not start' : saves.lost(before, s) ? 'progress was lost' : '';
  if (!why) { updater.approve(); trusted = true; return; }
  updater.undo(why);
  restore = before;
  await win.loadURL(PAGE);
  trusted = true;
  if (process.env.ONI_TEST_BASE) return;
  dialog.showMessageBox(win, { type: 'info', title: 'ONI CHAN', message: 'The new update had a problem', detail: `Your progress is safe. The game went back to the version that worked.\n\n(${why})` });
}

async function refresh() {
  if (!base) return 'off';
  const stop = AbortSignal.timeout(60000);
  net.fetch(`${base}/config.json`, { signal: stop, cache: 'no-store' }).then(async r => {
    if (!r.ok) return;
    const c = await r.json();
    if (!c || typeof c !== 'object' || Array.isArray(c)) return;
    saves.writeAtomic(cfgFile, JSON.stringify(c));
    cfg = { ...bundledCfg, ...c, discordAppId: c.discordAppId || bundledCfg.discordAppId, text: { ...bundledCfg.text, ...c.text } };
  }).catch(() => {});
  return updater.check(stop).catch(e => { log('update check: ' + e.message); return 'offline'; });
}

function menu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'ONI CHAN', submenu: [
    { label: 'Full screen', accelerator: 'F11', click: () => win.setFullScreen(!win.isFullScreen()) },
    { label: 'Open save backups', click: () => { fs.mkdirSync(saves.dir, { recursive: true }); shell.openPath(saves.dir); } },
    ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
    { type: 'separator' }, { role: 'quit' }] }]));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    protocol.handle('oni', q => {
      const u = new URL(q.url);
      if (u.host !== 'game' || u.pathname !== '/') return new Response('', { status: 404 });
      return new Response(fs.readFileSync(updater.page()), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    });
    session.defaultSession.setPermissionRequestHandler((w, p, cb) => cb(p === 'fullscreen'));
    menu();
    win = new BrowserWindow({ width: 1280, height: 760, minWidth: 800, minHeight: 480, backgroundColor: '#ffe6ee', autoHideMenuBar: true, title: 'ONI CHAN', icon: path.join(here, 'build/icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: !app.isPackaged, backgroundThrottling: true } });
    win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    win.webContents.on('will-navigate', (e) => { if (e.url !== PAGE) e.preventDefault(); });
    win.webContents.on('console-message', e => { if (e.level === 'error' && /^Uncaught/.test(e.message) && !pageError) pageError = e.message.slice(0, 160); });
    await win.loadFile(path.join(__dirname, 'splash.html'));

    // Wait a few seconds for an update; on a slow line play now and install it next time.
    await Promise.race([refresh(), wait(8000)]);
    if (win.isDestroyed()) return;
    updater.apply();
    await openGame();

    const tick = setInterval(async () => {
      if (!win || win.isDestroyed()) return clearInterval(tick);
      let g = null;
      try { g = await ask(`(()=>{try{return{phase:G.phase,mode:G.mode,wave:G.wave,scr:UI.scr,best:SAVE.best}}catch(e){return null}})()`); } catch {}
      presence.update(g || { phase: 'menu', best: 0 }, cfg, download).catch(() => {});
    }, 3000);

    if (app.isPackaged && info.repo) {
      const { autoUpdater } = require('electron-updater');   // the launcher itself; installs when the player closes the game
      autoUpdater.on('error', e => log('launcher update: ' + e.message));
      autoUpdater.checkForUpdates().catch(() => {});
    }
  }).catch(e => { log('start: ' + (e.stack || e)); dialog.showErrorBox('ONI CHAN', String(e.message || e)); app.quit(); });
  app.on('window-all-closed', async () => { await Promise.race([presence.stop(), wait(1500)]); app.quit(); });
}
