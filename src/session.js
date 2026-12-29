import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Cookies from 'js-cookie';
import Peer from 'peerjs';

// Shared "play with friends" sessions, with no server of our own.
//
// Every player's browser keeps a full copy of the session (each player's name
// and submitted guesses) in localStorage. Whoever has the page open claims a
// fixed PeerJS id derived from the room, and becomes the hub everyone else
// connects to directly over WebRTC. When that hub leaves, the id frees up and
// the next browser to retry claims it and carries on from its own copy, so the
// room survives as long as anyone comes back to it.
//
// PeerJS's free public broker is only used to set up connections; guesses go
// browser to browser.

const PEER_PREFIX = 'raemond-wordle-';
export const MAX_GUESSES = 6;
export const LOSS_SCORE = MAX_GUESSES + 1;
const ROUND_COUNTDOWN_MS = 3000;
const MAX_NAME_LENGTH = 20;

const HEARTBEAT_MS = 4000;
const STALE_MS = 13000;
const CONNECT_TIMEOUT_MS = 10000;

export const isWord = (word) => typeof word === 'string' && /^[a-z]{5}$/.test(word);
export const isRound = (round) => Number.isSafeInteger(round) && round >= 0 && round <= 1000000000;

export const playerOutcome = (player, word) => {
  const solvedAt = player.guesses.indexOf(word);
  if (solvedAt !== -1) return { done: true, solved: true, score: solvedAt + 1 };
  if (player.guesses.length >= MAX_GUESSES) return { done: true, solved: false, score: LOSS_SCORE };
  return { done: false, solved: false, score: MAX_GUESSES + 2 };
};

