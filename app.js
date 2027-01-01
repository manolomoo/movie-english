/* 電影英文：首頁課程列表＋逐句練習。課程資料在 data/lessons.json 與各課 JSON。 */
(function () {
  const PREF = "movie-english:prefs";

  function fetchData(path) {
    const url = new URL(path, document.baseURI);
    url.searchParams.set("v", "10");
    return fetch(url.href, { cache: "no-cache" });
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
      const res = await fetchData("data/lessons.json");
      if (!res.ok) throw new Error("課程列表讀取失敗");
      const data = await res.json();
      if (!data.lessons || !data.lessons.length) {
        box.innerHTML = '<p class="empty">目前還沒有課程。</p>';
        return;
      }
      const lessons = data.lessons.slice().reverse();
      const filters = document.getElementById("filters");
      const language = item => item.lang === "es" ? "es" : "en";
      filters.querySelector('[value="es"]').hidden = !lessons.some(item => language(item) === "es");
      filters.hidden = false;
      let selected = "all";

      // Share each metadata request across both sections and filter changes.
      async function thumbnail(item) {
        try {
          const response = await fetchData(item.file);
          if (!response.ok) return;
          const { youtubeId } = await response.json();
          if (youtubeId) return "https://i.ytimg.com/vi/" + encodeURIComponent(youtubeId) + "/mqdefault.jpg";
        } catch (e) {}
      }
      const thumbnails = new Map(lessons.map(item => [item.id, thumbnail(item)]));

      function card(item) {
        const spanish = language(item) === "es";
        const title = spanish ? item.title.replace(/^【西語】/, "") : item.title;
        return `<a class="course" href="lesson.html?id=${encodeURIComponent(item.id)}">
          <span class="preview">
            <img alt="" loading="lazy" data-id="${esc(item.id)}">
            ${item.duration ? `<span class="duration">${esc(item.duration)}</span>` : ""}
          </span>
          <strong>${esc(title)}</strong>
          <span class="source">${esc(item.film || "")}</span>
          <span class="stats"><span>${spanish ? "西語" : "英文"}</span>${esc(item.sentences)} 句</span>
        </a>`;
      }

      function section(label, items) {
        return `<section><h2>${label}<small>${items.length} 課</small></h2>
          <div class="courses">${items.map(card).join("")}</div></section>`;
      }

      function render() {
        const views = load("me_views", {});
        const items = lessons.filter(item => selected === "all" || language(item) === selected);
        const frequent = items.filter(({ id }) => {
          const v = views[id];
          return Number.isSafeInteger(v?.n) && v.n > 0 && Number.isSafeInteger(v.last) && v.last > 0;
        }).sort((a, b) => views[b.id].n - views[a.id].n || views[b.id].last - views[a.id].last)
          .slice(0, 6);
        box.innerHTML = (frequent.length ? section("常看", frequent) : "") + section("全部課程", items);
        box.querySelectorAll("img").forEach(async img => {
          const url = await thumbnails.get(img.dataset.id);
          if (!url || !img.isConnected) return;
          img.onload = () => img.classList.add("ready");
          img.onerror = () => img.remove();
          img.src = url;
        });
      }

      filters.querySelectorAll("button").forEach(button => {
        button.onclick = () => {
          selected = button.value;
          for (const chip of filters.children) chip.setAttribute("aria-pressed", chip === button);
          render();
        };
      });
      window.addEventListener("pageshow", event => {
        if (event.persisted) render();
      });
      render();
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
    let entries = [];
    const simple = s => s.skip || (!s.grammar?.trim() && !s.vocab?.length && !s.card);
    const english = s => simple(s) ? esc(s.en) : highlight(s.en, [...(s.highlights || []), ...entries.map(v => v.name)]);

    function vocabulary(s) {
      const words = new Map();
      for (const item of [...(s.card?.items || []), ...(s.vocab || [])]) {
        const name = (item.phrase || item.w).trim();
        const key = name.toLowerCase().replace(/[.…?!]/g, "").replace(/\s+/g, " ").trim();
        const existing = words.get(key);
        if (existing) {
          existing.audio ||= item.audio;
          existing.ipa ||= item.ipa;
        } else {
          words.set(key, {...item, name});
        }
      }
      return [...words.values()];
    }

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
      const name = entry => entry.name.toLowerCase();
      let index = entries.findIndex(entry => name(entry) === key);
      if (index < 0) index = entries.findIndex(entry => name(entry).includes(key));
      const entry = entries[index];
      if (!entry) return;
      const row = panel.querySelectorAll(".vw")[index];
      if (entry.audio) playSrc(entry.audio, row);
      else pauseVideo();
      if (screen.classList.contains("theater")) {
        $("word").textContent = entry.name;
        $("meaning").textContent = [entry.type, entry.zh].filter(Boolean).join(" ");
        $("lookup").hidden = false;
        $("replay").disabled = !entry.audio;
        $("replay").onclick = () => playSrc(entry.audio);
        return;
      }
      panel.scrollTo({top:row.offsetTop - (panel.clientHeight - row.offsetHeight)/2, behavior:"smooth"});
      row.animate([{background:"#efbf7844", borderColor:"#efbf78"}, {background:"transparent", borderColor:"transparent"}],
        {duration:850, iterations:2});
    }

    function select(s) {
      if (!s || (selected === s && !inGap)) return;
      inGap = false;
      if (selected !== s) {
        if (audio.hasAttribute("src")) stopAudio();
        selected = s;
        const quiet = simple(s);
        panel.classList.toggle("quiet", quiet);
        const explain = $("explain");
        explain.hidden = quiet || !s.explainAudio;
        explain.textContent = explain.hidden ? "" : `🎧 ${fmtTime(s.explainDuration)}`;
        entries = vocabulary(s);
        $("lookup").hidden = true;
        $("number").textContent = `${s.id} / ${lessonData.sentences.length} · ${fmtTime(s.start)}`;
        $("prev").disabled = s === lessonData.sentences[0];
        $("next").disabled = s === lessonData.sentences.at(-1);
        $("detail").innerHTML = quiet ? "" : sentenceHTML(s);
        panel.scrollTop = 0;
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
      for (const [id, field] of [["standard", "tts"], ["explain", "explainAudio"]]) {
        const button = $(id);
        button.onclick = () => button.classList.contains("on") ? stopAudio() : playSrc(selected[field], button);
      }
      $("prev").onclick = () => seek(lessonData.sentences[lessonData.sentences.indexOf(selected)-1]);
      $("next").onclick = () => seek(lessonData.sentences[lessonData.sentences.indexOf(selected)+1]);
      $("rate").onclick = () => {
        pref.rate = pref.rate === 1 ? 0.75 : 1;
        savePrefs(pref);
        applyPref();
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
        : "無法載入影片，仍可練習標準發音。";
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

    function disableNativeCaptions() {
      for (const module of ["captions", "cc"]) {
        try { player.unloadModule?.(module); } catch (_) { /* Optional YouTube module */ }
      }
    }

    function stateChanged({data}) {
      if (failed || !ready) return;
      disableNativeCaptions();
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
                disableNativeCaptions();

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
      audio.removeAttribute("src");
      panel.querySelector(".on")?.classList.remove("on");
    }

    async function playSrc(src, button) {
      pauseVideo();
      stopAudio();
      if (!src) return;
      const token = playToken;
      audio.src = src;
      audio.playbackRate = Number(pref.rate);
      button?.classList.add("on");
      audio.onended = stopAudio;
      try {
        await audio.play();
      } catch {
        if (token !== playToken) return;
        stopAudio();
        toast("無法播放，請再點一次");
      }
    }

    function playable(src) {
      return src ? ' role="button" tabindex="0" data-src="' + esc(src) + '"' : "";
    }

    function grammarHTML({ grammar, grammarViz: viz }) {
      const fallback = () => `<p>${esc(grammar)}</p>`;
      const hasText = value => typeof value === "string" && value.trim().length > 0;
      if (!hasText(grammar)) return "";
      if (!hasText(viz?.point)) return fallback();

      const { type, chunks, reverse = false } = viz;
      let diagram;
      if (type === "time") {
        const { phrase, when, meaning, start, end } = viz;
        if (![phrase, when, meaning].every(hasText) ||
            ![start, end].every(Number.isFinite) || start < 0 || end > 340 || start > end) return fallback();

        diagram = `<div class="gv-time">
          <b lang="en">${esc(phrase)}</b>
          <div>${esc(when)} · ${esc(meaning)}</div>
          <div class="gv-axis">
            <svg viewBox="0 0 340 24" aria-hidden="true">
              <path d="M0 12H339l-7 -6m7 6-7 6M32 6v12M170 6v12M302 6v12" stroke="currentColor" stroke-width="2" fill="none"/>
              <line x1="${esc(start)}" x2="${esc(end)}" y1="12" y2="12" stroke="var(--gold)" stroke-width="10" stroke-linecap="round"/>
            </svg>
            <span>過去</span><span>現在</span><span>未來</span>
          </div>
        </div>`;
      } else {
        if (!["flow", "split", "modifier"].includes(type) || typeof reverse !== "boolean" ||
            !Array.isArray(chunks) || (type === "flow" ? chunks.length < 2 : chunks.length !== 2) ||
            !chunks.every(c => hasText(c?.zh) && hasText(c.en))) return fallback();

        const blocks = chunks.map((c, i) => {
          const noun = type === "modifier" && i === (reverse ? 0 : 1);
          return `<div class="gv-block${noun ? " gv-noun" : ""}">
            ${esc(c.zh)}<b lang="en">${esc(c.en)}</b>
          </div>`;
        });
        diagram = `<div class="gv-${esc(type)}${reverse ? " gv-reverse" : ""}">${blocks.join("")}</div>`;
      }

      const notes = grammar.split(/\r?\n/).filter(hasText).map(line => `<div>${esc(line)}</div>`).join("");
      return `<div class="gv">
        <div class="gv-point"><span>一句重點</span>${esc(viz.point)}</div>
        ${diagram}
        <div class="gv-notes">${notes}</div>
      </div>`;
    }

    function sentenceHTML(s) {
      const rows = entries.map(v => `
        <div class="vw"${playable(v.audio)}>
          <b>${esc(v.name)}</b>
          ${v.ipa ? `<span class="ipa">${esc(v.ipa)}</span>` : ""}
          <span class="definition">${esc(v.zh || "")}</span>
        </div>`).join("");
      const example = s.card?.example;
      const box = example ? `
        <div class="ex"${playable(s.card.exampleTts)}>
          <span>例句</span> <b>${esc(example.en)}</b>
          <div>${esc(example.zh)}</div>
        </div>` : "";
      return [rows + box, grammarHTML(s)].filter(Boolean).join("<hr>");
    }

    async function start() {
      try {
        const indexRes = await fetchData("data/lessons.json");
        const index = await indexRes.json();
        const meta = (index.lessons || []).find((x) => x.id === lessonId);
        const file = (meta && meta.file) || "data/" + lessonId + ".json";
        const res = await fetchData(file);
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
