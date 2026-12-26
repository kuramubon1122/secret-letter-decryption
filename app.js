import { openLetter, normalizeCipherInput, isShortCloudToken, WAX_COLORS } from './crypto.js';

const STORAGE_PASSPHRASE = 'secret-letter:passphrase';
const STORAGE_SOUND = 'secret-letter:sound-enabled';

// Timing matched strictly to snappy tap-triggered open-sequence.mp3 (2.20s)
const TIMING = {
  OPEN_AT: 620,    // 0.62s — rose wax seal cracked apart, white cotton top flap opens
  RISE_AT: 1120,   // 1.12s — themed letter slides UP out of the white envelope
  OPENED_AT: 2040, // 2.04s — full stationery letter unfolds with ink-blooming text
  REDUCED_OPENED_AT: 200,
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
const hashLoadedBadge = document.getElementById('hash-loaded-badge');
const openError = document.getElementById('open-error');
const openBtn = document.getElementById('open-btn');
const openBtnLabel = openBtn.querySelector('span:last-child');

const breakSealBtn = document.getElementById('break-seal-btn');
const waxImgLeft = document.getElementById('wax-img-left');
const waxImgRight = document.getElementById('wax-img-right');
const tapPrompt = document.getElementById('tap-prompt');
const tapSenderNote = document.getElementById('tap-sender-note');
const risingLetterPreview = document.getElementById('rising-letter-preview');

const openedLetter = document.getElementById('opened-letter');
const openedTitle = document.getElementById('opened-heading');
const openedDate = document.getElementById('opened-date');
const openedText = document.getElementById('opened-text');
const openedPhotoWrap = document.getElementById('opened-photo-wrap');
const openedPhoto = document.getElementById('opened-photo');
const photoZoomBtn = document.getElementById('photo-zoom-btn');
const openedSender = document.getElementById('opened-sender');
const anotherBtn = document.getElementById('another-btn');

const photoDialog = document.getElementById('photo-dialog');
const photoDialogImg = document.getElementById('photo-dialog-img');
const photoDialogClose = document.getElementById('photo-dialog-close');

const audioOpenFull = document.getElementById('audio-open-full');
const audioOpenShort = document.getElementById('audio-open-short');
const srAnnouncer = document.getElementById('sr-announcer');

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let activeTimers = [];
let isDecrypting = false;
let soundEnabled = true;
let pendingLetter = null;
let currentPhotoUrl = null;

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
  } catch {}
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
    if (p?.catch) p.catch(() => {});
  } catch {}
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
// Passphrase persistence + URL Fragment Auto-Loader
// =========================================================
function syncSavedPassphraseUI() {
  const hasValue = passphraseInput.value.length > 0;
  savedBadge.hidden = !hasValue;
  clearPassphraseBtn.hidden = !hasValue;
}

function persistPassphrase(value) {
  if (value.length > 0) storageSet(STORAGE_PASSPHRASE, value);
  else storageRemove(STORAGE_PASSPHRASE);
  syncSavedPassphraseUI();
}

function loadFromUrlHash() {
  const rawHash = window.location.hash;
  if (!rawHash || rawHash.length <= 1) return false;
  const token = normalizeCipherInput(rawHash);
  if (token.startsWith('ROSE3.') || token.startsWith('ROSE2.') || token.startsWith('ROSE1.')) {
    cipherInput.value = token;
    hashLoadedBadge.hidden = false;
    syncAria(cipherInput);
    return true;
  }
  return false;
}

