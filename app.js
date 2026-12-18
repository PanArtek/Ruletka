/* Ruletka dla chłopaków. Żetony wirtualne, zero prawdziwych pieniędzy.
   Architektura: gospodarz (host) trzyma stan stołu w swojej przeglądarce,
   a wiadomości między graczami idą przez publiczne przekaźniki MQTT (WebSocket). */
'use strict';
(() => {
  // ---------- narzędzia ----------
  const $ = (s, r = document) => r.querySelector(s);
  const store = (st) => ({
    get(k) { try { return JSON.parse(st.getItem(k)); } catch { return null; } },
    set(k, v) { try { st.setItem(k, JSON.stringify(v)); } catch {} },
    del(k) { try { st.removeItem(k); } catch {} },
  });
  const LS = store(window.localStorage), SS = store(window.sessionStorage);
  const fmt = (n) => Math.round(n).toLocaleString('pl-PL');
  const fmtShort = (n) => n >= 10000 ? Math.round(n / 1000) + 'k' : n >= 1000 ? (Math.round(n / 100) / 10).toString().replace('.', ',') + 'k' : String(n);
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));
  const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
  const mkId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join('');
  const ALPHA = 'ABCDEFGHJKLMNPRSTUWXYZ';
  const mkCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => ALPHA[b % ALPHA.length]).join('');
  const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 14);
  const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

  // ---------- zasady ----------
  const ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
  const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
  const colorOf = (n) => (n === 0 ? 'green' : REDS.has(n) ? 'red' : 'black');
  const colorName = { green: 'zero', red: 'czerwone', black: 'czarne' };
  const CHIPS = [5, 25, 100, 500];
  const CHIP_COL = { 5: '#a81f2c', 25: '#1c7a4c', 100: '#23211f', 500: '#5b3a8c' };
  const START = 1000;
  const SPIN_MS = 9500, BALL_MS = 8200, RESULT_MS = 6500;
  const MAX_PLAYERS = 12;
  const HOST_PREFIX = 'ruletka-stol-v1-';
  const COLORS = ['#e8c15a', '#5ec2d6', '#f08a5d', '#b98cf2', '#7bd389', '#f27ba5', '#f5f1e6', '#6f9cf5', '#d6e45c', '#c98f6b', '#ff6b6b', '#9ad1c0'];
  const OUTSIDE = ['red', 'black', 'even', 'odd', 'low', 'high', 'd1', 'd2', 'd3', 'c1', 'c2', 'c3'];
  const VALID = new Set([...Array(37).keys()].map((i) => 'n' + i).concat(OUTSIDE));

  function wins(k, n) {
    if (k[0] === 'n') return +k.slice(1) === n;
    if (n === 0) return false;
    switch (k) {
      case 'red': return REDS.has(n);
      case 'black': return !REDS.has(n);
      case 'even': return n % 2 === 0;
      case 'odd': return n % 2 === 1;
      case 'low': return n <= 18;
      case 'high': return n >= 19;
      case 'd1': return n <= 12;
      case 'd2': return n >= 13 && n <= 24;
      case 'd3': return n >= 25;
      case 'c1': return n % 3 === 1;
      case 'c2': return n % 3 === 2;
      case 'c3': return n % 3 === 0;
    }
    return false;
  }
  const payout = (k) => (k[0] === 'n' ? 35 : k[0] === 'd' || k[0] === 'c' ? 2 : 1);
  function rand37() { // równe szanse dla 0..36 (bez skrzywienia modulo)
    const b = new Uint8Array(1);
    for (;;) { crypto.getRandomValues(b); if (b[0] < 222) return b[0] % 37; }
  }

  // ---------- stan lokalny ----------
  const me = { id: SS.get('ruletka.pid') || LS.get('ruletka.pid') || mkId(), name: cleanName(LS.get('ruletka.name')) };
  if (!LS.get('ruletka.pid')) LS.set('ruletka.pid', me.id);
  let S = null;            // stan stołu (u gospodarza: źródło prawdy)
  let isHost = false;
  let offset = -Infinity;  // różnica zegara względem gospodarza
  let chipSel = LS.get('ruletka.chip') || 25;
  let inGame = false;
  const now = () => Date.now() + (isHost || !isFinite(offset) ? 0 : offset);
  const myP = () => (S && S.players[me.id]) || null;
  const anyBets = () => S.order.some((id) => Object.keys(S.players[id].bets).length);
  const logLen = (p) => (p.log ? p.log.length : p.ln || 0);   // gospodarz ma pełny stan, gracze skrót
  const prevSum = (p) => (p.prev ? sum(p.prev) : p.pv || 0);
  const equity = (p) => p.balance + (S.phase === 'result' ? 0 : sum(p.bets));
  const score = (p) => equity(p) - START * (1 + p.rebuys);

  // ---------- dźwięk ----------
  const Snd = {
    ctx: null, on: LS.get('ruletka.snd') !== false,
    ensure() {
      if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    },
    blip(f, d, type = 'sine', vol = 0.08, when = 0) {
      if (!this.on || !this.ctx || this.ctx.state !== 'running') return;
      const t = this.ctx.currentTime + when, o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + d + 0.02);
    },
    tick() { this.blip(1900, 0.03, 'square', 0.025); },
    chip() { this.blip(950, 0.05, 'triangle', 0.06); this.blip(1450, 0.04, 'triangle', 0.04, 0.03); },
    close() { this.blip(660, 0.12, 'sine', 0.07); this.blip(440, 0.25, 'sine', 0.07, 0.12); },
    win() { [523, 659, 784, 1047].forEach((f, i) => this.blip(f, 0.22, 'triangle', 0.09, i * 0.09)); },
    lose() { this.blip(196, 0.35, 'sine', 0.08); this.blip(147, 0.5, 'sine', 0.08, 0.15); },
  };
  const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch {} };

  // ---------- sieć: przekaźnik MQTT po WebSocket ----------
  // Zwykłe połączenie wss, bez P2P, więc przechodzi przez każdą sieć (LTE, Wi-Fi w biurze, hotel).
  // Trzy niezależne przekaźniki naraz (jeden na porcie 443, dla sieci z zaporą): gra działa,
  // dopóki gracz i gospodarz mają wspólny choć jeden.
  const P = window.Paho && (window.Paho.Client ? window.Paho : window.Paho.MQTT);
  const BROKERS = (() => {
    const q = new URLSearchParams(location.search).get('mq'); // furtka testowa, tylko przy uruchomieniu lokalnym
    if (q && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return q.split(',');
    return ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://mqtt.eclipseprojects.io:443/mqtt'];
  })();
  const TOPIC = (code) => 'rlt1/' + code;
  const Net = { links: [], onMsg: null, onLink: null, code: null, status: 'ok', timer: null, stopped: false, ever: false, sawAny: false,
    startAt: 0, lastLive: 0, lastJoin: 0, lastPing: 0, inst: null, instAt: 0, seq: 0, sess: mkId(), n: 0, seenQ: new Set() };

  function mkLink(uri) {
    const L = { uri, up: false, c: null, subs: new Set(), dead: false };
    const retry = (ms) => { if (L.dead || L.timer) return; L.timer = setTimeout(() => { L.timer = null; open(); }, ms); }; // najwyżej jedna próba naraz
    function open() {
      if (L.dead) return;
      const old = L.c; let c;
      if (old) { try { old.disconnect(); } catch {} }
      try { c = L.c = new P.Client(uri, 'rlt-' + mkId() + mkId()); } catch { return; }
      c.onMessageArrived = (m) => {
        if (L.c !== c || !Net.onMsg) return;
        let s = ''; try { s = m.payloadString; } catch {}
        Net.onMsg(m.destinationName, s, !!m.retained);
      };
      c.onConnectionLost = () => { if (L.c !== c) return; L.up = false; if (Net.onLink) Net.onLink(); retry(1500); };
      try {
        c.connect({
          timeout: 8, keepAliveInterval: 20, cleanSession: true, mqttVersion: 4, mqttVersionExplicit: true,
          onSuccess: () => {
            if (L.c !== c || L.dead) return;
            L.up = true;
            for (const t of L.subs) { try { c.subscribe(t, { qos: 1 }); } catch {} }
            if (Net.onLink) Net.onLink();
          },
          onFailure: () => { if (L.c === c) retry(3000); },
        });
      } catch { retry(3000); }
    }
    L.sub = (t) => { L.subs.add(t); if (L.up) { try { L.c.subscribe(t, { qos: 1 }); } catch {} } };
    L.unsub = (t) => { L.subs.delete(t); if (L.up) { try { L.c.unsubscribe(t); } catch {} } };
    L.pub = (t, s, qos, retain) => { if (!L.up) return false; try { L.c.send(t, s, qos || 0, !!retain); return true; } catch { return false; } };
    L.close = () => { L.dead = true; L.up = false; try { L.c.disconnect(); } catch {} };
    open();
    return L;
  }
  const anyUp = () => Net.links.some((l) => l.up);
  const sub = (t) => Net.links.forEach((l) => l.sub(t));
  const unsub = (t) => Net.links.forEach((l) => l.unsub(t));
  function pub(t, obj, qos, retain) {
    const s = obj == null ? '' : JSON.stringify(obj); let ok = false;
    for (const l of Net.links) ok = l.pub(t, s, qos, retain) || ok;
    return ok;
  }
  function netClose() { Net.links.forEach((l) => l.close()); Net.links = []; Net.onMsg = null; Net.onLink = null; }
  function netOpen(onMsg) { netClose(); Net.onMsg = onMsg; Net.links = BROKERS.map(mkLink); }
  function setStatus(s) { if (Net.status !== s) { Net.status = s; renderNet(); } }
  const parse = (payload) => { if (!payload) return null; try { const m = JSON.parse(payload); return m && typeof m === 'object' ? m : null; } catch { return null; } };

  // ---------- gospodarz ----------
  const Host = {
    sess: new Map(), timer: null, sendT: null, started: false, taken: false, beat: 0,
    inst: mkId(), instAt: 0, seq: 0, pq: 0,

    fresh(code) {
      return { v: 1, code, hostId: me.id, round: 1, phase: 'bets', deadline: null, betMs: 30000, spinStart: null, resultAt: null, result: null, last: null, history: [], players: {}, order: [] };
    },
    addPlayer(id, name) {
      const p = S.players[id];
      if (p) { if (name) p.name = name; p.online = true; return true; }
      if (S.order.length >= MAX_PLAYERS) return false;
      const used = new Set(S.order.map((i) => S.players[i].color));
      const color = COLORS.find((c) => !used.has(c)) || COLORS[S.order.length % COLORS.length];
      S.players[id] = { id, name, color, balance: START, rebuys: 0, online: true, bets: {}, log: [], prev: null, net: 0, stake: 0 };
      S.order.push(id);
      return true;
    },
    tell(pid, m) { // wiadomość tylko do jednego gracza
      if (pid === me.id) { if (m.t === 'nope') toast(m.why); return; }
      pub(`${TOPIC(S.code)}/p/${pid}`, { ...m, q: ++this.pq, inst: this.inst }, 1);
    },
    nope(pid, why) { this.tell(pid, { t: 'nope', why }); },
    stopClockIfEmpty() { if (!anyBets()) S.deadline = null; },

    handle(pid, m) {
      const p = S.players[pid]; if (!p || !m) return;
      const T = Date.now();
      const open = S.phase === 'bets' && (S.deadline == null || T < S.deadline);
      switch (m.t) {
        case 'bet': {
          const a = +m.a, k = String(m.k);
          if (!VALID.has(k) || !CHIPS.includes(a)) return;
          if (!open) return this.nope(pid, 'Zakłady zamknięte');
          if (p.balance < a) return this.nope(pid, 'Za mało żetonów');
          p.balance -= a; p.bets[k] = (p.bets[k] || 0) + a; p.log.push([k, a]);
          if (S.deadline == null) S.deadline = T + S.betMs;
          break;
        }
        case 'undo': {
          if (!open) return; const l = p.log.pop(); if (!l) return;
          p.balance += l[1]; p.bets[l[0]] -= l[1]; if (p.bets[l[0]] <= 0) delete p.bets[l[0]];
          this.stopClockIfEmpty(); break;
        }
        case 'clear': {
          if (!open || !p.log.length) return;
          p.balance += sum(p.bets); p.bets = {}; p.log = [];
          this.stopClockIfEmpty(); break;
        }
        case 'rebet': {
          if (!open || !p.prev || Object.keys(p.bets).length) return;
          const tot = sum(p.prev);
          if (tot > p.balance) return this.nope(pid, 'Za mało żetonów na powtórkę');
          p.bets = { ...p.prev }; p.log = Object.entries(p.prev); p.balance -= tot;
          if (S.deadline == null) S.deadline = T + S.betMs;
          break;
        }
        case 'rebuy': {
          if (S.phase !== 'bets' || p.balance >= CHIPS[0] || Object.keys(p.bets).length) return;
          p.balance += START; p.rebuys++; break;
        }
        default: return;
      }
      this.push();
    },

    spin(T) { S.phase = 'spin'; S.result = rand37(); S.spinStart = T; S.deadline = null; },
    settle(T) {
      const n = S.result;
      for (const id of S.order) {
        const p = S.players[id]; let stake = 0, win = 0;
        for (const [k, a] of Object.entries(p.bets)) { stake += a; if (wins(k, n)) win += a * (payout(k) + 1); }
        p.balance += win; p.stake = stake; p.net = win - stake;
        if (stake) p.prev = { ...p.bets };
      }
      S.history.unshift(n); if (S.history.length > 24) S.history.length = 24;
      S.last = n; S.phase = 'result'; S.resultAt = T;
    },
    nextRound() {
      S.phase = 'bets'; S.round++; S.result = null; S.spinStart = null; S.resultAt = null; S.deadline = null;
      for (const id of S.order) { const p = S.players[id]; p.bets = {}; p.log = []; }
    },
    spinNow() { if (!this.taken && S.phase === 'bets' && anyBets()) { this.spin(Date.now()); this.push(); } },
    setBetMs(ms) { if ([15000, 30000, 45000, 60000].includes(ms)) { S.betMs = ms; this.push(); } },
    resetTable() {
      for (const id of S.order) { const p = S.players[id]; Object.assign(p, { balance: START, rebuys: 0, bets: {}, log: [], prev: null, net: 0, stake: 0 }); }
      Object.assign(S, { phase: 'bets', round: 1, result: null, last: null, history: [], deadline: null, spinStart: null, resultAt: null });
      this.push();
    },

    tick() {
      if (this.taken) return;
      const T = Date.now(); let ch = false;
      if (S.phase === 'bets' && S.deadline != null && T >= S.deadline) { if (anyBets()) this.spin(T); else S.deadline = null; ch = true; }
      else if (S.phase === 'spin' && T >= S.spinStart + SPIN_MS) { this.settle(T); ch = true; }
      else if (S.phase === 'result' && T >= S.resultAt + RESULT_MS) { this.nextRound(); ch = true; }
      for (const id of S.order) {
        if (id === me.id) continue;
        const p = S.players[id], se = this.sess.get(id);
        if (p.online && (!se || T - se.seen > 13000)) { p.online = false; ch = true; }
      }
      if (ch) this.push();
      else if (T - this.beat > 2500) this.send(); // puls: gracze wiedzą, że gospodarz żyje
    },
    view() { // odchudzony stan do wysyłki (bez historii kliknięć)
      const players = {};
      for (const id of S.order) {
        const p = S.players[id];
        players[id] = { id, name: p.name, color: p.color, balance: p.balance, rebuys: p.rebuys, online: p.online, bets: p.bets, net: p.net, stake: p.stake, ln: p.log.length, pv: p.prev ? sum(p.prev) : 0 };
      }
      return { ...S, players };
    },
    send(extra) {
      this.beat = Date.now();
      pub(TOPIC(S.code) + '/s', { t: 'state', inst: this.inst, instAt: this.instAt, seq: ++this.seq, now: Date.now(), s: this.view(), ...extra }, 0, !extra);
    },
    push() {
      LS.set('ruletka.host', { at: Date.now(), s: S });
      render();
      if (this.sendT || this.taken) return;
      this.sendT = setTimeout(() => { this.sendT = null; if (!this.taken) this.send(); }, 40);
    },
    close() { // gospodarz wstaje: powiadom graczy i wyczyść zapis stołu na przekaźnikach
      this.taken = true; clearInterval(this.timer);
      this.send({ closed: true });
      pub(TOPIC(S.code) + '/s', null, 0, true);
    },
    stepDown() { this.taken = true; clearInterval(this.timer); setStatus('taken'); },

    onMsg(topic, payload, retained) {
      const m = parse(payload); if (!m || !S) return;
      const base = TOPIC(S.code);
      if (topic === base + '/s') { // nowsza karta tego samego gospodarza przejmuje stół
        if (!retained && m.inst && m.inst !== this.inst && m.s && m.s.hostId === S.hostId && m.instAt > this.instAt) this.stepDown();
        return;
      }
      if (topic !== base + '/a' || this.taken) return;
      const id = String(m.id || '').slice(0, 24), ss = String(m.ss || '').slice(0, 16);
      if (!id || !ss) return;
      if (id === S.hostId) { if (m.t === 'join') pub(`${base}/p/${id}`, { t: 'reid', ss, q: ++this.pq, inst: this.inst }, 1); return; }
      const T = Date.now();
      let se = this.sess.get(id);
      if (m.t === 'join') {
        const name = cleanName(m.name); if (!name) return;
        if (!this.addPlayer(id, name)) return this.tell(id, { t: 'full', ss });
        if (se && se.ss !== ss && T - se.seen < 6000) this.tell(id, { t: 'dup', ss: se.ss });
        if (!se || se.ss !== ss) se = { ss, ns: new Set(), seen: T };
        se.seen = T; this.sess.set(id, se);
        this.push();
        return;
      }
      const p = S.players[id];
      if (!p) return this.tell(id, { t: 'who', ss });
      if (!se || (se.ss !== ss && T - se.seen > 6000)) { se = { ss, ns: new Set(), seen: T }; this.sess.set(id, se); }
      if (se.ss !== ss) return; // stara karta tego gracza
      se.seen = T;
      if (m.t === 'bye') { se.seen = 0; if (p.online) { p.online = false; this.push(); } return; }
      if (!p.online) { p.online = true; this.push(); }
      if (m.t === 'ping') return;
      const n = +m.n || 0;
      if (!n || se.ns.has(n)) return; // powtórka (potwierdzenie albo drugi przekaźnik)
      se.ns.add(n);
      this.handle(id, m);
    },
  };

  function hostStart(code, restored) {
    isHost = true; Net.stopped = false;
    Host.instAt = Date.now();
    const ownId = restored ? S.hostId : me.id;
    let chosen = code, foreign = false, upAt = 0;
    const t0 = Date.now();
    netOpen((topic, payload, retained) => {
      if (Host.started) return Host.onMsg(topic, payload, retained);
      if (topic !== TOPIC(chosen) + '/s') return; // sonda: czy pod tym kodem ktoś już gra?
      const m = parse(payload);
      if (m && m.s && m.s.hostId !== ownId) foreign = true;
    });
    const subAll = () => { sub(TOPIC(chosen) + '/s'); sub(TOPIC(chosen) + '/a'); };
    subAll();
    const probe = setInterval(() => {
      const T = Date.now();
      if (!anyUp()) {
        if (T - t0 > 13000) { clearInterval(probe); lobbyFail('Nie mogę połączyć się z serwerem gry. Sprawdź internet i spróbuj jeszcze raz.'); }
        return;
      }
      if (!upAt) { upAt = T; return; }
      if (T - upAt < 1300) return;
      if (foreign && !restored) { // kod zajęty: losujemy inny
        unsub(TOPIC(chosen) + '/s'); unsub(TOPIC(chosen) + '/a');
        chosen = mkCode(); foreign = false; upAt = T; subAll();
        return;
      }
      clearInterval(probe);
      Host.started = true;
      if (!S) S = Host.fresh(chosen);
      me.id = S.hostId; SS.set('ruletka.pid', me.id);
      Host.addPlayer(me.id, me.name);
      for (const id of S.order) if (id !== me.id) S.players[id].online = false;
      Host.timer = setInterval(() => Host.tick(), 200);
      Net.onLink = () => setStatus(Host.taken ? 'taken' : anyUp() ? 'ok' : 'lost');
      enterGame();
      Host.push();
    }, 150);
  }

  // ---------- gracz (klient) ----------
  function clientStart(code) {
    isHost = false;
    Object.assign(Net, { code, stopped: false, ever: false, sawAny: false, startAt: Date.now(), lastLive: 0, lastJoin: 0, lastPing: 0, inst: null, instAt: 0, seq: 0 });
    Net.seenQ = new Set(); offset = -Infinity;
    netOpen(clientMsg);
    sub(TOPIC(code) + '/s'); sub(`${TOPIC(code)}/p/${me.id}`);
    Net.onLink = clientWatch;
    clearInterval(Net.timer); Net.timer = setInterval(clientWatch, 1000);
  }
  function sendJoin() {
    Net.lastJoin = Date.now();
    pub(TOPIC(Net.code) + '/a', { t: 'join', id: me.id, ss: Net.sess, name: me.name }, 1);
  }
  function clientWatch() {
    if (Net.stopped || isHost || !Net.code) return;
    const T = Date.now(), up = anyUp();
    if (!Net.ever) { // jeszcze nie przy stole: pukamy, aż gospodarz odpowie
      if (up && T - Net.lastJoin > 2500) sendJoin();
      if (T - Net.startAt > 14000) {
        lobbyFail(!up ? 'Nie mogę połączyć się z serwerem gry. Sprawdź internet i spróbuj jeszcze raz.'
          : Net.sawAny ? `Gospodarz stołu ${Net.code} jest teraz offline. Poproś, żeby otworzył stół.`
          : `Nie widzę stołu ${Net.code}. Sprawdź kod albo poproś gospodarza, żeby otworzył stół.`);
      }
      return;
    }
    setStatus(!up ? 'lost' : T - Net.lastLive > 9000 ? 'nohost' : 'ok');
    if (up && T - Net.lastPing > 4000) { Net.lastPing = T; pub(TOPIC(Net.code) + '/a', { t: 'ping', id: me.id, ss: Net.sess }, 0); }
  }
  function clientMsg(topic, payload, retained) {
    const m = parse(payload); if (!m || !Net.code) return;
    const base = TOPIC(Net.code);
    if (topic === base + '/s') {
      if (m.t !== 'state' || !m.s || !m.s.players) return;
      Net.sawAny = true;
      if (retained && !Net.ever) return; // stary zapis stołu: czekamy na żywy sygnał gospodarza
      if (m.inst === Net.inst) { if (m.seq <= Net.seq) return; }
      else if (m.instAt < Net.instAt) return; // poprzednia karta gospodarza
      else { Net.inst = m.inst; Net.instAt = m.instAt; offset = -Infinity; }
      Net.seq = m.seq;
      if (!retained) { Net.lastLive = Date.now(); if (typeof m.now === 'number') offset = Math.max(offset, m.now - Date.now()); }
      if (m.closed) return lobbyFail('Gospodarz zamknął stół.');
      if (!m.s.players[me.id]) { // gospodarz mnie nie zna (jeszcze albo już)
        if (Net.ever && !Net.stopped && Date.now() - Net.lastJoin > 2500) sendJoin();
        if (!Net.ever) return;
      }
      S = m.s; Net.ever = true;
      if (!Net.stopped) setStatus('ok');
      if (!inGame) enterGame();
      render();
      return;
    }
    if (topic !== `${base}/p/${me.id}`) return;
    if (m.ss && m.ss !== Net.sess) return;
    const key = m.inst + ':' + m.q; if (Net.seenQ.has(key)) return; Net.seenQ.add(key);
    switch (m.t) {
      case 'nope': toast(m.why); break;
      case 'full': lobbyFail('Stół jest pełny (12 graczy).'); break;
      case 'who': if (!Net.stopped) sendJoin(); break;
      case 'reid': // ta sama przeglądarka co gospodarz: bierzemy osobne miejsce
        unsub(`${base}/p/${me.id}`); me.id = mkId(); SS.set('ruletka.pid', me.id); sub(`${base}/p/${me.id}`); sendJoin(); break;
      case 'dup': Net.stopped = true; setStatus('dup'); break;
    }
  }
  function send(m) {
    if (!S) return;
    if (isHost) { if (!Host.taken) Host.handle(me.id, m); }
    else if (anyUp() && !Net.stopped) pub(TOPIC(Net.code) + '/a', { ...m, id: me.id, ss: Net.sess, n: ++Net.n }, 1);
    else toast('Brak połączenia ze stołem');
  }

  // ---------- lobby ----------
  const urlCode = cleanCode(new URLSearchParams(location.search).get('stol'));
  // ?gosc=1: druga karta w tej samej przeglądarce siada jako zwykły gracz (do testów na jednym komputerze)
  const asGuest = new URLSearchParams(location.search).get('gosc') === '1';
  const savedHost = asGuest ? null : (() => { const h = LS.get('ruletka.host'); return h && h.s && h.s.code && Date.now() - h.at < 12 * 3600e3 ? h : null; })();
  let busy = false;

  function lobbyFail(msg) {
    busy = false; Net.stopped = true; clearInterval(Net.timer); netClose();
    if (inGame) { SS.del('ruletka.in'); SS.set('ruletka.msg', msg); location.href = location.pathname; return; }
    isHost = false;
    $('#lobbyErr').textContent = msg;
    document.querySelectorAll('#lobbyForm .btn').forEach((b) => { b.disabled = false; if (b.dataset.label) b.textContent = b.dataset.label; });
  }
  function lobbyBusy(btn) {
    busy = true; $('#lobbyErr').textContent = '';
    document.querySelectorAll('#lobbyForm .btn').forEach((b) => { b.disabled = true; });
    if (btn) { btn.dataset.label = btn.dataset.label || btn.textContent; btn.textContent = 'Łączenie…'; }
  }
  function takeName() {
    const n = cleanName($('#nameInput').value);
    if (!n) { $('#lobbyErr').textContent = 'Wpisz ksywę, żeby było wiadomo, kto przegrywa.'; $('#nameInput').focus(); return false; }
    me.name = n; LS.set('ruletka.name', n); return true;
  }
  function goCreate(btn) { if (!takeName()) return; lobbyBusy(btn); Snd.ensure(); S = null; hostStart(mkCode(), false); }
  function goResume(btn) { if (!takeName()) return; lobbyBusy(btn); Snd.ensure(); S = savedHost.s; hostStart(S.code, true); }
  function goJoin(code, btn) {
    if (!takeName()) return;
    if (code.length !== 4) { $('#lobbyErr').textContent = 'Kod stołu ma 4 litery.'; return; }
    if (savedHost && savedHost.s.code === code) return goResume(btn);
    lobbyBusy(btn); Snd.ensure(); clientStart(code);
  }
  function initLobby() {
    $('#nameInput').value = me.name;
    const note = SS.get('ruletka.msg'); if (note) { SS.del('ruletka.msg'); $('#lobbyErr').textContent = note; }
    if (!P) { $('#lobbyErr').textContent = 'Nie udało się wczytać gry. Odśwież stronę.'; return; }
    if (urlCode) {
      $('#joinKnown').hidden = false; $('#joinFresh').hidden = true;
      $('#lobbyLead').innerHTML = 'Stół <b></b> czeka. Podaj ksywę i siadaj.';
      $('#lobbyLead b').textContent = urlCode;
      if (savedHost && savedHost.s.code === urlCode) $('#joinKnown .btn').textContent = 'Wracam do stołu (gospodarz)';
    } else if (savedHost) {
      const b = $('#resumeBtn'); b.hidden = false; b.textContent = `Wróć do stołu ${savedHost.s.code}`;
    }
    const run = (act) => {
      if (busy) return;
      const btn = $(`#lobbyForm [data-act="${act}"]`);
      if (act === 'create') goCreate(btn);
      else if (act === 'join') goJoin(urlCode, btn);
      else goJoin(cleanCode($('#codeInput').value), btn);
    };
    $('#lobbyForm').addEventListener('submit', (e) => e.preventDefault());
    document.querySelectorAll('#lobbyForm [data-act]').forEach((b) => b.addEventListener('click', () => run(b.dataset.act)));
    $('#nameInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(urlCode ? 'join' : 'create'); } });
    $('#codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run('joincode'); } });
    $('#resumeBtn').addEventListener('click', (e) => { if (!busy) goResume(e.currentTarget); });
    $('#ownTable').addEventListener('click', () => { location.href = location.pathname; });
    $('#codeInput').addEventListener('input', (e) => { e.target.value = cleanCode(e.target.value); });
    // odświeżenie strony w trakcie gry: wracamy bez pytania
    if (urlCode && me.name && SS.get('ruletka.in') === urlCode) {
      if (savedHost && savedHost.s.code === urlCode) goResume($('#joinKnown .btn')); else goJoin(urlCode, $('#joinKnown .btn'));
    }
  }

  // ---------- wejście do gry ----------
  let wake = null;
  async function keepAwake() {
    try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wake = await navigator.wakeLock.request('screen'); } catch {}
  }
  function enterGame() {
    if (inGame) return; inGame = true; busy = false;
    document.body.dataset.screen = 'game';
    $('#lobby').hidden = true; $('#game').hidden = false;
    SS.set('ruletka.in', S.code);
    const u = new URL(location.href); u.searchParams.set('stol', S.code);
    history.replaceState(null, '', u);
    $('#codeLabel').textContent = S.code;
    keepAwake();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); if (!isHost) clientWatch(); } });
    requestAnimationFrame(frame);
    if (isHost && S.order.length === 1) setTimeout(() => toast('Stół otwarty. Wyślij chłopakom link (przycisk u góry).'), 600);
  }
  function shareLink() {
    const u = new URL(location.href); u.search = ''; u.searchParams.set('stol', S.code);
    const url = u.toString(), text = `Ruletka, stół ${S.code}. Siadaj:`;
    if (navigator.share) { navigator.share({ title: 'Ruletka', text, url }).catch(() => {}); return; }
    const done = () => toast('Link do stołu skopiowany');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, () => prompt('Skopiuj link do stołu:', url));
    else prompt('Skopiuj link do stołu:', url);
  }

  // ---------- budowa stołu i koła ----------
  const cells = new Map();
  function mkCell(parent, k, label, cls, col, row) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'cell ' + cls; b.dataset.k = k;
    if (col) b.style.gridColumn = col; if (row) b.style.gridRow = row;
    const t = document.createElement('span'); t.className = 't'; t.textContent = label; b.appendChild(t);
    const dots = document.createElement('span'); dots.className = 'dots'; b.appendChild(dots);
    parent.appendChild(b); cells.set(k, { el: b, dots, chip: null, sig: '' });
    return b;
  }
  function buildBoard() {
    const board = $('#board'), out = $('#outside');
    const corner = (row, txt) => { const d = document.createElement('div'); d.className = 'cell corner side'; d.style.gridColumn = '1'; d.style.gridRow = row; d.textContent = txt; board.appendChild(d); };
    corner('1', '◆');
    mkCell(board, 'n0', '0', 'zero', '2 / 5', '1');
    for (let n = 1; n <= 36; n++) mkCell(board, 'n' + n, String(n), colorOf(n), String(((n - 1) % 3) + 2), String(Math.ceil(n / 3) + 1));
    mkCell(board, 'd1', '1–12', 'side doz', '1', '2 / 6');
    mkCell(board, 'd2', '13–24', 'side doz', '1', '6 / 10');
    mkCell(board, 'd3', '25–36', 'side doz', '1', '10 / 14');
    corner('14', 'kol.');
    ['c1', 'c2', 'c3'].forEach((k, i) => mkCell(board, k, '2:1', 'side', String(i + 2), '14'));
    [['low', '1–18', 'side'], ['even', 'Parzyste', 'side'], ['red', 'Czerwone', 'red'], ['black', 'Czarne', 'black'], ['odd', 'Nieparzyste', 'side'], ['high', '19–36', 'side']]
      .forEach(([k, l, c]) => mkCell(out, k, l, c));
    const tap = (e) => {
      const b = e.target.closest('.cell[data-k]'); if (!b || !S) return;
      Snd.ensure();
      if (S.phase !== 'bets') return;
      const p = myP(); if (!p) return;
      if (p.balance < chipSel) {
        const lower = [...CHIPS].reverse().find((c) => c <= p.balance);
        if (!lower) return toast(Object.keys(p.bets).length ? 'Wszystko już leży na stole' : 'Pusto w kieszeni. Bierz dolewkę.');
        chipSel = lower; renderRail();
      }
      Snd.chip(); buzz(8);
      send({ t: 'bet', k: b.dataset.k, a: chipSel });
    };
    board.addEventListener('click', tap); out.addEventListener('click', tap);

    const chips = $('#chips');
    CHIPS.forEach((v) => {
      const c = document.createElement('button'); c.type = 'button'; c.className = 'chip'; c.dataset.v = v; c.textContent = v; c.style.setProperty('--c', CHIP_COL[v]);
      c.addEventListener('click', () => { chipSel = v; LS.set('ruletka.chip', v); Snd.ensure(); Snd.chip(); renderRail(); });
      chips.appendChild(c);
    });
  }

  const STEP = 360 / 37;
  const pocketAngle = (n) => ORDER.indexOf(n) * STEP;
  let wheelRot = null, ball = null;
  function buildWheel() {
    const NS = 'http://www.w3.org/2000/svg', svg = $('#wheel');
    const el = (n, a, parent) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (parent) parent.appendChild(e); return e; };
    const P = (r, a) => { const t = (a * Math.PI) / 180; return `${(r * Math.sin(t)).toFixed(3)} ${(-r * Math.cos(t)).toFixed(3)}`; };
    const wedge = (parent, r1, r2, a0, a1, fill) => el('path', { d: `M${P(r1, a0)} A${r1} ${r1} 0 0 1 ${P(r1, a1)} L${P(r2, a1)} A${r2} ${r2} 0 0 0 ${P(r2, a0)}Z`, fill }, parent);
    svg.innerHTML = `<defs>
      <radialGradient id="gCone" cx="38%" cy="32%"><stop offset="0" stop-color="#f6e2a8"/><stop offset=".55" stop-color="#b98f45"/><stop offset="1" stop-color="#5a4520"/></radialGradient>
      <linearGradient id="gRim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f3dc9d"/><stop offset=".5" stop-color="#8a6c33"/><stop offset="1" stop-color="#e6c880"/></linearGradient>
      <radialGradient id="gWood"><stop offset=".78" stop-color="#4a2c19"/><stop offset=".9" stop-color="#2c1a0f"/><stop offset="1" stop-color="#170d07"/></radialGradient>
      <radialGradient id="gBall" cx="35%" cy="30%"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#b3ad9f"/></radialGradient>
      <radialGradient id="gGloss" cx="30%" cy="22%" r="80%"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></radialGradient>
    </defs>`;
    el('circle', { r: 99.5, fill: 'url(#gRim)' }, svg);
    el('circle', { r: 96, fill: 'url(#gWood)' }, svg);
    el('circle', { r: 82.5, fill: '#0c0b0a' }, svg);
    wheelRot = el('g', {}, svg);
    const fill = { green: '#1e8a55', red: '#a81f2c', black: '#161413' }, deep = { green: '#156840', red: '#7c1620', black: '#0d0c0b' };
    ORDER.forEach((n, i) => {
      const a0 = (i - 0.5) * STEP, a1 = (i + 0.5) * STEP, c = colorOf(n);
      wedge(wheelRot, 82, 58, a0, a1, fill[c]);
      wedge(wheelRot, 58, 42, a0, a1, deep[c]);
      el('line', { x1: 0, y1: -42, x2: 0, y2: -82, transform: `rotate(${a1.toFixed(3)})`, stroke: '#cda75e', 'stroke-width': 0.55, opacity: 0.85 }, wheelRot);
      const t = el('text', { transform: `rotate(${(i * STEP).toFixed(3)}) translate(0,-69.5)`, 'text-anchor': 'middle', 'dominant-baseline': 'central', class: 'wnum' }, wheelRot);
      t.textContent = n;
    });
    el('circle', { r: 58, fill: 'none', stroke: '#cda75e', 'stroke-width': 0.7 }, wheelRot);
    el('circle', { r: 82, fill: 'none', stroke: '#cda75e', 'stroke-width': 0.9 }, wheelRot);
    el('circle', { r: 42, fill: 'url(#gCone)', stroke: '#5a4520', 'stroke-width': 0.6 }, wheelRot);
    for (let i = 0; i < 4; i++) el('rect', { x: -1.7, y: -31, width: 3.4, height: 31, rx: 1.7, fill: '#edd391', stroke: '#6b5326', 'stroke-width': 0.4, transform: `rotate(${i * 90 + 45})` }, wheelRot);
    for (let i = 0; i < 4; i++) el('circle', { cx: 0, cy: -31, r: 3.1, fill: '#f6e2a8', stroke: '#6b5326', 'stroke-width': 0.4, transform: `rotate(${i * 90 + 45})` }, wheelRot);
    el('circle', { r: 9.5, fill: '#f6e2a8', stroke: '#6b5326', 'stroke-width': 0.8 }, wheelRot);
    el('circle', { r: 4, fill: '#b98f45' }, wheelRot);
    ball = el('circle', { r: 3.5, fill: 'url(#gBall)', stroke: '#6d685d', 'stroke-width': 0.3 }, svg);
    el('circle', { r: 96, fill: 'url(#gGloss)', 'pointer-events': 'none' }, svg);
  }

  // ---------- pętla animacji ----------
  const R_TRACK = 89, R_POCKET = 50;
  function bounce(x) { // easeOutBounce
    const n = 7.5625, d = 2.75;
    if (x < 1 / d) return n * x * x;
    if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
    if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375;
    return n * (x -= 2.625 / d) * x + 0.984375;
  }
  let lastSlot = 0, lastTick = 0, clockTxt = '';
  function frame() {
    requestAnimationFrame(frame);
    if (!S || document.hidden) return;
    const T = now();
    const wheelA = -((T * 0.024) % 360);
    wheelRot.setAttribute('transform', `rotate(${wheelA.toFixed(2)})`);
    let rel = null, r = R_POCKET;
    if (S.phase === 'spin' && S.result != null) {
      const u = Math.min(1, Math.max(0, (T - S.spinStart) / BALL_MS));
      rel = pocketAngle(S.result) - 360 * 5.5 * Math.pow(1 - u, 3);
      r = u < 0.72 ? R_TRACK : R_TRACK - (R_TRACK - R_POCKET) * bounce((u - 0.72) / 0.28);
      const slot = Math.floor(rel / STEP);
      if (slot !== lastSlot && u < 0.985 && T - lastTick > 55) { Snd.tick(); lastTick = T; }
      lastSlot = slot;
    } else if (S.last != null) rel = pocketAngle(S.last);
    if (rel == null) ball.setAttribute('opacity', '0');
    else {
      const a = ((wheelA + rel) * Math.PI) / 180;
      ball.setAttribute('opacity', '1');
      ball.setAttribute('cx', (r * Math.sin(a)).toFixed(2)); ball.setAttribute('cy', (-r * Math.cos(a)).toFixed(2));
    }
    // zegar zakładów
    let txt = '', frac = 0, urgent = false;
    if (S.phase === 'bets' && S.deadline != null) {
      const left = Math.max(0, S.deadline - T);
      txt = String(Math.ceil(left / 1000)); frac = Math.min(1, left / S.betMs); urgent = left <= 5000;
    }
    if (txt !== clockTxt) {
      if (urgent && txt && txt !== '0' && clockTxt) Snd.blip(880, 0.05, 'sine', 0.05);
      clockTxt = txt; $('#phaseClock').textContent = txt ? txt + ' s' : '';
      $('#phase').classList.toggle('urgent', urgent);
    }
    $('#phaseFill').style.width = (frac * 100).toFixed(1) + '%';
  }

  // ---------- rysowanie stanu ----------
  let prevPhase = null, prevRound = 0;
  function render() {
    if (!S || !inGame) return;
    document.body.dataset.phase = S.phase;
    document.documentElement.style.setProperty('--me', (myP() || {}).color || '#e8c15a');
    renderPhase(); renderPlayers(); renderBoard(); renderRail(); renderHistory(); renderStage(); renderNet();
    if ($('#menu').open) renderMenu();
    if (prevPhase && prevPhase !== S.phase) {
      if (S.phase === 'spin') { Snd.close(); $('#menu').open && $('#menu').close(); }
      if (S.phase === 'result') {
        const p = myP();
        if (p && p.stake) { if (p.net > 0) { Snd.win(); buzz([40, 60, 40, 60, 120]); } else if (p.net < 0) Snd.lose(); }
      }
    }
    prevPhase = S.phase; prevRound = S.round;
  }
  function renderPhase() {
    const t = $('#phaseText'), btn = $('#spinNow');
    if (S.phase === 'bets') t.textContent = S.deadline == null ? (S.order.length < 2 && isHost ? 'Czekamy na graczy. Można już stawiać' : 'Stawiajcie zakłady') : 'Zakłady';
    else if (S.phase === 'spin') t.textContent = 'Koniec zakładów';
    else t.textContent = `Wypadło ${S.result} · ${colorName[colorOf(S.result)]}`;
    btn.hidden = !(isHost && S.phase === 'bets' && anyBets());
  }
  function renderPlayers() {
    const box = $('#players'); box.textContent = '';
    const ids = [...S.order].sort((a, b) => score(S.players[b]) - score(S.players[a]));
    for (const id of ids) {
      const p = S.players[id], d = document.createElement('div');
      d.className = 'plaque' + (id === me.id ? ' me' : '') + (p.online ? '' : ' off');
      d.style.setProperty('--c', p.color);
      const pc = document.createElement('span'); pc.className = 'pc'; pc.textContent = (p.name[0] || '?').toUpperCase();
      const pn = document.createElement('span'); pn.className = 'pn'; pn.textContent = p.name + (id === S.hostId ? ' ★' : '');
      const pb = document.createElement('span'); pb.className = 'pb'; pb.textContent = fmt(p.balance);
      const st = S.phase === 'result' ? 0 : sum(p.bets);
      if (st) { const s = document.createElement('small'); s.textContent = 'gra ' + fmt(st); pb.appendChild(s); }
      d.append(pc, pn, pb); box.appendChild(d);
    }
  }
  function renderBoard() {
    const res = S.phase === 'result' ? S.result : null;
    for (const [k, c] of cells) {
      const mine = (myP() && myP().bets[k]) || 0;
      const others = S.order.filter((id) => id !== me.id && S.players[id].bets[k]);
      const hit = res != null && wins(k, res);
      const sig = mine + '|' + others.map((id) => S.players[id].color).join(',') + '|' + (res == null ? '' : hit ? 'h' : 'd');
      if (sig === c.sig) continue; c.sig = sig;
      if (mine) {
        if (!c.chip) { c.chip = document.createElement('span'); c.chip.className = 'mychip'; c.el.appendChild(c.chip); }
        c.chip.textContent = fmtShort(mine);
      } else if (c.chip) { c.chip.remove(); c.chip = null; }
      c.dots.textContent = '';
      others.slice(0, 4).forEach((id) => { const d = document.createElement('i'); d.className = 'dot'; d.style.setProperty('--c', S.players[id].color); c.dots.appendChild(d); });
      if (others.length > 4) { const m = document.createElement('span'); m.className = 'more'; m.textContent = '+' + (others.length - 4); c.dots.appendChild(m); }
      c.el.classList.toggle('hit', hit && (k[0] === 'n' || !!mine || others.length > 0));
      c.el.classList.toggle('dim', res != null && !hit);
    }
  }
  function renderRail() {
    const p = myP(); if (!p) return;
    const open = S.phase === 'bets', has = Object.keys(p.bets).length > 0;
    $('#balance').textContent = fmt(p.balance);
    $('#onTable').textContent = fmt(S.phase === 'result' ? 0 : sum(p.bets));
    $('#undoBtn').disabled = !(open && logLen(p));
    $('#clearBtn').disabled = !(open && has);
    $('#rebetBtn').disabled = !(open && !has && prevSum(p) > 0 && prevSum(p) <= p.balance);
    const broke = open && p.balance < CHIPS[0] && !has;
    $('#rebuyBtn').hidden = !broke; $('#chips').hidden = broke;
    $('#rebuyBtn').textContent = `Dolewka +${fmt(START)}` + (p.rebuys ? ` (to już ${p.rebuys + 1}.)` : '');
    document.querySelectorAll('#chips .chip').forEach((c) => {
      const v = +c.dataset.v; c.classList.toggle('sel', v === chipSel); c.disabled = p.balance < v;
    });
  }
  function renderHistory() {
    const h = $('#history'); const sig = S.history.join(',');
    if (h.dataset.sig === sig) return; h.dataset.sig = sig; h.textContent = '';
    S.history.slice(0, 12).forEach((n) => { const s = document.createElement('span'); s.className = 'hn ' + colorOf(n); s.textContent = n; h.appendChild(s); });
  }
  function renderStage() {
    const call = $('#call'), nets = $('#nets');
    const sig = S.phase + '|' + S.round + '|' + (S.phase === 'bets' ? S.last : '');
    if (call.dataset.sig === sig) return; call.dataset.sig = sig;
    call.textContent = ''; nets.textContent = '';
    const say = (txt, big) => { const d = document.createElement('div'); d.className = 'say' + (big ? ' big' : ''); d.textContent = txt; call.appendChild(d); return d; };
    if (S.phase === 'spin') { say('Rien ne va plus'); say('Koniec zakładów', true); return; }
    if (S.phase === 'bets') { say(S.last == null ? 'Pierwszy żeton startuje zegar' : `Ostatnio: ${S.last} ${colorName[colorOf(S.last)]}`); say('Stawiajcie zakłady', true); return; }
    const n = S.result, c = colorOf(n);
    const num = document.createElement('div'); num.className = 'num ' + c; num.textContent = n; call.appendChild(num);
    say(colorName[c] + (n ? (n % 2 ? ' · nieparzyste' : ' · parzyste') : ''));
    const p = myP(), mine = document.createElement('div');
    if (p && p.stake) { mine.className = 'mine ' + (p.net > 0 ? 'plus' : p.net < 0 ? 'minus' : 'zero'); mine.textContent = p.net === 0 ? 'Na zero' : signed(p.net); }
    else { mine.className = 'mine zero'; mine.textContent = 'Nie grałeś'; }
    call.appendChild(mine);
    S.order.map((id) => S.players[id]).filter((q) => q.stake).sort((a, b) => b.net - a.net).forEach((q) => {
      const li = document.createElement('li'); li.style.setProperty('--c', q.color);
      const i = document.createElement('i'), s = document.createElement('span'), b = document.createElement('b');
      s.textContent = q.name; b.textContent = signed(q.net); b.className = q.net > 0 ? 'plus' : q.net < 0 ? 'minus' : '';
      li.append(i, s, b); nets.appendChild(li);
    });
  }
  function renderNet() {
    const bar = $('#netbar'); if (!bar || !inGame) return;
    const txt = {
      ok: '', lost: 'Brak połączenia z internetem. Łączę ponownie…', nohost: 'Gospodarz nie odpowiada. Czekam, aż wróci…',
      dup: 'Ten stół masz otwarty w innej karcie.', taken: 'Ten stół prowadzisz teraz w innej karcie. Tutaj gra stoi.',
    }[Net.status] || '';
    bar.hidden = !txt; bar.textContent = txt;
    if (Net.status === 'dup') {
      const b = document.createElement('button'); b.textContent = 'Graj tutaj';
      b.addEventListener('click', () => { Net.stopped = false; setStatus('ok'); sendJoin(); });
      bar.appendChild(b);
    }
  }
  function renderMenu() {
    const t = $('#rank'); t.textContent = '';
    const head = t.insertRow(); ['#', 'Gracz', 'Saldo', 'Dolewki', 'Wynik'].forEach((h) => { const th = document.createElement('th'); th.textContent = h; head.appendChild(th); });
    [...S.order].map((id) => S.players[id]).sort((a, b) => score(b) - score(a)).forEach((p, i) => {
      const r = t.insertRow(), sc = score(p);
      r.insertCell().textContent = i + 1;
      const n = r.insertCell(), dot = document.createElement('i'); dot.style.setProperty('--c', p.color);
      n.append(dot, document.createTextNode(p.name + (p.id === me.id ? ' (ty)' : '') + (p.online ? '' : ' · offline')));
      r.insertCell().textContent = fmt(equity(p));
      r.insertCell().textContent = p.rebuys || '–';
      const s = r.insertCell(); s.textContent = signed(sc); s.className = 'sc ' + (sc > 0 ? 'plus' : sc < 0 ? 'minus' : '');
    });
    $('#betMsOpt').hidden = !isHost; $('#resetBtn').hidden = !isHost;
    $('#betMs').value = String(S.betMs);
    $('#sndToggle').checked = Snd.on;
    $('#hostNote').textContent = (isHost
      ? 'Jesteś gospodarzem: stół działa, dopóki masz otwartą tę kartę. Nie gaś ekranu.'
      : 'Stół prowadzi gospodarz (★). Gdy zamknie kartę, gra czeka na jego powrót.')
      + ` Łącza: ${Net.links.filter((l) => l.up).length} z ${Net.links.length}.`;
  }

  let toastT = null;
  function toast(msg) {
    const t = $('#toast'); if (!t) return;
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600);
  }

  // ---------- przyciski ----------
  function bindGame() {
    $('#undoBtn').addEventListener('click', () => send({ t: 'undo' }));
    $('#clearBtn').addEventListener('click', () => send({ t: 'clear' }));
    $('#rebetBtn').addEventListener('click', () => { Snd.chip(); send({ t: 'rebet' }); });
    $('#rebuyBtn').addEventListener('click', () => { send({ t: 'rebuy' }); toast('Dolewka wzięta. Zapisane w tabeli wstydu.'); });
    $('#spinNow').addEventListener('click', () => Host.spinNow());
    $('#shareBtn').addEventListener('click', shareLink);
    $('#shareBtn2').addEventListener('click', () => { $('#menu').close(); shareLink(); });
    $('#menuBtn').addEventListener('click', () => { renderMenu(); $('#menu').showModal(); });
    $('#menuClose').addEventListener('click', () => $('#menu').close());
    $('#menu').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
    $('#betMs').addEventListener('change', (e) => { if (isHost) Host.setBetMs(+e.target.value); });
    $('#sndToggle').addEventListener('change', (e) => { Snd.on = e.target.checked; LS.set('ruletka.snd', Snd.on); if (Snd.on) { Snd.ensure(); Snd.chip(); } });
    $('#resetBtn').addEventListener('click', () => { if (isHost && confirm('Wszyscy wracają do 1 000 żetonów, a historia i dolewki znikają. Na pewno?')) { Host.resetTable(); $('#menu').close(); } });
    $('#leaveBtn').addEventListener('click', () => {
      if (isHost && !confirm('Jesteś gospodarzem. Jak wstaniesz, stół zamyka się dla wszystkich. Na pewno?')) return;
      SS.del('ruletka.in');
      if (isHost) { LS.del('ruletka.host'); Host.close(); }
      else pub(TOPIC(Net.code) + '/a', { t: 'bye', id: me.id, ss: Net.sess }, 0);
      setTimeout(() => { location.href = location.pathname; }, 400); // chwila na wysłanie pożegnania
    });
  }

  buildBoard(); buildWheel(); bindGame(); initLobby();
})();
