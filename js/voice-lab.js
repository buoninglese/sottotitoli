/* js/voice-lab.js — one place that decides WHICH synthetic voice reads a language.
 *
 * Two surfaces share this module:
 *   · caption-s8t.html — in translate mode the per-line speaker reads the translated
 *     sentence in the target language.
 *   · voci.html — the Voice Lab, where every voice the device has is auditioned per
 *     language and the user picks the keeper.
 *
 * Both read the same storage keys, so a choice made in the lab is live in the
 * transcript on the very next click — no reload, no rebuild.
 *
 * Everything here is the browser's own speechSynthesis: no key, no network call,
 * no dependency. Which voices exist is therefore a property of the DEVICE, not of
 * the app (macOS, iOS, Android and Windows each ship a different set), which is
 * exactly why the lab asks the user instead of hardcoding a favourite.
 */
(function (global) {
  'use strict';

  var LS_VOICE = 'sottotitoli-voice-';      // + language code → voiceURI
  var LS_RATE  = 'sottotitoli-voice-rate-'; // + language code → 0.5 … 1.6
  var LEGACY   = 'speech-icons-voice-';     // the older module stored a voice NAME here
  var DEFAULT_RATE = 0.95;

  /* The languages the product offers end to end (onboarding → caption → translate).
   * `sample` is deliberately a full sentence: single words hide prosody, and prosody
   * is the whole reason one voice gets picked over another. */
  var LANGS = [
    { code: 'it', label: 'Italiano',   flag: '🇮🇹', sample: 'Non è mai troppo tardi per imparare qualcosa di nuovo.' },
    { code: 'en', label: 'English',    flag: '🇬🇧', sample: 'It is never too late to learn something new.' },
    { code: 'es', label: 'Español',    flag: '🇪🇸', sample: 'Nunca es demasiado tarde para aprender algo nuevo.' },
    { code: 'fr', label: 'Français',   flag: '🇫🇷', sample: "Il n'est jamais trop tard pour apprendre quelque chose de nouveau." },
    { code: 'de', label: 'Deutsch',    flag: '🇩🇪', sample: 'Es ist nie zu spät, etwas Neues zu lernen.' },
    { code: 'nl', label: 'Nederlands', flag: '🇳🇱', sample: 'Het is nooit te laat om iets nieuws te leren.' },
    { code: 'pt', label: 'Português',  flag: '🇵🇹', sample: 'Nunca é tarde demais para aprender algo novo.' },
    { code: 'pl', label: 'Polski',     flag: '🇵🇱', sample: 'Nigdy nie jest za późno, żeby nauczyć się czegoś nowego.' }
  ];

  var all = [];          // every SpeechSynthesisVoice the device exposes
  var waiters = [];      // resolved once, when the list first becomes non-empty
  var watchers = [];     // called every time the list changes (voices arrive late)
  var settled = false;

  function base(code) {
    return String(code == null ? '' : code).toLowerCase().split('-')[0];
  }

  function supported() {
    return !!(global.speechSynthesis && global.SpeechSynthesisUtterance);
  }

  function store(key, val) {
    try { localStorage.setItem(key, val); } catch (e) {}
  }
  function load(key) {
    try { return localStorage.getItem(key) || ''; } catch (e) { return ''; }
  }

  function settle(force) {
    if (settled) return;
    if (!all.length && !force) return;   // nothing to offer yet — keep waiting
    settled = true;
    var q = waiters.slice();
    waiters = [];
    q.forEach(function (fn) { try { fn(all.slice()); } catch (e) {} });
  }
  function notify() {
    watchers.forEach(function (fn) { try { fn(all.slice()); } catch (e) {} });
  }

  function collect() {
    if (!supported()) { settle(); return; }
    var now = global.speechSynthesis.getVoices();
    if (now && now.length) { all = now.slice(); settle(); notify(); }
  }

  function init() {
    if (!supported()) { settled = true; return; }
    collect();
    /* Chrome populates the list asynchronously and fires this; Safari can return
     * voices synchronously (handled above); some builds never fire it at all, so
     * the retry below is the safety net rather than a nicety. */
    try {
      global.speechSynthesis.onvoiceschanged = function () { collect(); };
    } catch (e) {}
    [250, 900, 1600].forEach(function (ms) {
      setTimeout(function () { collect(); }, ms);
    });
    /* Give up waiting after a moment so a device with no voices still gets a UI
     * that can say so, instead of an empty page that looks broken. */
    setTimeout(function () { settle(true); notify(); }, 2600);
  }
  init();

  /* ── Discovery ─────────────────────────────────────────────────────────── */

  function matches(code) {
    var b = base(code);
    if (!b) return [];
    return all.filter(function (v) {
      return String(v.lang || '').toLowerCase().indexOf(b) === 0;
    });
  }

  /* Higher = better default. Quality first (Google/Microsoft neural voices are
   * dramatically more natural than the old compact ones), then offline, then the
   * system default. Compact/eSpeak voices are pushed to the bottom: they are the
   * ones that sound like a 1998 answering machine. */
  function score(v) {
    var n = String(v.name || '');
    var s = 0;
    if (/google/i.test(n)) s += 40;
    if (/natural|neural/i.test(n)) s += 35;
    if (/microsoft/i.test(n)) s += 20;
    if (/samantha|alice|elsa|isabella|thomas|daniel|monica|paulina|zuzana|karen|moira|tessa|amelie|audrey|luca|hila|milena|magda/i.test(n)) s += 12;
    if (/compact|eloquence|espeak|festival/i.test(n)) s -= 40;
    if (v.localService) s += 6;
    if (v.default) s += 5;
    return s;
  }

  function record(v) {
    return {
      uri: v.voiceURI,
      name: v.name,
      lang: v.lang,
      local: !!v.localService,
      def: !!v.default
    };
  }

  /* Every candidate for a language, best first — this is the list the lab shows. */
  function list(code) {
    return matches(code)
      .slice()
      .sort(function (a, b) { return score(b) - score(a) || String(a.name).localeCompare(String(b.name)); })
      .map(record);
  }

  function has(code) { return matches(code).length > 0; }

  /* What the user explicitly picked, if anything ('' = automatic). */
  function chosen(code) {
    var b = base(code);
    var saved = load(LS_VOICE + b);
    if (saved) return saved;
    return load(LEGACY + b);
  }

  function choose(code, uri) {
    var b = base(code);
    if (!b) return;
    if (!uri) {
      try { localStorage.removeItem(LS_VOICE + b); } catch (e) {}
      try { localStorage.removeItem(LEGACY + b); } catch (e) {}
      return;
    }
    store(LS_VOICE + b, uri);
    /* Keep the older module's key in step: the speaker icons inside the learner
     * pages read that one, and two keys disagreeing is how a "saved" voice silently
     * fails to apply on the surface the user was looking at. */
    var rec = list(b).filter(function (r) { return r.uri === uri; })[0];
    if (rec) store(LEGACY + b, rec.name);
  }

  /* The voice that will actually speak: the pick, else the best available.
   * (Named resolveVoice, not resolve: inside speak() the Promise's own `resolve`
   * is in scope, and the shadowing silently resolved the promise with the language
   * code instead of ever calling speechSynthesis.speak.) */
  function resolveVoice(code) {
    var b = base(code);
    var pool = matches(b);
    if (!pool.length) return null;
    var want = chosen(b);
    if (want) {
      var byUri = pool.filter(function (v) { return v.voiceURI === want; })[0];
      if (byUri) return record(byUri);
      var byName = pool.filter(function (v) { return v.name === want; })[0];
      if (byName) return record(byName);
    }
    return list(b)[0] || null;
  }

  /* ── Speed ─────────────────────────────────────────────────────────────── */

  function clampRate(r) {
    var n = parseFloat(r);
    if (!isFinite(n)) return DEFAULT_RATE;
    return Math.min(1.6, Math.max(0.5, Math.round(n * 100) / 100));
  }
  function rate(code) {
    var saved = load(LS_RATE + base(code));
    return saved ? clampRate(saved) : DEFAULT_RATE;
  }
  function setRate(code, r) {
    store(LS_RATE + base(code), String(clampRate(r)));
  }

  /* ── Speaking ──────────────────────────────────────────────────────────── */

  function findVoice(uri) {
    for (var i = 0; i < all.length; i++) if (all[i].voiceURI === uri) return all[i];
    return null;
  }

  /* Resolves on end, rejects on failure. Never throws at the call site: a missing
   * voice is a normal state on a device without that language installed. */
  function speak(text, code, opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      var body = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
      if (!body) { reject(new Error('empty')); return; }
      if (!supported()) { reject(new Error('unsupported')); return; }

      var rec = opts.voiceURI
        ? (function () {
            var found = list(code).filter(function (r) { return r.uri === opts.voiceURI; })[0];
            return found || null;
          })()
        : resolveVoice(code);
      if (!rec) { reject(new Error('no-voice')); return; }

      var u = new global.SpeechSynthesisUtterance(body);
      var voice = findVoice(rec.uri);
      if (voice) u.voice = voice;
      /* Set lang from the VOICE, not from the language code we were handed: a
       * voice is authoritative about its own locale, and a mismatch makes some
       * engines read a sentence with the wrong phonetics. */
      u.lang = (voice && voice.lang) || rec.lang || base(code);
      u.rate = clampRate(opts.rate != null ? opts.rate : rate(code));
      u.pitch = opts.pitch != null ? opts.pitch : 1;
      u.volume = opts.volume != null ? opts.volume : 1;

      var done = false;
      function finish(err) {
        if (done) return;
        done = true;
        clearTimeout(guard);
        /* An engine that never fires "end" must not leave the caller's playing
         * state latched on: the watchdog resolves as a timeout instead. */
        if (err) reject(err); else resolve(rec);
      }
      u.onend = function () { finish(null); };
      u.onerror = function (e) { finish(new Error((e && e.error) || 'speech-error')); };
      var guard = setTimeout(function () { finish(new Error('timeout')); }, Math.min(60000, 4000 + body.length * 220));

      try { global.speechSynthesis.cancel(); } catch (e) {}
      global.speechSynthesis.speak(u);
    });
  }

  function stop() {
    if (supported()) { try { global.speechSynthesis.cancel(); } catch (e) {} }
  }

  /* ── Introspection helpers ─────────────────────────────────────────────── */

  function label(code) {
    var b = base(code);
    for (var i = 0; i < LANGS.length; i++) if (LANGS[i].code === b) return LANGS[i].label;
    return b ? b.toUpperCase() : '';
  }

  function ready(cb) {
    if (settled && all.length) { try { cb(all.slice()); } catch (e) {} return; }
    if (settled) { try { cb([]); } catch (e) {} return; }
    waiters.push(cb);
  }

  function onChange(fn) { watchers.push(fn); }

  global.S8TVoice = {
    LANGS: LANGS,
    supported: supported,
    ready: ready,
    onChange: onChange,
    list: list,
    has: has,
    resolve: resolveVoice,
    name: label,
    chosen: chosen,
    choose: choose,
    rate: rate,
    setRate: setRate,
    speak: speak,
    stop: stop,
    base: base
  };
})(window);
