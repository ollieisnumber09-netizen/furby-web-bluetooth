// Two-player link over WebRTC (PeerJS). The host gets a 4-digit room code; the friend joins with it.
const PREFIX = 'rainbowrumble-v1-';

function peerOptions() {
  const q = new URLSearchParams(location.search);
  const o = { debug: 1 };
  if (q.get('peerhost')) { // local test server
    o.host = q.get('peerhost'); o.port = +(q.get('peerport') || 9000); o.path = '/'; o.secure = false;
  }
  return o;
}

export class Link {
  constructor(handlers) {
    this.h = handlers; // { onStatus(text), onOpen(), onClose(), onMessage(msg) }
    this.peer = null; this.conn = null; this.role = null; this.code = null;
    this.retryTimer = null;
  }
  get connected() { return !!(this.conn && this.conn.open); }

  host() {
    this.role = 'host';
    const code = String(Math.floor(1000 + Math.random() * 9000));
    this.code = code;
    this.h.onStatus('Getting a room code…');
    const peer = new Peer(PREFIX + code, peerOptions());
    this.peer = peer;
    peer.on('open', () => { this.h.onCode && this.h.onCode(code); this.h.onStatus('Waiting for your friend to join…'); });
    peer.on('connection', (c) => {
      const old = this.conn; // newest connection wins (e.g. friend rejoined)
      this._use(c);
      if (old) { try { old.close(); } catch (e) {} }
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) {} });
    peer.on('error', (e) => {
      if (e.type === 'unavailable-id') { peer.destroy(); this.host(); return; }
      if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error')
        this.h.onStatus('Can\'t reach the game server. Check the Wi-Fi.');
    });
  }

  join(code) {
    this.role = 'guest'; this.code = code;
    this.h.onStatus('Connecting…');
    if (!this.peer || this.peer.destroyed) {
      this.peer = new Peer(peerOptions());
      this.peer.on('open', () => this._dial());
      this.peer.on('disconnected', () => { try { this.peer.reconnect(); } catch (e) {} });
      this.peer.on('error', (e) => {
        if (e.type === 'peer-unavailable') { this.h.onStatus('No game with code ' + this.code + ' yet. Trying again…'); this._retry(); }
        else if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error')
          { this.h.onStatus('Can\'t reach the game server. Check the Wi-Fi.'); this._retry(); }
      });
    } else this._dial();
  }

  _dial() {
    if (this.connected) return;
    const c = this.peer.connect(PREFIX + this.code, { reliable: true });
    this._use(c);
  }

  _retry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => { if (!this.connected && this.peer && !this.peer.destroyed) this._dial(); }, 3000);
  }

  _use(c) {
    this.conn = c;
    c.on('open', () => { if (this.conn !== c) return; this.h.onStatus('Connected!'); this.h.onOpen(); });
    c.on('data', (d) => { if (this.conn === c) this.h.onMessage(d); });
    const gone = () => {
      if (this.conn !== c) return;
      this.conn = null; this.h.onClose();
      if (this.role === 'guest') this._retry();
    };
    c.on('close', gone); c.on('error', gone);
  }

  send(msg) { if (this.connected) { try { this.conn.send(msg); } catch (e) {} } }
}