function initInputs() {
  const stored = storageGet(STORAGE_PASSPHRASE);
  if (stored) passphraseInput.value = stored;
  syncSavedPassphraseUI();

  const loadedFromHash = loadFromUrlHash();
  if (loadedFromHash) {
    announce('開封リンクから暗号文を自動で読み込みました。');
  }

  window.addEventListener('hashchange', () => {
    if (openStage.dataset.phase === 'input' && loadFromUrlHash()) {
      announce('開封リンクから暗号文を読み込みました。');
    }
  });

  passphraseInput.addEventListener('input', () => {
    persistPassphrase(passphraseInput.value);
  });

  cipherInput.addEventListener('input', () => {
    hashLoadedBadge.hidden = true;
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
// Lightbox Dialog Helpers (Modern Web Guidance fallbacks)
// =========================================================
let supportsDisplayTransition;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay();
}

async function closePhotoDialog() {
  if (!photoDialog.open) return;
  if (!supportsTopLayerExit()) {
    photoDialog.setAttribute('data-closing', '');
    const anims = photoDialog.getAnimations({ subtree: true });
    if (anims.length > 0) {
      await Promise.race([
        Promise.allSettled(anims.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 600)),
      ]);
    }
    if (!photoDialog.hasAttribute('data-closing')) return;
    photoDialog.removeAttribute('data-closing');
  }
  photoDialog.close();
}

function initPhotoDialog() {
  photoZoomBtn.addEventListener('click', () => {
    if (!currentPhotoUrl) return;
    photoDialogImg.src = currentPhotoUrl;
    photoDialog.removeAttribute('data-closing');
    photoDialog.showModal();
  });

  photoDialogClose.addEventListener('click', () => closePhotoDialog());

  photoDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closePhotoDialog();
  });

  // Fallback for browsers without closedby="any" (e.g. Safari)
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    photoDialog.addEventListener('click', (event) => {
      if (event.target !== photoDialog) return;
      const rect = photoDialog.getBoundingClientRect();
      const inside = (
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width
      );
      if (!inside) closePhotoDialog();
    });
  }
}

