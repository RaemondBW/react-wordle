import './App.css';
import friends from './tile-friends.svg';
import WordPicker, { GameTitle, randomAnswer } from './WordPicker';
import React, { useEffect, useReducer, useState } from 'react';
import wordleAnswers from './wordleAnswers.json';
import { scoreGuess } from './scoring';
import { SessionModal, NamePrompt, playerColor, playerInitial, markerRow } from './SessionPanel';
import {
  useRoomSession, newRoomId, isValidRoomId, getPlayerId, isWord, isRound,
  decodeResult, getSavedName, saveName, playerOutcome, MAX_GUESSES as numberOfGuesses,
} from './session';

const wordLength = 5;

// Timing of the tile flip when a guess is entered (matches the NYT game).
const flipDuration = 500;
const flipStagger = 300;
const revealDuration = flipStagger * (wordLength - 1) + flipDuration;

const wordleAnswerSet = new Set(wordleAnswers);

// The query string is base64 of "word=...&room=...&round=..." so the answer isn't readable at a glance.
const gameUrl = (word, room, round) => {
  const params = new URLSearchParams({ word, room, round });
  return window.location.origin + window.location.pathname + `?${btoa(params.toString())}`;
};

const parseUrlArgs = () => {
  try {
    return Object.fromEntries(new URLSearchParams(atob(window.location.search.substring(1))));
  } catch (e) {
    return {};
  }
};

const readGame = () => {
  const args = parseUrlArgs();
  const word = args.word?.toLowerCase();
  if (!isWord(word)) return null;
  const invited = isValidRoomId(args.room);
  const room = invited ? args.room : newRoomId();
  const round = isRound(Number(args.round)) ? Number(args.round) : 0;
  return { word, room, round, invited, result: args.r ? decodeResult(args.r) : null };
};