// Include every player in the room, even if they're on a different board.
// Only return totals to the UI so catching up never exposes future words.
export const sessionStandings = (session) => {
  const totals = new Map();
  for (const board of [session, ...(session.history || [])]) {
    for (const [id, player] of Object.entries(board.players)) {
      // Newest round first, so a rename keeps the player's earlier scores.
      if (!totals.has(id)) {
        totals.set(id, { id, name: player.name, rounds: 0, wins: 0, guesses: 0 });
      }
      const outcome = playerOutcome(player, board.word);
      if (!outcome.done) continue;
      const stats = totals.get(id);
      stats.rounds++;
      if (outcome.solved) stats.wins++;
      stats.guesses += outcome.score;
    }
  }

  const sorted = Array.from(totals.values(), stats => ({
    ...stats, average: stats.rounds ? stats.guesses / stats.rounds : null,
  })).sort((a, b) => (a.average ?? Infinity) - (b.average ?? Infinity)
    || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  let rank = null;
  return sorted.map((stats, index) => {
    if (stats.average !== sorted[index - 1]?.average) rank = index + 1;
    return { ...stats, rank: stats.rounds ? rank : null };
  });
};

const storage = {
  get(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  },
  set(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (e) {
      // Private mode or storage disabled: the session still works, it just
      // won't survive a reload on this device.
    }
  },
};

const randomId = (length) => {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
};

export const newRoomId = () => randomId(10);

export const isValidRoomId = (room) => typeof room === 'string' && /^[a-z0-9]{6,20}$/.test(room);

export const getPlayerId = () => {
  let id = storage.get('wordle-player-id');
  if (!id || !/^[a-z0-9]{8,20}$/.test(id)) {
    id = randomId(12);
    storage.set('wordle-player-id', id);
  }
  return id;
};

export const getSavedName = () => cleanName(storage.get('wordle-player-name'));
export const saveName = (name) => storage.set('wordle-player-name', name);

export const cleanName = (name) => (typeof name === 'string' ? name.trim().slice(0, MAX_NAME_LENGTH) : '');

// Anything arriving from another browser is untrusted: keep only well-formed players.
const cleanPlayer = (player) => {
  if (!player || typeof player !== 'object' || !Array.isArray(player.guesses)) {
    return null;
  }
  const guesses = player.guesses.filter(isWord).slice(0, MAX_GUESSES);
  const updated = Number.isFinite(player.updated) ? player.updated : 0;
  return { name: cleanName(player.name), guesses, updated };
};

export const cleanSession = (session) => {
  const players = {};
  if (session && typeof session === 'object' && session.players && typeof session.players === 'object') {
    Object.entries(session.players).slice(0, 50).forEach(([id, player]) => {
      const clean = cleanPlayer(player);
      if (clean && /^[a-z0-9]{8,20}$/.test(id)) {
        players[id] = clean;
      }
    });
  }
  return { players };
};

// Guesses only ever grow, so for each player the copy with more guesses wins;
// on a tie the more recently updated one does (that's how name changes spread).
// Returns `current` itself when nothing changed, so React can skip re-rendering.
export const mergeSessions = (current, incoming) => {
  let players = null;
  Object.entries(incoming.players).forEach(([id, theirs]) => {
    const ours = current.players[id];
    const theirsIsNewer = !ours
      || theirs.guesses.length > ours.guesses.length
      || (theirs.guesses.length === ours.guesses.length && theirs.updated > ours.updated);
    if (theirsIsNewer) {
      players = players || { ...current.players };
      players[id] = theirs;
    }
  });
  return players ? { ...current, players } : current;
};

// The room is the stable PeerJS address. A round identifies one board in it.
// Concurrent starts converge on the same board regardless of delivery order.
export const mergeRound = (current, incoming) => {
  if (!incoming || typeof incoming !== 'object' || !incoming.players || typeof incoming.players !== 'object') return current;
  const { word, round } = incoming;
  // Only original, unversioned rooms can accept the old players-only payload.
  if (round === undefined && word === undefined && current.round === 0) {
    return mergeSessions(current, cleanSession(incoming));
  }
  if (!isRound(round) || !isWord(word)) return current;
  if (round === current.round && word === current.word) {
    return mergeSessions(current, cleanSession(incoming));
  }
  if (round < current.round || (round === current.round && word < current.word)) return current;
  // Only the first packet for a board sets the deadline. Relays, reloads and
  // late arrivals share it, and a fast peer clock can't stall a player.
  const next = { word, round, startedBy: cleanName(incoming.startedBy), ...cleanSession(incoming) };
  if (Number.isSafeInteger(incoming.opensAt)) {
    next.opensAt = Math.min(incoming.opensAt, Date.now() + ROUND_COUNTDOWN_MS);
  }
  return next;
};

// Keep the latest board live. Older packets (including a player's last
// guess in flight during a round change) can only update archived boards.
// Snapshots never contain nested history. Keep references stable on replay
// so relaying a peer's copy doesn't start an endless broadcast loop.
export const mergeRoom = (current, incoming) => {
  const live = mergeRound(current, incoming);
  if (!isRound(incoming?.round) || !isWord(incoming.word) || !incoming.players) return live;
  const previous = current.history || [];
  const updates = Array.isArray(incoming.history) ? incoming.history : [];
  if (live.round === current.round && incoming.round === live.round && !updates.length) {
    return live === current || !previous.length ? live : { ...live, history: previous };
  }

  const byRound = new Map(previous.map(board => [board.round, board]));
  const archive = (board) => {
    if (!isRound(board?.round) || board.round >= live.round || !isWord(board.word)
        || !board.players || typeof board.players !== 'object') return;
    const { word, round } = board;
    const saved = byRound.get(round);
    if (saved && saved.word > word) return;
    const { players } = cleanSession(board);
    // Opening the original URL while joining a later round doesn't make
    // someone a participant in the first round.
    for (const id of Object.keys(players)) {
      if (!players[id].guesses.length) delete players[id];
    }
    const snapshot = { word, round, players };
    byRound.set(round, saved?.word === word ? mergeSessions(saved, snapshot) : snapshot);
  };
  archive(current);
  archive(incoming);
  updates.forEach(archive);
  if (byRound.size === previous.length && previous.every(board => byRound.get(board.round) === board)) {
    return !previous.length || live.history === previous ? live : { ...live, history: previous };
  }
  return { ...live, history: Array.from(byRound.values()).sort((a, b) => b.round - a.round) };
};

const boardKey = (room, { round, word }) => `${room}-${round}-${word}`;

const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const loadBoard = ({ room, word, round, result, invited }, playerId, name) => {
  const key = boardKey(room, { round, word });
  const stored = parseJson(storage.get(`wordle-room-${room}`));
  let session = { word, round, players: {} };
  // The URL always seeds the original round. A result may be from any
  // later round, and local storage or another player may be further ahead.
  const sources = [Cookies.get(key), storage.get(`wordle-guesses-${key}`)];
  if (round === 0) sources.push(Cookies.get(word), storage.get(`wordle-guesses-${word}`));
  for (const source of sources) {
    const player = cleanPlayer({ guesses: parseJson(source), name });
    if (player) session = mergeSessions(session, { players: { [playerId]: player } });
  }
  if (result) session = mergeRoom(session, { word, round, ...result });
  session = mergeRoom(session, stored);
  session = withPlayer(session, playerId, name);

  // A fresh invite starts at the original URL until the first peer sends
  // the room. Returning players can be midway through an earlier board.
  const saved = stored?.playingRound ?? stored?.round;
  const resume = session.history?.find(board => board.round === saved);
  const fresh = invited && (!stored || stored.playingRound === null)
    && !result && !session.players[playerId].guesses.length;
  return {
    session,
    playingRound: fresh ? null : resume?.round ?? session.round,
    returnRound: resume && isRound(stored?.returnRound) ? stored.returnRound : null,
    drafts: parseJson(storage.get(`wordle-drafts-${room}-${playerId}`)) || {},
  };
};

const withPlayer = (session, id, name, guesses = session.players[id]?.guesses || []) => {
  const mine = session.players[id];
  if (mine && mine.name === name && mine.guesses === guesses) return session;
  const player = { name, guesses, updated: Date.now() };
  return { ...session, players: { ...session.players, [id]: player } };
};

// Continue to import results from links shared by earlier versions.
export const decodeResult = (text) => {
  try {
    const data = JSON.parse(text);
    if (!/^[a-z0-9]{8,20}$/.test(data.id)) {
      return null;
    }
    const player = cleanPlayer({ name: data.n, guesses: data.g, updated: 0 });
    if (!player) return null;
    const result = { players: { [data.id]: player } };
    if (data.round === undefined && data.word === undefined) return result;
    if (!isRound(data.round) || !isWord(data.word)) return null;
    return { ...result, word: data.word, round: data.round };
  } catch (e) {
    return null;
  }
};

export class RoomConnection {
  constructor(room, playerId, callbacks) {
    this.room = room;
    this.playerId = playerId;
    this.callbacks = callbacks; // { getSession, onSession, onStatus, onOnline }
    this.generation = 0;
    this.peer = null;
    this.hostConn = null;
    this.clients = new Map(); // conn.peer -> { conn, playerId, lastSeen }
    this.hostLastSeen = 0;
    this.timer = null;
    this.deadline = Infinity;
    this.attempts = 0;
    this.suspended = false;
    this.status = 'connecting';
    this.heartbeat = setInterval(() => this.tick(), HEARTBEAT_MS);
  }

  setStatus(status) {
    this.status = status;
    this.callbacks.onStatus(status);
  }

  // Only one handshake timeout or retry may be pending at a time. The
  // heartbeat also checks the deadline in case a browser delays the timer.
  schedule(delay = CONNECT_TIMEOUT_MS) {
    clearTimeout(this.timer);
    this.deadline = Date.now() + delay;
    this.timer = setTimeout(() => this.onDeadline(), delay);
  }

  onDeadline() {
    // A pending peer timed out. Without one, the retry delay has elapsed.
    if (this.peer) this.retry();
    else this.start();
  }

  start() {
    if (this.stopped) return;
    this.teardown();
    const generation = this.generation;
    const current = () => generation === this.generation && !this.stopped;
    if (!this.attempts) this.setStatus('connecting');
    this.schedule();

    // Try to be the hub first; if someone already is, join them instead.
    const peer = new Peer(PEER_PREFIX + this.room, { debug: 0 });
    this.peer = peer;
    peer.on('open', () => {
      if (!current()) return;
      clearTimeout(this.timer);
      this.role = 'host';
      this.attempts = 0;
      this.setStatus('connected');
      this.publishOnline();
    });
    peer.on('connection', (conn) => {
      if (current()) this.acceptClient(conn, current);
    });
    peer.on('error', (err) => {
      if (!current()) return;
      // One failed incoming WebRTC connection must not evict the whole room.
      if (this.role === 'host' && ['webrtc', 'peer-unavailable'].includes(err.type)) return;
      if (err.type === 'unavailable-id') {
        this.generation++;
        peer.destroy();
        this.joinHost(this.generation);
      } else {
        this.retry();
      }
    });
    peer.on('disconnected', () => {
      // Lost the broker: nobody new can find us, so start over.
      if (current()) this.retry();
    });
  }

  joinHost(generation) {
    const current = () => generation === this.generation && !this.stopped;
    this.schedule();
    const peer = new Peer(PEER_PREFIX + 'client-' + randomId(16), { debug: 0 });
    this.peer = peer;
    this.role = 'client';
    peer.on('open', () => {
      if (!current()) return;
      this.schedule();
      const conn = peer.connect(PEER_PREFIX + this.room, { reliable: true });
      if (!current()) return;
      if (!conn) return this.retry(true);
      this.hostConn = conn;
      conn.on('open', () => {
        if (!current()) return;
        clearTimeout(this.timer);
        this.attempts = 0;
        this.hostLastSeen = Date.now();
        this.setStatus('connected');
        conn.send({ t: 'hello', playerId: this.playerId });
        conn.send({ t: 'state', session: this.callbacks.getSession() });
      });
      conn.on('data', (msg) => {
        if (!current()) return;
        this.hostLastSeen = Date.now();
        this.receive(msg);
      });
      conn.on('close', () => {
        if (current()) this.retry(true);
      });
      conn.on('error', () => {
        if (current()) this.retry(true);
      });
    });
    peer.on('error', (err) => {
      // An established data channel can outlive the signaling socket.
      if (!current()) return;
      if (this.hostConn?.open && ['network', 'socket-error', 'socket-closed'].includes(err.type)) return;
      this.retry(true);
    });
    peer.on('disconnected', () => {
      if (current() && this.status !== 'connected') this.retry();
    });
  }

  acceptClient(conn, current) {
    conn.on('open', () => {
      if (!current()) return conn.close();
      this.clients.set(conn.peer, { conn, playerId: null, lastSeen: Date.now() });
      conn.send({ t: 'state', session: this.callbacks.getSession() });
      this.publishOnline();
    });
    conn.on('data', (msg) => {
      const client = this.clients.get(conn.peer);
      if (!current() || client?.conn !== conn) return;
      client.lastSeen = Date.now();
      if (msg && msg.t === 'hello' && typeof msg.playerId === 'string') {
        client.playerId = msg.playerId;
        this.publishOnline();
      }
      this.receive(msg);
    });
    const drop = () => {
      if (this.clients.get(conn.peer)?.conn === conn) {
        this.clients.delete(conn.peer);
        this.publishOnline();
      }
    };
    conn.on('close', drop);
    conn.on('error', drop);
  }

  receive(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'state') {
      this.callbacks.onSession(msg.session);
    } else if (this.role === 'client' && msg.t === 'online' && Array.isArray(msg.ids)) {
      this.callbacks.onOnline(msg.ids.filter((id) => typeof id === 'string'));
    }
  }

  publishOnline() {
    if (this.role !== 'host') return;
    const ids = [this.playerId];
    this.clients.forEach((client) => {
      if (client.playerId && !ids.includes(client.playerId)) ids.push(client.playerId);
    });
    this.callbacks.onOnline(ids);
    this.clients.forEach(({ conn }) => conn.open && conn.send({ t: 'online', ids }));
  }

  // Called whenever our copy of the session changes. The hub passes it on to
  // everyone; a client sends it to the hub, which merges and passes it on.
  sendSession(session) {
    const msg = { t: 'state', session };
    if (this.role === 'host') {
      this.clients.forEach(({ conn }) => conn.open && conn.send(msg));
    } else if (this.hostConn && this.hostConn.open) {
      this.hostConn.send(msg);
    }
  }

  tick() {
    if (this.stopped || this.suspended) return;
    const now = Date.now();
    // An online event isn't guaranteed after a brief network change.
    if (this.status === 'offline') {
      if (navigator.onLine !== false) this.reconnect();
      return;
    }
    if (this.status !== 'connected') {
      if (now >= this.deadline) this.onDeadline();
      return;
    }
    if (this.role === 'host') {
      if (!this.peer.open || this.peer.disconnected) return this.retry(true);
      this.clients.forEach((client, key) => {
        if (!client.conn.open || now - client.lastSeen > STALE_MS) {
          client.conn.close();
          this.clients.delete(key);
          this.publishOnline();
        } else {
          client.conn.send({ t: 'ping' });
        }
      });
    } else if (!this.hostConn?.open || now - this.hostLastSeen > STALE_MS) {
      this.retry(true);
    } else {
      this.hostConn.send({ t: 'ping' });
    }
  }

  // `quick` is for "the hub went away": try to take over almost immediately,
  // with a little randomness so everyone left doesn't race for it at once.
  retry(quick = false) {
    this.teardown();
    this.setStatus('reconnecting');
    const base = quick && this.attempts === 0 ? 300 : Math.min(1000 * 2 ** this.attempts, 5000);
    this.attempts++;
    this.schedule(base + Math.random() * 1500);
  }

  // Losing the network is different from leaving the page. Keep checking
  // for connectivity even if the tab stays in the foreground the whole time.
  offline() {
    if (this.stopped || this.suspended) return;
    this.teardown();
    this.setStatus('offline');
  }

  reconnect() {
    if (this.stopped || this.status === 'connected') return;
    this.suspended = false;
    this.attempts = 0;
    this.start();
  }

  wake() {
    if (this.stopped) return;
    if (this.status === 'connected') return this.tick();
    if (this.peer && Date.now() < this.deadline) return;
    this.reconnect();
  }

  // Bumping the generation first means events fired by the peers we're about
  // to destroy are ignored instead of triggering another retry.
  teardown() {
    this.generation++;
    clearTimeout(this.timer);
    this.deadline = Infinity;
    this.role = null;
    this.clients.forEach(({ conn }) => conn.close());
    this.clients.clear();
    if (this.hostConn) this.hostConn.close();
    this.hostConn = null;
    if (this.peer) this.peer.destroy();
    this.peer = null;
    this.callbacks.onOnline([]);
  }

  // Page hidden for good (or put in the back/forward cache): let go of the
  // room id so someone else can take over. wake() picks it back up.
  suspend() {
    if (this.stopped) return;
    this.suspended = true;
    this.teardown();
    this.setStatus('reconnecting');
  }

  stop() {
    this.stopped = true;
    clearInterval(this.heartbeat);
    this.teardown();
  }
}

