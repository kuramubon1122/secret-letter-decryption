import { openMessage } from './crypto.js';

const STORAGE_PASSPHRASE = 'secret-letter:passphrase';
const STORAGE_SOUND = 'secret-letter:sound-enabled';

// Timing constants matched strictly to CSS keyframes & assets/audio/open-sequence.mp3 (2.45s)
const TIMING = {
  OPEN_AT: 920,     // 0.92s — rose wax seal cracked apart, top pointed white flap swings open
  RISE_AT: 1420,    // 1.42s — folded letter slides UP out of the white envelope
  OPENED_AT: 2340,  // 2.34s — full crisp stationery letter revealed
  REDUCED_OPENED_AT: 240,
};

// Elements
const soundToggle = document.getElementById('sound-toggle');
const openStage = document.getElementById('open-stage');
const openForm = document.getElementById('open-form');
const passphraseInput = document.getElementById('passphrase');
const togglePassphraseBtn = document.getElementById('toggle-passphrase');
const clearPassphraseBtn = document.getElementById('clear-passphrase-btn');
const savedBadge = document.getElementById('saved-badge');
const cipherInput = document.getElementById('cipher-input');
const openError = document.getElementById('open-error');
const openBtn = document.getElementById('open-btn');

const risingLetterPreview = document.getElementById('rising-letter-preview');
const openedLetter = document.getElementById('opened-letter');
const openedTitle = document.getElementById('opened-heading');
const openedText = document.getElementById('opened-text');
const anotherBtn = document.getElementById('another-btn');

const audioOpenFull = document.getElementById('audio-open-full');
const audioOpenShort = document.getElementById('audio-open-short');
const srAnnouncer = document.getElementById('sr-announcer');

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let activeTimers = [];
let isOpening = false;
let soundEnabled = true;

// =========================================================
// Safe localStorage helpers
// =========================================================
function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function storageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

// =========================================================
// Sound controls
// =========================================================
function updateSoundUI() {
  soundToggle.setAttribute('aria-pressed', String(soundEnabled));
  soundToggle.setAttribute(
    'aria-label',
    soundEnabled ? '効果音をオフにする' : '効果音をオンにする',
  );
}

function initSound() {
  soundEnabled = storageGet(STORAGE_SOUND) !== '0';
  updateSoundUI();
  soundToggle.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    storageSet(STORAGE_SOUND, soundEnabled ? '1' : '0');
    updateSoundUI();
  });
}

function playAudio(audioEl) {
  if (!soundEnabled || !audioEl) return;
  try {
    audioEl.currentTime = 0;
    const p = audioEl.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  } catch {
    // Ignore restricted playback
  }
}

function stopAudio() {
  for (const el of [audioOpenFull, audioOpenShort]) {
    if (!el) continue;
    try {
      el.pause();
      el.currentTime = 0;
    } catch {}
  }
}

// =========================================================
// Passphrase persistence
// =========================================================
function syncSavedPassphraseUI() {
  const hasValue = passphraseInput.value.length > 0;
  savedBadge.hidden = !hasValue;
  clearPassphraseBtn.hidden = !hasValue;
}

function persistPassphrase(value) {
  if (value.length > 0) {
    storageSet(STORAGE_PASSPHRASE, value);
  } else {
    storageRemove(STORAGE_PASSPHRASE);
  }
  syncSavedPassphraseUI();
}

function initPassphrase() {
  const stored = storageGet(STORAGE_PASSPHRASE);
  if (stored !== null && stored.length > 0) {
    passphraseInput.value = stored;
  }
  syncSavedPassphraseUI();

  passphraseInput.addEventListener('input', () => {
    persistPassphrase(passphraseInput.value);
  });

  clearPassphraseBtn.addEventListener('click', () => {
    passphraseInput.value = '';
    storageRemove(STORAGE_PASSPHRASE);
    syncSavedPassphraseUI();
    syncAria(passphraseInput);
    announce('端末に保存されていた合言葉を消去しました。');
    passphraseInput.focus();
  });

  togglePassphraseBtn.addEventListener('click', () => {
    const show = passphraseInput.type === 'password';
    passphraseInput.type = show ? 'text' : 'password';
    togglePassphraseBtn.setAttribute('aria-pressed', String(show));
    togglePassphraseBtn.setAttribute(
      'aria-label',
      show ? '合言葉を隠す' : '合言葉を表示する',
    );
  });
}

