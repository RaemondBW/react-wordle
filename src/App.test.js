import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { EventEmitter } from 'events';
import Cookies from 'js-cookie';
import Peer from 'peerjs';
import App from './App';
import { mergeRoom, mergeRound, RoomConnection, sessionStandings } from './session';

jest.mock('peerjs', () => jest.fn());
Object.defineProperty(window, 'crypto', { value: require('crypto').webcrypto });

const room = 'abcd1234';
const playerId = 'player1234';
const current = {
  word: 'crane', round: 1,
  players: { [playerId]: { name: 'Sam', guesses: ['slate'], updated: 100 } },
};
const urlArgs = () => Object.fromEntries(new URLSearchParams(atob(window.location.search.slice(1))));
const goTo = (params) => window.history.replaceState(null, '', '/wordle/?' + btoa(new URLSearchParams(params)));
const advance = ms => act(() => jest.advanceTimersByTime(ms));
const board = () => screen.getByRole('group', { name: 'Game board' });
const click = (name) => fireEvent.click(screen.getByRole('button', { name }));
const selectTab = name => fireEvent.click(screen.getByRole('tab', { name }));
const fakePeer = () => Object.assign(new EventEmitter(), { destroy: jest.fn() });

beforeEach(() => {
  window.history.replaceState(null, '', '/wordle/');
  Object.keys(Cookies.get()).forEach((key) => Cookies.remove(key, { path: window.location.pathname }));
  localStorage.clear();
  localStorage.setItem('wordle-player-id', playerId);
  localStorage.setItem('wordle-player-name', 'Sam');
  global.fetch = jest.fn(() => Promise.reject(new Error('offline')));
  Peer.mockReset().mockImplementation(fakePeer);
});

afterEach(() => {
  jest.useRealTimers();
});

test('a custom game immediately has a shareable address, without a name prompt', () => {
  localStorage.clear();
  render(<App />);
  fireEvent.change(screen.getByLabelText(/Pick a five-letter/), { target: { value: 'CRANE' } });
  click('Create game');
  expect(urlArgs()).toEqual({ word: 'crane', room: expect.stringMatching(/^[a-z0-9]{10}$/), round: '1' });
  expect(Peer).toHaveBeenCalledWith('raemond-wordle-' + urlArgs().room, expect.anything());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText('Players & history · 1')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Wordle with Friends' })).toBeInTheDocument();
  expect(document.title).toBe('Wordle with Friends');
});

test('random games have a room, and cancelling the next game keeps it and the draft', () => {
  jest.useFakeTimers();
  render(<App />);
  click('Pick a random word');
  const first = urlArgs();
  expect(first.room).toBeTruthy();
  click('A');
  click('New game');
  click('Cancel');
  expect(urlArgs()).toEqual(first);
  expect(board()).toHaveTextContent('A');
  click('New game');
  click('Pick a random word');
  expect(screen.getByRole('dialog', { name: 'Sam started a new round!' })).toBeInTheDocument();
  advance(3000);
  expect(urlArgs()).toEqual(first);
  expect(board()).toHaveTextContent(/^$/);
  expect(Peer).toHaveBeenCalledTimes(1);
});

test('a legacy word link gets a room and keeps guesses, but a replay starts fresh', () => {
  jest.useFakeTimers();
  localStorage.setItem('wordle-guesses-crane', JSON.stringify(['crane']));
  goTo({ word: 'crane' });
  render(<App />);
  expect(urlArgs().room).toBeTruthy();
  expect(board()).toHaveTextContent('CRANE');
  click('New game');
  fireEvent.change(screen.getByLabelText(/Pick a five-letter/), { target: { value: 'crane' } });
  click('Create game');
  expect(screen.getByRole('status')).toHaveTextContent('Round 2 opens in');
  advance(3000);
  expect(board()).toHaveTextContent(/^$/);
});

test('a result link imports the player and strips the result from the address', () => {
  goTo({ room, word: 'crane', round: 1, r: JSON.stringify({ id: 'friend123', n: 'Pat', g: ['crane'] }) });
  render(<App />);
  expect(urlArgs()).toEqual({ word: 'crane', room, round: '1' });
  click('Players & history · 2');
  expect(screen.getByRole('rowheader', { name: /Pat/ })).toBeInTheDocument();
  selectTab('Player history');
  expect(screen.getByText('Solved in 1')).toBeInTheDocument();
});

