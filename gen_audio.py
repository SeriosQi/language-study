# -*- coding: utf-8 -*-
"""为韩语和法语精读跟读页面离线生成神经网络语音 MP3 与精确意群毫秒时间戳。

用法：
  python gen_audio.py korean          # 只生成韩语（增量，跳过未改动的句子）
  python gen_audio.py french          # 只生成法语
  python gen_audio.py all             # 两边都生成
  python gen_audio.py all --force     # 强制重新生成全部音频

依赖：pip install edge-tts
输出：<lang>/audio/<aid>-s<sno>.mp3 与 <lang>/audio/timings.json
"""
import asyncio
import hashlib
import importlib.util
import json
import os
import re
import sys
import unicodedata

import edge_tts

ROOT = os.path.dirname(os.path.abspath(__file__))

LANG_CFG = {
    "korean": {
        "voice": "ko-KR-SunHiNeural",
        "dir": os.path.join(ROOT, "korean"),
    },
    "french": {
        "voice": "fr-FR-DeniseNeural",
        "dir": os.path.join(ROOT, "french"),
    },
}

# Pure-Python exact MP3 duration calculator (parses MPEG audio frames)
_BITRATES = {
    (3, 1): [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    (3, 2): [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    (3, 3): [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    (2, 1): [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    (2, 2): [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    (2, 3): [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
}
_SAMPLERATES = {
    3: [44100, 48000, 32000],  # MPEG1
    2: [22050, 24000, 16000],  # MPEG2
    0: [11025, 12050, 8000],   # MPEG2.5
}


def mp3_duration_ms(data: bytes) -> int:
    n = len(data)
    i = 0
    # Skip ID3v2 tag if present
    if n >= 10 and data[:3] == b"ID3":
        sz = ((data[6] & 0x7F) << 21) | ((data[7] & 0x7F) << 14) | ((data[8] & 0x7F) << 7) | (data[9] & 0x7F)
        i = 10 + sz
    total_sec = 0.0
    while i + 4 <= n:
        if data[i] != 0xFF or (data[i + 1] & 0xE0) != 0xE0:
            i += 1
            continue
        ver_id = (data[i + 1] >> 3) & 0x03
        layer_id = (data[i + 1] >> 1) & 0x03
        br_idx = (data[i + 2] >> 4) & 0x0F
        sr_idx = (data[i + 2] >> 2) & 0x03
        pad = (data[i + 2] >> 1) & 0x01
        if ver_id == 1 or layer_id == 0 or br_idx in (0, 15) or sr_idx == 3:
            i += 1
            continue
        layer = 4 - layer_id  # 1, 2, or 3
        ver_key = 3 if ver_id == 3 else 2
        br = _BITRATES[(ver_key, layer)][br_idx] * 1000
        sr = _SAMPLERATES[ver_id][sr_idx]
        if layer == 1:
            samples = 384
            frame_len = (12 * br // sr + pad) * 4
        elif layer == 2:
            samples = 1152
            frame_len = 144 * br // sr + pad
        else:
            samples = 1152 if ver_id == 3 else 576
            coeff = 144 if ver_id == 3 else 72
            frame_len = coeff * br // sr + pad
        if frame_len <= 0 or i + frame_len > n + 4:
            i += 1
            continue
        total_sec += samples / sr
        i += frame_len
    return int(round(total_sec * 1000))


def norm_chars(s: str) -> str:
    """Keep only letters/digits/Hangul for robust chunk-to-WordBoundary alignment."""
    s = unicodedata.normalize("NFKC", s).lower()
    return "".join(ch for ch in s if ch.isalnum())


def align_chunks(chunks, words, dur_ms):
    """Map edge-tts WordBoundary list [(start_ms, end_ms, text), ...] onto breath-group chunks.
    Returns list of [start_ms, end_ms] for each chunk, guaranteed monotonic and inside [0, dur_ms].
    """
    k = len(chunks)
    if not words:
        # Fallback: proportional by character count
        lens = [max(1, len(norm_chars(c))) for c in chunks]
        tot = sum(lens)
        out, acc = [], 0
        for ln in lens:
            s = int(round(acc / tot * dur_ms))
            acc += ln
            e = int(round(acc / tot * dur_ms))
            out.append([s, max(s + 1, e)])
        out[-1][1] = dur_ms
        return out

    # Cumulative normalized char positions for chunks
    chunk_lens = [max(1, len(norm_chars(c))) for c in chunks]
    chunk_tot = sum(chunk_lens)
    c_bounds = []
    acc = 0
    for ln in chunk_lens:
        c_bounds.append((acc, acc + ln))
        acc += ln

    # Cumulative normalized char positions for edge-tts words
    word_lens = [max(1, len(norm_chars(w[2]))) for w in words]
    word_tot = sum(word_lens)
    w_mids = []
    acc = 0
    for ln in word_lens:
        # Scale word char offset to chunk char space in case of tiny punctuation/number normalization diff
        mid = (acc + ln * 0.5) * (chunk_tot / max(1, word_tot))
        w_mids.append(mid)
        acc += ln

    # Assign each word to the chunk containing its scaled midpoint
    chunk_words = [[] for _ in range(k)]
    for wi, mid in enumerate(w_mids):
        ci = k - 1
        for idx, (a, b) in enumerate(c_bounds):
            if mid < b or idx == k - 1:
                ci = idx
                break
        chunk_words[ci].append(words[wi])

    # Raw (start, end) per chunk from assigned words
    raw = []
    for ci in range(k):
        if chunk_words[ci]:
            s = chunk_words[ci][0][0]
            e = chunk_words[ci][-1][1]
            raw.append([s, e])
        else:
            raw.append(None)

    # Interpolate any empty chunk (rare: e.g. single punctuation or merged number)
    for ci in range(k):
        if raw[ci] is None:
            prev_e = raw[ci - 1][1] if ci > 0 and raw[ci - 1] else 0.0
            nxt_s = dur_ms
            for j in range(ci + 1, k):
                if raw[j] is not None:
                    nxt_s = raw[j][0]
                    break
            raw[ci] = [prev_e, max(prev_e + 50.0, nxt_s)]

    # Compute crisp playback [s, e] with gentle consonant lead-in and tail decay, zero bleed
    out = [[0, 0] for _ in range(k)]
    for ci in range(k):
        rs, re_ = raw[ci]
        if ci == 0:
            s = 0
        else:
            prev_e = raw[ci - 1][1]
            gap = max(0.0, rs - prev_e)
            s = int(round(max(0.0, rs - min(35.0, gap * 0.45))))
        if ci == k - 1:
            e = dur_ms
        else:
            nxt_s = raw[ci + 1][0]
            gap = max(0.0, nxt_s - re_)
            e = int(round(min(dur_ms, re_ + min(55.0, gap * 0.55))))
        out[ci] = [s, e]

    # Enforce strict monotonicity and clean bounds
    for ci in range(k):
        if ci > 0 and out[ci][0] < out[ci - 1][1]:
            mid = (out[ci - 1][1] + out[ci][0]) // 2
            out[ci - 1][1] = mid
            out[ci][0] = mid
        if out[ci][1] <= out[ci][0]:
            out[ci][1] = min(dur_ms, out[ci][0] + 50)
    out[-1][1] = dur_ms
    return out


def load_lang_sentences(lang):
    lang_dir = LANG_CFG[lang]["dir"]
    src_dir = os.path.join(lang_dir, "src")
    sys.path.insert(0, src_dir)
    try:
        for modname in ("articles", "shadow_data"):
            if modname in sys.modules:
                del sys.modules[modname]
        import articles
        import shadow_data

        arts = getattr(articles, "ARTICLES", None)
        if arts is None:
            arts = [articles.A1, articles.A2]
        chunks_map = shadow_data.CHUNKS

        # French build.py normalizes typography; match the exact rendered text
        def fix_fr(s):
            s = s.replace("'", "’")
            for p in (" ;", " :", " ?", " !"):
                s = s.replace(p, "\u202f" + p[1])
            return s.replace("« ", "«\u00a0").replace(" »", "\u00a0»")

        items = []
        for a in arts:
            aid = a["id"]
            sno = 0
            for para in a["paras"]:
                for text, _notes in para:
                    sno += 1
                    raw_chunks = chunks_map[(aid, sno)]
                    if lang == "french":
                        text = fix_fr(text)
                        raw_chunks = fix_fr(raw_chunks)
                    chunks = [c.strip() for c in raw_chunks.split(" / ")]
                    assert " ".join(chunks) == text, f"[{lang} {aid}-s{sno}] chunk mismatch"
                    items.append((f"{aid}-s{sno}", text, chunks))
        return items
    finally:
        sys.path.pop(0)


async def synth_one(sem, sid, text, chunks, voice, audio_dir):
    async with sem:
        for attempt in range(3):
            try:
                comm = edge_tts.Communicate(text, voice, boundary="WordBoundary")
                buf = bytearray()
                words = []
                async for ev in comm.stream():
                    t = ev["type"]
                    if t == "audio":
                        buf.extend(ev["data"])
                    elif t == "WordBoundary":
                        s_ms = ev["offset"] / 10000.0
                        e_ms = (ev["offset"] + ev["duration"]) / 10000.0
                        words.append((s_ms, e_ms, ev["text"]))
                if not buf:
                    raise RuntimeError("Empty audio buffer")
                mp3_path = os.path.join(audio_dir, f"{sid}.mp3")
                with open(mp3_path, "wb") as fh:
                    fh.write(buf)
                dur_ms = mp3_duration_ms(bytes(buf))
                if words and dur_ms < words[-1][1]:
                    dur_ms = int(round(words[-1][1] + 80))
                aligned = align_chunks(chunks, words, dur_ms)
                return sid, dur_ms, aligned, len(words), len(buf)
            except Exception as exc:
                if attempt == 2:
                    raise RuntimeError(f"Failed {sid}: {exc}") from exc
                await asyncio.sleep(1.0 * (attempt + 1))


async def process_lang(lang, force=False):
    cfg = LANG_CFG[lang]
    voice = cfg["voice"]
    audio_dir = os.path.join(cfg["dir"], "audio")
    os.makedirs(audio_dir, exist_ok=True)
    timings_path = os.path.join(audio_dir, "timings.json")
    existing = {}
    if os.path.exists(timings_path) and not force:
        try:
            existing = json.load(open(timings_path, encoding="utf-8")).get("items", {})
        except Exception:
            existing = {}

    items = load_lang_sentences(lang)
    todo = []
    out_items = {}
    for sid, text, chunks in items:
        h = hashlib.sha256(f"{voice}|{text}|{'/'.join(chunks)}".encode("utf-8")).hexdigest()[:12]
        mp3_path = os.path.join(audio_dir, f"{sid}.mp3")
        if not force and sid in existing and existing[sid].get("h") == h and os.path.exists(mp3_path):
            out_items[sid] = existing[sid]
        else:
            todo.append((sid, text, chunks, h))

    print(f"[{lang}] voice={voice}, total={len(items)}, cached={len(out_items)}, to_generate={len(todo)}")
    if todo:
        sem = asyncio.Semaphore(5)
        tasks = [synth_one(sem, sid, text, chunks, voice, audio_dir) for sid, text, chunks, _ in todo]
        h_map = {sid: h for sid, _, _, h in todo}
        done_n = 0
        total_bytes = 0
        for fut in asyncio.as_completed(tasks):
            sid, dur_ms, aligned, nwords, nbytes = await fut
            out_items[sid] = {"d": dur_ms, "c": aligned, "h": h_map[sid]}
            done_n += 1
            total_bytes += nbytes
            if done_n % 15 == 0 or done_n == len(todo):
                print(f"  [{lang}] {done_n}/{len(todo)} done ({total_bytes / 1024:.0f} KB new)")

    # Keep deterministic key order matching sentence order
    ordered = {sid: out_items[sid] for sid, _, _ in items}
    payload = {"voice": voice, "items": ordered}
    with open(timings_path, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))

    tot_size = sum(os.path.getsize(os.path.join(audio_dir, f"{sid}.mp3")) for sid, _, _ in items)
    tot_dur = sum(ordered[sid]["d"] for sid, _, _ in items) / 1000.0
    print(f"[{lang}] COMPLETE: {len(ordered)} mp3s, total {tot_size / (1024 * 1024):.2f} MB, {tot_dur:.1f}s audio")


async def main():
    args = sys.argv[1:]
    force = "--force" in args
    targets = [a for a in args if not a.startswith("--")]
    if not targets or "all" in targets:
        targets = ["korean", "french"]
    for t in targets:
        if t not in LANG_CFG:
            sys.exit(f"Unknown target: {t} (choose korean, french, or all)")
        await process_lang(t, force=force)


if __name__ == "__main__":
    asyncio.run(main())