// The shared room always tracks the newest round. Each browser chooses
// which board to play, without sending its selection or draft to peers.
const boardFor = (session, round) => {
  if (round === session.round || round === null) return session;
  return session.history?.find(board => board.round === round) || session;
};

const updateBoard = (session, board) => {
  if (board.round === session.round) return board;
  return { ...session, history: session.history.map(item => item.round === board.round ? board : item) };
};

export const useRoomSession = (game, playerId, initialName) => {
  const { room } = game;
  const [state, setState] = useState(() =>
    loadBoard(game, playerId, initialName || `Guest ${playerId.slice(-4).toUpperCase()}`));
  const { session, playingRound, returnRound, drafts } = state;
  const standings = useMemo(() => sessionStandings(session), [session]);
  const board = boardFor(session, playingRound);
  const name = session.players[playerId].name;
  // Empty entries are omitted from shared history, including when someone
  // is still typing their first guess as the room moves ahead.
  const mine = board.players[playerId] || { name, guesses: [] };
  const guesses = mine.guesses;
  const [status, setStatus] = useState('connecting');
  const [online, setOnline] = useState([]);
  const sessionRef = useRef(session);
  const connectionRef = useRef(null);

  const merge = useCallback((incoming) => {
    setState(current => {
      const previous = current.session;
      const player = previous.players[playerId];
      let next = mergeRoom(previous, incoming);
      if (!next.players[playerId]) next = withPlayer(next, playerId, player.name);
      const joining = current.playingRound === null;
      if (next === previous && !joining) return current;
      const finished = current.playingRound === previous.round && playerOutcome(player, previous.word).done;
      const playingRound = joining || finished ? next.round : current.playingRound;
      return { ...current, session: next, playingRound };
    });
  }, [playerId]);

  const rename = (value) => {
    const name = cleanName(value);
    if (!name) return;
    saveName(name);
    setState(current => {
      const session = withPlayer(current.session, playerId, name);
      const board = boardFor(session, current.playingRound);
      return { ...current, session: updateBoard(session, withPlayer(board, playerId, name)) };
    });
  };

  const startRound = (word) => {
    const opensAt = Date.now() + ROUND_COUNTDOWN_MS;
    setState(current => {
      if (current.session.round !== board.round || current.session.word !== board.word) return current;
      const round = board.round + 1;
      const next = mergeRoom(current.session, { word, round, startedBy: name, opensAt, players: {} });
      return { ...current, session: withPlayer(next, playerId, name), playingRound: round };
    });
  };

  // A partial guess belongs to one board and attempt. Keep it out of the
  // shared session, even when switching boards or reloading mid-word.
  const key = boardKey(room, board);
  const draftKey = `${key}-${guesses.length}`;
  const draft = typeof drafts[draftKey] === 'string' ? drafts[draftKey] : '';
  const setDraft = value => setState(current => ({
    ...current, playingRound: board.round, drafts: { ...current.drafts, [draftKey]: value },
  }));

  useEffect(() => {
    storage.set(`wordle-drafts-${room}-${playerId}`, JSON.stringify(drafts));
  }, [room, playerId, drafts]);

  const submit = (guess) => {
    setState(current => {
      const target = boardFor(current.session, current.playingRound);
      const player = target.players[playerId] || { guesses: [] };
      if (target.round !== board.round || target.word !== board.word
          || player.guesses.length !== guesses.length || playerOutcome(player, target.word).done) return current;
      const updated = withPlayer(target, playerId, name, [...player.guesses, guess]);
      const drafts = { ...current.drafts };
      delete drafts[draftKey];
      return { ...current, session: updateBoard(current.session, updated), playingRound: target.round, drafts };
    });
  };

  useEffect(() => {
    if (!guesses.length) return;
    const json = JSON.stringify(guesses);
    storage.set(`wordle-guesses-${key}`, json);
    Cookies.set(key, json, { expires: 365, path: window.location.pathname });
  }, [guesses, key]);

  useEffect(() => {
    storage.set(`wordle-room-${room}`, JSON.stringify({ ...session, playingRound, returnRound }));
  }, [room, session, playingRound, returnRound]);

  useEffect(() => {
    // New connections always get the full history in their handshake.
    // Routine guesses only need to send the current board.
    const { history, ...board } = session;
    const historyChanged = sessionRef.current.history !== history;
    sessionRef.current = session;
    connectionRef.current?.sendSession(historyChanged ? session : board);
  }, [room, session]);

  useEffect(() => {
    const connection = new RoomConnection(room, playerId, {
      getSession: () => sessionRef.current,
      onSession: merge,
      onStatus: setStatus,
      onOnline: setOnline,
    });
    connectionRef.current = connection;
    connection.start();

    const onVisible = () => {
      if (document.visibilityState === 'visible') connection.wake();
    };
    // Release the room id straight away so someone else can take over.
    const onLeave = () => connection.suspend();
    const onOffline = () => connection.offline();
    const events = [
      [document, 'visibilitychange', onVisible],
      [document, 'freeze', onLeave],
      [document, 'resume', onVisible],
      [window, 'focus', onVisible],
      [window, 'offline', onOffline],
      [window, 'online', onVisible],
      [window, 'pagehide', onLeave],
      [window, 'pageshow', onVisible],
    ];
    events.forEach(([target, type, handler]) => target.addEventListener(type, handler));
    return () => {
      events.forEach(([target, type, handler]) => target.removeEventListener(type, handler));
      connection.stop();
      connectionRef.current = null;
    };
  }, [room, playerId, merge]);

  const behind = board.round < session.round;
  // History is newest first. Only expose earlier rounds to the board so
  // neither the current answer nor any upcoming words appear in History.
  const history = session.history || [];
  const index = behind ? history.indexOf(board) : -1;
  // A trip back through history should lead directly to the board we left,
  // even when friends start more rounds while we're catching up.
  const returning = behind && returnRound > board.round;
  const next = behind && (returning ? boardFor(session, returnRound) : history[index - 1] || session);
  const joinNext = () => setState(current => ({ ...current, playingRound: next.round, returnRound: null }));
  const resumeRound = round => setState(current => {
    const target = current.session.history?.find(item => item.round === round);
    if (!target || target.round >= board.round) return current;
    const player = target.players[playerId];
    if (player && playerOutcome(player, target.word).done) return current;
    return { ...current, playingRound: round, returnRound: current.returnRound ?? board.round };
  });
  const visible = behind ? {
    ...board, history: history.slice(index + 1), players: { ...board.players, [playerId]: mine },
  } : session;
  const offset = (history[history.length - 1] || session).round === 0 ? 1 : 0;
  return {
    session: visible, standings, status, online, rename, submit, startRound, draft, setDraft,
    reconnect: () => connectionRef.current?.reconnect(),
    roundStart: { number: session.round + offset, name: session.startedBy, opensAt: session.opensAt },
    roundNumber: board.round + offset, nextRound: next ? next.round + offset : null, joinNext, returning, resumeRound,
  };
};
