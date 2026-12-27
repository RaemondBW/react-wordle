import React, { useEffect, useState } from 'react';
import { scoreGuess } from './scoring';
import { MAX_GUESSES, playerOutcome } from './session';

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
  if (status === 'offline') return 'Offline';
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

// Keep one row of boards visible. Short landscape screens share the
// available width with the standings.
const boardsPerPage = () =>
  window.innerWidth >= 480 && window.innerHeight > 500 ? 3 : 2;

const PlayerBoards = ({ board, online, playerId, iAmDone, archived }) => {
  const [pageSize, setPageSize] = useState(boardsPerPage);
  const [page, setPage] = useState(0);
  useEffect(() => {
    const resize = () => setPageSize(boardsPerPage());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const { word } = board;
  const players = Object.entries(board.players)
    .map(([id, player]) => ({ id, player, outcome: playerOutcome(player, word) }))
    .sort((a, b) => a.outcome.score - b.outcome.score
      || b.player.guesses.length - a.player.guesses.length
      || a.player.name.localeCompare(b.player.name));

  const lastPage = Math.ceil(players.length / pageSize) - 1;
  const current = Math.min(page, lastPage);
  const start = current * pageSize;
  const visible = players.slice(start, start + pageSize);
  // Hold the controls still when the next page has fewer guesses.
  const rows = Math.max(...players.map(({ player }) => player.guesses.length));
  return (
    <>
      <div className="session-players" style={{ '--guess-rows': rows }}>
        {visible.map(({ id, player, outcome }) => (
          <div className={`session-player ${id === playerId ? 'me' : ''}`} key={id}>
            <div className="session-player-name">
              <span className={`player-marker ${archived || online.includes(id) ? '' : 'offline'}`}
                style={{ backgroundColor: playerColor(id) }}>{playerInitial(player.name)}</span>
              <span className="player-name-text">{player.name || 'Someone'}</span>
              {id === playerId && <span className="you">(you)</span>}
            </div>
            <div className="session-player-outcome">{outcomeText(player, outcome, archived)}</div>
            <MiniGrid guesses={player.guesses} word={word} showLetters={archived || iAmDone || id === playerId} />
          </div>
        ))}
      </div>
      {lastPage > 0 &&
        <div className="board-pages">
          <button aria-label="Previous players" disabled={current === 0}
            onClick={() => setPage(current - 1)}>‹</button>
          <span aria-live="polite">
            {visible.length === 1 ? `Player ${start + 1}` : `Players ${start + 1}–${start + visible.length}`} of {players.length}
          </span>
          <button aria-label="Next players" disabled={current === lastPage}
            onClick={() => setPage(current + 1)}>›</button>
        </div>}
    </>
  );
};

const Standings = ({ standings, playerId, online }) => (
  <div className="standings-scroll" tabIndex={0} role="region" aria-label="Player standings">
    <table className="standings" aria-label="Session leaderboard">
      <thead>
        <tr>
          <th scope="col" aria-label="Rank">#</th>
          <th scope="col">Player</th>
          <th scope="col">Wins</th>
          <th scope="col">Played</th>
          <th scope="col">Avg. guesses</th>
        </tr>
      </thead>
      <tbody>
        {standings.map(({ id, name, rank, wins, rounds, average }) => (
          <tr key={id} className={rank === 1 ? 'leader' : ''}>
            <td>{rank ?? '–'}</td>
            <th scope="row">
              <div className="session-player-name">
                <span aria-hidden="true" className={`player-marker ${online.includes(id) ? '' : 'offline'}`}
                  style={{ backgroundColor: playerColor(id) }}>{playerInitial(name)}</span>
                <span className="player-name-text" title={name}>{name || 'Someone'}</span>
                {id === playerId && <span className="you">(you)</span>}
              </div>
            </th>
            <td>{wins}</td>
            <td>{rounds}</td>
            <td>{average === null ? '–' : average.toFixed(2)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const SessionPanel = ({ session, standings, roundNumber, status, onReconnect, online, playerId,
  iAmDone, onInvite, onShareResult, onRename, onClose }) => {
  const [flash, setFlash] = useState('');
  const [selected, setSelected] = useState(session.round);
  const boards = [session, ...(session.history || [])];
  const index = Math.max(0, boards.findIndex(board => board.round === selected));
  const board = boards[index];
  const archived = index > 0;
  const offset = roundNumber - session.round;

  const run = async (action) => {
    const message = await action();
    if (message) {
      setFlash(message);
      setTimeout(() => setFlash(''), 2500);
    }
  };

  return (
    <>
      <div className="session-summary">
        <h2 id="session-title">Players &amp; history</h2>
        <div className="session-header">
          <span className={`session-status ${status}`}>
            <span className="dot" />{statusText(status, online.length)}
            {status !== 'connected' &&
              <button type="button" className="reconnect" onClick={onReconnect}>Reconnect</button>}
          </span>
          <button className="rename" onClick={onRename}>Change name</button>
        </div>
        <Standings standings={standings} playerId={playerId} online={online} />

        <p className="session-note">Lowest average leads. Only finished rounds count, with {MAX_GUESSES} guesses for a loss.</p>
      </div>
      <div className="round-details">
        <div className="round-picker">
          <button aria-label="Previous round" disabled={index === boards.length - 1}
            onClick={() => setSelected(boards[index + 1].round)}>‹</button>
          <select aria-label="View round" value={board.round} onChange={event => setSelected(Number(event.target.value))}>
            {boards.map(item => (
              <option key={item.round} value={item.round}>
                Round {item.round + offset} · {item === session ? 'Current' : item.word.toUpperCase()}
              </option>
            ))}
          </select>
          <button aria-label="Next round" disabled={!archived}
            onClick={() => setSelected(boards[index - 1].round)}>›</button>
        </div>
        {Object.keys(board.players).length
          ? <PlayerBoards key={board.round} board={board} playerId={playerId} online={online} iAmDone={iAmDone} archived={archived} />
          : <p className="session-note">No guesses were submitted this round.</p>}
        {!archived && !iAmDone && Object.keys(board.players).length > 1 &&
          <p className="session-note spoiler-note">Other players’ letters show up once you finish.</p>}

        <div className="session-actions">
          {archived ? (
            <button className="session-button" onClick={onClose}>Back to game</button>
          ) : (
            <>
              <button className="session-button" onClick={() => run(onInvite)}>Invite friends</button>
              <button className="session-button" disabled={!iAmDone} onClick={() => run(onShareResult)}
                title={iAmDone ? '' : 'Finish your game first'}>
                Share my result
              </button>
            </>
          )}
        </div>
        {flash && <div className="session-flash" role="status">{flash}</div>}
      </div>
    </>
  );
};

export const SessionModal = ({ onClose, ...props }) => (
  <div className="modal-backdrop" onClick={event => event.target === event.currentTarget && onClose()}>
    <div className="modal-sheet session-panel" role="dialog" aria-modal="true" aria-labelledby="session-title">
      <button autoFocus className="modal-close" aria-label="Close" onClick={onClose}>×</button>
      <SessionPanel {...props} onClose={onClose} />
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
          <p className="pick-hint">You can change your name later in Players &amp; history.</p>
        </>
      )}
    </form>
  );
  return onCancel ? <div className="modal-backdrop">{form}</div> : form;
};

export default SessionPanel;