// Share sheet on phones, clipboard elsewhere. Returns a message to show, if any.
const shareLink = async (url) => {
  if (navigator.share) {
    try {
      await navigator.share({ text: 'Join me for a game of Wordle with Friends!', url });
      return '';
    } catch (e) {
      if (e && e.name === 'AbortError') return '';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'Link copied';
  } catch (e) {
    window.prompt('Copy this link:', url);
    return '';
  }
};

const InviteFriends = ({ onInvite, announcement, onReconnect }) => {
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 3000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const invite = async (event) => {
    // Pointer users can continue typing a guess when the share sheet closes.
    if (event.detail) event.currentTarget.blur();
    setFeedback(await onInvite());
  };

  return (
    <div className="game-invite">
      <img src={friends} alt="" width="120" height="57" />
      <div>
        <button type="button" className="invite-button" onClick={invite}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
            strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={feedback ? 'm5 12 4 4L19 6' : 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'} />
          </svg>
          <span aria-live="polite">{feedback || 'Invite friends'}</span>
        </button>
        <div className="invite-hint" role="status">
          {onReconnect
            ? <button type="button" className="reconnect" onClick={onReconnect}>Reconnect</button>
            : announcement || 'One link for every round'}
        </div>
      </div>
    </div>
  );
};

const getKeyboardLetterColors = (guesses, answer) => {
  const colors = {};
  guesses.forEach((guess) => {
    guess.split('').forEach((letter, i) => {
      if (answer[i] === letter) {
        colors[letter] = "green";
      } else if (answer.includes(letter)) {
        if (colors[letter] !== "green") {
          colors[letter] = "yellow";
        }
      } else if (!colors[letter]) {
        colors[letter] = "gray";
      }
    });
  });
  return colors;
}

const MAX_MARKERS_PER_ROW = 4;

const WordleBoard = ({word, previousGuesses, guessIndex, invalidGuess, revealingRow, markers = [], onMarkerClick}) => {

  const getLetterStatus = (guess, index, activeGuess) => {
    if (activeGuess || index >= guess.length) {
      return '';
    }
    return scoreGuess(guess, word)[index];
  }

  return (
    <div className="gameboard" role="group" aria-label="Game board">
      {previousGuesses.map((guess, word_index) => (
        <div key={word_index} className={`gameboard-row ${(invalidGuess && guessIndex === word_index) ? "shake" : ""}`}>
          <div className="row-tiles">
          {[...Array(wordLength)].map((e, letter_index) => (
            <div
              key={letter_index}
              className={`letter ${getLetterStatus(guess, letter_index, guessIndex === word_index)} ${revealingRow === word_index ? "flip" : ""}`}
              style={revealingRow === word_index ? {
                animationDuration: `${flipDuration}ms`,
                animationDelay: `${letter_index * flipStagger}ms`,
              } : undefined}
            >
              <b>{guess.length > letter_index ? guess[letter_index].toUpperCase() : ''}</b>
            </div>
          ))}
          {markers[word_index] && markers[word_index].length > 0 &&
            <button className="row-markers"
              onClick={event => onMarkerClick(event.target.dataset.playerId || markers[word_index][0].id)}
              aria-label={markers[word_index].map((m) => m.name).join(', ')}>
              {markers[word_index].slice(0, markers[word_index].length > MAX_MARKERS_PER_ROW ? MAX_MARKERS_PER_ROW - 1 : MAX_MARKERS_PER_ROW).map((m) => (
                <span key={m.id} data-player-id={m.id} title={m.name}
                  className={`player-marker ${m.state} ${m.online ? '' : 'offline'}`}
                  style={{ backgroundColor: m.color }}>{m.initial}</span>
              ))}
              {markers[word_index].length > MAX_MARKERS_PER_ROW &&
                <span className="player-marker more">+{markers[word_index].length - MAX_MARKERS_PER_ROW + 1}</span>}
            </button>
          }
          </div>
        </div>
      ))}
    </div>
  );
}

const Keyboard = ({ handleKeyPress, letterColors}) => {
  const keys = [
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
    ['ENTER','z', 'x', 'c', 'v', 'b', 'n', 'm','⌫'],
  ];

  const handleClick = (letter) => {
    handleKeyPress(letter);
  };

  return (
    <div className="keyboard">
      {keys.map((row) => (
        <div className="keyboard-row" key={row}>
          {row.map((letter) => (
            <button
              key={letter}
              className={`key ${letterColors[letter] ?? ''} ${letter === 'ENTER'?'enter':''} ${letter === '⌫' ? 'backspace' : ''}`}
              onClick={() => handleClick(letter)}
            >
              <b>{letter.toUpperCase()}</b>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
};

// Read the shared deadline on every tick so background tabs catch up immediately.
const useRoundCountdown = (opensAt) => {
  const [, refresh] = useReducer(n => n + 1, 0);
  const seconds = Math.max(0, Math.ceil(((opensAt || 0) - Date.now()) / 1000));
  useEffect(() => {
    if (!seconds) return;
    const delay = opensAt - Date.now() - (seconds - 1) * 1000;
    const timer = setTimeout(refresh, delay);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [opensAt, seconds]);
  return seconds;
};

const RoundIntro = ({ start, seconds, waiting }) => {
  const title = <><strong>{start.name || 'Someone'}</strong> started a new round!</>;
  if (waiting) {
    return (
      <div className="round-toast" role="status">
        <div>{title}</div>
        Round {start.number} opens in {seconds}s. Keep guessing!
      </div>
    );
  }
  return (
    <div className="modal-backdrop round-intro">
      <div className="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="round-title">
        <img src={friends} alt="" width="160" height="76" />
        <h2 id="round-title">{title}</h2>
        <div role="status" aria-atomic="true">
          Round {start.number} opens in
          <span className="countdown-tile" key={seconds}>{seconds}</span>
        </div>
      </div>
    </div>
  );
};

const WordleGame = ({ sessionUrl, playerId, session, standings, status, online, reconnect,
  rename, submit, startRound, isValidWord, roundStart, seconds, draft, setDraft, roundNumber, nextRound, joinNext,
  returning, resumeRound }) => {
  const { word } = session;
  const { name, guesses: submittedGuesses } = session.players[playerId];
  const guessIndex = submittedGuesses.length;
  const previousGuesses = Array.from({ length: numberOfGuesses }, (_, i) =>
    submittedGuesses[i] ?? (i === guessIndex ? draft : ''));
  const [invalidGuess, setInvalidGuess] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const picking = pickerOpen && !nextRound;
  const [revealingRow, setRevealingRow] = useState(null);
  const [namePromptOpen, setNamePromptOpen] = useState(false);
  const [panel, setPanel] = useState(null);
  // Keep the usual invite hint during a short handshake. A longer wait
  // offers the same retry as Players, without navigating away from a guess.
  const [showRetry, setShowRetry] = useState(false);
  const connected = status === 'connected';
  useEffect(() => {
    if (connected) {
      setShowRetry(false);
      return;
    }
    if (showRetry) return;
    const timer = setTimeout(() => setShowRetry(true), 4000);
    return () => clearTimeout(timer);
  }, [connected, showRetry]);

  const retry = () => {
    setShowRetry(false);
    reconnect();
  };

  // Drop focus from whatever opened the modal, or typing on a real keyboard
  // would be ignored (and Enter would just reopen it).
  const closePanel = () => {
    setPanel(null);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  const isRevealing = revealingRow !== null;
  const outcome = playerOutcome(session.players[playerId], word);
  const finished = outcome.done && !isRevealing;
  const nextLabel = returning ? `Return to round ${nextRound}` : `Join round ${nextRound}`;
  const startRandom = () => {
    const used = new Set((session.history || []).map(board => board.word));
    used.add(word);
    startRound(randomAnswer(used));
  };
  const handleNameSubmit = (value) => {
    rename(value);
    setNamePromptOpen(false);
  };

  // Everyone else's position, grouped by the board row it belongs on.
  const rowMarkers = Array.from({ length: numberOfGuesses }, () => []);
  Object.entries(session.players).forEach(([id, player]) => {
    if (id === playerId) return;
    const outcome = playerOutcome(player, word);
    rowMarkers[markerRow(player, outcome)].push({
      id,
      name: player.name || 'Someone',
      initial: playerInitial(player.name),
      color: playerColor(id),
      online: online.includes(id),
      state: outcome.solved ? 'solved' : outcome.done ? 'failed' : 'playing',
    });
  });

  const handleInvite = () => shareLink(sessionUrl);

  // Wait until the flip finishes before updating the keyboard.
  const keyboardLetterColors = getKeyboardLetterColors(
    previousGuesses.slice(0, isRevealing ? revealingRow : guessIndex),
    word
  );

  const handleKeyPress = (letter) => {
    if (outcome.done || isRevealing || namePromptOpen || panel || picking) return;
    setInvalidGuess(false);
    if (letter === '⌫') {
      setDraft(draft.slice(0, -1));
    } else if (letter === 'ENTER') {
      if (draft.length === wordLength && isValidWord(draft)) {
        setRevealingRow(guessIndex);
        submit(draft);
      } else {
        setInvalidGuess(true);
      }
    } else if (draft.length < wordLength) {
      setDraft(draft + letter);
    }
  };

  // Re-subscribed on every render so the handler always sees the current game state.
  useEffect(() => {
    function handleKeyDown(e) {
      if (picking) {
        if (e.key === 'Escape') setPickerOpen(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.target instanceof Element && e.target.closest('input, textarea')) {
        return;
      }
      if (panel) {
        if (e.key === 'Escape') closePanel();
        return;
      }
      const focusedButton = e.target instanceof Element ? e.target.closest('button') : null;
      if (focusedButton && !focusedButton.closest('.keyboard')) {
        return;
      }
      if (e.key === "Backspace") {
        handleKeyPress("⌫")
      } else if (e.key === "Enter") {
        // Otherwise Enter would also "click" the on-screen key that was pressed last.
        e.preventDefault();
        handleKeyPress("ENTER")
      } else if (/^[a-z]$/i.test(e.key)) {
        handleKeyPress(e.key.toLowerCase());
      }
    }

    document.addEventListener('keydown', handleKeyDown);

    return function cleanup() {
      document.removeEventListener('keydown', handleKeyDown);
    }
  });

  useEffect(() => {
    if (revealingRow === null) {
      return;
    }
    const timer = setTimeout(() => setRevealingRow(null), revealDuration);
    return () => clearTimeout(timer);
  }, [revealingRow]);

  return (
    <div className="game">
      <header className="game-header">
        <GameTitle />
        {seconds > 0
          ? <RoundIntro start={roundStart} seconds={seconds} waiting />
          : <InviteFriends onInvite={handleInvite} onReconnect={showRetry && !connected && !panel ? retry : null}
            announcement={nextRound ? `Round ${roundNumber} · Round ${nextRound} ready` : ''} />}
      </header>
      <WordleBoard word={word} previousGuesses={previousGuesses} guessIndex={guessIndex}
        invalidGuess={invalidGuess} revealingRow={revealingRow}
        markers={rowMarkers} onMarkerClick={id => setPanel({ initialPlayerId: id })}/>
      {finished ? (
        <section className="round-finish" aria-label="Round complete">
          <h2>{outcome.solved ? `Solved in ${outcome.score}!` : `The word was ${word.toUpperCase()}`}</h2>
          <button className="pick-action create-game" onClick={nextRound ? joinNext : startRandom}>
            {nextRound ? nextLabel : 'Next random round'} <span aria-hidden="true">→</span>
          </button>
          {!nextRound && online.length > 1 && <p>Friends can finish this word and join when they’re ready.</p>}
        </section>
      ) : <Keyboard handleKeyPress={handleKeyPress} letterColors={keyboardLetterColors}/>}
      {panel &&
        <SessionModal
          initialPlayerId={panel.initialPlayerId}
          onClose={closePanel}
          session={session}
          standings={standings}
          roundNumber={roundNumber}
          status={status}
          onReconnect={retry}
          online={online}
          playerId={playerId}
          iAmDone={finished}
          onResume={resumeRound}
          onInvite={handleInvite}
          onRename={() => setNamePromptOpen(true)}
        />
      }
      <div className="button new-game">
        {nextRound
          ? !finished && <button className="button-text new-game-button join-round" onClick={joinNext}>
            {nextLabel} <span aria-hidden="true">→</span>
          </button>
          : <button className="button-text new-game-button" onClick={() => setPickerOpen(true)}>New game</button>}
        <button className="button-text new-game-button players-button" onClick={() => setPanel({})}>
          <span className={`dot ${status === 'connected' ? 'online' : 'waiting'}`} />
          <b>Players &amp; history · {standings.length}</b>
        </button>
      </div>
      {namePromptOpen &&
        <NamePrompt initialName={name} onSubmit={handleNameSubmit} onCancel={() => setNamePromptOpen(false)} />
      }
      {picking &&
        <div className="modal-backdrop">
          <div className="modal-sheet" role="dialog" aria-modal="true" aria-label="New game">
            <WordPicker isValidWord={isValidWord} onStart={startRound} onRandom={startRandom} onCancel={() => setPickerOpen(false)}
              group={Object.keys(session.players).length > 1 || online.length > 1} />
          </div>
        </div>
      }
    </div>
  );
};

const Room = ({ game, isValidWord }) => {
  const [name, setName] = useState(getSavedName);

  // An invitee should appear to peers only after choosing their name.
  // Creating a game still goes straight to the board.
  if (game.invited && !name) {
    const join = (value) => {
      saveName(value);
      setName(value);
    };
    return (
      <main className="pick-home join-game">
        <img className="tile-friends" src={friends} width="360" height="170" alt="" />
        <GameTitle />
        <NamePrompt onSubmit={join} />
      </main>
    );
  }
  return <ConnectedRoom game={game} isValidWord={isValidWord} initialName={name} />;
};

const ConnectedRoom = ({ game, isValidWord, initialName }) => {
  const [playerId] = useState(getPlayerId);
  const state = useRoomSession(game, playerId, initialName);
  const { word, round } = state.session;
  const seconds = useRoundCountdown(state.roundStart.opensAt);
  // Every invite uses the first board as a permanent address. Result links
  // carry their own round in the payload, which we strip from the address bar.
  const { history } = state.session;
  const first = history?.length ? history[history.length - 1] : state.session;
  const address = gameUrl(first.word, game.room, first.round);
  useEffect(() => {
    if (window.location.href !== address) window.history.replaceState(null, '', address);
  }, [address]);

  // Remount just the board. Drafts, animations and dialogs belong to one
  // round, while the room and its live connections span the whole match.
  if (seconds > 0 && !state.nextRound) {
    return <RoundIntro start={state.roundStart} seconds={seconds} />;
  }
  return <WordleGame key={`${round}-${word}`} {...state} sessionUrl={address}
    playerId={playerId} isValidWord={isValidWord} seconds={seconds} />;
};

function App() {
  const [game, setGame] = useState(readGame);
  const [dictionary, setDictionary] = useState(() => new Set());
  useEffect(() => {
    document.title = 'Wordle with Friends';
    fetch(new URL('dictionary.json', window.location.href))
      .then(response => response.json())
      .then(data => setDictionary(new Set(data.dictionary[wordLength - 1])))
      .catch(() => {}); // The bundled answer list still works offline.
  }, []);

  const isValidWord = (word) => dictionary.has(word.toUpperCase()) || wordleAnswerSet.has(word);
  const createGame = (word) => {
    const room = newRoomId();
    window.history.pushState(null, '', gameUrl(word, room, 1));
    setGame({ word, room, round: 1 });
  };

  useEffect(() => {
    const onNavigate = () => setGame(readGame());
    window.addEventListener('popstate', onNavigate);
    return () => window.removeEventListener('popstate', onNavigate);
  }, []);

  return (
    <div className="App">
      {game
        ? <Room key={game.room} game={game} isValidWord={isValidWord} />
        : <WordPicker isValidWord={isValidWord} onStart={createGame} />}
    </div>
  );
}

export default App;
