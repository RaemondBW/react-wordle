import { useState } from 'react';
import wordleAnswers from './wordleAnswers.json';
import { isWord } from './session';
import friends from './tile-friends.svg';
import './WordPicker.css';

export const GameTitle = () => (
  <h1 className="game-title">Wordle <small>with</small> <span>Friends</span></h1>
);

const PlayGuide = () => (
  <section className="play-guide" aria-labelledby="guide-title">
    <h2 id="guide-title">How to play</h2>
    <ol>
      <li>
        <svg viewBox="0 0 64 48" aria-hidden="true">
          <g transform="rotate(-34 32 24)" fill="#a3c9ef">
            <path d="M29 13H15a11 11 0 0 0 0 22h14a11 11 0 0 0 11-11h-7a4 4 0 0 1-4 4H15a4 4 0 0 1 0-8h14Z"/>
            <path d="M35 35h14a11 11 0 0 0 0-22H35a11 11 0 0 0-11 11h7a4 4 0 0 1 4-4h14a4 4 0 0 1 0 8H35Z"/>
          </g>
          <path d="m8 11 6 4m3-12 3 7m30 23 7 4m-12 1 3 7"/>
        </svg>
        <div>
          <h3>Share the link</h3>
          <p>Tap <strong>Invite friends</strong> on the board. Anyone who opens your link can play along.</p>
        </div>
      </li>
      <li>
        <svg viewBox="0 0 64 48" aria-hidden="true">
          <g transform="rotate(-7 32 24)">
            <rect x="1" y="14" width="19" height="21" rx="3" fill="#80d293"/>
            <rect x="23" y="14" width="19" height="21" rx="3" fill="#ffd15c"/>
            <rect x="45" y="14" width="18" height="21" rx="3" fill="#b8c0c1"/>
            <path d="m6 24 3 3 6-6m13 3h9m-4-4 4 4-4 4m18-7 6 6m0-6-6 6"/>
          </g>
        </svg>
        <div>
          <h3>Six guesses each</h3>
          <p>Green is in the right spot. Yellow belongs elsewhere. Gray means no match.</p>
        </div>
      </li>
      <li>
        <svg viewBox="0 0 64 48" aria-hidden="true">
          <g fill="#ff997a" transform="rotate(-10 32 24)">
            <path d="M9 23Q10 1 31 4q9 1 14 7l6-5-1 17-17-2 6-5Q22 1 9 23Z"/>
            <path d="M55 25Q54 47 33 44q-9-1-14-7l-6 5 1-17 17 2-6 5q17 15 30-7Z"/>
          </g>
        </svg>
        <div>
          <h3>Play another round</h3>
          <p>Finish at your own pace. Join the next round when you’re ready, or revisit guesses in Players &amp; history.</p>
        </div>
      </li>
    </ol>
  </section>
);

export const randomAnswer = (exclude) => {
  // Don't repeat a word from this session until we've used the whole list.
  const choices = exclude ? wordleAnswers.filter(word => !exclude.has(word)) : wordleAnswers;
  const pool = choices.length ? choices : wordleAnswers;
  return pool[Math.floor(Math.random() * pool.length)];
};

const WordPicker = ({ onStart, onCancel, isValidWord, group, onRandom }) => {
  const [entry, setEntry] = useState('');
  const [selection, setSelection] = useState([0, 0]);
  const [error, setError] = useState('');
  const create = (event) => {
    event.preventDefault();
    const word = entry.toLowerCase();
    if (!isWord(word)) setError('Enter a five-letter word.');
    else if (!isValidWord(word)) setError('That word isn’t in the list. Try another.');
    else onStart(word);
  };
  const random = onRandom || (() => onStart(randomAnswer()));

  const picker = (
    <form className="word-picker" onSubmit={create}>
      {onCancel && <h2>New game</h2>}
      <label htmlFor="word">Pick a five-letter word for friends to guess.</label>
      {group && <p className="round-note">Friends can finish their current word and join this round when they’re ready.</p>}
      <div className="pick-controls">
        <div className="pick-field">
          {/* Keep native selection, paste and keyboard editing in a single text field. */}
          <input id="word" value={entry} autoComplete="off" autoCorrect="off" spellCheck="false"
            onSelect={({ target }) => setSelection([target.selectionStart, target.selectionEnd])}
            aria-invalid={!!error} aria-describedby={error ? 'pick-error' : undefined}
            enterKeyHint="go" maxLength={5} onChange={(event) => {
              const value = event.target.value.replace(/[^a-z]/gi, '');
              setEntry(value);
              const index = Math.min(event.target.selectionStart, value.length);
              setSelection([index, index]);
              setError('');
            }} />
          <div className="pick-tiles" aria-hidden="true">
            {Array.from({ length: 5 }, (_, i) => {
              const [start, end] = selection;
              const active = start === end ? i === start : i >= start && i < end;
              return <span key={i} className={active ? 'active-letter' : ''}>{entry[i]}</span>;
            })}
          </div>
        </div>
        {error && <p id="pick-error" role="alert">{error}</p>}
        <button className="pick-action create-game" type="submit">
          Create game
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
        </button>
        <button className="pick-action random-word" type="button" onClick={random}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <g transform="rotate(-14 12 12)">
              <rect x="3" y="3" width="18" height="18" rx="4"/>
              <path strokeWidth="3" d="M8 8h0m8 0h0m-4 4h0m-4 4h0m8 0h0"/>
            </g>
          </svg>
          Pick a random word
        </button>
        {onCancel ? <button type="button" className="cancel-round" onClick={onCancel}>Cancel</button>
          : <p className="pick-hint">Go random so you can guess, too.</p>}
      </div>
    </form>
  );

  if (onCancel) return picker;
  return (
    <main className="pick-home">
      <img className="tile-friends" src={friends} width="360" height="170" alt="" />
      <GameTitle />
      {picker}
      <PlayGuide />
    </main>
  );
};

export default WordPicker;
