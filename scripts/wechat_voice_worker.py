#!/usr/bin/env python3
"""SelfAtlas · 微信语音转写 worker

由 scripts/serve_web.py 用 weflow-cli 的 Python 环境（~/.weflow-cli/venv）调用：
  - 从 ~/.weflow-cli/config.json 解出数据库密钥（本机 AES-GCM，解密只留在内存里）
  - 读 media_*.db 的 VoiceInfo（微信 4.x 语音本体）
  - 解码：OPUS_RAW_V1 → 纯 Python 封 Ogg Opus + ffmpeg；SILK v3 → pilk（若装了）
  - 用本机 SenseVoice（llama-funasr-sensevoice.exe）离线转写
  - 写 weflow 的转写缓存（给导出用）+ local_id→文字 映射（给填回 md 用）

用法（内部）：
  python wechat_voice_worker.py --scripts-dir <weflow scripts> --cache-dir <dir>
      --map-out <json> --progress-file <json> --talker <wxid>
退出码：0 成功 · 3 找不到本机语音识别引擎 · 4 读不了 weflow 脚本 · 其他 失败
"""

from __future__ import annotations

import argparse
import base64
import getpass
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

EMPTY_MARKER = "\x00empty"
OPUS_MAGIC = b"#!OPUS_RAW_V1"


def write_progress(path: str, obj: dict) -> None:
    if not path:
        return
    try:
        p = Path(path)
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, p)
    except Exception:
        pass


def decrypt_config() -> dict:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

    cfg = json.loads((Path.home() / ".weflow-cli" / "config.json").read_text(encoding="utf-8"))
    machine = f"{socket.gethostname()}-{getpass.getuser()}-weflow-cli".encode("utf-8")

    def dec(val):
        if not isinstance(val, str) or not val:
            return ""
        if not val.startswith("lock:"):
            return val
        raw = base64.b64decode(val[5:])
        salt, iv, tag, ct = raw[:16], raw[16:28], raw[28:44], raw[44:]
        kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=100000)
        key = kdf.derive(machine)
        return AESGCM(key).decrypt(iv, ct + tag, None).decode("utf-8")

    return {
        "db": cfg.get("ntDbPath", ""),
        "key": dec(cfg.get("ntKey")),
        "salt": cfg.get("ntSalt", ""),
        "passphrase": dec(cfg.get("favPassphrase")) or dec(cfg.get("decryptKey")),
    }


def find_sensevoice_dir() -> Path | None:
    candidates: list[Path] = []
    env = os.environ.get("SENSEVOICE_DIR", "").strip()
    if env:
        candidates.append(Path(env))
    local = os.environ.get("LOCALAPPDATA", "")
    if local:
        candidates += sorted(Path(local).glob(
            "Doubao/User Data/Profile */.doubao/agent_mode/workspace/.user_skills/*/vendor/sensevoice"))
    candidates += sorted(Path.home().glob(".claude/skills/*/vendor/sensevoice"))
    for d in candidates:
        if (d / "llama-funasr-sensevoice.exe").exists() and (d / "sensevoice-small-q8.gguf").exists():
            return d
    return None


def find_ffmpeg() -> str | None:
    for c in (shutil.which("ffmpeg"), r"C:\ffmpeg\bin\ffmpeg.exe"):
        if c and os.path.isfile(c):
            return c
    return None


# ── OPUS_RAW_V1 → Ogg Opus → ffmpeg ───────────────────────────────────────


def _parse_opus_frames(data: bytes):
    if not data.startswith(OPUS_MAGIC) or len(data) <= len(OPUS_MAGIC):
        return None
    for start in range(len(OPUS_MAGIC), min(len(data), len(OPUS_MAGIC) + 8)):
        for fmt in ("<H", "<I"):
            width = struct.calcsize(fmt)
            frames, pos, ok = [], start, True
            while pos < len(data):
                if pos + width > len(data):
                    ok = False
                    break
                fl = struct.unpack_from(fmt, data, pos)[0]
                pos += width
                if fl <= 0 or fl > 4096 or pos + fl > len(data):
                    ok = False
                    break
                frames.append(data[pos:pos + fl])
                pos += fl
            if ok and frames and pos == len(data):
                return frames
    return None


def _crc_table():
    table = []
    for i in range(256):
        r = i << 24
        for _ in range(8):
            r = ((r << 1) ^ 0x04C11DB7) & 0xFFFFFFFF if (r & 0x80000000) else ((r << 1) & 0xFFFFFFFF)
        table.append(r)
    return table


_CRC = _crc_table()


def _ogg_page(payload: bytes, granule: int, serial: int, seq: int, htype: int) -> bytes:
    segs, n = [], len(payload)
    while n >= 255:
        segs.append(255)
        n -= 255
    segs.append(n)
    header = (b"OggS" + bytes([0, htype]) + struct.pack("<q", granule)
              + struct.pack("<I", serial) + struct.pack("<I", seq)
              + b"\x00\x00\x00\x00" + bytes([len(segs)]) + bytes(segs))
    page = bytearray(header + payload)
    crc = 0
    for b in page:
        crc = ((crc << 8) ^ _CRC[((crc >> 24) & 0xFF) ^ b]) & 0xFFFFFFFF
    page[22:26] = struct.pack("<I", crc)
    return bytes(page)


