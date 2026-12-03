/* Shared Route-A Neural Audio & Segmented Shadowing Player */
(function () {
  var CFG = window.PLAYER_CFG || {};
  var LANG = CFG.lang || "ko-KR";
  var PFX = CFG.prefix || "topik";
  var AUDIO_BASE = CFG.audioBase || "audio/";
  var TIMINGS = CFG.timings || {};

  var body = document.body;
  var note = document.getElementById("tts-note");
  var synth = window.speechSynthesis || null;
  var hasTTS = !!(synth && typeof SpeechSynthesisUtterance !== "undefined");

  /* ---------- settings ---------- */
  var RATES = [0.75, 0.9, 1, 1.15], GAPS = [1, 1.4, 1.8];
  var rate = 1, gapF = 1.4, blind = false, savedVoice = "";
  try {
    var r0 = parseFloat(localStorage.getItem(PFX + "-rate"));
    if (RATES.indexOf(r0) >= 0) rate = r0;
    var g0 = parseFloat(localStorage.getItem(PFX + "-gap"));
    if (GAPS.indexOf(g0) >= 0) gapF = g0;
    blind = localStorage.getItem(PFX + "-blind") === "1";
    savedVoice = localStorage.getItem(PFX + "-voice") || "";
  } catch (e) {}

  var speedBtn = document.getElementById("speed");
  var gapBtn = document.getElementById("gap");
  var blindBtn = document.getElementById("blind");
  var stopBtn = document.getElementById("stop");

  function save(k, v) { try { localStorage.setItem(PFX + "-" + k, v); } catch (e) {} }
  function applyAudioRate(el) {
    if (!el) return;
    el.playbackRate = rate;
    if ("preservesPitch" in el) el.preservesPitch = true;
    else if ("webkitPreservesPitch" in el) el.webkitPreservesPitch = true;
  }
  function updateLabels() {
    if (speedBtn) speedBtn.textContent = "语速 " + rate + "×";
    if (gapBtn) gapBtn.textContent = "停顿 " + gapF + "×";
    if (blindBtn) {
      blindBtn.setAttribute("aria-pressed", blind ? "true" : "false");
      blindBtn.textContent = blind ? "遮字 开" : "遮字";
    }
    body.classList.toggle("blind", blind);
  }
  if (speedBtn) speedBtn.addEventListener("click", function () {
    rate = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    save("rate", String(rate));
    updateLabels();
    applyAudioRate(audio);
  });
  if (gapBtn) gapBtn.addEventListener("click", function () {
    gapF = GAPS[(GAPS.indexOf(gapF) + 1) % GAPS.length];
    save("gap", String(gapF));
    updateLabels();
  });
  if (blindBtn) blindBtn.addEventListener("click", function () {
    blind = !blind;
    save("blind", blind ? "1" : "0");
    updateLabels();
  });
  updateLabels();

  /* ---------- browser TTS (for individual vocab words & example sentences) ---------- */
  var voices = [], voice = null;
  var sel = document.getElementById("voice"), selWrap = document.getElementById("voice-wrap");
  var langPrefixRe = new RegExp("^" + LANG.slice(0, 2) + "([-_]|$)", "i");
  function scoreVoice(v) {
    return (/Natural|Online|Neural/i.test(v.name) ? 4 : 0) +
      (/Google/i.test(v.name) ? 3 : 0) +
      (v.localService ? 0 : 1) +
      (v.lang.toLowerCase().replace("_", "-") === LANG.toLowerCase() ? 2 : 0);
  }
  function loadVoices() {
    if (!hasTTS) return;
    voices = synth.getVoices().filter(function (v) { return langPrefixRe.test(v.lang); });
    voices.sort(function (a, b) { return scoreVoice(b) - scoreVoice(a); });
    voice = voices.filter(function (v) { return v.name === savedVoice; })[0] || voices[0] || null;
    if (sel && selWrap) {
      sel.innerHTML = "";
      voices.forEach(function (v, i) {
        var o = document.createElement("option");
        o.value = String(i); o.textContent = v.name; if (v === voice) o.selected = true;
        sel.appendChild(o);
      });
      selWrap.hidden = voices.length === 0;
    }
  }
  if (sel) sel.addEventListener("change", function () {
    voice = voices[+sel.value] || null;
    savedVoice = voice ? voice.name : "";
    save("voice", savedVoice);
  });
  if (hasTTS) {
    loadVoices();
    if (synth.addEventListener) synth.addEventListener("voiceschanged", loadVoices);
    else synth.onvoiceschanged = loadVoices;
  }

  /* ---------- shared HTML5 audio engine ---------- */
  var audio = new Audio();
  audio.preload = "auto";
  applyAudioRate(audio);

  var blobCache = {};      /* sid -> blob: URL (guarantees 100% byte-exact seeking on any HTTP server) */
  var blobPending = {};    /* sid -> Promise<url> */
  var currentSrcId = null;
  var token = 0;
  var guideSeq = 0;
  var timers = [];
  var rafId = 0;
  var activePlayer = null;
  var lastFocusedPlayer = null;
  var pressedBtns = [];
  var markedEls = [];
  var activeRecAudio = null;
  var activeRecPlayBtn = null;
  var activeRecorder = null;
  var reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  function resolveAudioUrl(sid, cb) {
    var rawUrl = AUDIO_BASE + sid + ".mp3";
    if (blobCache[sid]) { cb(blobCache[sid]); return; }
    if (!/^https?:/i.test(window.location.protocol) || typeof fetch !== "function" || typeof URL === "undefined" || !URL.createObjectURL) {
      cb(rawUrl);
      return;
    }
    if (!blobPending[sid]) {
      blobPending[sid] = fetch(rawUrl).then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.blob();
      }).then(function (b) {
        var u = URL.createObjectURL(b);
        blobCache[sid] = u;
        return u;
      }).catch(function () {
        return rawUrl;
      });
    }
    blobPending[sid].then(cb);
  }

  function later(fn, ms) { var id = setTimeout(fn, ms); timers.push(id); return id; }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }
  function mark(els, scroll) {
    markedEls.forEach(function (e) { e.classList.remove("speaking"); });
    markedEls = els ? [].concat(els) : [];
    markedEls.forEach(function (e) { e.classList.add("speaking"); });
    if (scroll && markedEls.length) {
      var s = markedEls[0].closest(".s") || markedEls[0], r = s.getBoundingClientRect();
      if (r.top < 80 || r.bottom > window.innerHeight - 20) {
        s.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
      }
    }
  }
  function stopRecPlayback() {
    if (activeRecAudio) {
      try { activeRecAudio.pause(); activeRecAudio.currentTime = 0; } catch (e) {}
      activeRecAudio = null;
    }
    if (activeRecPlayBtn) {
      activeRecPlayBtn.setAttribute("aria-pressed", "false");
      var l = activeRecPlayBtn.querySelector(".lbl");
      if (l) l.textContent = "听我的";
      activeRecPlayBtn = null;
    }
  }

  function stopAll(keepPlayerPos) {
    token++;
    clearTimers();
    cancelAnimationFrame(rafId); rafId = 0;
    audio.onended = null;
    audio.onerror = null;
    try { audio.pause(); } catch (e) {}
    if (hasTTS) {
      try { synth.cancel(); if (synth.paused) synth.resume(); } catch (e) {}
    }
    stopRecPlayback();
    if (activePlayer) {
      var p = activePlayer;
      activePlayer = null;
      p.onExternalStop(keepPlayerPos);
    }
    mark(null);
    pressedBtns.forEach(function (b) {
      b.setAttribute("aria-pressed", "false");
      var l = b.querySelector(".lbl");
      if (l && b.dataset.idle) l.textContent = b.dataset.idle;
    });
    pressedBtns = [];
    if (stopBtn) stopBtn.hidden = true;
  }

  function loadAndPlay(sid, startMs, onReady) {
    var my = token;
    var startSec = Math.max(0, startMs / 1000);

    function seekThenPlay() {
      if (my !== token) return;
      applyAudioRate(audio);
      function startPlay() {
        if (my !== token) return;
        applyAudioRate(audio);
        var pr = audio.play();
        if (pr && pr.then) {
          pr.then(function () { if (my === token && onReady) onReady(); }, function () {});
        } else if (onReady) {
          onReady();
        }
      }
      var target = audio.duration && isFinite(audio.duration) ? Math.min(startSec, Math.max(0, audio.duration - 0.03)) : startSec;
      if (Math.abs(audio.currentTime - target) > 0.025) {
        var settled = false;
        function afterSeek() {
          if (settled || my !== token) return;
          settled = true;
          audio.removeEventListener("seeked", afterSeek);
          startPlay();
        }
        audio.addEventListener("seeked", afterSeek);
        try { audio.currentTime = target; } catch (e) {}
        later(afterSeek, 150);
      } else {
        startPlay();
      }
    }

    if (currentSrcId === sid && audio.readyState >= 2) {
      seekThenPlay();
      return;
    }

    resolveAudioUrl(sid, function (url) {
      if (my !== token) return;
      if (currentSrcId === sid && audio.readyState >= 2) {
        seekThenPlay();
        return;
      }
      currentSrcId = sid;
      audio.src = url;
      audio.load();
      var ready = false;
      function onCanPlay() {
        if (ready || my !== token) return;
        ready = true;
        audio.removeEventListener("canplay", onCanPlay);
        audio.removeEventListener("loadeddata", onCanPlay);
        seekThenPlay();
      }
      audio.addEventListener("canplay", onCanPlay);
      audio.addEventListener("loadeddata", onCanPlay);
    });
  }

  function speakTTS(text, el, btn, onend) {
    if (!hasTTS) { if (onend) onend(); return; }
    var my = token;
    mark(el);
    if (btn) { btn.setAttribute("aria-pressed", "true"); pressedBtns.push(btn); }
    if (stopBtn) stopBtn.hidden = false;
    var u = new SpeechSynthesisUtterance(text);
    u.lang = LANG; u.rate = Math.min(1.15, Math.max(0.75, rate));
    if (voice) u.voice = voice;
    u.onend = function () { if (my === token) { if (onend) onend(); else stopAll(); } };
    u.onerror = function (e) { if (my === token && e.error !== "interrupted" && e.error !== "canceled") { if (onend) onend(); else stopAll(); } };
    synth.speak(u);
  }

  function fmtSec(ms) { return (Math.max(0, ms) / 1000).toFixed(1) + "s"; }

  /* ---------- Per-Sentence Precision Player ---------- */
  function Player(sEl) {
    var self = this;
    this.s = sEl;
    this.sid = sEl.id;
    this.text = sEl.getAttribute("data-text");
    this.chunks = Array.prototype.map.call(sEl.querySelectorAll(".ck"), function (el, idx) {
      return { idx: idx, el: el, text: el.getAttribute("data-t"), s: 0, e: 0 };
    });

    var info = TIMINGS[this.sid];
    this.hasAudio = !!(info && info.c && info.c.length === this.chunks.length);
    if (this.hasAudio) {
      this.dur = info.d;
      for (var i = 0; i < this.chunks.length; i++) {
        this.chunks[i].s = info.c[i][0];
        this.chunks[i].e = info.c[i][1];
      }
    } else {
      this.dur = Math.max(1000, this.text.length * 130);
      var tot = this.chunks.reduce(function (a, c) { return a + Math.max(1, c.text.length); }, 0);
      var acc = 0;
      this.chunks.forEach(function (c) {
        c.s = Math.round(acc / tot * self.dur);
        acc += Math.max(1, c.text.length);
        c.e = Math.round(acc / tot * self.dur);
      });
    }

    var sh = sEl.querySelector(".sh");
    this.btn = sh.querySelector(".pl-btn");
    this.prevBtn = sh.querySelector(".pl-prev");
    this.nextBtn = sh.querySelector(".pl-next");
    this.segsEl = sh.querySelector(".pl-segs");
    this.posEl = sh.querySelector(".pl-pos");
    this.goBtn = sh.querySelector(".sh-go");
    this.loopCkBtn = sh.querySelector(".sh-loop-ck");
    this.loopSBtn = sh.querySelector(".sh-loop-s");
    this.recBtn = sh.querySelector(".sh-rec");
    this.recPlayBtn = sh.querySelector(".sh-rec-play");
    this.peekBtn = sh.querySelector(".sh-peek");
    this.stageEl = sh.querySelector(".sh-stage");

    this.segEls = [];
    this.fillEls = [];
    this.segsEl.innerHTML = "";
    this.chunks.forEach(function (c, i) {
      var seg = document.createElement("div");
      seg.className = "pl-seg";
      seg.style.flex = Math.max(120, c.e - c.s) + " 1 0%";
      seg.setAttribute("data-i", String(i));
      seg.title = "第 " + (i + 1) + " 块：" + c.text;
      var rail = document.createElement("span");
      rail.className = "pl-seg-rail";
      var fill = document.createElement("span");
      fill.className = "pl-seg-fill";
      rail.appendChild(fill);
      seg.appendChild(rail);
      self.segsEl.appendChild(seg);
      self.segEls.push(seg);
      self.fillEls.push(fill);
    });

    this.curMs = 0;
    this.curChunk = 0;
    this.playing = false;
    this.paused = false;
    this.loopMode = "none"; /* "none" | "chunk" | "sentence" */
    this.loopChunkIdx = 0;
    this.guide = null;      /* active 3-step shadowing state */
    this.recUrl = null;
    this.recTimer = 0;

    this.render(0);

    /* Controls */
    this.btn.addEventListener("click", function () { lastFocusedPlayer = self; self.toggle(); });
    this.prevBtn.addEventListener("click", function () { lastFocusedPlayer = self; self.stepChunk(-1); });
    this.nextBtn.addEventListener("click", function () { lastFocusedPlayer = self; self.stepChunk(1); });
    this.goBtn.addEventListener("click", function () {
      lastFocusedPlayer = self;
      if (self.guide) { stopAll(false); return; }
      self.startGuide();
    });
    this.loopCkBtn.addEventListener("click", function () {
      lastFocusedPlayer = self;
      self.setLoopMode(self.loopMode === "chunk" ? "none" : "chunk", self.curChunk);
    });
    this.loopSBtn.addEventListener("click", function () {
      lastFocusedPlayer = self;
      self.setLoopMode(self.loopMode === "sentence" ? "none" : "sentence");
    });
    if (this.peekBtn) {
      this.peekBtn.addEventListener("click", function () {
        var on = self.s.classList.toggle("peek");
        self.peekBtn.setAttribute("aria-pressed", on ? "true" : "false");
        self.peekBtn.textContent = on ? "遮回" : "显字";
      });
    }

    /* Click chunk text directly */
    this.chunks.forEach(function (c, i) {
      c.el.addEventListener("click", function () {
        lastFocusedPlayer = self;
        self.playChunkAt(i);
      });
      c.el.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          lastFocusedPlayer = self;
          self.playChunkAt(i);
        }
      });
    });

    /* Segmented bar pointer scrub & tap-to-play */
    var dragging = false, startX = 0, moved = false;
    function timeFromPointer(e, snapTapStart) {
      var seg = e.target && e.target.closest ? e.target.closest(".pl-seg") : null;
      var i = seg ? +seg.getAttribute("data-i") : -1;
      if (i < 0 || i >= self.segEls.length) {
        /* pointer dragged outside a seg: find nearest seg horizontally */
        var x = e.clientX;
        i = 0;
        for (var k = 0; k < self.segEls.length; k++) {
          var rk = self.segEls[k].getBoundingClientRect();
          if (x >= rk.left) i = k;
        }
      }
      var r = self.segEls[i].getBoundingClientRect();
      var frac = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
      var c = self.chunks[i];
      if (snapTapStart && frac < 0.28) return { ci: i, ms: c.s };
      return { ci: i, ms: Math.round(c.s + frac * (c.e - c.s)) };
    }
    this.segsEl.addEventListener("pointerdown", function (e) {
      lastFocusedPlayer = self;
      dragging = true; moved = false; startX = e.clientX;
      if (self.guide) stopAll(true);
      self.segsEl.classList.add("dragging");
      try { self.segsEl.setPointerCapture(e.pointerId); } catch (err) {}
      var hit = timeFromPointer(e, false);
      self.render(hit.ms, hit.ci);
    });
    this.segsEl.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      if (Math.abs(e.clientX - startX) > 6) moved = true;
      var hit = timeFromPointer(e, false);
      self.render(hit.ms, hit.ci);
    });
    function endDrag(e, cancelled) {
      if (!dragging) return;
      dragging = false;
      self.segsEl.classList.remove("dragging");
      if (cancelled) { self.render(self.curMs); return; }
      var hit = timeFromPointer(e, !moved);
      if (self.loopMode === "chunk") self.loopChunkIdx = hit.ci;
      self.playFromMs(hit.ms, hit.ci);
    }
    this.segsEl.addEventListener("pointerup", function (e) { endDrag(e, false); });
    this.segsEl.addEventListener("pointercancel", function (e) { endDrag(e, true); });

    /* Local browser recording for self-comparison */
    if (this.recBtn) this.setupRecorder();
  }

  Player.prototype.chunkAtMs = function (ms) {
    var idx = 0;
    for (var i = 0; i < this.chunks.length; i++) {
      if (ms >= this.chunks[i].s - 5) idx = i;
    }
    return idx;
  };

  Player.prototype.setStage = function (txt) {
    if (this.stageEl) this.stageEl.textContent = txt || "";
  };

  Player.prototype.updateBtnState = function () {
    this.btn.classList.toggle("is-playing", this.playing);
    this.btn.setAttribute("aria-label", this.playing ? "暂停" : "播放这句");
    if (this.goBtn) {
      this.goBtn.setAttribute("aria-pressed", this.guide ? "true" : "false");
      var l = this.goBtn.querySelector(".lbl");
      if (l) l.textContent = this.guide ? "停止跟读" : "三步跟读";
    }
    this.loopCkBtn.setAttribute("aria-pressed", this.loopMode === "chunk" ? "true" : "false");
    this.loopSBtn.setAttribute("aria-pressed", this.loopMode === "sentence" ? "true" : "false");
    for (var i = 0; i < this.chunks.length; i++) {
      var isLoop = this.loopMode === "chunk" && this.loopChunkIdx === i;
      this.segEls[i].classList.toggle("is-loop", isLoop);
      this.chunks[i].el.classList.toggle("loop-on", isLoop);
    }
  };

  Player.prototype.render = function (ms, forcedCi) {
    ms = Math.max(0, Math.min(this.dur, ms));
    this.curMs = ms;
    var ci = forcedCi !== undefined ? forcedCi : this.chunkAtMs(ms);
    this.curChunk = ci;
    for (var i = 0; i < this.chunks.length; i++) {
      var c = this.chunks[i];
      var pct = 0;
      if (ms >= c.e) pct = 100;
      else if (ms > c.s) pct = Math.min(100, (ms - c.s) / Math.max(1, c.e - c.s) * 100);
      this.fillEls[i].style.width = pct.toFixed(1) + "%";
      this.segEls[i].classList.toggle("is-past", i < ci);
      this.segEls[i].classList.toggle("is-cur", i === ci);
      this.chunks[i].el.classList.toggle("paused", !this.playing && this.paused && i === ci);
    }
    if (this.playing) {
      mark(this.chunks[ci].el);
    }
    this.posEl.textContent = (ci + 1) + "/" + this.chunks.length;
  };

  Player.prototype.setLoopMode = function (mode, ci) {
    this.loopMode = mode;
    if (mode === "chunk") {
      this.loopChunkIdx = ci !== undefined ? ci : this.curChunk;
      this.setStage("循环第 " + (this.loopChunkIdx + 1) + " 块");
    } else if (mode === "sentence") {
      this.setStage("循环整句");
    } else if (!this.guide) {
      this.setStage("");
    }
    this.updateBtnState();
    if (mode === "chunk" && !this.playing && !this.guide) {
      this.playFromMs(this.chunks[this.loopChunkIdx].s, this.loopChunkIdx);
    }
  };

  Player.prototype.playChunkAt = function (ci) {
    ci = Math.max(0, Math.min(this.chunks.length - 1, ci));
    if (this.guide) stopAll(false);
    if (this.loopMode === "chunk") {
      this.loopChunkIdx = ci;
      this.setStage("循环第 " + (ci + 1) + " 块");
    }
    this.playFromMs(this.chunks[ci].s, ci);
  };

  Player.prototype.stepChunk = function (delta) {
    var ci = Math.max(0, Math.min(this.chunks.length - 1, this.curChunk + delta));
    this.playChunkAt(ci);
  };

  Player.prototype.playFromMs = function (startMs, forcedCi, stopAtMs, onStopAt, fromGuide) {
    var self = this;
    var keepGuide = fromGuide ? this.guide : null;
    var keepLoopMode = fromGuide ? "none" : this.loopMode;
    var keepLoopCi = this.loopChunkIdx;
    stopAll(true);
    this.guide = keepGuide;
    this.loopMode = keepLoopMode;
    this.loopChunkIdx = keepLoopCi;

    activePlayer = this;
    lastFocusedPlayer = this;
    var my = token;
    this.playing = true;
    this.paused = false;
    this.updateBtnState();
    if (stopBtn) stopBtn.hidden = false;

    if (startMs >= this.dur - 40) startMs = 0;
    this.render(startMs, forcedCi);

    if (!this.hasAudio) {
      /* Fallback to TTS if MP3 missing */
      speakTTS(this.text, this.s, null, function () { if (my === token) stopAll(false); });
      return;
    }

    function tick() {
      if (my !== token || !self.playing) return;
      var nowMs = audio.currentTime * 1000;
      if (stopAtMs !== undefined && nowMs >= stopAtMs - 15) {
        audio.pause();
        self.render(stopAtMs);
        if (onStopAt) { onStopAt(); return; }
      }
      if (!self.guide && self.loopMode === "chunk") {
        var lc = self.chunks[self.loopChunkIdx];
        if (nowMs >= lc.e - 15) {
          audio.currentTime = lc.s / 1000;
          self.render(lc.s, self.loopChunkIdx);
          rafId = requestAnimationFrame(tick);
          return;
        }
      }
      self.render(nowMs);
      rafId = requestAnimationFrame(tick);
    }

    audio.onended = function () {
      if (my !== token) return;
      cancelAnimationFrame(rafId);
      if (stopAtMs !== undefined && onStopAt) {
        self.render(self.dur);
        onStopAt();
        return;
      }
      if (!self.guide && self.loopMode === "chunk") {
        var lc = self.chunks[self.loopChunkIdx];
        self.playFromMs(lc.s, self.loopChunkIdx);
        return;
      }
      if (!self.guide && self.loopMode === "sentence") {
        later(function () { if (my === token) self.playFromMs(0, 0); }, 350);
        return;
      }
      self.playing = false;
      self.paused = false;
      self.render(0, 0);
      self.updateBtnState();
      mark(null);
      if (stopBtn) stopBtn.hidden = true;
      if (activePlayer === self) activePlayer = null;
    };

    audio.onerror = function () {
      if (my !== token) return;
      self.setStage("音频加载失败，改用浏览器语音");
      speakTTS(self.text, self.s, null, function () { if (my === token) stopAll(false); });
    };

    loadAndPlay(this.sid, startMs, function () {
      if (my !== token) return;
      rafId = requestAnimationFrame(tick);
    });
  };

  Player.prototype.pause = function () {
    if (!this.playing) return;
    cancelAnimationFrame(rafId);
    if (this.guide && this.guide.inWait) {
      /* Paused during speaking pause in 3-step shadowing */
      clearTimers();
      this.guide.remWait = Math.max(200, this.guide.waitEnd - Date.now());
      this.playing = false;
      this.paused = true;
      this.setStage("已暂停（" + this.guide.label + "）");
      this.updateBtnState();
      return;
    }
    try { audio.pause(); } catch (e) {}
    this.curMs = Math.round(audio.currentTime * 1000);
    this.playing = false;
    this.paused = true;
    this.render(this.curMs);
    this.updateBtnState();
    mark(null);
  };

  Player.prototype.resume = function () {
    if (!this.paused) return;
    var self = this;
    if (this.guide) {
      var g = this.guide;
      var gid = g.id;
      this.playing = true;
      this.paused = false;
      this.updateBtnState();
      if (stopBtn) stopBtn.hidden = false;
      if (g.inWait) {
        this.setStage(g.label);
        g.waitEnd = Date.now() + g.remWait;
        later(function () { if (self.guide && self.guide.id === gid) g.afterWait(); }, g.remWait);
      } else {
        this.playFromMs(this.curMs, this.curChunk, g.stopAtMs, g.onSliceEnd, true);
      }
      return;
    }
    this.playFromMs(this.curMs, this.curChunk);
  };

  Player.prototype.toggle = function () {
    if (this.playing) this.pause();
    else if (this.paused) this.resume();
    else if (this.loopMode === "chunk") this.playFromMs(this.chunks[this.loopChunkIdx].s, this.loopChunkIdx);
    else this.playFromMs(this.curMs, this.curChunk);
  };

  /* 3-Step Guided Shadowing powered by real MP3 timestamps (pausable at any moment!) */
  Player.prototype.startGuide = function () {
    var self = this;
    stopAll(false);
    this.loopMode = "none";
    var gid = ++guideSeq;
    this.guide = { id: gid, step: 1, ci: 0, inWait: false, label: "", stopAtMs: undefined, onSliceEnd: null, afterWait: null, waitEnd: 0, remWait: 0 };

    function alive() { return !!(self.guide && self.guide.id === gid); }

    function waitGap(ms, label, nextFn) {
      if (!alive()) return;
      var g = self.guide;
      g.inWait = true;
      g.label = label;
      g.afterWait = function () { g.inWait = false; nextFn(); };
      g.waitEnd = Date.now() + ms;
      self.setStage(label);
      later(function () { if (alive() && g.inWait) { g.inWait = false; nextFn(); } }, ms);
    }

    function runStep3() {
      if (!alive()) return;
      self.guide.step = 3;
      self.guide.label = "③ 跟着整句一起说";
      self.guide.stopAtMs = self.dur;
      self.guide.onSliceEnd = function () { if (alive()) stopAll(false); };
      self.setStage(self.guide.label);
      self.playFromMs(0, 0, self.dur, self.guide.onSliceEnd, true);
    }

    function runChunk(ci) {
      if (!alive()) return;
      if (ci >= self.chunks.length) {
        waitGap(550, "准备第 ③ 步：整句跟读…", runStep3);
        return;
      }
      var c = self.chunks[ci];
      var g = self.guide;
      g.step = 2; g.ci = ci;
      g.label = "② 听第 " + (ci + 1) + "/" + self.chunks.length + " 块";
      g.stopAtMs = c.e;
      g.onSliceEnd = function () {
        if (!alive()) return;
        var waitMs = Math.max(900, Math.round((c.e - c.s) / rate * gapF));
        waitGap(waitMs, "② 请跟读第 " + (ci + 1) + "/" + self.chunks.length + " 块…", function () { runChunk(ci + 1); });
      };
      self.setStage(g.label);
      self.playFromMs(c.s, ci, c.e, g.onSliceEnd, true);
    }

    /* Step 1: listen to whole sentence */
    this.guide.label = "① 听整句";
    this.guide.stopAtMs = this.dur;
    this.guide.onSliceEnd = function () {
      if (!alive()) return;
      waitGap(650, "准备第 ② 步：逐块跟读…", function () { runChunk(0); });
    };
    this.setStage(this.guide.label);
    this.playFromMs(0, 0, this.dur, this.guide.onSliceEnd, true);
  };

  Player.prototype.onExternalStop = function (keepPos) {
    this.playing = false;
    this.paused = keepPos ? this.paused : false;
    this.guide = null;
    if (!keepPos) {
      this.render(0, 0);
      if (this.loopMode === "none") this.setStage("");
    } else {
      this.render(this.curMs, this.curChunk);
    }
    this.updateBtnState();
  };

  /* Local Mic Recording for Self-Comparison */
  Player.prototype.setupRecorder = function () {
    var self = this;
    var rec = null, stream = null, chunks = [], t0 = 0;

    function stopRec() {
      if (self.recTimer) { clearInterval(self.recTimer); self.recTimer = 0; }
      if (rec && rec.state !== "inactive") { try { rec.stop(); } catch (e) {} }
      if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
      self.recBtn.classList.remove("is-rec");
      var l = self.recBtn.querySelector(".lbl");
      if (l) l.textContent = "重录";
      if (activeRecorder === stopRec) activeRecorder = null;
    }

    this.recBtn.addEventListener("click", function () {
      if (rec && rec.state === "recording") { stopRec(); return; }
      if (activeRecorder) activeRecorder();
      stopAll(true);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
        self.setStage("录音需在在线网址或安全环境下使用");
        return;
      }
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (s) {
        stream = s; chunks = []; t0 = Date.now();
        rec = new MediaRecorder(s);
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onstop = function () {
          if (!chunks.length) return;
          if (self.recUrl) URL.revokeObjectURL(self.recUrl);
          self.recUrl = URL.createObjectURL(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
          self.recPlayBtn.hidden = false;
          self.setStage("录音完成，点「听我的」与原声对比");
        };
        rec.start();
        activeRecorder = stopRec;
        self.recBtn.classList.add("is-rec");
        var l = self.recBtn.querySelector(".lbl");
        if (l) l.textContent = "停止 0s";
        self.setStage("正在录音…");
        self.recTimer = setInterval(function () {
          var sec = Math.floor((Date.now() - t0) / 1000);
          if (l) l.textContent = "停止 " + sec + "s";
          if (sec >= 30) stopRec();
        }, 500);
      }).catch(function () {
        self.setStage("未获得麦克风权限");
      });
    });

    this.recPlayBtn.addEventListener("click", function () {
      if (!self.recUrl) return;
      if (activeRecPlayBtn === self.recPlayBtn) { stopRecPlayback(); return; }
      stopAll(true);
      var a = new Audio(self.recUrl);
      activeRecAudio = a;
      activeRecPlayBtn = self.recPlayBtn;
      self.recPlayBtn.setAttribute("aria-pressed", "true");
      var l = self.recPlayBtn.querySelector(".lbl");
      if (l) l.textContent = "停止";
      a.onended = stopRecPlayback;
      a.onerror = stopRecPlayback;
      a.play().catch(stopRecPlayback);
    });
  };

  /* ---------- Instantiate all sentence players ---------- */
  var players = [];
  var playerMap = {};
  document.querySelectorAll(".s").forEach(function (s) {
    if (s.querySelector(".pl")) {
      var p = new Player(s);
      players.push(p);
      playerMap[s.id] = p;
    }
  });

  /* ---------- Study / Reading sentence speaker & Play-All ---------- */
  if (stopBtn) stopBtn.addEventListener("click", function () { stopAll(false); });

  document.addEventListener(PFX + "-mode", function (e) {
    stopAll(false);
    document.querySelectorAll(".play-all .lbl").forEach(function (l) {
      l.textContent = e.detail === "shadow" ? "全文跟读" : "朗读全文";
    });
  });
  document.querySelectorAll(".play-all .lbl").forEach(function (l) {
    l.textContent = window.topikMode && window.topikMode() === "shadow" ? "全文跟读" : "朗读全文";
  });

  /* Sentence speaker in Study mode -> plays REAL Neural MP3! */
  document.querySelectorAll(".say-s").forEach(function (b) {
    b.addEventListener("click", function () {
      var s = b.closest(".s");
      if (pressedBtns.indexOf(b) >= 0) { stopAll(false); return; }
      stopAll(false);
      var my = token;
      b.setAttribute("aria-pressed", "true");
      pressedBtns.push(b);
      if (stopBtn) stopBtn.hidden = false;
      mark(s, false);
      var p = playerMap[s.id];
      if (p && p.hasAudio) {
        audio.onended = function () { if (my === token) stopAll(false); };
        audio.onerror = function () { if (my === token) speakTTS(s.getAttribute("data-text"), s, b); };
        loadAndPlay(s.id, 0);
      } else {
        speakTTS(s.getAttribute("data-text"), s, b);
      }
    });
  });

  /* Word & grammar example buttons -> browser Web Speech API */
  document.querySelectorAll(".say[data-say]").forEach(function (b) {
    b.addEventListener("click", function () {
      if (pressedBtns.indexOf(b) >= 0) { stopAll(false); return; }
      stopAll(false);
      speakTTS(b.getAttribute("data-say"), b, b);
    });
  });
  document.querySelectorAll(".s .hl").forEach(function (h) {
    h.addEventListener("click", function () {
      if (!body.classList.contains("reading") && !body.classList.contains("shadowing")) {
        stopAll(false);
        speakTTS(h.textContent, h, null);
      }
    });
  });

  /* Play-All (full article read-aloud or chunk-by-chunk shadowing via REAL MP3!) */
  document.querySelectorAll(".play-all").forEach(function (b) {
    b.addEventListener("click", function () {
      if (pressedBtns.indexOf(b) >= 0) { stopAll(false); return; }
      stopAll(false);
      var my = token;
      var art = document.getElementById(b.getAttribute("data-art"));
      var sents = Array.prototype.slice.call(art.querySelectorAll(".s"));
      var isShadow = body.classList.contains("shadowing");
      b.setAttribute("aria-pressed", "true");
      var lbl = b.querySelector(".lbl");
      b.dataset.idle = lbl.textContent;
      lbl.textContent = "停止";
      pressedBtns.push(b);
      if (stopBtn) stopBtn.hidden = false;

      var si = 0;
      function playNextSent() {
        if (my !== token) return;
        if (si >= sents.length) { stopAll(false); return; }
        var s = sents[si++];
        var p = playerMap[s.id];
        if (!p || !p.hasAudio) {
          speakTTS(s.getAttribute("data-text"), s, null, function () { later(playNextSent, 300); });
          return;
        }
        if (!isShadow) {
          mark(s, true);
          audio.onended = function () { if (my === token) later(playNextSent, 350); };
          audio.onerror = function () { if (my === token) playNextSent(); };
          loadAndPlay(s.id, 0);
        } else {
          /* Shadowing full article: chunk by chunk with speaking pauses */
          var ci = 0;
          function playChunkStep() {
            if (my !== token) return;
            if (ci >= p.chunks.length) {
              p.playing = false; p.render(0, 0); p.updateBtnState();
              later(playNextSent, 500);
              return;
            }
            var c = p.chunks[ci++];
            activePlayer = p;
            mark(c.el, true);
            p.playing = true;
            p.render(c.s, ci - 1);
            p.updateBtnState();
            audio.onended = null;
            function tickC() {
              if (my !== token) return;
              var nowMs = audio.currentTime * 1000;
              p.render(nowMs, ci - 1);
              if (nowMs >= c.e - 15) {
                audio.pause();
                p.render(c.e, ci - 1);
                var waitMs = Math.max(900, Math.round((c.e - c.s) / rate * gapF));
                later(playChunkStep, waitMs);
                return;
              }
              rafId = requestAnimationFrame(tickC);
            }
            audio.onended = function () {
              if (my !== token) return;
              cancelAnimationFrame(rafId);
              var waitMs = Math.max(900, Math.round((c.e - c.s) / rate * gapF));
              later(playChunkStep, waitMs);
            };
            loadAndPlay(s.id, c.s, function () { if (my === token) rafId = requestAnimationFrame(tickC); });
          }
          playChunkStep();
        }
      }
      playNextSent();
    });
  });

  /* ---------- Keyboard shortcuts in Shadowing mode ---------- */
  document.addEventListener("keydown", function (e) {
    if (!body.classList.contains("shadowing")) return;
    var tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    var p = activePlayer || lastFocusedPlayer;
    if (!p) return;
    if (e.code === "Space" && tag !== "BUTTON" && tag !== "A") {
      e.preventDefault(); p.toggle();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault(); p.stepChunk(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault(); p.stepChunk(1);
    } else if (e.key === "r" || e.key === "R") {
      e.preventDefault(); p.playChunkAt(p.curChunk);
    } else if (e.key === "l" || e.key === "L") {
      e.preventDefault(); p.setLoopMode(p.loopMode === "chunk" ? "none" : "chunk", p.curChunk);
    }
  });

  window.addEventListener("pagehide", function () {
    stopAll(false);
    if (activeRecorder) activeRecorder();
  });
})();
