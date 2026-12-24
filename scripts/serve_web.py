#!/usr/bin/env python3
"""SelfAtlas · 本地网页版

用法：
    python scripts/serve_web.py              # 启动本地服务（默认 http://127.0.0.1:8765）
    python scripts/serve_web.py --open       # 启动并自动打开浏览器
    python scripts/serve_web.py --port 9000  # 换端口
    python scripts/serve_web.py --root <目录> # 指定档案根目录（默认是 skill 根目录）

说明：
    - 只监听 127.0.0.1，数据不出本机
    - 查看：modules/*.md、diary/*.md、SKILL.md 等所有 Markdown 档案
    - 记录：把原话写进 diary/YYYY-MM-DD.md（遵循 diary/README.md 的格式），不改动其他模块
    - 只用 Python 标准库，不需要安装任何依赖
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
import uuid
import webbrowser
import zipfile
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".json": "application/json; charset=utf-8",
}

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
DIARY_FILE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}\.md$")

MAX_IMPORT_BYTES = 20 * 1024 * 1024
MAX_TEXT_CHARS = 60000
IMPORT_EXTS = {".pdf", ".md", ".markdown", ".txt", ".docx"}
RAW_MIME = {
    ".pdf": "application/pdf",
    ".md": "text/plain; charset=utf-8",
    ".markdown": "text/plain; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
}


# ── 文件工具 ────────────────────────────────────────────────────────────────


def write_text_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


def doc_title(text: str) -> str:
    m = re.search(r"^#\s+(.+)$", text, re.M)
    if m:
        return m.group(1).strip()
    return ""


def count_words(text: str) -> int:
    return len(re.findall(r"[\w一-鿿]", text))


def iso_mtime(p: Path) -> str:
    return dt.datetime.fromtimestamp(p.stat().st_mtime).isoformat(timespec="seconds")


def resolve_doc(root: Path, rel: str) -> Path | None:
    """把请求里的相对路径解析成档案内的 Markdown 文件（防止目录穿越）。"""
    rel = (rel or "").replace("\\", "/").lstrip("/")
    if not rel or ".." in rel.split("/") or not rel.lower().endswith(".md"):
        return None
    allowed = (
        rel in ("SKILL.md", "README.md", "correction-log.md")
        or rel.startswith("modules/")
        or rel.startswith("diary/")
    )
    if not allowed:
        return None
    p = (root / rel).resolve()
    try:
        p.relative_to(root)
    except ValueError:
        return None
    if not p.is_file():
        return None
    return p


# ── 导入文件（PDF / Markdown / TXT / DOCX）──────────────────────────────────


def sanitize_name(name: str) -> str:
    base = Path(str(name or "")).name.strip()
    base = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", base).strip(". ")
    if not base:
        base = "file"
    if len(base) > 80:
        stem, suf = os.path.splitext(base)
        base = stem[: max(1, 80 - len(suf))] + suf
    return base


def decode_text_bytes(data: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def extract_docx_text(path: Path) -> str:
    try:
        with zipfile.ZipFile(path) as zf:
            xml = zf.read("word/document.xml")
        root = ET.fromstring(xml)
    except Exception:
        return ""
    ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    paras = []
    for p in root.iter(ns + "p"):
        line = "".join(t.text or "" for t in p.iter(ns + "t")).strip()
        if line:
            paras.append(line)
    return "\n".join(paras)


def extract_pdf_text(path: Path) -> str:
    # 1）装了 pypdf / PyPDF2 就用
    for mod in ("pypdf", "PyPDF2"):
        try:
            m = __import__(mod)
            reader = m.PdfReader(str(path))
            text = "\n".join((pg.extract_text() or "") for pg in reader.pages)
            if text.strip():
                return text
        except Exception:
            pass
    # 2）pdftotext 命令（poppler / xpdf）
    cand = shutil.which("pdftotext")
    if not cand:
        for c in (Path.home() / ".local/git/ucrt64/bin/pdftotext.exe", Path("/ucrt64/bin/pdftotext")):
            if Path(c).exists():
                cand = str(c)
                break
    if cand:
        out = path.with_name(path.name + ".pdftotext.tmp.txt")
        try:
            subprocess.run(
                [cand, "-layout", "-enc", "UTF-8", str(path), str(out)],
                timeout=60,
                capture_output=True,
            )
            if out.exists():
                text = decode_text_bytes(out.read_bytes())
                out.unlink(missing_ok=True)
                if text.strip():
                    return text
        except Exception:
            try:
                out.unlink(missing_ok=True)
            except Exception:
                pass
    return ""


def extract_text(kind: str, path: Path) -> str:
    k = kind.lower()
    if k in (".md", ".markdown", ".txt"):
        return decode_text_bytes(path.read_bytes())
    if k == ".docx":
        return extract_docx_text(path)
    if k == ".pdf":
        return extract_pdf_text(path)
    return ""


def resolve_import(root: Path, rel: str) -> Path | None:
    rel = (rel or "").replace("\\", "/").lstrip("/")
    if not rel.startswith("imports/") or ".." in rel.split("/"):
        return None
    p = (root / rel).resolve()
    try:
        p.relative_to((root / "imports").resolve())
    except ValueError:
        return None
    return p if p.is_file() else None


def import_file(root: Path, name: str, data: bytes) -> dict:
    base = sanitize_name(name)
    ext = Path(base).suffix.lower()
    if ext not in IMPORT_EXTS:
        raise ValueError("只支持 PDF / Markdown(.md) / TXT / DOCX 这几种文件")
    if not data:
        raise ValueError("文件是空的")
    if len(data) > MAX_IMPORT_BYTES:
        raise ValueError("文件太大了（上限 20MB）")
    day = dt.date.today().isoformat()
    idir = root / "imports"
    idir.mkdir(exist_ok=True)
    target = idir / f"{day}_{base}"
    i = 2
    while target.exists():
        target = idir / f"{day}_{Path(base).stem}-{i}{ext}"
        i += 1
    tmp = target.with_name(target.name + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, target)

    text = extract_text(ext, target).replace("\r\n", "\n").replace("\r", "\n").strip()
    truncated = len(text) > MAX_TEXT_CHARS
    if truncated:
        text = text[:MAX_TEXT_CHARS].rstrip() + "\n\n…（后面内容太长，已截断）"
    note = ""
    if ext == ".pdf" and not text:
        note = "PDF 已收好原件，但没提取到文字（可能是扫描件）。可以在下面写一句说明；整理时我会读原件。"
    rel = target.relative_to(root).as_posix()
    return {
        "ok": True,
        "name": base,
        "savedAs": rel,
        "kind": ext,
        "size": len(data),
        "chars": len(text),
        "truncated": truncated,
        "text": text,
        "note": note,
        "title": Path(base).stem[:40],
    }


# ── 微信聊天导入：只读环境探测（不安装、不读聊天、不碰密钥）────────────────


def _run_quick(args: list[str], timeout: int = 10) -> tuple[bool, str]:
    try:
        cp = subprocess.run(args, capture_output=True, timeout=timeout)
    except Exception:
        return False, ""
    out = decode_text_bytes((cp.stdout or b"") + b"\n" + (cp.stderr or b""))
    return cp.returncode == 0, out.strip()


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


def wechat_import_status() -> dict:
    node_exe = shutil.which("node")
    node_ok, node_ver = False, ""
    if node_exe:
        ok, out = _run_quick([node_exe, "--version"], 6)
        m = re.search(r"v?(\d+\.\d+\.\d+)", out)
        if ok and m:
            node_ok, node_ver = True, m.group(1)
    py_ok = sys.version_info >= (3, 10)
    py_ver = f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"

    wf_exe = shutil.which("weflow-cli")
    wf_ok, wf_ver = False, ""
    if wf_exe:
        ok, out = _run_quick([wf_exe, "--version"], 15)
        m = re.search(r"(\d+\.\d+\.\d+)", out)
        if ok and m:
            wf_ok, wf_ver = True, m.group(1)

    wf_home = Path.home() / ".weflow-cli"
    cfg = wf_home / "config.json"
    initialized = False
    if cfg.is_file():
        try:
            d = json.loads(cfg.read_text(encoding="utf-8"))
            initialized = bool(d.get("ntDbPath") and d.get("ntKey") and d.get("ntSalt"))
        except Exception:
            pass
    venv = wf_home / "venv"
    venv_ok = (venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")).exists()
    site_dirs = [venv / "Lib" / "site-packages"] if os.name == "nt" else list(venv.glob("lib/python*/site-packages"))
    site = next((p for p in site_dirs if p.is_dir()), None)
    faster_whisper = bool(site and (site / "faster_whisper").exists())
    pilk_ok = bool(site and ((site / "pilk.py").exists() or (site / "pilk").exists()))
    ffmpeg_ok = bool(shutil.which("ffmpeg"))
    sensevoice = bool(find_sensevoice_dir())
    voice_ready = (faster_whisper and pilk_ok) or sensevoice

    return {
        "node": {"ok": node_ok, "version": node_ver, "need": ">=22.13"},
        "python": {"ok": py_ok, "version": py_ver, "need": ">=3.10"},
        "weflow": {"ok": wf_ok, "version": wf_ver, "path": wf_exe or ""},
        "venv": {"ok": venv_ok},
        "initialized": {"ok": initialized},
        "voice": {
            "ready": voice_ready,
            "faster_whisper": faster_whisper,
            "pilk": pilk_ok,
            "ffmpeg": ffmpeg_ok,
            "sensevoice": sensevoice,
        },
        "core_ready": bool(node_ok and py_ok and wf_ok and venv_ok and initialized),
    }


def find_weflow_scripts_dir() -> Path | None:
    exe = shutil.which("weflow-cli")
    cands: list[Path] = []
    if exe:
        p = Path(exe).resolve()
        cands += [
            p.parent / "node_modules" / "weflow-cli" / "scripts",
            p.parent.parent / "node_modules" / "weflow-cli" / "scripts",
        ]
    cands += [
        Path.home() / ".local" / "npm-global" / "node_modules" / "weflow-cli" / "scripts",
        Path.home() / ".npm-global" / "lib" / "node_modules" / "weflow-cli" / "scripts",
        Path("/usr/local/lib/node_modules/weflow-cli/scripts"),
    ]
    for c in cands:
        if (c / "wechat_voice.py").exists():
            return c
    return None


def weflow_venv_python() -> Path | None:
    venv = Path.home() / ".weflow-cli" / "venv"
    for rel in ("Scripts/python.exe", "bin/python"):
        p = venv / rel
        if p.exists():
            return p
    return None


_WECHAT_SESSIONS_CACHE: dict = {"ts": 0.0, "data": None}


def wechat_sessions() -> dict:
    if _WECHAT_SESSIONS_CACHE["data"] and time.time() - _WECHAT_SESSIONS_CACHE["ts"] < 20:
        return _WECHAT_SESSIONS_CACHE["data"]
    exe = shutil.which("weflow-cli")
    if not exe:
        return {"ok": False, "error": "没检测到 weflow-cli", "sessions": []}
    try:
        cp = subprocess.run([exe, "sessions", "--json"], capture_output=True, timeout=60)
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "读取会话超时", "sessions": []}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"读取会话失败：{e}", "sessions": []}
    out = decode_text_bytes(cp.stdout or b"")
    start = out.find("{")
    try:
        data = json.loads(out[start:] if start >= 0 else out)
    except Exception:
        err = decode_text_bytes(cp.stderr or b"").strip()[-200:]
        return {"ok": False, "error": "会话返回看不懂" + (f"：{err}" if err else ""), "sessions": []}
    sessions = []
    for s in (data.get("sessions") or []):
        sessions.append({
            "username": s.get("username") or "",
            "name": s.get("displayName") or s.get("username") or "",
            "type": s.get("type"),
            "lastTimestamp": s.get("lastTimestamp") or 0,
            "summary": (s.get("summary") or "")[:80],
        })
    sessions.sort(key=lambda x: x.get("lastTimestamp") or 0, reverse=True)
    result = {"ok": True, "sessions": sessions}
    _WECHAT_SESSIONS_CACHE.update(ts=time.time(), data=result)
    return result


# ── 微信聊天导出 → 语音转写 → 写进档案（后台任务）────────────────────────────

WECHAT_JOBS: dict[str, dict] = {}
WECHAT_JOBS_LOCK = threading.Lock()


def _job_update(job: dict, **kw) -> None:
    with WECHAT_JOBS_LOCK:
        job.update(kw)


def fill_chat_voice_transcripts(md_path: Path, voice_map: dict) -> tuple[int, int]:
    """把语音转写填回聊天 md：在 `[语音原音频](...)` 链接上方插一行转写。"""
    lines = read_text(md_path).split("\n")
    link_re = re.compile(r"^\[语音原音频\]\(([^)]+)\)\s*$")
    name_re = re.compile(r"voice_(\d+)_")
    out: list[str] = []
    filled = missing = 0
    inserted = False
    for ln in lines:
        m = link_re.match(ln.strip())
        if m:
            target = m.group(1)
            lm = name_re.search(os.path.basename(target))
            text = (voice_map.get(lm.group(1), "") if lm else "") or ""
            if text:
                filled += 1
                out.append("[语音转写·机器 · 未校对] " + text)
            else:
                missing += 1
                out.append("[语音]（未识别出文字）")
            out.append("")
            out.append(ln)
        else:
            out.append(ln)
        if not inserted and ln.startswith("# "):
            out.append("")
            out.append("> 语音转写为机器稿（本机识别，未校对），仅供参考，不作为原话引用。")
            inserted = True
    md_path.write_text("\n".join(out), encoding="utf-8", newline="\n")
    return filled, missing


def start_wechat_export(root: Path, payload: dict) -> dict:
    username = str(payload.get("username") or "").strip()
    if not username:
        raise ValueError("没有选会话")
    if not shutil.which("weflow-cli"):
        raise ValueError("未检测到 weflow-cli")
    if not (Path.home() / ".weflow-cli" / "config.json").is_file():
        raise ValueError("weflow 还没初始化，请先跑 weflow-cli init")
    jid = uuid.uuid4().hex[:12]
    job = {"id": jid, "status": "running", "stage": "准备中…", "done": 0, "total": 0,
           "result": None, "error": None, "created": time.time()}
    with WECHAT_JOBS_LOCK:
        WECHAT_JOBS[jid] = job
    threading.Thread(target=_wechat_export_worker, args=(jid, root, payload), daemon=True).start()
    return {"ok": True, "job": jid}


def _wechat_export_worker(jid: str, root: Path, payload: dict) -> None:
    job = WECHAT_JOBS[jid]
    staging: Path | None = None
    try:
        username = str(payload.get("username") or "").strip()
        name = str(payload.get("name") or username).strip()
        transcribe = bool(payload.get("transcribe", True))
        exe = shutil.which("weflow-cli")
        chats_dir = root / "imports" / "chats"
        chats_dir.mkdir(parents=True, exist_ok=True)
        staging = chats_dir / (".tmp-" + jid)
        staging.mkdir(parents=True, exist_ok=True)
        cache_dir = staging / ".voice-cache"
        voice_map: dict[str, str] = {}
        voice_note = ""

        # 1) 语音转写（先做，导出时 weflow 才能把语音原音频一起落盘）
        if transcribe:
            scripts_dir = find_weflow_scripts_dir()
            venv_py = weflow_venv_python()
            worker = Path(__file__).with_name("wechat_voice_worker.py")
            if scripts_dir and venv_py and worker.exists():
                cache_dir.mkdir(parents=True, exist_ok=True)
                map_out = staging / ".voice-map.json"
                prog = staging / ".progress.json"
                _job_update(job, stage="语音转写准备中…")
                cmd = [str(venv_py), str(worker), "--scripts-dir", str(scripts_dir),
                       "--cache-dir", str(cache_dir), "--map-out", str(map_out),
                       "--progress-file", str(prog), "--talker", username]
                proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                try:
                    while proc.poll() is None:
                        if prog.exists():
                            try:
                                pj = json.loads(prog.read_text(encoding="utf-8"))
                                total = int(pj.get("total") or 0)
                                done = int(pj.get("done") or 0)
                                if total > 0:
                                    _job_update(job, stage=f"语音转写 {done}/{total}", done=done, total=total)
                            except Exception:
                                pass
                        time.sleep(0.5)
                    out_b, err_b = proc.communicate(timeout=30)
                except Exception:
                    proc.kill()
                    raise
                if proc.returncode == 0 and map_out.exists():
                    voice_map = json.loads(map_out.read_text(encoding="utf-8"))
                    voice_map = {str(k): str(v) for k, v in voice_map.items()}
                elif proc.returncode == 3:
                    voice_note = "没找到本机语音识别引擎（SenseVoice），已跳过语音转写"
                else:
                    tail = decode_text_bytes(err_b or out_b or b"").strip().splitlines()
                    raise RuntimeError("语音转写失败：" + (tail[-1] if tail else f"rc={proc.returncode}"))
            else:
                voice_note = "没找到 weflow 的 Python 环境/脚本，已跳过语音转写"

        # 2) 导出 md + 媒体（带缓存的语音会被解成 WAV 一起落盘）
        _job_update(job, stage="正在导出聊天记录（文字 + 图片 + 语音原音频）…")
        cache_dir.mkdir(parents=True, exist_ok=True)
        env = os.environ.copy()
        env["WEFLOW_VOICE_CACHE"] = str(cache_dir)
        cp = subprocess.run(
            [exe, "export", username, "md", "--media", "--full-images", "-o", str(staging), "--non-interactive"],
            capture_output=True, timeout=1200, env=env, cwd=str(root),
        )
        out_txt = decode_text_bytes((cp.stdout or b"") + b"\n" + (cp.stderr or b""))
        if cp.returncode != 0:
            tail = " / ".join([ln.strip() for ln in out_txt.strip().splitlines()[-3:] if ln.strip()])
            raise RuntimeError("导出失败：" + (tail or f"rc={cp.returncode}"))
        md_files = sorted(staging.glob("*.md"), key=lambda p: p.stat().st_size, reverse=True)
        if not md_files:
            raise RuntimeError("导出没有生成 md 文件")
        md_path = md_files[0]

        # 3) 把转写填回 md
        filled = missing = 0
        if voice_map:
            _job_update(job, stage="正在把语音转写填回聊天记录…")
            filled, missing = fill_chat_voice_transcripts(md_path, voice_map)
        md_text = read_text(md_path)
        msgs = len(re.findall(r"^\*\*.+\*\* \d{4}-\d{2}-\d{2} \d{2}:\d{2}\s*$", md_text, re.M))
        voices_total = len(voice_map)
        transcribed = sum(1 for v in voice_map.values() if v)

        # 4) 清理临时缓存并搬到正式目录
        for hide in (".voice-cache", ".cover-cache", ".imgshrink-cache", ".sticker-cache",
                     ".progress.json", ".voice-map.json"):
            hp = staging / hide
            try:
                if hp.is_dir():
                    shutil.rmtree(hp)
                elif hp.exists():
                    hp.unlink()
            except Exception:
                pass
        base_name = f"{dt.date.today().isoformat()}_{sanitize_name(name)}"
        dest = chats_dir / base_name
        n = 2
        while dest.exists():
            dest = chats_dir / f"{base_name}-{n}"
            n += 1
        os.replace(staging, dest)
        staging = None

        # 5) 写进当天日记（待整理）
        _job_update(job, stage="正在写进日记（待整理）…")
        rel_dir = dest.relative_to(root).as_posix()
        rel_md = (dest / md_path.name).relative_to(root).as_posix()
        summary = f"导入了和「{name}」的微信聊天记录：共 {msgs} 条消息"
        if voices_total:
            summary += f"、{voices_total} 条语音（已转写 {transcribed} 条）"
        if voice_note:
            summary += f"；{voice_note}"
        summary += "。"
        diary = add_diary(root, {
            "date": dt.date.today().isoformat(),
            "text": summary,
            "source": rel_md,
            "title": f"微信聊天 · {name}"[:40],
        })
        result = {
            "name": name,
            "dir": rel_dir,
            "md": rel_md,
            "messages": msgs,
            "voices": voices_total,
            "transcribed": transcribed,
            "filled": filled,
            "voiceNote": voice_note,
            "diaryDate": diary["date"],
            "diaryPath": diary["path"],
        }
        _job_update(job, status="done", stage="完成", result=result)
    except Exception as e:  # noqa: BLE001
        if staging is not None and staging.exists():
            try:
                shutil.rmtree(staging)
            except Exception:
                pass
        _job_update(job, status="error", stage="失败", error=str(e))


# ── 认知地图索引解析（读 SKILL.md 里的表格）─────────────────────────────────


def parse_index_groups(root: Path) -> list[dict]:
    skill = root / "SKILL.md"
    groups: list[dict] = []
    if not skill.exists():
        return groups
    text = read_text(skill)
    m = re.search(r"^##[^\n]*认知地图索引[^\n]*\n(.*?)(?=^##\s|\Z)", text, re.M | re.S)
    block = m.group(1) if m else ""
    cur = None
    for raw in block.splitlines():
        line = raw.strip()
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        if len(cells) < 3:
            continue
        if all(re.fullmatch(r":?-{2,}:?", c) for c in cells if c):
            continue
        if cells[0] == "模块":
            continue
        c0 = cells[0]
        gm = re.match(r"^\*\*(.+?)\*\*(.*)$", c0)
        if gm and not cells[1] and not cells[2]:
            name = re.sub(r"[^一-龥A-Za-z0-9]", "", gm.group(1)) or gm.group(1)
            cur = {"name": name, "modules": []}
            groups.append(cur)
            continue
        lm = re.search(r"\[([^\]]+)\]\(([^)#]+?\.md)\)", c0)
        if not lm:
            continue
        link = lm.group(2).strip().replace("\\", "/")
        target = resolve_doc(root, link)
        if not target:
            # 指向不存在或非 docs 的文件（例如示例版里的占位）→ 跳过
            continue
        title = clean_title(lm.group(1))
        if cur is None:
            cur = {"name": "档案", "modules": []}
            groups.append(cur)
        cur["modules"].append(
            {
                "path": link,
                "title": title,
                "desc": strip_emoji(cells[1]),
                "when": strip_emoji(cells[2]),
            }
        )
    return groups


def strip_emoji(s: str) -> str:
    return re.sub(r"[\U0001F000-\U0001FAFF☀-➿️⭐]", "", s or "").strip()


def clean_title(s: str) -> str:
    s = re.sub(r"\s*(🆕|⭐\s*新|\(?\*{0,2}新\*{0,2}\)?)\s*$", "", s or "")
    return s.strip()


def fallback_groups(root: Path) -> list[dict]:
    mods = []
    mdir = root / "modules"
    if mdir.is_dir():
        for p in sorted(mdir.glob("*.md")):
            t = read_text(p)
            mods.append(
                {
                    "path": f"modules/{p.name}",
                    "title": clean_title(doc_title(t) or p.stem),
                    "desc": "",
                    "when": "",
                }
            )
    return [{"name": "档案", "modules": mods}] if mods else []


def module_meta(root: Path, rel: str) -> dict | None:
    p = resolve_doc(root, rel)
    if not p:
        return None
    text = read_text(p)
    return {
        "exists": True,
        "words": count_words(text),
        "updatedAt": iso_mtime(p),
        "placeholder": text.count("待填写"),
    }


# ── 日记解析 / 写入 ────────────────────────────────────────────────────────


MARK_RE = re.compile(r"已整理|分析见")
WEB_NEW_MARK = "<!-- km:web:new -->"


def find_pending_blocks(text: str) -> list[dict]:
    """找出网页记进来、还没挂「📎 已整理」的原话块。

    只认带隐藏标记 <!-- km:web:new --> 的原话块——旧日记（没有这个标记）不算待整理。
    """
    lines = text.replace("\r\n", "\n").split("\n")
    n = len(lines)
    i = 0
    out: list[dict] = []
    while i < n:
        if not lines[i].strip().startswith(">"):
            i += 1
            continue
        start = i
        buf = []
        while i < n and lines[i].strip().startswith(">"):
            q = re.sub(r"^\s*>\s?", "", lines[i]).strip()
            if q:
                buf.append(q)
            i += 1
        has_new = False
        has_done = False
        j = i
        while j < n:
            s = lines[j].strip()
            if s.startswith(">") or s.startswith("#"):
                break
            if WEB_NEW_MARK in s:
                has_new = True
            if "已整理" in s or "分析见" in s:
                has_done = True
            j += 1
        if has_new and not has_done and buf:
            ex = " ".join(buf)
            out.append({"line": start + 1, "excerpt": (ex[:90] + "…") if len(ex) > 90 else ex})
    return out


def parse_diary_file(p: Path) -> dict:
    text = read_text(p)
    date = p.stem
    title = ""
    h = doc_title(text)
    if h:
        parts = re.split(r"\s*[·•]\s*", h, maxsplit=1)
        if len(parts) == 2:
            title = parts[1].strip()
        elif h != date:
            title = h
    snap = {}
    for key in ("地点", "天气", "情绪"):
        m = re.search(r"^-\s*\*\*" + key + r"\*\*[：:]\s*(.*)$", text, re.M)
        snap[key] = m.group(1).strip() if m else ""
    quotes = [re.sub(r"^>\s?", "", ln).strip() for ln in text.splitlines() if ln.strip().startswith(">")]
    excerpt = " ".join(q for q in quotes if q)
    if len(excerpt) > 110:
        excerpt = excerpt[:110].rstrip() + "…"
    # 粗略统计原话块数：进入引用块的次数
    blocks = 0
    in_q = False
    for ln in text.splitlines():
        q = ln.strip().startswith(">")
        if q and not in_q:
            blocks += 1
        in_q = q
    pending = find_pending_blocks(text)
    return {
        "date": date,
        "title": title or "（未命名）",
        "path": f"diary/{p.name}",
        "place": snap["地点"],
        "weather": snap["天气"],
        "mood": snap["情绪"],
        "excerpt": excerpt,
        "entries": blocks,
        "pending": len(pending),
        "pendingExcerpts": [x["excerpt"] for x in pending[:3]],
        "updatedAt": iso_mtime(p),
        "words": count_words(text),
    }


def list_diaries(root: Path) -> list[dict]:
    ddir = root / "diary"
    if not ddir.is_dir():
        return []
    files = [p for p in ddir.iterdir() if p.is_file() and DIARY_FILE_RE.match(p.name)]
    items = [parse_diary_file(p) for p in files]
    items.sort(key=lambda x: x["date"], reverse=True)
    return items


def build_overview(root: Path) -> dict:
    groups = parse_index_groups(root)
    if not groups:
        groups = fallback_groups(root)
    seen = {m["path"] for g in groups for m in g["modules"]}
    extra = []
    mdir = root / "modules"
    if mdir.is_dir():
        for p in sorted(mdir.glob("*.md")):
            rel = f"modules/{p.name}"
            if rel in seen:
                continue
            t = read_text(p)
            extra.append(
                {
                    "path": rel,
                    "title": clean_title(doc_title(t) or p.stem),
                    "desc": "",
                    "when": "",
                }
            )
    if extra:
        groups.append({"name": "其他", "modules": extra})

    total_words = 0
    latest = ""
    n_mod = 0
    for g in groups:
        for m in g["modules"]:
            meta = module_meta(root, m["path"])
            if meta:
                m.update(meta)
                total_words += meta["words"]
                n_mod += 1
                latest = max(latest, meta["updatedAt"])
            else:
                m.update({"exists": False, "words": 0, "updatedAt": "", "placeholder": 0})

    diaries = list_diaries(root)
    for d in diaries:
        total_words += d.get("words", 0)
        latest = max(latest, d["updatedAt"])

    pending_by_date = {d["date"]: d["pending"] for d in diaries if d.get("pending")}
    return {
        "name": "SelfAtlas",
        "root": root.name,
        "groups": groups,
        "diary": diaries,
        "pending": {"total": sum(pending_by_date.values()), "byDate": pending_by_date},
        "stats": {
            "days": len(diaries),
            "modules": n_mod,
            "words": total_words,
            "lastUpdated": latest,
        },
    }


def make_quote(text: str) -> str:
    out = []
    for ln in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        s = ln.rstrip()
        out.append("> " + s if s.strip() else ">")
    while out and out[-1] == ">":
        out.pop()
    return "\n".join(out)


def derive_title(text: str) -> str:
    for ln in text.splitlines():
        s = ln.strip().lstrip("#>-* ").strip()
        if s:
            s = re.sub(r"\s+", " ", s)
            return s[:16] + ("…" if len(s) > 16 else "")
    return "日记"


def add_diary(root: Path, payload: dict) -> dict:
    date = str(payload.get("date") or "").strip()
    if not DATE_RE.match(date):
        raise ValueError("日期格式不对，要 YYYY-MM-DD")
    try:
        dt.date.fromisoformat(date)
    except ValueError:
        raise ValueError("这个日期不存在，检查一下")
    text = str(payload.get("text") or "").replace("\r\n", "\n").strip()
    if not text:
        raise ValueError("还没写内容呢")
    if len(text) > 20000:
        raise ValueError("一次记太长了（超过 2 万字），分几次记吧")
    place = str(payload.get("place") or "").strip()[:60]
    weather = str(payload.get("weather") or "").strip()[:60]
    mood = str(payload.get("mood") or "").strip()[:80]
    title = re.sub(r"\s+", " ", str(payload.get("title") or "").strip())[:40] or derive_title(text)

    source = str(payload.get("source") or "").strip()
    src_name = ""
    if source:
        sp = resolve_import(root, source)
        if not sp:
            raise ValueError("原件找不到（imports/ 里没有这个文件）")
        source = sp.relative_to(root).as_posix()
        src_name = sp.name

    ddir = root / "diary"
    ddir.mkdir(exist_ok=True)
    path = ddir / f"{date}.md"
    quote = make_quote(text)
    if source:
        quote += f"\n\n📎 原件：[{src_name}](../{source})"
    created = not path.exists()

    if created:
        content = (
            f"# {date} · {title}\n\n"
            f"- **日期**：{date}\n"
            f"- **地点**：{place or '待填'}\n"
            f"- **天气**：{weather or '待填'}\n"
            f"- **情绪**：{mood or '待填'}\n\n"
            f"---\n\n{quote}\n\n{WEB_NEW_MARK}\n"
        )
    else:
        content = read_text(path).replace("\r\n", "\n")
        for key, val in (("地点", place), ("天气", weather), ("情绪", mood)):
            if not val:
                continue
            pat = re.compile(r"^(- \*\*" + key + r"\*\*[：:]\s*)(待填|待补)?\s*$", re.M)

            def _fill(m: re.Match) -> str:
                return m.group(1) + val

            content = pat.sub(_fill, content, count=1)
        content = content.rstrip("\n") + "\n\n" + quote + "\n\n" + WEB_NEW_MARK + "\n"

    write_text_atomic(path, content)
    register_diary(ddir / "README.md", date, title)
    return {
        "ok": True,
        "created": created,
        "date": date,
        "title": title,
        "path": f"diary/{date}.md",
        "url": f"#/diary/{date}",
        "source": source,
    }


def register_diary(readme: Path, date: str, title: str) -> None:
    if not readme.exists():
        return
    text = read_text(readme).replace("\r\n", "\n")
    if f"]({date}.md)" in text:
        return
    m = re.search(r"(^##\s+.*文件列表.*$)", text, re.M)
    if not m:
        return
    start = m.end()
    nxt = re.search(r"^##\s+", text[start:], re.M)
    end = start + nxt.start() if nxt else len(text)
    seg = text[start:end]
    safe_title = (title or "").replace("|", "／").replace("[", "（").replace("]", "）")
    if any(ln.strip().startswith("|") for ln in seg.splitlines()):
        # 兼容表格型的文件列表（如 chaochao 旧档案）
        seg_lines = seg.splitlines()
        last_tbl = max(i for i, ln in enumerate(seg_lines) if ln.strip().startswith("|"))
        seg_lines.insert(last_tbl + 1, f"| {date} | {safe_title} | ✅ |")
        new_seg = "\n".join(seg_lines)
        if not new_seg.endswith("\n"):
            new_seg += "\n"
    else:
        bullets = [ln.strip() for ln in seg.splitlines() if ln.strip().startswith("- [")]
        bullets.append(f"- [{date}]({date}.md) · {safe_title}".rstrip(" ·"))
        new_seg = "\n\n" + "\n".join(bullets) + "\n"
        if end < len(text):
            new_seg += "\n"
    write_text_atomic(readme, text[:start] + new_seg + text[end:])


# ── 搜索 ────────────────────────────────────────────────────────────────────


def search_docs(root: Path, q: str, limit: int = 40) -> list[dict]:
    q = q.strip()
    if not q:
        return []
    ql = q.lower()
    files: list[Path] = []
    for name in ("SKILL.md", "README.md", "correction-log.md"):
        p = root / name
        if p.exists():
            files.append(p)
    for sub in ("modules", "diary"):
        d = root / sub
        if d.is_dir():
            files.extend(sorted(d.glob("*.md")))
    results = []
    for p in files:
        try:
            text = read_text(p)
        except Exception:
            continue
        lines = text.split("\n")
        hits = []
        for idx, ln in enumerate(lines, 1):
            if ql in ln.lower():
                hits.append({"line": idx, "text": snippet(ln, q)})
                if len(hits) >= 3:
                    break
        if hits:
            rel = p.relative_to(root).as_posix()
            title = doc_title(text) or p.stem
            if DIARY_FILE_RE.match(p.name):
                title = f"日记 · {p.stem}"
            results.append({"path": rel, "title": title.strip(), "hits": hits})
        if len(results) >= limit:
            break
    return results


def snippet(line: str, q: str, width: int = 150) -> str:
    s = re.sub(r"^[>\s#]+", "", line.strip()).strip()
    if len(s) <= width:
        return s
    i = s.lower().find(q.lower())
    if i < 0:
        return s[:width] + "…"
    start = max(0, i - width // 3)
    end = min(len(s), start + width)
    out = s[start:end]
    if start > 0:
        out = "…" + out
    if end < len(s):
        out = out + "…"
    return out


# ── HTTP 服务 ───────────────────────────────────────────────────────────────


class Handler(BaseHTTPRequestHandler):
    server_version = "SelfAtlas/1.0"

    @property
    def root(self) -> Path:
        return self.server.root  # type: ignore[attr-defined]

    def log_message(self, fmt: str, *args) -> None:
        # 安静：请求日志不刷屏（写操作由 add_diary 分支自己打印）
        pass

    def _json(self, obj, status: int = 200) -> None:
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _bytes(self, data: bytes, ctype: str, status: int = 200) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _error(self, status: int, msg: str) -> None:
        self._json({"error": msg}, status)

    def do_GET(self) -> None:
        try:
            u = urllib.parse.urlsplit(self.path)
            path = urllib.parse.unquote(u.path)
            qs = urllib.parse.parse_qs(u.query)

            if path in ("/", "/index.html"):
                return self._serve_web("index.html")
            if path.startswith("/web/"):
                return self._serve_web(path[len("/web/"):])
            if path == "/favicon.ico":
                return self._bytes(b"", "image/x-icon", 204)
            if path == "/api/overview":
                return self._json(build_overview(self.root))
            if path == "/api/file":
                rel = (qs.get("path") or [""])[0]
                p = resolve_doc(self.root, rel)
                if not p:
                    return self._error(404, "找不到这份档案（或路径不允许）")
                text = read_text(p)
                return self._json(
                    {
                        "path": p.relative_to(self.root).as_posix(),
                        "title": doc_title(text) or p.stem,
                        "content": text,
                        "updatedAt": iso_mtime(p),
                        "words": count_words(text),
                    }
                )
            if path == "/api/raw":
                rel = (qs.get("path") or [""])[0]
                p = resolve_import(self.root, rel)
                if not p:
                    return self._error(404, "找不到这个文件")
                ctype = RAW_MIME.get(p.suffix.lower(), "application/octet-stream")
                data = p.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Content-Disposition", "inline")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(data)
                return
            if path == "/api/search":
                q = (qs.get("q") or [""])[0]
                return self._json({"q": q, "results": search_docs(self.root, q)})
            if path == "/api/health":
                return self._json({"ok": True, "root": str(self.root)})
            if path == "/api/wechat/status":
                return self._json(wechat_import_status())
            if path == "/api/wechat/sessions":
                return self._json(wechat_sessions())
            if path == "/api/wechat/job":
                jid = (qs.get("id") or [""])[0]
                with WECHAT_JOBS_LOCK:
                    job = dict(WECHAT_JOBS.get(jid) or {})
                if not job:
                    return self._error(404, "找不到这个导入任务")
                return self._json({"ok": True, "job": job})
            return self._error(404, "没有这个地址")
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            return self._error(500, f"服务出错了：{e}")

    def do_POST(self) -> None:
        try:
            u = urllib.parse.urlsplit(self.path)
            path = urllib.parse.unquote(u.path)
            qs = urllib.parse.parse_qs(u.query)
            if path not in ("/api/diary", "/api/import", "/api/wechat/export"):
                return self._error(404, "没有这个接口")

            if path == "/api/wechat/export":
                length = int(self.headers.get("Content-Length") or 0)
                if length <= 0 or length > 64 * 1024:
                    return self._error(400, "请求内容为空或太大")
                try:
                    payload = json.loads(self.rfile.read(length).decode("utf-8"))
                except Exception:
                    return self._error(400, "请求格式不对")
                try:
                    res = start_wechat_export(self.root, payload)
                except ValueError as e:
                    return self._error(400, str(e))
                print(f"  💬 开始导入微信聊天：{payload.get('name') or payload.get('username')}")
                return self._json(res)

            if path == "/api/import":
                length = int(self.headers.get("Content-Length") or 0)
                if length <= 0:
                    return self._error(400, "文件是空的")
                if length > MAX_IMPORT_BYTES:
                    return self._error(413, "文件太大了（上限 20MB）")
                data = self.rfile.read(length)
                name = (qs.get("name") or [self.headers.get("X-Filename") or "file"])[0]
                try:
                    res = import_file(self.root, name, data)
                except ValueError as e:
                    return self._error(400, str(e))
                print(f"  ↥ 导入文件 → {res['savedAs']}（提取 {res['chars']} 字）")
                return self._json(res)

            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 1024 * 1024:
                return self._error(400, "请求内容为空或太大")
            raw = self.rfile.read(length)
            try:
                payload = json.loads(raw.decode("utf-8"))
            except Exception:
                return self._error(400, "请求格式不对")
            try:
                res = add_diary(self.root, payload)
            except ValueError as e:
                return self._error(400, str(e))
            print(f"  ✎ 记了一笔 → diary/{res['date']}.md（{'新建' if res['created'] else '追加'}）")
            return self._json(res)
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            return self._error(500, f"没记上：{e}")

    def _serve_web(self, rel: str) -> None:
        web = self.server.web  # type: ignore[attr-defined]
        rel = rel.replace("\\", "/").lstrip("/")
        if not rel or ".." in rel.split("/"):
            return self._error(404, "找不到")
        p = (web / rel).resolve()
        try:
            p.relative_to(web.resolve())
        except ValueError:
            return self._error(404, "找不到")
        if not p.is_file():
            return self._error(404, "找不到")
        ctype = MIME.get(p.suffix.lower(), "application/octet-stream")
        return self._bytes(p.read_bytes(), ctype)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def pick_port(host: str, port: int, tries: int = 10) -> int:
    for i in range(tries):
        p = port + i
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind((host, p))
                return p
            except OSError:
                continue
    raise SystemExit(f"端口 {port}-{port + tries - 1} 都被占用了，用 --port 换一个吧")


def main() -> None:
    ap = argparse.ArgumentParser(description="SelfAtlas · 本地网页版")
    ap.add_argument("--host", default="127.0.0.1", help="监听地址（默认只监听本机 127.0.0.1）")
    ap.add_argument("--port", type=int, default=8765, help="端口（默认 8765）")
    ap.add_argument("--root", default="", help="档案根目录（默认是 skill 根目录）")
    ap.add_argument("--open", action="store_true", help="启动后自动打开浏览器")
    args = ap.parse_args()

    root = Path(args.root).expanduser().resolve() if args.root else Path(__file__).resolve().parent.parent
    if not (root / "SKILL.md").exists():
        raise SystemExit(f"这里看起来不是 SelfAtlas 的档案目录（没找到 SKILL.md）：{root}\n可以用 --root 指定目录。")
    web = root / "web"
    if not (web / "index.html").exists():
        # --root 指向别的档案目录（比如旧 chaochao）时，复用本 skill 自带的网页
        alt = Path(__file__).resolve().parent.parent / "web"
        if (alt / "index.html").exists():
            web = alt
        else:
            raise SystemExit(f"没找到网页文件：{web / 'index.html'}")

    port = pick_port(args.host, args.port)
    srv = Server((args.host, port), Handler)
    srv.root = root  # type: ignore[attr-defined]
    srv.web = web  # type: ignore[attr-defined]
    url = f"http://{args.host}:{port}/"
    print("🧭 SelfAtlas · 本地网页")
    print(f"   档案目录：{root}")
    print(f"   打开地址：{url}")
    print("   按 Ctrl+C 停止\n")
    if args.open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
