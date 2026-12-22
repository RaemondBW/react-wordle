import React, { useState } from 'react';
import { scoreGuess } from './scoring';

const MAX_GUESSES = 6;

export const playerOutcome = (player, word) => {
  const solvedAt = player.guesses.indexOf(word);
  if (solvedAt !== -1) return { done: true, solved: true, score: solvedAt + 1 };
  if (player.guesses.length >= MAX_GUESSES) return { done: true, solved: false, score: MAX_GUESSES + 1 };
  return { done: false, solved: false, score: MAX_GUESSES + 2 };
};

// A stable colour per player, so their marker on the board and their card match.
const PLAYER_COLORS = ['#3b7dd8', '#d0533a', '#8a4fc7', '#1f9c8f', '#d18b1f', '#c2417f', '#5a6b7d', '#6b8e23'];
export const playerColor = (id) => {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return PLAYER_COLORS[hash % PLAYER_COLORS.length];
};

export const playerInitial = (name) => (Array.from((name || '?').trim())[0] || '?').toUpperCase();

// Which board row a player's marker sits on: the guess they're working on,
// or the row they finished on.
export const markerRow = (player, outcome) => {
  if (outcome.solved) return outcome.score - 1;
  return Math.min(player.guesses.length, MAX_GUESSES - 1);
};

const outcomeText = (player, outcome, archived) => {
  if (outcome.solved) return `Solved in ${outcome.score}`;
  if (outcome.done) return 'Out of guesses';
  if (archived) return `Unfinished · ${player.guesses.length}/${MAX_GUESSES}`;
  if (player.guesses.length === 0) return 'Not started';
  return `Playing · ${player.guesses.length}/${MAX_GUESSES}`;
};

const statusText = (status, onlineCount) => {
  if (status === 'connected') {
    return onlineCount > 1 ? `Connected · ${onlineCount} here now` : 'Connected · waiting for friends';
  }
  if (status === 'reconnecting') return 'Reconnecting…';
  return 'Connecting…';
};

const MiniGrid = ({ guesses, word, showLetters }) => (
  <div className="mini-grid">
    {guesses.map((guess, row) => {
      const colors = scoreGuess(guess, word);
      return (
        <div className="mini-row" key={row} role="group" aria-label={showLetters ? guess.toUpperCase() : `Guess ${row + 1}`}>
          {colors.map((color, i) => (
            <div className={`mini-tile ${color}`} key={i}>{showLetters ? guess[i].toUpperCase() : ''}</div>
          ))}
        </div>
      );
    })}
  </div>
);

const PlayerBoards = ({ board, online, playerId, iAmDone, onRename, archived = false }) => {
  const { word } = board;
  const players = Object.entries(board.players)
    .map(([id, player]) => ({ id, player, outcome: playerOutcome(player, word) }))
    .sort((a, b) => a.outcome.score - b.outcome.score
      || b.player.guesses.length - a.player.guesses.length
      || a.player.name.localeCompare(b.player.name));

  return (
    <div className="session-players">
      {players.map(({ id, player, outcome }) => (
        <div className={`session-player ${id === playerId ? 'me' : ''}`} key={id}>
          <div className="session-player-name">
            <span className={`player-marker ${archived || online.includes(id) ? '' : 'offline'}`}
              style={{ backgroundColor: playerColor(id) }}>{playerInitial(player.name)}</span>
            <span className="player-name-text">{player.name || 'Someone'}</span>
            {id === playerId && <span className="you">(you)</span>}
          </div>
          <div className="session-player-outcome">{outcomeText(player, outcome, archived)}</div>
          <MiniGrid guesses={player.guesses} word={word} showLetters={archived || iAmDone || id === playerId} />
          {!archived && id === playerId && <button className="rename" onClick={onRename}>Change name</button>}
        </div>
      ))}
    </div>
  );
};

export const HistoryModal = ({ history, playerId, onClose }) => {
  const [selected, setSelected] = useState(history[0].round);
  const board = history.find(item => item.round === selected) || history[0];
  const offset = history[history.length - 1].round === 0 ? 1 : 0;
  return (
    <div className="modal-backdrop" onClick={event => event.target === event.currentTarget && onClose()}>
      <div className="modal-sheet round-history" role="dialog" aria-modal="true" aria-label="Round history">
        <button className="modal-close" aria-label="Close" onClick={onClose}>×</button>
        <h2>Round history</h2>
        <select autoFocus aria-label="Previous round" value={board.round}
          onChange={event => setSelected(Number(event.target.value))}>
          {history.map(item => (
            <option key={item.round} value={item.round}>Round {item.round + offset} · {item.word.toUpperCase()}</option>
          ))}
        </select>
        {Object.keys(board.players).length
          ? <PlayerBoards board={board} playerId={playerId} archived />
          : <p>No guesses were submitted this round.</p>}
        <button className="session-button" onClick={onClose}>Back to game</button>
      </div>
    </div>
  );
};

const SessionPanel = ({ session, status, online, playerId, iAmDone, onInvite, onShareResult, onRename }) => {
  const [flash, setFlash] = useState('');

  const run = async (action) => {
    const message = await action();
    if (message) {
      setFlash(message);
      setTimeout(() => setFlash(''), 2500);
    }
  };

  return (
    <div className="session-panel">
      <div className="session-header">
        <b>Playing with friends</b>
        <span className={`session-status ${status}`}>
          <span className="dot" />{statusText(status, online.length)}
        </span>
      </div>

      <div className="session-actions">
        <button className="session-button" onClick={() => run(onInvite)}>Invite friends</button>
        <button className="session-button" disabled={!iAmDone} onClick={() => run(onShareResult)}
          title={iAmDone ? '' : 'Finish your game first'}>
          Share my result
        </button>
      </div>
      {flash && <div className="session-flash">{flash}</div>}

      <PlayerBoards board={session} online={online} playerId={playerId} iAmDone={iAmDone} onRename={onRename} />
      {!iAmDone && Object.keys(session.players).length > 1 &&
        <div className="session-note">Other players' letters show up once you finish.</div>}
    </div>
  );
};

export const SessionModal = ({ onClose, ...props }) => (
  <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
    <div className="modal-sheet" role="dialog" aria-modal="true" aria-label="Playing with friends">
      <button className="modal-close" aria-label="Close" onClick={onClose}>×</button>
      <SessionPanel {...props} />
    </div>
  </div>
);

export const NamePrompt = ({ initialName = '', onSubmit, onCancel }) => {
  const [name, setName] = useState(initialName);
  const submit = (event) => {
    event.preventDefault();
    if (name.trim()) onSubmit(name.trim());
  };
  const form = (
    <form className="name-prompt" onSubmit={submit}>
      <label htmlFor="player-name">What should your friends call you?</label>
      <input id="player-name" autoFocus required maxLength={20} value={name} autoComplete="nickname"
        onChange={(event) => setName(event.target.value)} placeholder="Your name" />
      {onCancel ? (
        <div className="session-actions">
          <button type="button" className="session-button secondary" onClick={onCancel}>Cancel</button>
          <button type="submit" className="session-button" disabled={!name.trim()}>Save name</button>
        </div>
      ) : (
        <>
          <button type="submit" className="pick-action create-game" disabled={!name.trim()}>Join game</button>
          <p className="pick-hint">You can change your name later in Players.</p>
        </>
      )}
    </form>
  );
  return onCancel ? <div className="modal-backdrop">{form}</div> : form;
};

export default SessionPanel;
