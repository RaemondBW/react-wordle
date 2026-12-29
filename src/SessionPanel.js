import React, { useLayoutEffect, useRef, useState } from 'react';
import { scoreGuess } from './scoring';
import { LOSS_SCORE, MAX_GUESSES, playerOutcome } from './session';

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

const PlayerBoards = ({ board, online, playerId, iAmDone, archived, initialPlayerId }) => {
  const strip = useRef(null);
  const initialCard = useRef(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const { word } = board;
  const players = Object.entries(board.players)
    .map(([id, player]) => ({ id, player, outcome: playerOutcome(player, word) }))
    .sort((a, b) => a.outcome.score - b.outcome.score
      || b.player.guesses.length - a.player.guesses.length
      || a.player.name.localeCompare(b.player.name));

  const syncEdges = () => {
    const el = strip.current;
    const left = el.scrollLeft > 1;
    const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
    setEdges(prev => prev.left === left && prev.right === right ? prev : { left, right });
  };

  useLayoutEffect(() => {
    const el = strip.current;
    const cards = Array.from(el.children);
    // Keep small groups compact. Flex wraps sooner if the screen is shorter
    // than the preferred columns, leaving extra columns within swipe reach.
    const layout = () => {
      const gap = parseFloat(getComputedStyle(el).gap) || 0;
      const step = cards[0].getBoundingClientRect().width + gap;
      const columns = Math.max(1, Math.floor((el.clientWidth + gap) / step));
      const perColumn = Math.ceil(cards.length / columns);
      let height = 0;
      let tallest = 0;
      cards.forEach((card, index) => {
        height = index % perColumn ? height + gap : 0;
        height += card.getBoundingClientRect().height;
        tallest = Math.max(tallest, height);
      });
      el.style.maxHeight = Math.ceil(tallest) + 'px';
      syncEdges();
    };
    layout();
    if (typeof ResizeObserver === 'undefined') return;
    // Updating the strip's height inside the observer can trigger a resize loop.
    let frame;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    });
    observer.observe(el);
    cards.forEach(card => observer.observe(card));
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [board.players]);

  const overflow = edges.left || edges.right;

  // Measure after the arrow controls appear, since they can change which
  // column contains the selected player. Never adjust an ongoing swipe.
  useLayoutEffect(() => {
    const el = strip.current;
    const card = initialCard.current;
    if (overflow && card && card.offsetLeft + card.offsetWidth > el.clientWidth) {
      el.scrollLeft = card.offsetLeft;
      syncEdges();
    }
  }, [overflow]);

  const move = direction => {
    const el = strip.current;
    const step = el.firstElementChild.getBoundingClientRect().width + (parseFloat(getComputedStyle(el).gap) || 0);
    const target = { ArrowLeft: el.scrollLeft - step, ArrowRight: el.scrollLeft + step,
      Home: 0, End: el.scrollWidth }[direction];
    el.scrollTo({
      left: target,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  };
  const navigate = event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    move(event.key);
  };

  return (
    <>
      <div className="session-players" ref={strip} role="region" aria-label="Player guesses"
        tabIndex={overflow ? 0 : undefined} onScroll={syncEdges} onKeyDown={navigate}>
        {players.map(({ id, player, outcome }) => (
          <div className={`session-player ${id === playerId ? 'me' : ''}`} key={id}
            ref={id === initialPlayerId ? initialCard : undefined}>
            <div className="session-player-name">
              <span className={`player-marker ${archived || online.includes(id) ? '' : 'offline'}`}
                style={{ backgroundColor: playerColor(id) }}>{playerInitial(player.name)}</span>
              <span className="player-name-text" title={player.name}>{player.name || 'Someone'}</span>
              {id === playerId && <span className="you">(you)</span>}
            </div>
            <div className="session-player-outcome">{outcomeText(player, outcome, archived)}</div>
            <MiniGrid guesses={player.guesses} word={word} showLetters={iAmDone || id === playerId} />
          </div>
        ))}
      </div>
      {overflow &&
        <div className="board-pages">
          <button aria-label="Previous players" disabled={!edges.left} onClick={() => move('ArrowLeft')}>‹</button>
          <span>{players.length} players</span>
          <button aria-label="Next players" disabled={!edges.right} onClick={() => move('ArrowRight')}>›</button>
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
        {standings.map(({ id, name, rank, wins, rounds, guesses }) => (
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
            <td>{rounds ? (Math.round(guesses * 100 / rounds) / 100).toFixed(2) : '–'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const tabs = [
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'history', label: 'Player history' },
];

const SessionTabs = ({ active, onSelect }) => {
  const navigate = event => {
    const index = tabs.findIndex(tab => tab.id === active);
    const next = { ArrowLeft: 1 - index, ArrowRight: 1 - index, Home: 0, End: 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onSelect(tabs[next].id);
    event.currentTarget.children[next].focus();
  };
  return (
    <div className="session-tabs" role="tablist" aria-label="Session views" onKeyDown={navigate}>
      {tabs.map(({ id, label }) => (
        <button key={id} id={`${id}-tab`} role="tab" aria-selected={active === id}
          tabIndex={active === id ? 0 : -1} aria-controls={`${id}-panel`} onClick={() => onSelect(id)}>
          {label}
        </button>
      ))}
    </div>
  );
};

const SessionPanel = ({ initialPlayerId, session, standings, roundNumber, status, onReconnect, online, playerId,
  iAmDone, onResume, onInvite, onRename, onClose }) => {
  const [tab, setTab] = useState(initialPlayerId ? 'history' : 'leaderboard');
  const historyOpen = tab === 'history';
  const [flash, setFlash] = useState('');
  const [selected, setSelected] = useState(session.round);
  // Finishing one round never unlocks another round's answer or guesses.
  const boards = [session, ...(session.history || [])].map(board => {
    const mine = board.players[playerId];
    const started = !!mine?.guesses.length;
    const done = board === session ? iAmDone : started && playerOutcome(mine, board.word).done;
    const label = board === session ? 'Current' : done ? board.word.toUpperCase()
      : started ? 'Unfinished' : 'Not started';
    return { board, done, started, label };
  });
  const index = Math.max(0, boards.findIndex(item => item.board.round === selected));
  const { board, done, started } = boards[index];
  const archived = index > 0;
  const offset = roundNumber - session.round;

  const invite = async () => {
    const message = await onInvite();
    if (message) {
      setFlash(message);
      setTimeout(() => setFlash(''), 2500);
    }
  };

  return (
    <>
      <div className="session-info">
        <h2 id="session-title">Players &amp; history</h2>
        <div className="session-header">
          <span className={`session-status ${status}`}>
            <span className="dot" />{statusText(status, online.length)}
            {status !== 'connected' &&
              <button type="button" className="reconnect" onClick={onReconnect}>Reconnect</button>}
          </span>
          <button className="rename" onClick={onRename}>Change name</button>
        </div>
      </div>
      <SessionTabs active={tab} onSelect={setTab} />
      <div className="session-views">
        <div className="session-summary" id="leaderboard-panel" role="tabpanel"
          aria-labelledby="leaderboard-tab" aria-hidden={historyOpen}>
          <Standings standings={standings} playerId={playerId} online={online} />
          <p className="session-note">Lowest average leads. Only finished rounds count. A loss counts as {LOSS_SCORE} guesses.</p>
        </div>
        <div className="round-details" id="history-panel" role="tabpanel"
          aria-labelledby="history-tab" aria-hidden={!historyOpen}>
          <div className="round-picker">
            <button aria-label="Previous round" disabled={index === boards.length - 1}
              onClick={() => setSelected(boards[index + 1].board.round)}>‹</button>
            <select aria-label="View round" value={board.round} onChange={event => setSelected(Number(event.target.value))}>
              {boards.map(({ board: item, label }) => (
                <option key={item.round} value={item.round}>
                  Round {item.round + offset} · {label}
                </option>
              ))}
            </select>
            <button aria-label="Next round" disabled={!archived}
              onClick={() => setSelected(boards[index - 1].board.round)}>›</button>
          </div>
          {Object.keys(board.players).length
            ? <PlayerBoards key={board.round} board={board} playerId={playerId} online={online}
              iAmDone={done} archived={archived} initialPlayerId={!archived ? initialPlayerId : undefined} />
            : <p className="session-note">No guesses were submitted this round.</p>}
          {!done && Object.keys(board.players).some(id => id !== playerId) &&
            <p className="session-note spoiler-note">Other players’ letters show up once you finish.</p>}
        </div>
      </div>
      <div className="session-actions">
        {historyOpen && archived && !done ? (
          <button className="session-button" onClick={() => onResume(board.round)}>
            {started ? 'Resume' : 'Play'} round {board.round + offset}
          </button>
        ) : historyOpen && archived ? (
          <button className="session-button" onClick={onClose}>Back to game</button>
        ) : (
          <button className="session-button" onClick={invite}>Invite friends</button>
        )}
      </div>
      {flash && <div className="session-flash" role="status">{flash}</div>}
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
