#!/usr/bin/env python3
"""Build lesson JSON, cut per-sentence movie audio, and generate edge-tts clips."""

from __future__ import annotations

import asyncio
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
UPLOADS = Path("/home/ubuntu/.cursor/projects/agent/uploads")
SRT = UPLOADS / "bilingual_af75.srt"
CARDS = UPLOADS / "cards_533d.json"
NOTES = Path(__file__).resolve().parent / "sentence_notes.json"
AUDIO_SRC = Path("/tmp/joker/audio.mp3")
ASSET_ROOT = ROOT / "__cursor" / "assets" / "joker-pencil"
DATA = ROOT / "data"

# Teaching cards keyed to the first SRT cue they cover, plus continuation cues.
CARD_CUES = {
    1: [2],
    2: [7, 8],
    3: [11, 12],
    4: [20],
    5: [23],
    6: [26, 27, 28],
    7: [32],
    8: [38, 39, 40],
    9: [42],
    10: [45, 46],
    11: [47, 48],
}


def ts_to_sec(stamp: str) -> float:
    h, m, rest = stamp.split(":")
    sec, ms = rest.split(",")
    return int(h) * 3600 + int(m) * 60 + int(sec) + int(ms) / 1000


def parse_srt(path: Path) -> list[dict]:
    blocks = path.read_text(encoding="utf-8").strip().split("\n\n")
    cues = []
    for block in blocks:
        lines = [ln.rstrip() for ln in block.splitlines() if ln.strip()]
        idx = int(lines[0])
        start_s, end_s = lines[1].split(" --> ")
        body = lines[2:]
        # First contiguous English lines, then Chinese. Source file keeps EN then ZH.
        en_lines, zh_lines = [], []
        seen_zh = False
        for line in body:
            if not seen_zh and re.search(r"[\u4e00-\u9fff]", line):
                seen_zh = True
            (zh_lines if seen_zh else en_lines).append(line.strip())
        cues.append(
            {
                "id": idx,
                "start": ts_to_sec(start_s),
                "end": ts_to_sec(end_s),
                "en": " ".join(en_lines),
                "zh": "".join(zh_lines),
            }
        )
    return cues


def audio_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        text=True,
    )
    return float(out.strip())


def cut_clip(src: Path, dest: Path, start: float, end: float) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    subprocess.check_call(
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            f"{start:.3f}",
            "-to",
            f"{end:.3f}",
            "-i",
            str(src),
            "-ac",
            "1",
            "-ar",
            "44100",
            "-b:a",
            "64k",
            str(dest),
        ]
    )


def pad_window(cues: list[dict], i: int, duration: float) -> tuple[float, float]:
    cue = cues[i]
    prev_end = cues[i - 1]["end"] if i else 0.0
    next_start = cues[i + 1]["start"] if i + 1 < len(cues) else duration
    gap_before = max(0.0, cue["start"] - prev_end)
    gap_after = max(0.0, next_start - cue["end"])
    # Pad only into silence so a clip stays on that sentence.
    start = max(0.0, cue["start"] - min(0.12, gap_before))
    end = min(duration, cue["end"] + min(0.16, gap_after))
    if end <= start:
        end = min(duration, start + 0.2)
    return start, end


def highlights_from_card(card: dict) -> list[str]:
    found = []
    for line in card.get("en") or []:
        for text, flag in line:
            if flag and text.strip():
                found.append(text.strip(" ,."))
    # Keep unique, longest first so shorter overlaps don't win later.
    uniq = []
    for item in found:
        if item and item not in uniq:
            uniq.append(item)
    return uniq


def card_payload(card: dict, cue_ids: list[int]) -> dict:
    items = []
    for phrase, typ, zh in card["items"]:
        items.append({"phrase": phrase, "type": typ, "zh": zh})
    return {
        "id": card["id"],
        "cues": cue_ids,
        "highlights": highlights_from_card(card),
        "items": items,
        "example": {"en": card["ex"][0], "zh": card["ex"][1]},
        "exampleTts": f"__cursor/assets/joker-pencil/tts/ex-{card['id']:02d}.mp3",
    }


async def tts_one(text: str, dest: Path) -> None:
    import edge_tts

    dest.parent.mkdir(parents=True, exist_ok=True)
    communicate = edge_tts.Communicate(text, "en-US-AndrewNeural")
    await communicate.save(str(dest))


