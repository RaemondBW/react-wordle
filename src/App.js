import './App.css';
import React, { useState, useEffect} from 'react';
import wordleAnswers from './wordleAnswers.json';
import { scoreGuess } from './scoring';
import { SessionModal, NamePrompt, playerOutcome, playerColor, playerInitial, markerRow } from './SessionPanel';
import {
  useRoomSession, newRoomId, isValidRoomId, getPlayerId, isWord, isRound,
  encodeResult, decodeResult,
} from './session';

const wordLength = 5;
const numberOfGuesses = 6;

// Timing of the tile flip when a guess is entered (matches the NYT game).
const flipDuration = 500;
const flipStagger = 300;
const revealDuration = flipStagger * (wordLength - 1) + flipDuration;

const wordleAnswerSet = new Set(wordleAnswers);

// The query string is base64 of "word=...&room=...&round=...&r=..." so the answer isn't readable at a glance.
const gameUrl = (word, room, round, result) => {
  const params = new URLSearchParams({ word, room, round });
  if (result) params.set('r', result);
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
  const room = isValidRoomId(args.room) ? args.room : newRoomId();
  const round = isRound(Number(args.round)) ? Number(args.round) : 0;
  return { word, room, round, result: args.r ? decodeResult(args.r) : null };
};

const emojiGrid = (guesses, word) => guesses
  .map((guess) => scoreGuess(guess, word).map((c) => ({ green: '🟩', yellow: '🟨', gray: '⬜' })[c]).join(''))
  .join('\n');

