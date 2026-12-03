/* Shared Study Mode enhancements: collapsible reference translation (P1) & starred review panel (P2) */
(function () {
  var CFG = window.PLAYER_CFG || {};
  var LANG = (CFG.lang || "ko-KR").slice(0, 2);
  var PFX = CFG.prefix || "topik";
  var body = document.body;
  var reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  function loadJson(key, fallback) {
    try {
      var raw = localStorage.getItem(PFX + "-" + key);
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function saveStr(key, val) {
    try { localStorage.setItem(PFX + "-" + key, val); } catch (e) {}
  }

  /* ---------- P1: Collapsible Reference Translations ---------- */
  var sents = Array.prototype.slice.call(document.querySelectorAll(".s"));
  var trAllBtn = document.getElementById("tr-all");

  function syncSentTr(s, open) {
    s.classList.toggle("show-tr", open);
    var b = s.querySelector(".tr-btn");
    if (b) {
      b.setAttribute("aria-pressed", open ? "true" : "false");
      b.title = open ? "收起参考译文" : "展开参考译文";
    }
  }
  function syncTrAllBtn() {
    if (!trAllBtn || !sents.length) return;
    var allOpen = sents.every(function (s) { return s.classList.contains("show-tr"); });
    trAllBtn.setAttribute("aria-pressed", allOpen ? "true" : "false");
    saveStr("tr-all", allOpen ? "1" : "0");
  }

  sents.forEach(function (s) {
    var b = s.querySelector(".tr-btn");
    if (!b) return;
    b.addEventListener("click", function () {
      var next = !s.classList.contains("show-tr");
      syncSentTr(s, next);
      syncTrAllBtn();
    });
  });

  if (trAllBtn) {
    trAllBtn.addEventListener("click", function () {
      var allOpen = sents.every(function (s) { return s.classList.contains("show-tr"); });
      var next = !allOpen;
      sents.forEach(function (s) { syncSentTr(s, next); });
      syncTrAllBtn();
    });
    var savedAll = false;
    try { savedAll = localStorage.getItem(PFX + "-tr-all") === "1"; } catch (e) {}
    if (savedAll) {
      sents.forEach(function (s) { syncSentTr(s, true); });
      syncTrAllBtn();
    }
  }

  /* ---------- P2: Starred Vocab & Grammar Review Panel ---------- */
  var noteMap = {};
  document.querySelectorAll(".note[data-k]").forEach(function (el) {
    noteMap[el.getAttribute("data-k")] = el;
  });

  var stars = loadJson("stars", []);
  if (!Array.isArray(stars)) stars = [];
  stars = stars.filter(function (k, idx, arr) { return !!noteMap[k] && arr.indexOf(k) === idx; });

  var starsBtn = document.getElementById("stars-btn");
  var starNumEl = document.getElementById("star-n");
  var dlg = document.getElementById("stars-dlg");
  var dlgCnt = document.getElementById("sd-cnt");
  var dlgBody = document.getElementById("sd-body");
  var dlgClose = document.getElementById("sd-close");
  var dlgCopy = document.getElementById("sd-copy");
  var dlgClear = document.getElementById("sd-clear");
  var filterTabs = dlg ? Array.prototype.slice.call(dlg.querySelectorAll("[data-sf]")) : [];
  var curFilter = "all";
  var clearTimer = 0;

  var SPK_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">' +
    '<path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/>' +
    '<path d="M16 8.5a4.5 4.5 0 0 1 0 7M18.5 6a8 8 0 0 1 0 12" fill="none" stroke="currentColor" ' +
    'stroke-width="1.8" stroke-linecap="round"/></svg>';

  function saveStars() {
    saveStr("stars", JSON.stringify(stars));
  }
  function isStarred(k) {
    return stars.indexOf(k) >= 0;
  }
  function syncNoteStarBtn(k) {
    var note = noteMap[k];
    if (!note) return;
    var b = note.querySelector(".star-btn");
    if (!b) return;
    var on = isStarred(k);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.textContent = on ? "★" : "☆";
    b.title = on ? "已收藏（点击取消）" : "收藏到生词本";
  }
  function syncBadge() {
    if (starNumEl) starNumEl.textContent = stars.length ? String(stars.length) : "";
    if (starsBtn) starsBtn.classList.toggle("has-stars", stars.length > 0);
  }
  function toggleStar(k) {
    var idx = stars.indexOf(k);
    if (idx >= 0) stars.splice(idx, 1);
    else stars.push(k);
    saveStars();
    syncNoteStarBtn(k);
    syncBadge();
    if (dlg && dlg.open) renderDialog();
  }

  Object.keys(noteMap).forEach(function (k) {
    syncNoteStarBtn(k);
    var b = noteMap[k].querySelector(".star-btn");
    if (b) {
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        toggleStar(k);
      });
    }
  });
  syncBadge();

  function extractItem(k) {
    var note = noteMap[k];
    if (!note) return null;
    var kind = note.classList.contains("v") ? "v" : "g";
    var wEl = note.querySelector(".w");
    var meanEl = note.querySelector(".mean");
    var hjEl = note.querySelector(".hj");
    var ipaEl = note.querySelector(".ipa");
    var posEl = note.querySelector(".pos");
    var detailEl = note.querySelector(".extra, .exp");
    var exKoEl = note.querySelector(".ex-ko");
    var exZhEl = note.querySelector(".ex-zh");
    var origSay = note.querySelector(".say[data-say]");
    var sentEl = note.closest(".s");
    var artEl = sentEl ? sentEl.closest(".art") : null;
    var artNo = artEl && artEl.querySelector(".eyebrow") ? artEl.querySelector(".eyebrow").textContent.trim() : "";
    var sentNo = sentEl && sentEl.querySelector(".s-no") ? sentEl.querySelector(".s-no").textContent.trim() : "";
    var sentText = sentEl ? (sentEl.getAttribute("data-text") || "") : "";
    return {
      k: k,
      kind: kind,
      note: note,
      sentEl: sentEl,
      word: wEl ? wEl.textContent.trim() : "",
      mean: meanEl ? meanEl.textContent.trim() : "",
      hj: hjEl ? hjEl.textContent.trim() : "",
      hjNative: hjEl ? hjEl.classList.contains("native") : false,
      ipa: ipaEl ? ipaEl.textContent.trim() : "",
      pos: posEl ? posEl.textContent.trim() : "",
      posCls: posEl ? posEl.className : "",
      detail: detailEl ? detailEl.textContent.trim() : "",
      exText: exKoEl ? exKoEl.textContent.trim() : "",
      exZh: exZhEl ? exZhEl.textContent.trim() : "",
      origSay: origSay,
      artNo: artNo,
      sentNo: sentNo,
      sentText: sentText
    };
  }

  function filteredItems() {
    return stars.map(extractItem).filter(function (it) {
      return it && (curFilter === "all" || it.kind === curFilter);
    });
  }

  function resetClearConfirm() {
    if (clearTimer) { clearTimeout(clearTimer); clearTimer = 0; }
    if (dlgClear) {
      dlgClear.classList.remove("confirming");
      dlgClear.textContent = "清空";
    }
  }

  function jumpToNote(note) {
    if (dlg && dlg.open) dlg.close();
    if (body.classList.contains("reading") || body.classList.contains("shadowing")) {
      var studyBtn = document.querySelector('[data-mode="study"]');
      if (studyBtn) studyBtn.click();
    }
    requestAnimationFrame(function () {
      note.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
      note.classList.remove("flash");
      void note.offsetWidth;
      note.classList.add("flash");
      setTimeout(function () { note.classList.remove("flash"); }, 1900);
    });
  }

  function renderDialog() {
    if (!dlgBody) return;
    resetClearConfirm();
    var allItems = stars.map(extractItem).filter(Boolean);
    var vCount = allItems.filter(function (x) { return x.kind === "v"; }).length;
    var gCount = allItems.length - vCount;
    if (dlgCnt) dlgCnt.textContent = allItems.length ? ("共 " + allItems.length + " 条") : "";

    filterTabs.forEach(function (t) {
      var f = t.getAttribute("data-sf");
      t.setAttribute("aria-pressed", f === curFilter ? "true" : "false");
      if (f === "all") t.textContent = "全部 (" + allItems.length + ")";
      else if (f === "v") t.textContent = "生词 (" + vCount + ")";
      else if (f === "g") t.textContent = "语法 (" + gCount + ")";
    });

    var items = filteredItems();
    if (dlgCopy) dlgCopy.disabled = items.length === 0;
    if (dlgClear) dlgClear.disabled = allItems.length === 0;

    dlgBody.innerHTML = "";
    if (!items.length) {
      var emp = document.createElement("p");
      emp.className = "sd-empty";
      emp.textContent = allItems.length === 0
        ? "还没有收藏任何生词或语法。精读时点击讲解卡片右侧的 ☆ 即可加入复习列表。"
        : "当前分类下暂无收藏。";
      dlgBody.appendChild(emp);
      return;
    }

    items.forEach(function (it) {
      var card = document.createElement("div");
      card.className = "sd-item " + it.kind;

      var top = document.createElement("div");
      top.className = "sd-item-top";

      var main = document.createElement("div");
      main.className = "sd-item-main";

      var tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = it.kind === "v" ? "词" : "语法";
      main.appendChild(tag);

      var w = document.createElement("span");
      w.className = "w";
      w.setAttribute("lang", LANG);
      w.textContent = it.word;
      main.appendChild(w);

      if (it.origSay) {
        var spk = document.createElement("button");
        spk.type = "button";
        spk.className = "say sm";
        spk.title = it.kind === "v" ? ("朗读 " + it.word) : "朗读例句";
        spk.setAttribute("aria-label", spk.title);
        spk.innerHTML = SPK_SVG;
        spk.addEventListener("click", function () { it.origSay.click(); });
        main.appendChild(spk);
      }

      if (it.hj) {
        var hj = document.createElement("span");
        hj.className = it.hjNative ? "hj native" : "hj";
        if (!it.hjNative) hj.setAttribute("lang", LANG);
        hj.textContent = it.hj;
        main.appendChild(hj);
      }
      if (it.ipa) {
        var ipa = document.createElement("span");
        ipa.className = "ipa";
        ipa.textContent = it.ipa;
        main.appendChild(ipa);
      }
      if (it.pos) {
        var pos = document.createElement("span");
        pos.className = it.posCls;
        pos.textContent = it.pos;
        main.appendChild(pos);
      }

      var mean = document.createElement("span");
      mean.className = "mean";
      mean.textContent = it.mean;
      main.appendChild(mean);

      var rm = document.createElement("button");
      rm.type = "button";
      rm.className = "sd-rm";
      rm.title = "取消收藏";
      rm.setAttribute("aria-label", "取消收藏 " + it.word);
      rm.textContent = "✕";
      rm.addEventListener("click", function () { toggleStar(it.k); });

      top.appendChild(main);
      top.appendChild(rm);
      card.appendChild(top);

      if (it.detail) {
        var det = document.createElement("p");
        det.className = it.kind === "v" ? "extra" : "exp";
        det.textContent = it.detail;
        card.appendChild(det);
      }

      if (it.exText) {
        var ex = document.createElement("p");
        ex.className = "ex";
        var exK = document.createElement("span");
        exK.className = "ex-ko";
        exK.setAttribute("lang", LANG);
        exK.textContent = it.exText;
        ex.appendChild(exK);
        if (it.exZh) {
          var exZ = document.createElement("span");
          exZ.className = "ex-zh";
          exZ.textContent = it.exZh;
          ex.appendChild(exZ);
        }
        card.appendChild(ex);
      }

      var foot = document.createElement("div");
      foot.className = "sd-foot";

      var src = document.createElement("span");
      src.className = "sd-src";
      src.title = it.sentText;
      src.textContent = (it.artNo ? it.artNo + " · " : "") + "第" + it.sentNo + "句：" + it.sentText;
      foot.appendChild(src);

      var acts = document.createElement("div");
      acts.className = "sd-foot-acts";

      var sayS = it.sentEl ? it.sentEl.querySelector(".say-s") : null;
      if (sayS) {
        var playS = document.createElement("button");
        playS.type = "button";
        playS.className = "sd-link";
        playS.textContent = "听原句";
        playS.addEventListener("click", function () { sayS.click(); });
        acts.appendChild(playS);
      }

      var jump = document.createElement("button");
      jump.type = "button";
      jump.className = "sd-link";
      jump.textContent = "跳转原句 →";
      jump.addEventListener("click", function () { jumpToNote(it.note); });
      acts.appendChild(jump);

      foot.appendChild(acts);
      card.appendChild(foot);
      dlgBody.appendChild(card);
    });
  }

  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text, done); });
    } else {
      fallbackCopy(text, done);
    }
  }
  function fallbackCopy(text, done) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) {}
    document.body.removeChild(ta);
    done();
  }

  if (starsBtn && dlg) {
    starsBtn.addEventListener("click", function () {
      renderDialog();
      if (typeof dlg.showModal === "function") dlg.showModal();
      else dlg.setAttribute("open", "");
    });
    if (dlgClose) dlgClose.addEventListener("click", function () { dlg.close(); });
    dlg.addEventListener("click", function (e) {
      if (e.target === dlg) dlg.close();
    });
    filterTabs.forEach(function (t) {
      t.addEventListener("click", function () {
        curFilter = t.getAttribute("data-sf") || "all";
        renderDialog();
      });
    });
    if (dlgCopy) {
      dlgCopy.addEventListener("click", function () {
        var items = filteredItems();
        if (!items.length) return;
        var lines = items.map(function (it) {
          var meta = [];
          if (it.hj) meta.push(it.hj);
          if (it.ipa) meta.push(it.ipa);
          if (it.pos) meta.push(it.pos);
          var head = "[" + (it.kind === "v" ? "生词" : "语法") + "] " + it.word +
            (meta.length ? " (" + meta.join(" · ") + ")" : "") + " — " + it.mean;
          var out = [head];
          if (it.detail) out.push("  说明：" + it.detail);
          if (it.exText) out.push("  例句：" + it.exText + (it.exZh ? " / " + it.exZh : ""));
          out.push("  出处：" + (it.artNo ? it.artNo + " " : "") + "第" + it.sentNo + "句｜" + it.sentText);
          return out.join("\n");
        });
        copyText(lines.join("\n\n"), function () {
          var orig = dlgCopy.textContent;
          dlgCopy.textContent = "已复制 ✓";
          setTimeout(function () { dlgCopy.textContent = orig; }, 1600);
        });
      });
    }
    if (dlgClear) {
      dlgClear.addEventListener("click", function () {
        if (!stars.length) return;
        if (!dlgClear.classList.contains("confirming")) {
          dlgClear.classList.add("confirming");
          dlgClear.textContent = "确认清空？";
          clearTimer = setTimeout(resetClearConfirm, 3000);
          return;
        }
        var old = stars.slice();
        stars = [];
        saveStars();
        old.forEach(syncNoteStarBtn);
        syncBadge();
        renderDialog();
      });
    }
  }
})();