const connectFriend = () => {
  const peer = Peer.mock.results[0].value;
  const conn = Object.assign(new EventEmitter(), { peer: 'other', open: true, send: jest.fn(), close: jest.fn() });
  act(() => {
    peer.open = true;
    peer.emit('open');
    peer.emit('connection', conn);
    conn.emit('open');
  });
  return session => act(() => { conn.emit('data', { t: 'state', session }); });
};

const laterRound = {
  round: 2, word: 'apple', startedBy: 'Pat',
  players: { friend123: { name: 'Pat', guesses: ['bread'], updated: 200 } },
};
const savedRoom = () => JSON.parse(localStorage.getItem('wordle-room-' + room));

test('a player can finish their original word and join the existing next round without reconnecting', () => {
  jest.useFakeTimers();
  goTo({ room, word: 'crane', round: 1 });
  render(<App />);
  const receive = connectFriend();
  receive(current);
  click('C');
  click('R');
  receive({ ...laterRound, history: [{ ...current, players: {
    friend123: { name: 'Pat', guesses: ['crane'], updated: 200 },
  } }] });
  receive(current);
  expect(board()).toHaveTextContent(/^SLATE/);
  expect(board()).toHaveTextContent(/CR$/);
  expect(screen.getByRole('status')).toHaveTextContent('Round 1 · Round 2 ready');
  expect(screen.queryByRole('button', { name: 'History' })).toBeNull();
  click('Pat');
  expect(screen.getByRole('tab', { name: 'Player history' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByRole('group', { name: 'CRANE' })).toBeNull();
  click('Close');
  for (const key of ['A', 'N', 'E', 'ENTER']) click(key);
  act(() => jest.advanceTimersByTime(2000));
  expect(screen.getByText('Solved in 2!')).toBeInTheDocument();
  click('Players & history · 2');
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('button', { name: 'Invite friends' })).toBeEnabled();
  expect(within(dialog).queryByRole('button', { name: 'Share my result' })).toBeNull();
  click('Close');
  expect(savedRoom().history[0].players[playerId].guesses).toEqual(['slate', 'crane']);
  expect(savedRoom().players[playerId].guesses).toEqual([]);
  expect(screen.queryByRole('button', { name: 'Next random round' })).toBeNull();
  click('Join round 2');
  expect(board()).not.toHaveTextContent('SLATE');
  expect(screen.getByRole('button', { name: 'Pat' })).toBeInTheDocument();
  expect(savedRoom().round).toBe(2);
  expect(savedRoom().word).toBe('apple');
  expect(urlArgs()).toEqual({ word: 'crane', room, round: '1' });
  expect(Peer).toHaveBeenCalledTimes(1);
  click(/Players & history/);
  selectTab('Player history');
  click('Previous round');
  expect(screen.getByRole('option', { name: 'Round 1 · CRANE' })).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'SLATE' })).toBeInTheDocument();
});