// Share sheet on phones, clipboard elsewhere. Returns a message to show, if any.
const shareLink = async (text, url) => {
  if (navigator.share) {
    try {
      await navigator.share({ text, url });
      return '';
    } catch (e) {
      if (e && e.name === 'AbortError') return '';
    }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    return 'Link copied';
  } catch (e) {
    window.prompt('Copy this link:', url);
    return '';
  }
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
            <button className="row-markers" onClick={onMarkerClick}
              aria-label={markers[word_index].map((m) => m.name).join(', ')}>
              {markers[word_index].slice(0, markers[word_index].length > MAX_MARKERS_PER_ROW ? MAX_MARKERS_PER_ROW - 1 : MAX_MARKERS_PER_ROW).map((m) => (
                <span key={m.id} title={m.name}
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

const WordPicker = ({ onStart, onCancel, isValidWord, group }) => {
  const [requestedWord, setRequestedWord] = useState('');
  const [invalid, setInvalid] = useState(false);
  const create = (event) => {
    event.preventDefault();
    const word = requestedWord.trim().toLowerCase();
    if (isWord(word) && isValidWord(word)) onStart(word);
    else setInvalid(true);
  };
  const random = () => onStart(wordleAnswers[Math.floor(Math.random() * wordleAnswers.length)]);

  return (
    <form onSubmit={create} className="word-picker">
      <div className="wordPickerText">
        <label htmlFor="word"><b>Pick a 5 letter word for people to guess</b></label>
      </div>
      {group && <p className="round-note">Starting a game moves everyone here to a new board, even if they’re still playing.</p>}
      <input id="word" className={`wordInput ${invalid ? 'shake' : ''}`} value={requestedWord}
        autoComplete="off" onChange={(event) => {
          setRequestedWord(event.target.value);
          setInvalid(false);
        }} />
      <div className="button">
        <button className="button-text" type="submit"><b>Make Game!</b></button>
      </div>
      <div className="button">
        <button className="button-text" type="button" onClick={random}><b>Pick a random word</b></button>
      </div>
      {onCancel && <button type="button" className="cancel-round" onClick={onCancel}>Cancel</button>}
    </form>
  );
};

const WordleGame = ({ room, playerId, session, status, online,
  rename, submit, startRound, isValidWord, notice }) => {
  const { word, round } = session;
  const { name, guesses: submittedGuesses } = session.players[playerId];
  const guessIndex = submittedGuesses.length;
  const [draft, setDraft] = useState('');
  const previousGuesses = Array.from({ length: numberOfGuesses }, (_, i) =>
    submittedGuesses[i] ?? (i === guessIndex ? draft : ''));
  const [invalidGuess, setInvalidGuess] = useState(false);
  const [picking, setPicking] = useState(false);
  const [revealingRow, setRevealingRow] = useState(null);
  const [namePromptOpen, setNamePromptOpen] = useState(false);
  const [playersOpen, setPlayersOpen] = useState(false);
  const [announcement, setAnnouncement] = useState(notice);
  useEffect(() => {
    if (!announcement) return;
    const timer = setTimeout(() => setAnnouncement(''), 3500);
    return () => clearTimeout(timer);
  }, [announcement]);

  // Drop focus from whatever opened the modal, or typing on a real keyboard
  // would be ignored (and Enter would just reopen it).
  const closePlayers = () => {
    setPlayersOpen(false);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  const isRevealing = revealingRow !== null;
  const gameOver = guessIndex >= numberOfGuesses || submittedGuesses.includes(word);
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

  const handleInvite = () => shareLink('Play this Wordle with me', gameUrl(word, room, round));

  const handleShareResult = () => {
    const mine = session.players[playerId];
    if (!mine) return Promise.resolve('');
    const outcome = playerOutcome(mine, word);
    const text = `Wordle Pick ${outcome.solved ? outcome.score : 'X'}/${numberOfGuesses}\n${emojiGrid(mine.guesses, word)}`;
    return shareLink(text, gameUrl(word, room, round, encodeResult(playerId, mine)));
  };

  // Wait until the flip finishes before updating the keyboard.
  const keyboardLetterColors = getKeyboardLetterColors(
    previousGuesses.slice(0, isRevealing ? revealingRow : guessIndex),
    word
  );

  const handleKeyPress = (letter) => {
    if (gameOver || isRevealing || namePromptOpen || playersOpen || picking) return;
    setInvalidGuess(false);
    if (letter === '⌫') {
      setDraft(draft.slice(0, -1));
    } else if (letter === 'ENTER') {
      if (draft.length === wordLength && isValidWord(draft)) {
        setRevealingRow(guessIndex);
        submit(draft);
        setDraft('');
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
        if (e.key === 'Escape') setPicking(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.target instanceof Element && e.target.closest('input, textarea')) {
        return;
      }
      if (playersOpen) {
        if (e.key === 'Escape') closePlayers();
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
      {announcement && <div className="round-notice" role="status">{announcement}</div>}
      <WordleBoard word={word} previousGuesses={previousGuesses} guessIndex={guessIndex}
        invalidGuess={invalidGuess} revealingRow={revealingRow}
        markers={rowMarkers} onMarkerClick={() => setPlayersOpen(true)}/>
      <Keyboard handleKeyPress={handleKeyPress} letterColors={keyboardLetterColors}/>
      {playersOpen &&
        <SessionModal
          onClose={closePlayers}
          session={session}
          status={status}
          online={online}
          playerId={playerId}
          word={word}
          iAmDone={gameOver && !isRevealing}
          onInvite={handleInvite}
          onShareResult={handleShareResult}
          onRename={() => setNamePromptOpen(true)}
        />
      }
      <div className="button new-game">
        <button className={`button-text new-game-button ${gameOver && !isRevealing ? 'game-over' : ''}`}
          onClick={() => setPicking(true)}><b>Make a new game!</b></button>
        <button className="button-text new-game-button friends-button players-button" onClick={() => setPlayersOpen(true)}>
          <span className={`dot ${status === 'connected' ? 'online' : 'waiting'}`} />
          <b>Players · {Object.keys(session.players).length}</b>
        </button>
      </div>
      {namePromptOpen &&
        <NamePrompt initialName={name} onSubmit={handleNameSubmit} onCancel={() => setNamePromptOpen(false)} />
      }
      {picking &&
        <div className="modal-backdrop">
          <div className="modal-sheet" role="dialog" aria-modal="true" aria-label="New game">
            <WordPicker isValidWord={isValidWord} onStart={startRound} onCancel={() => setPicking(false)}
              group={Object.keys(session.players).length > 1 || online.length > 1} />
          </div>
        </div>
      }
    </div>
  );
};

const Room = ({ game, isValidWord }) => {
  const [playerId] = useState(getPlayerId);
  const state = useRoomSession(game, playerId);
  const { word, round, startedBy } = state.session;
  const { room } = game;

  useEffect(() => {
    // Keep the address bar ready to copy, without result data or past rounds.
    window.history.replaceState(null, '', gameUrl(word, room, round));
  }, [word, room, round]);

  // Remount just the board. Drafts, animations and dialogs belong to one
  // round, while the room and its live connections span the whole match.
  const notice = round > game.round && startedBy ? `${startedBy} started a new game` : '';
  return <WordleGame key={`${round}-${word}`} {...state} room={room}
    playerId={playerId} isValidWord={isValidWord} notice={notice} />;
};

function App() {
  const [game, setGame] = useState(readGame);
  const [dictionary, setDictionary] = useState(() => new Set());
  useEffect(() => {
    document.title = 'Wordle Pick';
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