// =========================================================
// Validation & ARIA sync (Modern Web Guidance)
// =========================================================
const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
const dirtyState = new WeakMap();
const flaggedFields = new WeakSet();
const announcedFields = new WeakSet();
let announceTimer;
let announcedField;
let lastSpoken = '';

function announce(message) {
  clearTimeout(announceTimer);
  srAnnouncer.textContent = '';
  let text = message;
  if (text === lastSpoken) text += '\u00A0';
  lastSpoken = text;
  requestAnimationFrame(() => {
    srAnnouncer.textContent = text;
  });
}

function linkError(el, shown) {
  const errorId = el.dataset.error;
  if (!errorId) return;
  const ids = (el.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .filter((id) => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
  else el.removeAttribute('aria-describedby');
}

function spokenText(node) {
  const copy = node.cloneNode(true);
  copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  copy.querySelectorAll('[role="img"][aria-label]').forEach((n) => {
    n.replaceWith(`${n.getAttribute('aria-label')}: `);
  });
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

function announceFieldError(el) {
  const errorEl = document.getElementById(el.dataset.error);
  if (!errorEl) return;
  const label = el.labels?.[0] ? `${spokenText(el.labels[0])}: ` : '';
  clearTimeout(announceTimer);
  srAnnouncer.textContent = '';
  announcedField = el;
  announceTimer = setTimeout(() => {
    srAnnouncer.textContent = label + spokenText(errorEl);
  }, 500);
}

function isFieldUserInvalid(el) {
  return supportsUserInvalid
    ? el.matches(':user-invalid')
    : el.classList.contains('user-invalid-fallback');
}

function updateFallbackValidity(el) {
  if (supportsUserInvalid || !el.checkValidity) return;
  const valid = el.validity.valid;
  el.classList.toggle('user-invalid-fallback', !valid);
  el.classList.toggle('user-valid-fallback', valid);
}

function syncAria(el, shouldAnnounce = false) {
  if (!el?.matches?.('input, textarea')) return;
  const invalid = isFieldUserInvalid(el);
  if (invalid) {
    if (shouldAnnounce && !announcedFields.has(el)) {
      announceFieldError(el);
      announcedFields.add(el);
    }
    el.setAttribute('aria-invalid', 'true');
    linkError(el, true);
    flaggedFields.add(el);
  } else if (flaggedFields.has(el) || el.getAttribute('aria-invalid') !== 'true') {
    el.setAttribute('aria-invalid', 'false');
    linkError(el, false);
    flaggedFields.delete(el);
    announcedFields.delete(el);
    if (announcedField === el) {
      clearTimeout(announceTimer);
      srAnnouncer.textContent = '';
    }
  }
}

function trimWhitespaceCheck(el, msg) {
  if (el.value.length > 0 && el.value.trim().length === 0) {
    el.setCustomValidity(msg);
  } else {
    el.setCustomValidity('');
  }
}

function initValidation() {
  document.querySelectorAll('input[required], textarea[required]').forEach((el) => {
    syncAria(el);
  });

  document.addEventListener('blur', (e) => {
    const el = e.target;
    if (!el.matches?.('input[required], textarea[required]')) return;
    if (!supportsUserInvalid) {
      const state = dirtyState.get(el) || { hasInteracted: false, hasBlurred: false };
      state.hasBlurred = true;
      dirtyState.set(el, state);
      if (state.hasInteracted) updateFallbackValidity(el);
    }
    syncAria(el, true);
  }, true);

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el.matches?.('input[required], textarea[required]')) return;
    if (el === passphraseInput) {
      trimWhitespaceCheck(el, '空白のみの合言葉は使用できません。');
    } else if (el === cipherInput) {
      trimWhitespaceCheck(el, '開封したいメッセージを入力してください。');
    }
    if (!supportsUserInvalid) {
      const state = dirtyState.get(el) || { hasInteracted: false, hasBlurred: false };
      state.hasInteracted = true;
      dirtyState.set(el, state);
      if (state.hasBlurred) updateFallbackValidity(el);
    }
    if (el.hasAttribute('aria-invalid')) syncAria(el);
    openError.hidden = true;
  });

  document.addEventListener('invalid', (e) => {
    const el = e.target;
    if (!supportsUserInvalid) {
      dirtyState.set(el, { hasInteracted: true, hasBlurred: true });
      updateFallbackValidity(el);
    }
    announcedFields.add(el);
    syncAria(el);
  }, true);

  document.addEventListener('reset', (e) => {
    setTimeout(() => {
      for (const el of e.target.elements) {
        dirtyState.delete(el);
        el.classList?.remove('user-invalid-fallback', 'user-valid-fallback');
        if (el.matches?.('input, textarea')) {
          el.setCustomValidity('');
          syncAria(el);
        }
      }
    });
  }, true);
}