// =========================================================
// Rendering the Decrypted Letter (Ink-Blooming Lines + Meta + Polaroid)
// =========================================================
function formatJapaneseDateTime(ms) {
  try {
    return new Intl.DateTimeFormat('ja-JP', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString('ja-JP');
  }
}

function revokePhotoUrl() {
  if (currentPhotoUrl) {
    URL.revokeObjectURL(currentPhotoUrl);
    currentPhotoUrl = null;
  }
  openedPhoto.removeAttribute('src');
  photoDialogImg.removeAttribute('src');
  openedPhotoWrap.hidden = true;
}

function renderInkText(body) {
  openedText.textContent = '';
  const lines = body.split('\n');
  const maxDelay = 1100;
  const step = lines.length > 1 ? Math.min(130, Math.floor(maxDelay / lines.length)) : 0;

  lines.forEach((line, idx) => {
    const p = document.createElement('p');
    p.className = 'ink-line';
    p.style.setProperty('--ink-delay', `${idx * step}ms`);
    p.textContent = line === '' ? '\u00A0' : line;
    openedText.appendChild(p);
  });
}

function populateOpenedCard(letter) {
  if (letter.createdAt) {
    openedDate.dateTime = new Date(letter.createdAt).toISOString();
    openedDate.textContent = formatJapaneseDateTime(letter.createdAt);
    openedDate.hidden = false;
  } else {
    openedDate.hidden = true;
    openedDate.textContent = '';
  }

  renderInkText(letter.body);

  revokePhotoUrl();
  if (letter.photo?.bytes?.byteLength) {
    const blob = new Blob([letter.photo.bytes], { type: letter.photo.mimeType });
    currentPhotoUrl = URL.createObjectURL(blob);
    openedPhoto.src = currentPhotoUrl;
    openedPhotoWrap.hidden = false;
  }

  if (letter.sender) {
    openedSender.textContent = `— ${letter.sender} より`;
    openedSender.hidden = false;
  } else {
    openedSender.hidden = true;
    openedSender.textContent = '';
  }
}

function applyLetterVisualStyle(letter) {
  const waxInfo = WAX_COLORS.find((c) => c.id === letter.waxColor) || WAX_COLORS[0];
  document.body.dataset.wax = waxInfo.id;
  document.body.dataset.theme = letter.paperTheme || 'classic';
  waxImgLeft.src = waxInfo.image;
  waxImgRight.src = waxInfo.image;
}

// =========================================================
// 2-Stage Interactive Opening Choreography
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

// Stage 1 -> Stage 2: Decrypt and present the closed white envelope waiting for the recipient's tap!
async function handleOpenSubmit(event) {
  event.preventDefault();
  if (isDecrypting) return;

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

  isDecrypting = true;
  openBtn.disabled = true;
  if (openBtnLabel) {
    openBtnLabel.textContent = isShortCloudToken(cipher) ? '読み込み中…' : '復号中…';
  }

  let letter;
  try {
    letter = await openLetter(cipher, passphrase);
  } catch (err) {
    isDecrypting = false;
    openBtn.disabled = false;
    if (openBtnLabel) openBtnLabel.textContent = '開封する';
    openError.textContent = err?.message || '封を開けませんでした。';
    openError.hidden = false;
    nudgeErrorCard();
    announce(openError.textContent);
    return;
  }

  if (openBtnLabel) openBtnLabel.textContent = '開封する';

  pendingLetter = letter;
  applyLetterVisualStyle(letter);
  risingLetterPreview.textContent = letter.body.slice(0, 120);
  openedLetter.hidden = true;

  if (letter.sender) {
    tapSenderNote.textContent = `${letter.sender} さんからの手紙`;
    tapSenderNote.hidden = false;
  } else {
    tapSenderNote.hidden = true;
    tapSenderNote.textContent = '';
  }

  // Transition to Stage 2: closed white envelope with sender's rose wax seal waiting to be tapped!
  openStage.dataset.phase = 'ready';
  breakSealBtn.disabled = false;
  tapPrompt.hidden = false;
  openBtn.disabled = false;
  isDecrypting = false;

  requestAnimationFrame(() => {
    breakSealBtn.focus({ preventScroll: true });
  });
  announce('白い封筒が届いています。バラの封をタップまたはEnterキーで開いてください。');
}

// Stage 2 -> Stage 3 -> Stage 4: Recipient taps the rose wax seal directly!
function handleBreakSealTap() {
  if (!pendingLetter || openStage.dataset.phase !== 'ready') return;

  breakSealBtn.disabled = true;
  tapPrompt.hidden = true;
  clearTimers();

  if (navigator.vibrate) {
    navigator.vibrate([16, 32, 12]);
  }

  const reduced = reducedMotionQuery.matches;
  const letter = pendingLetter;
  populateOpenedCard(letter);

  playAudio(reduced ? audioOpenShort : audioOpenFull);

  if (!reduced) {
    openStage.dataset.phase = 'breaking';
    schedule(() => { openStage.dataset.phase = 'opening'; }, TIMING.OPEN_AT);
    schedule(() => { openStage.dataset.phase = 'rising'; }, TIMING.RISE_AT);
  }

  schedule(() => {
    openStage.dataset.phase = 'opened';
    openedLetter.hidden = false;
    openedTitle.focus({ preventScroll: true });
    announce('手紙の封を開きました。');
  }, reduced ? TIMING.REDUCED_OPENED_AT : TIMING.OPENED_AT);
}

function resetToInput() {
  clearTimers();
  stopAudio();
  if (photoDialog.open) photoDialog.close();
  revokePhotoUrl();
  pendingLetter = null;
  isDecrypting = false;
  openBtn.disabled = false;
  breakSealBtn.disabled = true;
  tapPrompt.hidden = true;
  openedLetter.hidden = true;
  openedText.textContent = '';
  risingLetterPreview.textContent = '';
  openError.hidden = true;
  hashLoadedBadge.hidden = true;

  // Clear URL fragment cleanly so reloading doesn't re-inject the old letter
  if (window.location.hash) {
    try {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch {}
  }

  // Restore calm default styling
  document.body.dataset.wax = 'crimson';
  document.body.dataset.theme = 'classic';
  waxImgLeft.src = WAX_COLORS[0].image;
  waxImgRight.src = WAX_COLORS[0].image;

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
initInputs();
initValidation();
initPhotoDialog();
initKeyboardShortcuts();

openForm.addEventListener('submit', handleOpenSubmit);
breakSealBtn.addEventListener('click', handleBreakSealTap);
anotherBtn.addEventListener('click', resetToInput);
