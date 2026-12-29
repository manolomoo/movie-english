# 電影英文

逐句練習電影對白的靜態網站。介面是繁體中文。

## 怎麼加新課

1. 準備該片段的中英字幕（時間軸要和原音一致）。
2. 新增 `data/<lesson-id>.json`，欄位比照 `data/joker-pencil.json`。
3. 把逐句原音和標準發音 mp3 放到 `__cursor/assets/<lesson-id>/`。
4. 在 `data/lessons.json` 加一筆課程。

首頁會讀 `data/lessons.json`，練習進度存在瀏覽器的 localStorage。

## 本機預覽

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

原音與 TTS 檔在 `__cursor/assets/`，這個資料夾不進 git，發布時由應用程式的 assets 上傳。

重新產生第一課的音檔與 JSON：

```bash
python3 scripts/build_lesson.py
```

標準發音使用 edge-tts 的 `en-US-AndrewNeural`。
