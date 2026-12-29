/* 電影英文：首頁課程列表＋逐句練習。課程資料在 data/lessons.json 與各課 JSON。 */
(function () {
  const STORE = "movie-english:practiced";
  const PREF = "movie-english:prefs";

  function progress() {
    const saved = load(STORE, null);
    if (saved) return saved;
    const legacy = load("movieEnglish.v1", {});
    save(STORE, legacy);
    return legacy;
  }

  const esc = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  function load(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) || fallback;
    } catch (e) {
      return fallback;
    }
  }
  function save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {}
  }

  function practicedMap(lessonId) {
    const all = progress();
    return all[lessonId] || {};
  }
  function setPracticed(lessonId, sid, on) {
    const all = progress();
    const map = all[lessonId] || {};
    if (on) map[sid] = 1;
    else delete map[sid];
    all[lessonId] = map;
    save(STORE, all);
  }
  function practicedCount(lessonId, total) {
    const map = practicedMap(lessonId);
    let n = 0;
    for (let i = 1; i <= total; i++) if (map[i]) n++;
    return n;
  }

  function prefs() {
    return Object.assign({ hideZh: false, hideEn: false, rate: 1 }, load(PREF, {}));
  }
  function savePrefs(p) {
    save(PREF, p);
  }

  function fmtTime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = Math.floor(s % 60);
    return m + ":" + String(r).padStart(2, "0");
  }

  function highlight(en, phrases) {
    const ranges = [];
    const items = (phrases || [])
      .map((raw) => String(raw || "").trim())
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    const lower = en.toLowerCase();
    const isWordChar = (ch) => !!ch && /[A-Za-z']/.test(ch);
    items.forEach((h) => {
      const needle = h.toLowerCase();
      const singleWord = /^[A-Za-z][A-Za-z']*$/.test(h);
      let from = 0;
      while (from < en.length) {
        const at = lower.indexOf(needle, from);
        if (at < 0) break;
        let end = at + needle.length;
        if (singleWord) {
          if (isWordChar(en[at - 1])) {
            from = at + 1;
            continue;
          }
          while (end < en.length && isWordChar(en[end])) end++;
        } else if (isWordChar(needle[0]) && isWordChar(en[at - 1])) {
          from = at + 1;
          continue;
        }
        if (!ranges.some((r) => at < r[1] && end > r[0])) ranges.push([at, end, h]);
        from = Math.max(end, at + 1);
      }
    });
    ranges.sort((a, b) => a[0] - b[0]);
    let out = "";
    let cur = 0;
    ranges.forEach(([a, b, word]) => {
      out += esc(en.slice(cur, a)) + `<span class="kw" data-word="${esc(word)}">${esc(en.slice(a, b))}</span>`;
      cur = b;
    });
    return out + esc(en.slice(cur));
  }

  async function home() {
    const box = document.getElementById("list");
    try {
      const res = await fetch("data/lessons.json", { cache: "no-cache" });
      if (!res.ok) throw new Error("課程列表讀取失敗");
      const data = await res.json();
      if (!data.lessons || !data.lessons.length) {
        box.innerHTML = '<p class="empty">目前還沒有課程。</p>';
        return;
      }
      box.innerHTML = data.lessons
        .map((lesson) => {
          const done = practicedCount(lesson.id, lesson.sentences || 0);
          const total = lesson.sentences || 0;
          return (
            '<a class="card" href="lesson.html?id=' +
            encodeURIComponent(lesson.id) +
            '">' +
            '<div class="poster">' +
            (lesson.duration ? '<span>▶ ' + esc(lesson.duration) + '</span>' : "") +
            '</div>' +
            '<div class="wk">' +
            esc(lesson.title) +
            "</div>" +
            '<div class="s">' +
            esc(lesson.film || "") +
            (lesson.year ? "（" + esc(lesson.year) + "）" : "") +
            "</div>" +
            '<div class="s">' +
            esc(lesson.blurb || "") +
            "</div>" +
            '<div class="meta"><span class="pill">' +
            total +
            ' 句</span><span class="pill">已練 ' +
            done +
            " / " +
            total +
            "</span></div>" +
            '<div class="go">開始練習 →</div></a>'
          );
        })
        .join("");
    } catch (err) {
      box.innerHTML = '<p class="err">' + esc(err.message || "載入失敗") + "</p>";
    }
  }

  function lesson() {
    const params = new URLSearchParams(location.search);
    const lessonId = params.get("id") || "joker-pencil";
    const audio = new Audio();
    audio.preload = "auto";
    let lessonData = null;
    let pref = prefs();
    let mode = null; // {type, id}
    let playToken = 0;
    let loopOn = false;
    let finishPlay = null;

    const $ = (id) => document.getElementById(id);

    function toast(msg) {
      const el = $("toast");
      el.textContent = msg;
      el.classList.add("show");
      clearTimeout(toast._t);
      toast._t = setTimeout(() => el.classList.remove("show"), 1600);
    }

    const subtitleKey = "movie-english:subtitleMode";
    const languages = ["英中", "英", "中", "關"];
    let language = load(subtitleKey, "英中");
    let selected, inGap = false;
    const english = s => highlight(s.en, [...(s.highlights || []), ...(s.vocab || []).map(v => v.w)]);

    function select(s) {
      if (!s) return;
      if (selected === s && !inGap) return;
      inGap = false;
      selected = s;
      $("lookup").hidden = true;
      $("number").textContent = `第 ${s.id} / ${lessonData.sentences.length} 句`;
      $("prev").disabled = s === lessonData.sentences[0];
      $("next").disabled = s === lessonData.sentences.at(-1);
      captions();
    }

    function captions() {
      document.querySelector(".captions").hidden = inGap;
      $("captionEn").innerHTML = language.includes("英") ? english(selected) : "";
      $("captionZh").textContent = language.includes("中") ? selected.zh : "";
    }

    function showNotes() {
      stop();
      $("lookup").hidden = true;
      $("detail").innerHTML = sentenceHTML(selected, true);
      refreshProgress();
      $("notes").showModal();
      $("notes").scrollTop = 0;
    }

    function setView(view) {
      const practice = view === "practice";
      $("list").hidden = $("options").hidden = !practice;
      $("quick").hidden = practice;
      $("watch").setAttribute("aria-pressed", !practice);
      $("practice").setAttribute("aria-pressed", practice);
      $("shortcuts").hidden = false;
      expand(true);
      try { localStorage.setItem("movie-english:mode", view); } catch {}
    }

    function setupControls() {
      $("infoBtn").onclick = () => $("info").showModal();
      for (const dialog of [$("info"), $("notes")]) {
        dialog.querySelector(".sheetHead button:last-child").onclick = () => dialog.close();
        dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
      }
      $("notes").onclose = () => {
        if (loopOn) stopAudio();
        $("detail").replaceChildren();
      };
      $("halt").onclick = stop;
      $("noteBtn").onclick = showNotes;
      $("original").onclick = () => { stop(); playSrc(selected.movie, selected.id, "原音"); };
      $("standard").onclick = () => { stop(); playSrc(selected.tts, selected.id, "Andrew 標準發音"); };
      $("prev").onclick = () => seek(lessonData.sentences[lessonData.sentences.indexOf(selected)-1]);
      $("next").onclick = () => seek(lessonData.sentences[lessonData.sentences.indexOf(selected)+1]);
      $("dismiss").onclick = () => $("lookup").hidden = true;
      document.querySelector(".captions").onclick = e => {
        const word = e.target.closest(".kw")?.dataset.word;
        const entry = selected.vocab?.find(v => v.w.toLowerCase() === word?.toLowerCase());
        if (!entry) return showNotes();
        e.stopPropagation();
        $("word").textContent = entry.w;
        $("meaning").textContent = [entry.type, entry.zh].filter(Boolean).join(" ");
        $("lookup").hidden = false;
        $("replay").disabled = !entry.audio;
        $("replay").onclick = () => {
          stop();
          playSrc(entry.audio, selected.id, "單字", {inline:true});
        };
        if (entry.audio) $("replay").click();
      };
      $("watch").onclick = () => setView("watch");
      $("practice").onclick = () => setView("practice");
      let view;
      try { view = localStorage.getItem("movie-english:mode"); } catch {}
      setView(view === "practice" ? view : "watch");
    }

    const screen = $("screen");
    const fullscreen = () => document.fullscreenElement || document.webkitFullscreenElement;
    function exitTheater() {
      if (!screen.classList.contains("theater")) return;
      screen.classList.remove("theater");
      if (fullscreen() === screen) (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
      $("theater").focus({preventScroll:true});
    }

    function setupView() {
      $("subtitles").textContent = "CC " + language;
      $("subtitles").onclick = () => {
        language = languages[(languages.indexOf(language) + 1) % languages.length];
        $("subtitles").textContent = "CC " + language;
        save(subtitleKey, language);
        captions();
      };
      $("theater").onclick = async () => {
        expand(true);
        screen.classList.add("theater");
        $("exitTheater").focus({preventScroll:true});
        try {
          await (screen.requestFullscreen || screen.webkitRequestFullscreen)?.call(screen);
        } catch (_) { /* Fixed positioning keeps theater available on mobile. */ }
      };
      $("exitTheater").onclick = exitTheater;
      document.addEventListener("keydown", e => {
        if (e.key === "Escape" && !$("notes").open) exitTheater();
      });
      for (const event of ["fullscreenchange", "webkitfullscreenchange"]) {
        document.addEventListener(event, () => {
          if (fullscreen() !== screen) exitTheater();
        });
      }
    }

    function applyPref() {
      $("list").classList.toggle("listen", !!pref.hideEn);
      $("zhBtn").textContent = pref.hideZh ? "顯示中文" : "隱藏中文";
      $("zhBtn").classList.toggle("on", !!pref.hideZh);
      $("enBtn").textContent = pref.hideEn ? "顯示英文" : "隱藏英文";
      $("enBtn").classList.toggle("on", !!pref.hideEn);
      $("list").classList.toggle("hideZh", !!pref.hideZh);
      $("rate").textContent = pref.rate + "×";
      audio.playbackRate = Number(pref.rate) || 1;
      videoCall("setPlaybackRate", audio.playbackRate);
    }

    function refreshProgress() {
      if (!lessonData) return;
      const total = lessonData.sentences.length;
      const done = practicedCount(lessonData.id, total);
      $("progText").textContent = done + "/" + total;
      $("progBar").style.width = total ? (done / total) * 100 + "%" : "0%";
      const map = practicedMap(lessonData.id);
      document.querySelectorAll(".sent").forEach(card => {
        const btn = card.querySelector(".mark");
        const on = !!map[card.dataset.id];
        card.classList.toggle("done", on);
        if (btn) {
          btn.classList.toggle("on", on);
          btn.textContent = on ? "✓ 已練過" : "標為已練";
        }
      });
    }

    function clearHighlight() {
      document.querySelectorAll(".sent.hl").forEach((el) => el.classList.remove("hl"));
      $("nowText").textContent = "";
    }

    let player, pending, timer, current, videoId;
    let ready = false, failed = false, manualUntil = 0;

    function videoCall(method, ...args) {
      try {
        if (ready) return player[method]?.(...args);
      } catch (_) {
        // Some embedded browsers lack playback rate controls.
        if (method !== "setPlaybackRate") fallback();
      }
    }

    function pauseVideo() {
      pending = current = null;
      clearInterval(timer);
      videoCall("pauseVideo");
    }

    function fallback(code) {
      if (failed) return;
      failed = true;
      ready = false;
      clearInterval(timer);
      if (current) clearHighlight();
      current = pending = null;
      inGap = false;
      captions();
      const panel = document.createElement("div");
      panel.className = "failed";
      const link = $("yt").cloneNode(true);
      link.removeAttribute("id");
      const embeddingDisabled = code === 101 || code === 150;
      const msg = document.createElement("span");
      msg.className = "failmsg";
      msg.textContent = embeddingDisabled
        ? "影片不允許嵌入播放。"
        : "無法載入影片，仍可練習原音。";
      link.textContent = "▶ 前往 YouTube";
      panel.append(msg, link);
      $("player")?.replaceWith(panel);
      $("repeat").disabled = $("pauseEnd").disabled = true;
    }

    function expand(open) {
      $("screen").hidden = !open;
      $("collapse").textContent = open ? "收合影片" : "展開影片";
      $("collapse").setAttribute("aria-expanded", open);
    }

    const startTime = s => s.clipStart ?? s.start;
    function seek(s) {
      if (!s) return;
      stopAudio();
      select(s);
      expand(true);
      screen.scrollIntoView({block:"nearest"});
      if (failed) return;
      if (!ready) {
        pending = s;
        toast("影片載入中…");
        return;
      }
      current = s;
      markPlaying(s.id, "影片 · 第 " + s.id + " 句");
      videoCall("seekTo", startTime(s), true);
      videoCall("playVideo");
    }

    function sync() {
      const t = videoCall("getCurrentTime");
      if (!Number.isFinite(t)) return;
      if (current && t >= current.end && t < current.end + .6) {
        if ($("repeat").getAttribute("aria-pressed") === "true") {
          videoCall("seekTo", startTime(current), true);
          return;
        }
        if ($("pauseEnd").getAttribute("aria-pressed") === "true") {
          pauseVideo();
          clearHighlight();
          return;
        }
      }
      const s = lessonData.sentences.find(x => t >= x.start && t < x.end)
        || lessonData.sentences.find(x => t >= startTime(x) && t < x.end);
      if (s) select(s);
      if (!s && !inGap) {
        inGap = true;
        captions();
      }
      if (s === current) return;
      current = s;
      if (s) markPlaying(s.id, "影片 · 第 " + s.id + " 句");
      else clearHighlight();
    }

    function stateChanged({data}) {
      if (failed || !ready) return;
      clearInterval(timer);
      if (data === 1) {
        if (audio.hasAttribute("src")) stopAudio();
        videoCall("setPlaybackRate", Number(pref.rate));
        timer = setInterval(sync, 120);
        sync();
      } else if (data === 0 || data === 2) {
        if (current) clearHighlight();
        current = null;
      }
    }

    function setupVideo() {
      const {youtube, youtubeId, explainedYoutube} = lessonData;
      if (explainedYoutube) {
        $("explained").href = explainedYoutube;
        $("explained").hidden = false;
      }
      videoId = youtubeId;
      if (!videoId && youtube) {
        try {
          const url = new URL(youtube);
          videoId = url.searchParams.get("v") || url.pathname.split("/").filter(Boolean).pop();
        } catch (_) {}
      }
      if (youtube || videoId) {
        $("yt").hidden = false;
        $("yt").href = youtube || "https://youtu.be/" + videoId;
      }
      document.body.classList.add("has-video");
      setupView();
      $("collapse").onclick = () => {
        expand(screen.hidden);
        window.scrollTo(0, 0);
      };
      if (!videoId) return fallback();
      for (const id of ["repeat","pauseEnd"]) {
        $(id).onclick = () => {
          const enable = $(id).getAttribute("aria-pressed") !== "true";
          $("repeat").setAttribute("aria-pressed", enable && id === "repeat");
          $("pauseEnd").setAttribute("aria-pressed", enable && id === "pauseEnd");
        };
      }
      const timeout = setTimeout(fallback, 8000);
      window.onYouTubeIframeAPIReady = () => {
        if (failed) return;
        try {
          player = new YT.Player("player", {
            videoId, width:"100%", height:"100%",
            playerVars:{cc_load_policy:0, playsinline:1, origin:location.origin},
            events:{
              onReady() {
                if (failed) return;
                clearTimeout(timeout);
                ready = true;

                videoCall("setPlaybackRate", Number(pref.rate));
                if (pending) { const target = pending; pending = null; seek(target); }
              },
              onStateChange:stateChanged,
              onError:event => fallback(event.data),
              onAutoplayBlocked:() => toast("請點影片中的播放鍵")
            }
          });
        } catch (_) { fallback(); }
      };
      const script = document.createElement("script");
      script.async = true;
      script.src = "https://www.youtube.com/iframe_api";
      script.onerror = () => fallback();
      document.head.append(script);
    }

    function stop() {
      pauseVideo();
      stopAudio();
    }

    function stopAudio() {
      playToken++;
      loopOn = false;
      mode = null;
      audio.onended = null;
      audio.pause();
      if (finishPlay) {
        const done = finishPlay;
        finishPlay = null;
        done(false);
      }
      try {
        audio.removeAttribute("src");
        audio.load();
      } catch (e) {}
      clearHighlight();
      document.querySelectorAll(".acts .b.on").forEach((b) => b.classList.remove("on"));
    }

    function markPlaying(sid, label) {
      clearHighlight();
      const card = document.getElementById("s" + sid);
      if (card) {
        card.classList.add("hl");
        if (mode?.type === "all" && !$("list").hidden && !screen.classList.contains("theater") && Date.now() > manualUntil) card.scrollIntoView({ block: "start", behavior: "smooth" });
      }
      $("nowText").textContent = label || "";
    }

    function playSrc(src, sid, label, opts) {
      if (!opts?.inline) select(lessonData.sentences.find(s => s.id === sid));
      const token = playToken;
      loopOn = !!(opts && opts.loop);
      audio.onended = null;
      audio.pause();
      audio.src = src;
      audio.loop = loopOn;
      const applyRate = () => {
        audio.playbackRate = Number(pref.rate) || 1;
      };
      applyRate();
      audio.onloadedmetadata = applyRate;
      if (opts?.inline) $("nowText").textContent = label;
      else markPlaying(sid, label);
      const started = audio.play();
      if (started && started.catch) {
        started.catch(() => { if (token === playToken) toast("無法播放，請再點一次"); });
      }
      return new Promise((resolve) => {
        finishPlay = resolve;
        audio.onended = () => {
          if (finishPlay !== resolve) return;
          if (token !== playToken) {
            finishPlay = null;
            return resolve(false);
          }
          if (loopOn) return;
          finishPlay = null;
          if (!mode) clearHighlight();
          resolve(true);
        };
      });
    }

    async function playAllFrom(startId) {
      stop();
      const token = playToken;
      mode = { type: "all", id: startId };
      const btn = document.querySelector('.sent[data-id="' + startId + '"] [data-a="all"]');
      if (btn) btn.classList.add("on");
      for (const s of lessonData.sentences) {
        if (s.id < startId) continue;
        if (token !== playToken) return;
        const ok = await playSrc(s.movie, s.id, "連播 " + s.id + " / " + lessonData.sentences.length);
        if (!ok || token !== playToken) return;
      }
      if (token === playToken) stop();
    }

    function grammar(text) {
      const first = text.split("。")[0];
      const point = first.length > 52 ? first.slice(0, 52) + "…" :
        first + (text.includes("。") ? "。" : "");
      return "<p>" + esc(point) + "</p>" + (point === text ? "" :
        "<details><summary>完整解說</summary><p>" + esc(text) + "</p></details>");
    }

    function playable(src) {
      return src ? ' role="button" tabindex="0" data-src="' + esc(src) + '"' : "";
    }

    function sentenceHTML(s, sheet = false) {
      const vocab = (s.vocab || [])
        .map(
          (v) =>
            '<div class="vw"' + playable(v.audio) + '><b>' +
            esc(v.w) +
            '</b><span class="tag">' +
            esc(v.type || "") +
            "</span><span class=\"mu\">" +
            esc(v.zh || "") +
            "</span></div>"
        )
        .join("");
      let card = "";
      if (s.card && (sheet || !s.card.cues?.length || s.card.cues[0] === s.id)) {
        const items = (s.card.items || [])
          .map(
            (it) =>
              '<div class="vw"' + playable(it.audio) + '><b>' +
              esc(it.phrase) +
              '</b><span class="tag">' +
              esc(it.type || "") +
              '</span><span class="mu">' +
              esc(it.zh || "") +
              "</span></div>"
          )
          .join("");
        const span =
          s.card.cues && s.card.cues.length > 1
            ? '<div class="mu">講解卡涵蓋第 ' +
              s.card.cues.join("、") +
              " 句</div>"
            : "";
        card =
          '<div class="cardbox"><h3>重點講解</h3>' +
          span +
          items +
          '<div class="ex"' + playable(s.card.exampleTts) + '>' +
          esc(s.card.example.en) +
          "</div>" +
          '<div class="exzh">' +
          esc(s.card.example.zh) +
          "</div>" +
          '<button type="button" class="b" data-a="ex">🔊 例句標準發音</button></div>';
      }
      return (
        '<article class="sent" id="' +
        (sheet ? "activeNote" : "s" + s.id) +
        '" data-id="' +
        s.id +
        '">' +
        (videoId ? '<div class="seek" role="button" tabindex="0">' : '<div>') +
        '<div class="sh"><span class="num">第 ' +
        s.id +
        " 句</span><span class=\"time\">" +
        fmtTime(s.start) +
        " – " +
        fmtTime(s.end) +
        "</span></div>" +
        '<div class="listen-ph">先聽原音，再決定要不要看英文。</div>' +
        '<div class="en">' +
        english(s) +
        "</div>" +
        '<div class="zh">' +
        esc(s.zh) +
        "</div>" +
        '</div><div class="acts">' +
        (videoId ? '<button class="b" data-a="video">▶ 影片</button>' : "") +
        '<button type="button" class="b p" data-a="movie">▶ 原音</button>' +
        '<button type="button" class="b" data-a="loop">🔁 循環</button>' +
        '<button type="button" class="b" data-a="tts">Andrew 標準發音</button>' +
        '<button type="button" class="b" data-a="all">▶ 從這句連播</button>' +
        "</div>" +
        '<div class="note"><h3>文法／句型</h3>' +
        grammar(s.grammar) +
        "<h3>單字</h3>" +
        vocab +
        (card || (s.card ? '<button class="more" data-a="notes">查看重點講解</button>' : "")) +
        '<button type="button" class="mark" data-a="mark">標為已練</button></div></article>'
      );
    }

    function bind() {
      for (const event of ["wheel", "touchmove", "keydown"]) {
        window.addEventListener(event, () => manualUntil = Date.now() + 3500, {passive:true});
      }
      document.addEventListener("keydown", ev => {
        if (ev.target.matches(".seek,[data-src],.captions div") && ["Enter"," "].includes(ev.key)) {
          ev.preventDefault();
          ev.target.click();
        }
      });
      document.addEventListener("click", (ev) => {
        const btn = ev.target.closest("button,.seek,[data-src]");
        if (!btn) return;
        const card = btn.closest(".sent");
        if (!card) return;
        const sid = Number(card.dataset.id);
        const s = lessonData.sentences.find((x) => x.id === sid);
        if (!s) return;
        const act = btn.dataset.a;
        if (act === "notes") { select(s); showNotes(); }
        else if (btn.dataset.src) {
          stop();
          playSrc(btn.dataset.src, sid, btn.matches(".ex") ? "例句" : "單字", {inline:true});
        } else if (act === "video" || btn.matches(".seek")) { if ($("notes").open) $("notes").close(); seek(s); }
        else if (act === "movie") {
          stop();
          playSrc(s.movie, s.id, "原音");
        } else if (act === "loop") {
          if (loopOn && mode && mode.type === "loop" && mode.id === sid) {
            stop();
            return;
          }
          stop();
          mode = { type: "loop", id: sid };
          btn.classList.add("on");
          playSrc(s.movie, s.id, "循環跟讀", { loop: true });
        } else if (act === "tts") {
          stop();
          playSrc(s.tts, s.id, "標準發音");
        } else if (act === "all") {
          playAllFrom(sid);
        } else if (act === "ex" && s.card) {
          stop();
          playSrc(s.card.exampleTts, s.id, "例句");
        } else if (act === "mark") {
          const on = !practicedMap(lessonData.id)[sid];
          setPracticed(lessonData.id, sid, on);
          refreshProgress();
        }
      });

      $("zhBtn").onclick = () => {
        pref.hideZh = !pref.hideZh;
        savePrefs(pref);
        applyPref();
      };
      $("enBtn").onclick = () => {
        pref.hideEn = !pref.hideEn;
        savePrefs(pref);
        applyPref();
      };
      $("rate").onclick = () => {
        pref.rate = pref.rate === 1 ? 0.75 : 1;
        savePrefs(pref);
        applyPref();
      };
      $("stopBtn").onclick = stop;
      $("nextBtn").onclick = () => {
        const map = practicedMap(lessonData.id);
        const lines = lessonData.sentences;
        const i = lines.indexOf(selected) + 1;
        const next = lines.slice(i).concat(lines.slice(0, i)).find(s => !map[s.id]);
        if (!next) return toast("全部句子都練過了");
        stop();
        select(next);
        if (!$("list").hidden) $("s" + next.id).scrollIntoView({block:"start"});
      };
    }

    async function start() {
      try {
        const indexRes = await fetch("data/lessons.json", { cache: "no-cache" });
        const index = await indexRes.json();
        const meta = (index.lessons || []).find((x) => x.id === lessonId);
        const file = (meta && meta.file) || "data/" + lessonId + ".json";
        const res = await fetch(file, { cache: "no-cache" });
        if (!res.ok) throw new Error("找不到這堂課");
        lessonData = await res.json();
        document.title = lessonData.title + "｜電影英文";
        $("title").textContent = lessonData.title;
        $("sub").textContent =
          (lessonData.film || "") +
          (lessonData.year ? " (" + lessonData.year + ")" : "") +
          " · " +
          (lessonData.duration || "") +
          " · " +
          lessonData.sentences.length +
          " 句";
        select(lessonData.sentences[0]);
        setupControls();
        setupVideo();
        $("bar").hidden = false;
        $("list").innerHTML = lessonData.sentences.map(s => sentenceHTML(s)).join("");
        bind();
        applyPref();
        refreshProgress();
      } catch (err) {
        $("list").innerHTML = "";
        $("err").hidden = false;
        $("err").textContent = err.message || "載入失敗";
      }
    }

    start();
  }

  window.MovieEnglish = { home, lesson };
})();