// =========================================================
// Open Envelope Choreography
// =========================================================
function clearTimers() {
  for (const id of activeTimers) clearTimeout(id);
  activeTimers = [];
}

function schedule(fn, ms) {
  activeTimers.push(setTimeout(fn, ms));
}

function nudgeErrorCard() {
  if (reducedMotionQuery.matches) return;
  openForm.classList.remove('shake');
  void openForm.offsetWidth;
  openForm.classList.add('shake');
}

async function handleOpenSubmit(event) {
  event.preventDefault();
  if (isOpening) return;

  openError.hidden = true;
  trimWhitespaceCheck(passphraseInput, '空白のみの合言葉は使用できません。');
  trimWhitespaceCheck(cipherInput, '開封したいメッセージを入力してください。');

  if (!openForm.checkValidity()) {
    const firstInvalid = openForm.querySelector(':invalid');
    if (firstInvalid) {
      if (!supportsUserInvalid) {
        dirtyState.set(firstInvalid, { hasInteracted: true, hasBlurred: true });
        updateFallbackValidity(firstInvalid);
      }
      syncAria(firstInvalid);
      firstInvalid.focus();
    }
    return;
  }

  const passphrase = passphraseInput.value;
  const cipher = cipherInput.value;
  persistPassphrase(passphrase);

  isOpening = true;
  openBtn.disabled = true;

  let plaintext;
  try {
    plaintext = await openMessage(cipher, passphrase);
  } catch (err) {
    isOpening = false;
    openBtn.disabled = false;
    openError.textContent = err?.message || '封を開けませんでした。';
    openError.hidden = false;
    nudgeErrorCard();
    announce(openError.textContent);
    return;
  }

  // Prepare both the peeking rising sheet AND the full revealed letter card
  risingLetterPreview.textContent = plaintext.slice(0, 120);
  openedText.textContent = plaintext;
  openedLetter.hidden = true;
  clearTimers();

  const reduced = reducedMotionQuery.matches;
  openStage.dataset.phase = reduced ? 'opening' : 'breaking';
  playAudio(reduced ? audioOpenShort : audioOpenFull);

  if (!reduced) {
    schedule(() => { openStage.dataset.phase = 'opening'; }, TIMING.OPEN_AT);
    schedule(() => { openStage.dataset.phase = 'rising'; }, TIMING.RISE_AT);
  }

  schedule(() => {
    openStage.dataset.phase = 'opened';
    openedLetter.hidden = false;
    openBtn.disabled = false;
    isOpening = false;
    openedTitle.focus({ preventScroll: true });
    announce('手紙の封を開きました。');
  }, reduced ? TIMING.REDUCED_OPENED_AT : TIMING.OPENED_AT);
}

function resetToInput() {
  clearTimers();
  stopAudio();
  isOpening = false;
  openBtn.disabled = false;
  openedLetter.hidden = true;
  openedText.textContent = '';
  risingLetterPreview.textContent = '';
  openError.hidden = true;

  const savedPass = passphraseInput.value;
  openForm.reset();
  passphraseInput.value = savedPass;
  syncSavedPassphraseUI();

  openStage.dataset.phase = 'input';
  cipherInput.setCustomValidity('');
  cipherInput.classList.remove('user-invalid-fallback', 'user-valid-fallback');
  dirtyState.delete(cipherInput);
  syncAria(cipherInput);
  cipherInput.focus();
}

function initKeyboardShortcuts() {
  cipherInput.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      openForm.requestSubmit(openBtn);
    }
  });
}

// =========================================================
// Init
// =========================================================
initSound();
initPassphrase();
initValidation();
initKeyboardShortcuts();

openForm.addEventListener('submit', handleOpenSubmit);
anotherBtn.addEventListener('click', resetToInput);