async def tts_all(jobs: list[tuple[str, Path]]) -> None:
    sem = asyncio.Semaphore(2)

    async def run(text: str, dest: Path) -> None:
        async with sem:
            if dest.exists() and dest.stat().st_size >= 500:
                return
            if dest.exists():
                dest.unlink()
            last = None
            for attempt in range(6):
                try:
                    await tts_one(text, dest)
                    if not dest.exists() or dest.stat().st_size < 500:
                        raise RuntimeError(f"tiny tts file: {dest}")
                    return
                except Exception as exc:
                    last = exc
                    if dest.exists():
                        dest.unlink()
                    await asyncio.sleep(2.0 * (attempt + 1))
            raise RuntimeError(f"tts failed for {dest.name}: {last}")

    await asyncio.gather(*(run(text, dest) for text, dest in jobs))


def main() -> None:
    notes = json.loads(NOTES.read_text(encoding="utf-8"))
    cards = json.loads(CARDS.read_text(encoding="utf-8"))
    cues = parse_srt(SRT)
    if len(cues) != 49:
        raise SystemExit(f"expected 49 cues, got {len(cues)}")
    if not AUDIO_SRC.exists():
        raise SystemExit(f"missing audio: {AUDIO_SRC}")

    duration = audio_duration(AUDIO_SRC)
    movie_dir = ASSET_ROOT / "movie"
    tts_dir = ASSET_ROOT / "tts"
    movie_dir.mkdir(parents=True, exist_ok=True)
    tts_dir.mkdir(parents=True, exist_ok=True)

    cue_to_card = {}
    cards_by_id = {c["id"]: c for c in cards}
    for card_id, cue_ids in CARD_CUES.items():
        for cue_id in cue_ids:
            cue_to_card[cue_id] = card_id

    sentences = []
    tts_jobs = []
    for i, cue in enumerate(cues):
        note = notes[str(cue["id"])]
        start, end = pad_window(cues, i, duration)
        movie_name = f"{cue['id']:02d}.mp3"
        tts_name = f"{cue['id']:02d}.mp3"
        cut_clip(AUDIO_SRC, movie_dir / movie_name, start, end)
        tts_jobs.append((cue["en"], tts_dir / tts_name))

        card_id = cue_to_card.get(cue["id"])
        card = None
        highlights = []
        if card_id:
            card = card_payload(cards_by_id[card_id], CARD_CUES[card_id])
            highlights = card["highlights"]

        sentences.append(
            {
                "id": cue["id"],
                "start": round(cue["start"], 3),
                "end": round(cue["end"], 3),
                "clipStart": round(start, 3),
                "clipEnd": round(end, 3),
                "en": cue["en"],
                "zh": cue["zh"],
                "movie": f"__cursor/assets/joker-pencil/movie/{movie_name}",
                "tts": f"__cursor/assets/joker-pencil/tts/{tts_name}",
                "grammar": note["grammar"],
                "vocab": note["vocab"],
                "highlights": highlights,
                "cardId": card_id,
                "card": card,
            }
        )

    for card in cards:
        tts_jobs.append((card["ex"][0], tts_dir / f"ex-{card['id']:02d}.mp3"))

    asyncio.run(tts_all(tts_jobs))

    lesson = {
        "id": "joker-pencil",
        "title": "小丑的鉛筆魔術",
        "titleEn": "Joker's Pencil Trick",
        "film": "黑暗騎士 The Dark Knight",
        "year": 2008,
        "duration": "3:19",
        "youtube": "https://www.youtube.com/watch?v=votcOf5cYCM",
        "youtubeShort": "https://youtu.be/votcOf5cYCM",
        "sourceTitle": "Joker's Pencil Trick Scene - The Dark Knight (2008) Movie CLIP HD",
        "channel": "TopMovieClips",
        "sentenceCount": len(sentences),
        "sentences": sentences,
    }
    DATA.mkdir(parents=True, exist_ok=True)
    (DATA / "joker-pencil.json").write_text(
        json.dumps(lesson, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    index = {
        "site": "電影英文",
        "lessons": [
            {
                "id": "joker-pencil",
                "file": "data/joker-pencil.json",
                "title": "小丑的鉛筆魔術",
                "titleEn": "Joker's Pencil Trick",
                "film": "黑暗騎士 The Dark Knight",
                "year": 2008,
                "duration": "3:19",
                "sentences": len(sentences),
                "blurb": "黑幫會議上，小丑用鉛筆魔術開場，再跟老大們談條件。逐句聽原音、對中文、看文法。",
            }
        ],
    }
    (DATA / "lessons.json").write_text(
        json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"built {len(sentences)} sentences, duration={duration:.2f}s")


if __name__ == "__main__":
    main()