def _samples_48k(pkt: bytes) -> int:
    toc = pkt[0]
    config, code = toc >> 3, toc & 3
    if config < 12:
        dur = (10, 20, 40, 60)[config % 4]
    elif config < 16:
        dur = (10, 20)[config % 2]
    else:
        dur = (2.5, 5, 10, 20)[config % 4]
    return int(48000 * dur / 1000) * (1 if code == 0 else 2)


def decode_opus_raw_v1(data: bytes, wav_path: str, rate: int = 16000) -> bool:
    frames = _parse_opus_frames(data)
    ffmpeg = find_ffmpeg()
    if not frames or not ffmpeg:
        return False
    serial = 0x57584348
    head = b"OpusHead" + bytes([1, 1]) + struct.pack("<HIhB", 0, 48000, 0, 0)
    vendor = b"wechat-opus-raw-v1"
    tags = b"OpusTags" + struct.pack("<I", len(vendor)) + vendor + struct.pack("<I", 0)
    out = bytearray()
    out += _ogg_page(head, 0, serial, 0, 0x02)
    out += _ogg_page(tags, 0, serial, 1, 0x00)
    granule, seq = 0, 2
    for i, pkt in enumerate(frames):
        granule += _samples_48k(pkt)
        out += _ogg_page(pkt, granule, serial, seq, 0x04 if i == len(frames) - 1 else 0x00)
        seq += 1
    ogg = wav_path + ".ogg"
    try:
        Path(ogg).write_bytes(out)
        cp = subprocess.run(
            [ffmpeg, "-y", "-loglevel", "error", "-i", ogg, "-ac", "1", "-ar", str(rate), "-f", "wav", wav_path],
            capture_output=True, timeout=120,
        )
        return cp.returncode == 0 and os.path.isfile(wav_path) and os.path.getsize(wav_path) > 44
    except Exception:
        return False
    finally:
        try:
            os.remove(ogg)
        except OSError:
            pass


def decode_voice(blob: bytes, wav_path: str) -> bool:
    if blob.startswith(OPUS_MAGIC):
        return decode_opus_raw_v1(blob, wav_path)
    # SILK v3：优先 pilk（venv 里装了的话，含 shim），否则放弃
    try:
        import pilk  # type: ignore
        silk = wav_path + ".silk"
        Path(silk).write_bytes(blob)
        try:
            pilk.silk_to_wav(silk, wav_path, rate=16000)
        finally:
            try:
                os.remove(silk)
            except OSError:
                pass
        return os.path.isfile(wav_path) and os.path.getsize(wav_path) > 44
    except Exception:
        return False


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--scripts-dir", required=True)
    ap.add_argument("--cache-dir", required=True)
    ap.add_argument("--map-out", required=True)
    ap.add_argument("--progress-file", default="")
    ap.add_argument("--talker", required=True)
    args = ap.parse_args()

    sys.path.insert(0, args.scripts_dir)
    try:
        import wechat_voice  # type: ignore
    except Exception as e:  # noqa: BLE001
        print(f"IMPORT_FAILED {e}", file=sys.stderr)
        return 4

    sv = find_sensevoice_dir()
    if not sv:
        write_progress(args.progress_file, {"stage": "no_engine", "done": 0, "total": 0})
        print("NO_ENGINE", file=sys.stderr)
        return 3
    sv_exe = str(sv / "llama-funasr-sensevoice.exe")
    sv_model = str(sv / "sensevoice-small-q8.gguf")
    sv_vad = str(sv / "fsmn-vad.gguf")

    try:
        cfg = decrypt_config()
        voices = wechat_voice.load_voice_map(cfg["db"], cfg["key"], cfg["salt"], cfg["passphrase"], args.talker)
    except Exception as e:  # noqa: BLE001
        print(f"LOAD_VOICES_FAILED {e}", file=sys.stderr)
        return 5

    total = len(voices)
    cache_dir = Path(args.cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    map_out: dict[str, str] = {}
    write_progress(args.progress_file, {"done": 0, "total": total})
    scratch = Path(tempfile.mkdtemp(prefix="sa-voice-"))
    try:
        for idx, (lid, blob) in enumerate(sorted(voices.items()), 1):
            text = ""
            if blob:
                wav = str(scratch / f"{idx}.wav")
                try:
                    if decode_voice(blob, wav):
                        r = subprocess.run(
                            [sv_exe, "-m", sv_model, "--vad", sv_vad, "--backend", "cpu", "-a", wav],
                            capture_output=True, timeout=180,
                        )
                        if r.returncode == 0:
                            text = r.stdout.decode("utf-8", errors="replace").strip()
                except Exception:
                    text = ""
                finally:
                    try:
                        os.remove(wav)
                    except OSError:
                        pass
            try:
                vkey = wechat_voice.voice_key(blob)
                (cache_dir / vkey).write_text(text if text else EMPTY_MARKER, encoding="utf-8")
            except Exception:
                pass
            map_out[str(lid)] = text
            write_progress(args.progress_file, {"done": idx, "total": total})
    finally:
        shutil.rmtree(scratch, ignore_errors=True)

    Path(args.map_out).write_text(json.dumps(map_out, ensure_ascii=False), encoding="utf-8")
    write_progress(args.progress_file, {"done": total, "total": total, "stage": "done"})
    print(json.dumps({"ok": True, "voices": total, "transcribed": sum(1 for v in map_out.values() if v)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
