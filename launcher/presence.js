// Discord "Playing ONI CHAN". Silent when Discord is closed; keeps trying in the background.
const { Client } = require('@xhayper/discord-rpc');
const started = new Date();
const cut = s => { s = String(s || '').trim(); return s.length >= 2 ? s.slice(0, 128) : undefined; };
function describe(g, T) {
  const f = s => String(s || '').replace('{wave}', g.wave).replace('{best}', g.best);
  if (g.scr === 'home') return { details: T.house };
  if (g.phase === 'menu') return { details: T.menu, state: g.best > 0 ? f(T.best) : undefined };
  const mode = T[g.mode] || T.campaign, doing = g.phase === 'battle' ? T.battle : T.prep;
  return { details: ['sandbox', 'duo'].includes(g.mode) ? mode : `${mode} - ${f(T.wave)}`, state: doing };
}
module.exports = ({ log, Rpc = Client }) => {
  let client = null, id = '', ready = false, retry = 0, sent = '', sentAt = 0, stopped = false;
  async function connect() {
    if (client || !id || stopped || Date.now() < retry) return;
    retry = Date.now() + 20000;
    const c = client = new Rpc({ clientId: id });
    const gone = () => { if (client === c) { client = null; ready = false; sent = ''; } };
    c.on('disconnected', gone);
    try { await c.login(); if (client === c) { ready = true; log('discord connected'); } }
    catch { gone(); try { await c.destroy(); } catch {} }
  }
  return {
    describe,
    async update(g, cfg, download) {
      id = /^\d{15,22}$/.test(cfg.discordAppId || '') ? cfg.discordAppId : '';
      if (!id || !g) return;
      if (!ready) { connect().catch(() => {}); return; }
      const d = describe(g, cfg.text || {});
      const buttons = (cfg.buttons || []).map(b => ({ label: String(b.label || '').slice(0, 32), url: b.url === 'auto' ? download : b.url }))
        .filter(b => b.label && /^https:\/\//.test(b.url || '')).slice(0, 2);
      const a = { details: cut(d.details), state: cut(d.state), startTimestamp: started, largeImageKey: cfg.largeImage || undefined, largeImageText: cut(cfg.largeText), instance: false };
      if (buttons.length) a.buttons = buttons;
      const key = JSON.stringify(a);
      if (key === sent || Date.now() - sentAt < 5000) return;
      sent = key; sentAt = Date.now();
      try { await client.user.setActivity(a); } catch (e) { sent = ''; log('discord: ' + e.message); }
    },
    async stop() { stopped = true; const c = client; client = null; if (c && ready) { try { await c.user.clearActivity(); } catch {} } if (c) { try { await c.destroy(); } catch {} } }
  };
};