test('a first draft survives a round change and a reload restores the unfinished board with later rounds queued', () => {
  goTo({ room, word: 'crane', round: 1 });
  const { unmount } = render(<App />);
  const receive = connectFriend();
  click('S');
  receive(laterRound);
  expect(board()).toHaveTextContent(/^S$/);
  for (const key of ['L', 'A', 'T', 'E', 'ENTER']) click(key);
  receive({ word: 'peach', round: 3, players: {} });
  unmount();
  render(<App />);
  expect(board()).toHaveTextContent(/^SLATE$/);
  click('Join round 2');
  click(/Players & history/);
  selectTab('Player history');
  click('Previous round');
  expect(screen.getAllByRole('option')).toHaveLength(2);
  expect(screen.getByRole('option', { name: 'Round 1 · Unfinished' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Round 2 · Current' })).toBeInTheDocument();
  expect(screen.queryByText(/CRANE|APPLE|PEACH/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Resume round 1' })).toBeEnabled();
  click('Close');
  for (const key of ['A', 'P', 'P', 'L', 'E', 'ENTER']) click(key);
  expect(savedRoom().history[0].players[playerId].guesses).toEqual(['apple']);
  expect(savedRoom().history[1].players[playerId].guesses).toEqual(['slate']);
  expect(savedRoom().players[playerId].guesses).toEqual([]);
  click('Join round 3');
  expect(savedRoom().playingRound).toBe(3);
  expect(board()).toHaveTextContent(/^$/);
});

test('history protects each unfinished round even after a newer win and lets a late player finish', () => {
  jest.useFakeTimers();
  goTo({ room, word: 'crane', round: 1 });
  const first = { ...current, players: {
    ...current.players, friend123: { name: 'Pat', guesses: ['raise', 'crane'] },
  } };
  const second = { ...laterRound, players: { friend123: { name: 'Pat', guesses: ['apple'] } } };
  localStorage.setItem('wordle-room-' + room, JSON.stringify({
    round: 3, word: 'peach', history: [second, first],
    players: { [playerId]: { name: 'Sam', guesses: ['peach'] } },
  }));
  render(<App />);
  const receive = connectFriend();
  click('Players & history · 2');
  selectTab('Player history');
  const dialog = screen.getByRole('dialog');
  expect(dialog).not.toHaveTextContent(/APPLE|CRANE/);
  click('Previous round');
  expect(screen.getByRole('option', { name: 'Round 2 · Not started' })).toBeInTheDocument();
  expect(within(dialog).queryByRole('group', { name: 'APPLE' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Play round 2' })).toBeEnabled();
  click('Previous round');
  expect(within(dialog).getByRole('group', { name: 'SLATE' })).toBeInTheDocument();
  expect(within(dialog).queryByRole('group', { name: /CRANE|RAISE/ })).toBeNull();
  expect(dialog).not.toHaveTextContent(/CRANE|RAISE/);
  click('Resume round 1');
  expect(board()).toHaveTextContent(/^SLATE/);
  receive({ word: 'charm', round: 4, players: {} });
  expect(savedRoom().playingRound).toBe(1);
  for (const key of ['C', 'R', 'A', 'N', 'E', 'ENTER']) click(key);
  advance(1800);
  expect(screen.getByText('Solved in 2!')).toBeInTheDocument();
  click('Return to round 3');
  expect(savedRoom().playingRound).toBe(3);
  expect(screen.getByText('Solved in 1!')).toBeInTheDocument();
  click(/Players & history/);
  expect(screen.getByRole('row', { name: /Sam/ })).toHaveTextContent(/1\.50/);
  selectTab('Player history');
  expect(screen.getByRole('option', { name: 'Round 1 · CRANE' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Round 2 · Not started' })).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } });
  expect(screen.getAllByRole('group', { name: 'CRANE' })).toHaveLength(2);
  expect(screen.getByRole('group', { name: 'RAISE' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Resume round 1' })).toBeNull();
  expect(urlArgs()).toEqual({ room, word: 'crane', round: '1' });
  expect(Peer).toHaveBeenCalledTimes(1);
});

test('drafts and the return round survive switching boards and reloading without sharing them', () => {
  goTo({ room, word: 'crane', round: 1 });
  localStorage.setItem('wordle-room-' + room, JSON.stringify({ ...laterRound, history: [current] }));
  const view = render(<App />);
  click('A');
  click('P');
  click(/Players & history/);
  selectTab('Player history');
  click('Previous round');
  click('Resume round 1');
  click('C');
  click('R');
  expect(board()).toHaveTextContent(/^SLATECR$/);
  view.unmount();
  render(<App />);
  expect(board()).toHaveTextContent(/^SLATECR$/);
  const peer = Peer.mock.results[1].value;
  const conn = Object.assign(new EventEmitter(), { peer: 'friend', open: true, send: jest.fn(), close: jest.fn() });
  act(() => {
    peer.emit('open');
    peer.emit('connection', conn);
    conn.emit('open');
  });
  const sent = conn.send.mock.calls.map(([data]) => data).find(data => data.t === 'state').session;
  expect(sent).not.toHaveProperty('drafts');
  expect(sent).not.toHaveProperty('playingRound');
  expect(sent).not.toHaveProperty('returnRound');
  expect(sent.history[0].players[playerId].guesses).toEqual(['slate']);
  click('Return to round 2');
  expect(board()).toHaveTextContent(/^AP/);
  click(/Players & history/);
  selectTab('Player history');
  click('Previous round');
  click('Resume round 1');
  expect(board()).toHaveTextContent(/^SLATECR$/);
});

test('using the last guess on an earlier word offers the waiting round after the reveal', () => {
  jest.useFakeTimers();
  goTo({ room, word: 'crane', round: 1 });
  render(<App />);
  const receive = connectFriend();
  receive({ ...current, players: {
    [playerId]: { name: 'Sam', guesses: ['slate', 'apple', 'mango', 'raise', 'peach'] },
  } });
  receive(laterRound);
  for (const key of ['C', 'H', 'A', 'R', 'M', 'ENTER']) click(key);
  act(() => jest.advanceTimersByTime(2000));
  expect(screen.getByText('The word was CRANE')).toBeInTheDocument();
  click('Join round 2');
  expect(savedRoom().round).toBe(2);
  expect(savedRoom().players[playerId].guesses).toEqual([]);
  expect(savedRoom().history[0].players[playerId].guesses).toHaveLength(6);
});

test('fresh invitees join the latest round, then stay on it even before their first guess', () => {
  goTo({ room, word: 'crane', round: 1 });
  render(<App />);
  const receive = connectFriend();
  receive({ ...laterRound, opensAt: Date.now() - 1000 });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(savedRoom().playingRound).toBe(2);
  click('New game');
  receive({ word: 'peach', round: 3, players: {} });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(savedRoom().playingRound).toBe(2);
  click('A');
  expect(board()).toHaveTextContent(/^A/);
  click('Join round 3');
  expect(board()).toHaveTextContent(/^$/);
});

test('a finished player sees the starter and countdown before the new board accepts input', () => {
  jest.useFakeTimers();
  goTo({ room, word: 'crane', round: 1 });
  render(<App />);
  const receive = connectFriend();
  receive({ ...current, players: { [playerId]: { name: 'Sam', guesses: ['crane'] } } });
  expect(screen.getByText('Solved in 1!')).toBeInTheDocument();
  const opening = { ...laterRound, opensAt: Date.now() + 3000 };
  receive(opening);
  const popup = screen.getByRole('dialog', { name: 'Pat started a new round!' });
  expect(popup).not.toHaveTextContent(/APPLE|BREAD/);
  expect(within(popup).getByText('3')).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: 'Game board' })).toBeNull();
  fireEvent.keyDown(document, { key: 's' });
  advance(1000);
  expect(within(popup).getByText('2')).toBeInTheDocument();
  receive({ ...opening, opensAt: Date.now() + 3000 });
  advance(1999);
  expect(within(popup).getByText('1')).toBeInTheDocument();
  advance(1);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(board()).not.toHaveTextContent('S');
  fireEvent.keyDown(document, { key: 'b' });
  expect(board()).toHaveTextContent('B');
  receive(opening);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(savedRoom().playingRound).toBe(2);
  expect(Peer).toHaveBeenCalledTimes(1);
});

test('an unfinished player can keep typing through the announcement and join later', () => {
  jest.useFakeTimers();
  goTo({ room, word: 'crane', round: 1 });
  render(<App />);
  const receive = connectFriend();
  click('C');
  receive({ ...laterRound, opensAt: Date.now() + 2200 });
  expect(screen.getByRole('status')).toHaveTextContent('Pat started a new round!');
  expect(screen.queryByRole('dialog')).toBeNull();
  click('R');
  advance(2200);
  expect(board()).toHaveTextContent(/^CR$/);
  expect(screen.getByRole('status')).toHaveTextContent('Round 1 · Round 2 ready');
  click('Join round 2');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(board()).not.toHaveTextContent('CR');
});

test('joining during the countdown waits only for the remaining time', () => {
  jest.useFakeTimers();
  goTo({ room, word: 'crane', round: 1 });
  render(<App />);
  const receive = connectFriend();
  click('C');
  receive({ ...laterRound, opensAt: Date.now() + 3000 });
  advance(2100);
  click('Join round 2');
  expect(within(screen.getByRole('dialog')).getByText('1')).toBeInTheDocument();
  advance(900);
  expect(board()).toBeInTheDocument();
});

test('concurrent starts converge and stale or malformed updates cannot mix boards', () => {
  const a = { word: 'apple', round: 2, players: {} };
  const b = { word: 'crane', round: 2, startedBy: 'Sam', players: {} };
  expect(mergeRound(a, b)).toEqual(mergeRound(b, a));
  expect(mergeRound(b, current)).toBe(b);
  expect(mergeRound(b, { players: current.players })).toBe(b);
  expect(mergeRound(b, { round: 3, word: 'https://example.org' })).toBe(b);
});

test('timeouts retry both kinds of broker handshake, and a late open cannot revive an old peer', () => {
  jest.useFakeTimers();
  const callbacks = { onStatus: jest.fn(), onOnline: jest.fn() };
  const connection = new RoomConnection(room, playerId, callbacks);
  connection.start();
  const first = Peer.mock.results[0].value;
  jest.advanceTimersByTime(10000);
  expect(first.destroy).toHaveBeenCalled();
  first.emit('open');
  expect(callbacks.onStatus).toHaveBeenLastCalledWith('reconnecting');
  connection.wake();
  Peer.mock.results[1].value.emit('error', { type: 'unavailable-id' });
  const client = Peer.mock.results[2].value;
  jest.advanceTimersByTime(10000);
  expect(client.destroy).toHaveBeenCalled();
  connection.stop();
  jest.advanceTimersByTime(60000);
  expect(Peer).toHaveBeenCalledTimes(3);
});

test('a missed online event recovers on the board without a tab switch or losing a draft', () => {
  jest.useFakeTimers();
  goTo({ room, word: 'crane', round: 1 });
  render(<App />);
  const receive = connectFriend();
  receive(current);
  click('C');
  const address = window.location.href;
  fireEvent(window, new Event('offline'));
  expect(Peer.mock.results[0].value.destroy).toHaveBeenCalled();
  act(() => jest.advanceTimersByTime(4000));
  expect(Peer).toHaveBeenCalledTimes(2);
  expect(Peer).toHaveBeenLastCalledWith('raemond-wordle-' + room, expect.anything());
  act(() => Peer.mock.results[1].value.emit('open'));
  expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
  expect(board()).toHaveTextContent('SLATEC');
  expect(window.location.href).toBe(address);
});

test('a stalled join can be retried from the board or Players without leaving the session', () => {
  jest.useFakeTimers();
  goTo({ room, word: 'crane', round: 1 });
  render(<App />);
  click('S');
  const first = Peer.mock.results[0].value;
  expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
  act(() => jest.advanceTimersByTime(4000));
  click('Reconnect');
  expect(first.destroy).toHaveBeenCalled();
  const second = Peer.mock.results[1].value;
  act(() => second.emit('error', { type: 'network' }));
  click('Players & history · 1');
  expect(screen.getByText('Reconnecting…')).toBeInTheDocument();
  click('Reconnect');
  const third = Peer.mock.results[2].value;
  act(() => {
    first.emit('open');
    third.open = true;
    third.emit('open');
    jest.advanceTimersByTime(15000);
  });
  expect(Peer).toHaveBeenCalledTimes(3);
  expect(screen.getByText(/Connected · waiting/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
  click('Close');
  expect(board()).toHaveTextContent(/^S$/);
});

test('offline and suspended tabs wait for the network and page respectively', () => {
  jest.useFakeTimers();
  const callbacks = { onOnline: jest.fn(), onStatus: jest.fn() };
  const connection = new RoomConnection(room, playerId, callbacks);
  const online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
  try {
    connection.start();
    connection.offline();
    jest.advanceTimersByTime(16000);
    expect(Peer).toHaveBeenCalledTimes(1);
    online.mockReturnValue(true);
    jest.advanceTimersByTime(4000);
    expect(Peer).toHaveBeenCalledTimes(2);
    connection.suspend();
    jest.advanceTimersByTime(16000);
    expect(Peer).toHaveBeenCalledTimes(2);
    connection.wake();
    connection.wake();
    expect(Peer).toHaveBeenCalledTimes(3);
  } finally {
    connection.stop();
    online.mockRestore();
  }
});

test('a silent host disconnect is caught without a focus event', () => {
  jest.useFakeTimers();
  const callbacks = { onOnline: jest.fn(), onStatus: jest.fn() };
  const connection = new RoomConnection(room, playerId, callbacks);
  connection.start();
  const peer = Peer.mock.results[0].value;
  peer.open = true;
  peer.emit('open');
  peer.open = false;
  jest.advanceTimersByTime(4000);
  expect(peer.destroy).toHaveBeenCalled();
  expect(callbacks.onStatus).toHaveBeenLastCalledWith('reconnecting');
  jest.advanceTimersByTime(2000);
  expect(Peer).toHaveBeenCalledTimes(2);
  connection.stop();
});

test('the home screen explains the game and helps correct invalid words', () => {
  render(<App />);
  expect(screen.getByRole('heading', { name: 'Wordle with Friends' })).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'How to play' })).toHaveTextContent('Share the link');
  const field = screen.getByRole('textbox');
  fireEvent.change(field, { target: { value: 'cat' } });
  click('Create game');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a five-letter word');
  fireEvent.change(field, { target: { value: 'zzzzz' } });
  click('Create game');
  expect(screen.getByRole('alert')).toHaveTextContent('Try another');
  expect(Peer).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: 'Crane' } });
  expect(screen.queryByRole('alert')).toBeNull();
  click('Create game');
  expect(board()).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'How to play' })).toBeNull();
});

test.each([
  ['win', ['slate', 'crane']],
  ['loss', ['slate', 'apple', 'mango', 'raise', 'peach', 'charm']],
])('a %s allows a random round while someone else is still guessing', (_, guesses) => {
  jest.useFakeTimers();
  const address = { room, word: 'crane', round: '1' };
  goTo(address);
  const session = {
    ...current,
    players: {
      [playerId]: { name: 'Sam', guesses, updated: 500 },
      friend123: { name: 'Pat', guesses: ['bread'], updated: 400 },
    },
  };
  localStorage.setItem('wordle-room-' + room, JSON.stringify(session));
  const view = render(<App />);
  click('Next random round');
  const next = JSON.parse(localStorage.getItem('wordle-room-' + room));
  expect(next.round).toBe(2);
  expect(next.word).not.toBe('crane');
  expect(next.players[playerId].guesses).toEqual([]);
  expect(urlArgs()).toEqual(address);
  expect(next.opensAt).toBe(Date.now() + 3000);
  expect(screen.getByRole('dialog', { name: 'Sam started a new round!' })).toBeInTheDocument();
  advance(1250);
  view.unmount();
  render(<App />);
  expect(within(screen.getByRole('status')).getByText('2')).toBeInTheDocument();
  advance(1750);
  click('A');
  click(/Players & history/);
  selectTab('Player history');
  click('Previous round');
  expect(screen.getByRole('option', { name: 'Round 1 · CRANE' })).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'BREAD' })).toBeInTheDocument();
  expect(screen.getByText('Unfinished · 1/6')).toBeInTheDocument();
  for (const guess of guesses) {
    expect(screen.getByRole('group', { name: guess.toUpperCase() })).toBeInTheDocument();
  }
  click('Back to game');
  expect(board()).toHaveTextContent(/^A$/);
  expect(urlArgs()).toEqual(address);
});

test('a late guess merges into history without replacing the current board or duplicating rounds', () => {
  const second = mergeRoom(current, { word: 'apple', round: 2, players: {} });
  const third = mergeRoom(second, { word: 'peach', round: 3, players: {} });
  const late = { ...current, players: { [playerId]: { name: 'Sam', guesses: ['slate', 'crane'], updated: 200 } } };
  const updated = mergeRoom(third, late);
  expect(updated.players).toEqual({});
  expect(updated.history.map(board => board.word)).toEqual(['apple', 'crane']);
  expect(updated.history[1].players[playerId].guesses).toEqual(['slate', 'crane']);
  expect(mergeRoom(updated, third)).toBe(updated);
  expect(mergeRoom(updated, updated)).toBe(updated);
  expect(mergeRoom(current, updated)).toEqual(updated);
});

test('a shared result from a later round opens on the original link and keeps boards separate', () => {
  const result = { id: 'friend123', n: 'Pat', g: ['peach', 'apple'], word: 'apple', round: 2 };
  goTo({ room, word: 'crane', round: 1, r: JSON.stringify(result) });
  render(<App />);
  expect(urlArgs()).toEqual({ room, word: 'crane', round: '1' });
  click('Players & history · 2');
  selectTab('Player history');
  expect(screen.getByText('Solved in 2')).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: 'APPLE' })).toBeNull();
  click('Close');
  click(/Players & history/);
  selectTab('Player history');
  click('Previous round');
  expect(screen.getByRole('option', { name: 'Round 1 · Not started' })).toBeInTheDocument();
  expect(screen.getByText('No guesses were submitted this round.')).toBeInTheDocument();
  click('Play round 1');
  expect(board()).toHaveTextContent(/^$/);
  expect(savedRoom().playingRound).toBe(1);
  click('Return to round 2');
  expect(savedRoom().playingRound).toBe(2);
});

