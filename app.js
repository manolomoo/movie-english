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
    return Object.assign({ rate: 1 }, load(PREF, {}));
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
      out += esc(en.slice(cur, a)) + `<span class="kw" role="button" tabindex="0" data-word="${esc(word)}">${esc(en.slice(a, b))}</span>`;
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
    let playToken = 0;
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


    const panel = $("panel");
    const screen = $("screen");
    // 字幕中的變化形與詞條原形
    const aliases = new Map([
      ["wind the clocks back", "wind the clock back"],
      ["squealers", "squealer"],
      ["putting the word out", "put the word out"],
      ["teach him some manners", "teach someone some manners"],
      ["taking things", "take ... seriously"]
    ]);

    function lookup(word) {
      const key = aliases.get(word) || word;
      const entries = [...selected.vocab, ...(selected.card?.items || [])];
      const name = entry => (entry.w || entry.phrase).toLowerCase();
      let index = entries.findIndex(entry => name(entry) === key);
      if (index < 0) index = entries.findIndex(entry => name(entry).includes(key));
      const entry = entries[index];
      if (!entry) return;
      if (entry.audio) playSrc(entry.audio);
      else pauseVideo();
      if (screen.classList.contains("theater")) {
        $("word").textContent = entry.w || entry.phrase;
        $("meaning").textContent = [entry.type, entry.zh].filter(Boolean).join(" ");
        $("lookup").hidden = false;
        $("replay").disabled = !entry.audio;
        $("replay").onclick = () => playSrc(entry.audio);
        return;
      }
      const row = panel.querySelectorAll(".vw")[index];
      panel.scrollTo({top:row.offsetTop - (panel.clientHeight - row.offsetHeight)/2, behavior:"smooth"});
      row.animate([{background:"#efbf7844", borderColor:"#efbf78"}, {background:"transparent", borderColor:"transparent"}],
        {duration:850, iterations:2});
    }

    function select(s) {
      if (!s || (selected === s && !inGap)) return;
      inGap = false;
      if (selected !== s) {
        selected = s;
        $("lookup").hidden = true;
        $("number").textContent = `第 ${s.id} / ${lessonData.sentences.length} 句 · ${fmtTime(s.start)}`;
        $("prev").disabled = s === lessonData.sentences[0];
        $("next").disabled = s === lessonData.sentences.at(-1);
        $("detail").innerHTML = sentenceHTML(s);
        panel.scrollTop = 0;
        refreshProgress();
      }
      captions();
    }

    function captions() {
      document.querySelector(".captions").hidden = inGap;
      $("captionEn").innerHTML = language.includes("英") ? english(selected) : "";
      $("captionZh").textContent = language.includes("中") ? selected.zh : "";
    }


    function setupControls() {
      const info = $("info");
      $("infoBtn").onclick = () => info.showModal();
      info.querySelector("button").onclick = () => info.close();
      info.onclick = e => { if (e.target === info) info.close(); };
      $("dismiss").onclick = () => $("lookup").hidden = true;
      $("captionEn").onclick = e => {
        const word = e.target.closest(".kw")?.dataset.word;
        if (word) lookup(word.toLowerCase());
      };
      $("detail").onclick = e => {
        const row = e.target.closest("[data-src]");
        if (row) playSrc(row.dataset.src, row);
      };
      document.addEventListener("keydown", e => {
        if (e.target.matches('[role="button"]') && ["Enter", " "].includes(e.key)) {
          e.preventDefault();
          e.target.click();
        }
      });
      $("original").onclick = () => playSrc(selected.movie, $("original"));
      $("standard").onclick = () => playSrc(selected.tts, $("standard"));
      $("loop").onclick = () => audio.loop ? stopAudio() : playSrc(selected.movie, $("loop"));
      $("stopBtn").onclick = stopAudio;
      $("prev").onclick = () => seek(lessonData.sentences[lessonData.sentences.indexOf(selected)-1]);
      $("next").onclick = () => seek(lessonData.sentences[lessonData.sentences.indexOf(selected)+1]);
      $("mark").onclick = () => {
        setPracticed(lessonData.id, selected.id, !practicedMap(lessonData.id)[selected.id]);
        refreshProgress();
      };
      $("rate").onclick = () => {
        pref.rate = pref.rate === 1 ? 0.75 : 1;
        savePrefs(pref);
        applyPref();
      };
      $("nextBtn").onclick = () => {
        const map = practicedMap(lessonData.id);
        const lines = lessonData.sentences;
        const i = lines.indexOf(selected) + 1;
        const next = lines.slice(i).concat(lines.slice(0, i)).find(s => !map[s.id]);
        if (!next) return toast("全部句子都練過了");
        seek(next);
      };
      applyPref();
    }

    function applyPref() {
      $("rate").textContent = pref.rate + "×";
      audio.playbackRate = Number(pref.rate);
      videoCall("setPlaybackRate", Number(pref.rate));
    }

    const fullscreen = () => document.fullscreenElement || document.webkitFullscreenElement;
    function exitTheater() {
      if (!screen.classList.contains("theater")) return;
      screen.classList.remove("theater");
      $("lookup").hidden = true;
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
        screen.classList.add("theater");
        $("exitTheater").focus({preventScroll:true});
        try {
          await (screen.requestFullscreen || screen.webkitRequestFullscreen)?.call(screen);
        } catch (_) { /* Fixed positioning keeps theater available on mobile. */ }
      };
      $("exitTheater").onclick = exitTheater;
      document.addEventListener("keydown", e => {
        if (e.key === "Escape") exitTheater();
      });
      for (const event of ["fullscreenchange", "webkitfullscreenchange"]) {
        document.addEventListener(event, () => {
          if (fullscreen() !== screen) exitTheater();
        });
      }
    }

    function refreshProgress() {
      if (!lessonData) return;
      const total = lessonData.sentences.length;
      const done = practicedCount(lessonData.id, total);
      $("progText").textContent = done + "/" + total;
      $("progBar").style.width = total ? (done / total) * 100 + "%" : "0%";
      const map = practicedMap(lessonData.id);
      $("mark").setAttribute("aria-pressed", !!map[selected.id]);
    }

    let player, pending, timer, current, videoId;
    let ready = false, failed = false;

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

    const startTime = s => s.clipStart ?? s.start;
    function seek(s) {
      if (!s) return;
      stopAudio();
      select(s);
      if (failed) return;
      if (!ready) {
        pending = s;
        toast("影片載入中…");
        return;
      }
      current = s;
      videoCall("seekTo", startTime(s), true);
      videoCall("playVideo");
    }

    function stopAtLast(last) {
      pauseVideo();
      select(last);
      videoCall("seekTo", startTime(last), true);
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
          return;
        }
      }
      const last = lessonData.sentences.at(-1);
      if (last && t >= last.end) {
        if (t >= last.end + .4) return stopAtLast(last);
        select(last);
        current = last;
        return;
      }
      const s = lessonData.sentences.find(x => t >= x.start && t < x.end)
        || lessonData.sentences.find(x => t >= startTime(x) && t < x.end);
      if (s) select(s);
      if (!s && !inGap) {
        inGap = true;
        captions();
      }

      current = s;
    }

    function stateChanged({data}) {
      if (failed || !ready) return;
      clearInterval(timer);
      if (data === 1) {
        if (audio.hasAttribute("src")) stopAudio();
        videoCall("setPlaybackRate", Number(pref.rate));
        timer = setInterval(sync, 120);
        sync();
      } else if (data === 0) {
        const last = lessonData.sentences.at(-1);
        if (last) stopAtLast(last);
        else current = null;
      } else if (data === 2) {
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
      setupView();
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
            playerVars:{
              rel:0, modestbranding:1, cc_load_policy:0, iv_load_policy:3,
              playsinline:1, origin:location.origin
            },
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


    function stopAudio() {
      playToken++;
      audio.onended = null;
      audio.pause();
      audio.loop = false;
      audio.removeAttribute("src");
      $("stopBtn").disabled = true;
      panel.querySelector(".on")?.classList.remove("on");
    }

    async function playSrc(src, button) {
      pauseVideo();
      stopAudio();
      if (!src) return;
      const token = playToken;
      audio.src = src;
      audio.loop = button === $("loop");
      audio.playbackRate = Number(pref.rate);
      button?.classList.add("on");
      $("stopBtn").disabled = false;
      audio.onended = stopAudio;
      try {
        await audio.play();
      } catch {
        if (token !== playToken) return;
        stopAudio();
        toast("無法播放，請再點一次");
      }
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

    function sentenceHTML(s) {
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
      if (s.card) {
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
          "</div>";
      }
      return '<h3>文法／句型</h3>' + grammar(s.grammar) +
        (vocab ? '<h3>單字</h3>' + vocab : "") + card;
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
        panel.hidden = false;
      } catch (err) {
        $("err").hidden = false;
        $("err").textContent = err.message || "載入失敗";
      }
    }

    start();
  }

  window.MovieEnglish = { home, lesson };
})();