test('the board invite copies the original URL in a later solo round without losing a draft', async () => {
  jest.useFakeTimers();
  const writeText = jest.fn().mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  try {
    goTo({ room, word: 'crane', round: 1 });
    render(<App />);
    const original = window.location.href;
    click('New game');
    click('Pick a random word');
    advance(3000);
    click('A');
    click('Invite friends');
    expect(await screen.findByText('Link copied')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(original);
    expect(board()).toHaveTextContent(/^A$/);
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {
    delete navigator.clipboard;
  }
});

test('the native invite includes a friendly message and the clean session link', () => {
  const share = jest.fn().mockResolvedValue();
  Object.defineProperty(navigator, 'share', { value: share, configurable: true });
  try {
    goTo({ room, word: 'crane', round: 1 });
    render(<App />);
    click('Invite friends');
    expect(share).toHaveBeenCalledWith({
      text: 'Join me for a game of Wordle with Friends!',
      url: window.location.href,
    });
  } finally {
    delete navigator.share;
  }
});

test('new invitees enter a name before connecting and keep it across rounds, reloads and rooms', () => {
  jest.useFakeTimers();
  localStorage.clear();
  goTo({ word: 'crane', room, round: 1 });
  const link = window.location.href;
  const { unmount } = render(<App />);
  const field = screen.getByRole('textbox', { name: /What should your friends call you/ });
  expect(field).toHaveFocus();
  fireEvent.change(field, { target: { value: '   ' } });
  expect(screen.getByRole('button', { name: 'Join game' })).toBeDisabled();
  expect(Peer).not.toHaveBeenCalled();
  expect(localStorage.getItem('wordle-room-' + room)).toBeNull();

  fireEvent.change(field, { target: { value: '  Jamie  ' } });
  click('Join game');
  expect(localStorage.getItem('wordle-player-name')).toBe('Jamie');
  expect(Peer).toHaveBeenCalledTimes(1);
  expect(window.location.href).toBe(link);
  expect(board()).toHaveTextContent(/^$/);
  click('New game');
  click('Pick a random word');
  advance(3000);
  click('Players & history · 1');
  expect(screen.getByRole('rowheader', { name: /Jamie/ })).toBeInTheDocument();
  unmount();

  const { unmount: closeRoom } = render(<App />);
  expect(board()).toBeInTheDocument();
  click('Players & history · 1');
  click('Change name');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Pat' } });
  click('Save name');
  closeRoom();

  goTo({ room: 'anotherroom', word: 'apple', round: 1 });
  render(<App />);
  click('Players & history · 1');
  expect(screen.getByRole('rowheader', { name: /Pat/ })).toBeInTheDocument();
});

test('the first join preserves a result link until the name is submitted', () => {
  localStorage.setItem('wordle-player-name', '   ');
  goTo({ room, word: 'crane', round: 1, r: JSON.stringify({ id: 'friend123', n: 'Pat', g: ['crane'] }) });
  render(<App />);
  expect(urlArgs().r).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Sam' } });
  click('Join game');
  expect(urlArgs().r).toBeUndefined();
  click('Players & history · 2');
  expect(screen.getByRole('rowheader', { name: /Pat/ })).toBeInTheDocument();
  expect(screen.getByRole('rowheader', { name: /Sam/ })).toBeInTheDocument();
});

test('standings combine completed rounds by player ID, share ties and leave unfinished players unranked', () => {
  const session = {
    round: 2, word: 'apple', players: {
      [playerId]: { name: 'Sam', guesses: ['crane', 'apple'] },
      friend123: { name: 'Pat', guesses: ['slate', 'crane', 'peach', 'apple'] },
      other1234: { name: 'Ali', guesses: ['slate', 'crane', 'peach', 'apple'] },
      guest1234: { name: 'Sam', guesses: ['charm'] },
    },
    history: [{ round: 1, word: 'crane', players: {
      [playerId]: { name: 'Old name', guesses: ['slate', 'apple', 'mango', 'raise', 'peach', 'charm'] },
      friend123: { name: 'Pat', guesses: ['apple'] },
      absent123: { name: 'Jo', guesses: ['apple', 'slate', 'raise', 'peach', 'crane'] },
    } }],
  };
  expect(sessionStandings(session)).toMatchObject([
    { id: 'other1234', rank: 1, average: 4, wins: 1, rounds: 1 },
    { id: 'friend123', rank: 1, average: 4, wins: 1, rounds: 1 },
    { id: playerId, name: 'Sam', rank: 3, average: 4.5, wins: 1, rounds: 2 },
    { id: 'absent123', rank: 4, average: 5, wins: 1, rounds: 1 },
    { id: 'guest1234', rank: null, average: null, wins: 0, rounds: 0 },
  ]);
});

test('a last-guess win beats a loss and historical scores round to the nearest hundredth', () => {
  goTo({ room, word: 'crane', round: 1 });
  const misses = ['slate', 'apple', 'mango', 'raise', 'peach'];
  const history = Array.from({ length: 40 }, (_, i) => ({
    round: 40 - i, word: 'crane', players: {
      [playerId]: { name: 'Sam', guesses: [...misses.slice(0, i < 7 ? 4 : 3), 'crane'] },
    },
  }));
  localStorage.setItem('wordle-room-' + room, JSON.stringify({
    round: 41, word: 'charm', history, players: {
      friend123: { name: 'Pat', guesses: [...misses, 'charm'] },
      other1234: { name: 'Ali', guesses: [...misses, 'crane'] },
    },
  }));
  render(<App />);
  click('Players & history · 3');
  const rows = screen.getAllByRole('row').slice(1);
  expect(rows[0]).toHaveTextContent(/Sam.*4\.18/); // 167 / 40
  expect(rows[1]).toHaveTextContent(/Pat.*6\.00/);
  expect(rows[2]).toHaveTextContent(/Ali.*7\.00/);
  expect(screen.getByText(/A loss counts as 7 guesses/)).toBeInTheDocument();
});

test('one panel keeps session standings and selected guesses in sync when a late result arrives', () => {
  goTo({ room, word: 'crane', round: 1 });
  const first = { ...current, players: {
    [playerId]: { name: 'Sam', guesses: ['slate', 'crane'] },
    friend123: { name: 'Pat', guesses: ['apple'] },
  } };
  const second = { ...laterRound, history: [first], players: {
    friend123: { name: 'Pat', guesses: ['apple'] },
    [playerId]: { name: 'Sam', guesses: ['peach'] },
  } };
  localStorage.setItem('wordle-room-' + room, JSON.stringify(second));
  render(<App />);
  const receive = connectFriend();
  click('Players & history · 2');
  const dialog = screen.getByRole('dialog', { name: 'Players & history' });
  const table = within(dialog).getByRole('table', { name: 'Session leaderboard' });
  const rows = () => within(table).getAllByRole('row').slice(1);
  expect(rows()[0]).toHaveTextContent(/Pat.*1\.00/);
  expect(rows()[1]).toHaveTextContent(/Sam.*2\.00/);
  expect(dialog).not.toHaveTextContent('APPLE');
  selectTab('Player history');
  click('Previous round');
  expect(screen.getByRole('group', { name: 'CRANE' })).toBeInTheDocument();
  receive({ ...first, players: {
    friend123: { name: 'Pat', guesses: ['apple', 'peach', 'raise', 'crane'] },
  } });
  selectTab('Leaderboard');
  expect(rows()[0]).toHaveTextContent(/Sam.*2\.00/);
  expect(rows()[1]).toHaveTextContent(/Pat.*2\.50/);
  selectTab('Player history');
  expect(screen.getByRole('combobox')).toHaveValue('1');
  expect(screen.getAllByRole('group', { name: 'CRANE' })).toHaveLength(2);
  click('Next round');
  expect(screen.getByRole('combobox')).toHaveValue('2');
  expect(dialog).not.toHaveTextContent('APPLE');
  expect(screen.queryByRole('button', { name: 'Share my result' })).toBeNull();
  selectTab('Leaderboard');
  expect(rows()[1]).toHaveTextContent(/Pat.*2\.50/);
});

test('player history scrolls freely when columns overflow and keeps both tab positions', () => {
  goTo({ room, word: 'crane', round: 1 });
  const players = Object.fromEntries(['Ali', 'Bo', 'Cal', 'Di', 'Eli', 'Fay'].map((name, i) => [
    'friend00' + i, { name, guesses: ['slate'] },
  ]));
  localStorage.setItem('wordle-room-' + room, JSON.stringify({
    round: 2, word: 'apple', players, history: [{ ...current, players }],
  }));
  render(<App />);
  click('Players & history · 7');
  const standings = screen.getByRole('region', { name: 'Player standings' });
  expect(within(standings).getAllByRole('rowheader')).toHaveLength(7);
  standings.scrollTop = 80;
  const leaderboard = screen.getByRole('tab', { name: 'Leaderboard', selected: true });
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.keyDown(leaderboard, { key: 'ArrowRight' });
  expect(screen.getByRole('tab', { name: 'Player history', selected: true })).toHaveFocus();
  expect(screen.queryByRole('table')).toBeNull();
  const strip = screen.getByRole('region', { name: 'Player guesses' });
  expect(within(strip).getAllByRole('group', { name: 'Guess 1' })).toHaveLength(6);
  expect(screen.queryByRole('button', { name: 'Next players' })).toBeNull();
  Object.defineProperties(strip, { clientWidth: { value: 320 }, scrollWidth: { value: 520 } });
  strip.scrollTo = jest.fn();
  fireEvent.scroll(strip, { target: { scrollLeft: 57 } });
  expect(strip.scrollTo).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Previous players' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Next players' })).toBeEnabled();
  expect(screen.getByRole('combobox')).toHaveValue('2');
  selectTab('Leaderboard');
  expect(screen.getByRole('region', { name: 'Player standings' }).scrollTop).toBe(80);
  selectTab('Player history');
  expect(screen.getByRole('region', { name: 'Player guesses' }).scrollLeft).toBe(57);
  fireEvent.scroll(strip, { target: { scrollLeft: 200 } });
  expect(screen.getByRole('button', { name: 'Next players' })).toBeDisabled();
  click('Previous round');
  expect(screen.getByRole('region', { name: 'Player guesses' }).scrollLeft).toBe(0);
  expect(screen.queryByRole('button', { name: 'Previous players' })).toBeNull();
});
