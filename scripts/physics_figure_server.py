#!/usr/bin/env python3
"""物理复核预览 · 手动插图重框选服务。

供 docs.gxwtf.cn 的物理待复核预览页调用：
- GET  /api/health
- GET  /api/paper?title=...                 返回页数与页尺寸
- GET  /api/page?title=...&page=0&dpi=150   返回原卷 PDF 某页 PNG（供框选）
- POST /api/replace                          按框选区域生成 SVG（保留原位图/矢量/文字转曲），
                                             替换源 JSON 中的指定图片引用并重新生成预览。

鉴权：POST 需要 X-Figure-Key，匹配 ~/.config/physics-figure-review.key。
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import subprocess
import sys
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pymupdf as fitz

HOME = Path('/home/gxwtf')
JSON_ROOT = HOME / 'jingshibang_auto_2021_2025'
STATUS_FILE = JSON_ROOT / 'batch-2021-2025-status.json'
GXEXERCISE_DIR = HOME / 'gxexercise'
PREVIEW_SCRIPT = GXEXERCISE_DIR / 'scripts/preview_physics_blocked_2024_2025.mjs'
NODE_BIN = '/usr/local/bin/node'
KEY_FILE = HOME / '.config/physics-figure-review.key'
STATE_DIR = HOME / '.physics-figure-review'
PAGE_CACHE_DIR = STATE_DIR / 'cache'
BACKUP_DIR = STATE_DIR / 'backups'
HISTORY_DIR = STATE_DIR / 'history'
HOST = '127.0.0.1'
PORT = int(os.environ.get('PHYSICS_FIGURE_PORT', '3198'))
MAX_SVG_BYTES = 8 * 1024 * 1024

IMAGE_RE = re.compile(r'!\[([^\]]*)\]\(([^)]+)\)')
ALLOWED_FIELDS = {'content', 'answer', 'analysis', 'option', 'sectionContent'}

_regenerate_lock = threading.Lock()
_page_cache_lock = threading.Lock()
_page_cache: dict[tuple[str, int, int], bytes] = {}


def log(*args):
    print(time.strftime('%Y-%m-%dT%H:%M:%S'), *args, flush=True)


def read_review_key() -> str:
    raw = KEY_FILE.read_text(encoding='utf-8').strip()
    if not raw:
        raise RuntimeError('复核口令文件为空')
    return raw


REVIEW_KEY_DIGEST = hashlib.sha256(read_review_key().encode('utf-8')).digest()


def check_key(given: str | None) -> bool:
    if not given:
        return False
    return hashlib.sha256(given.encode('utf-8')).digest() == REVIEW_KEY_DIGEST


def load_papers() -> dict[str, dict]:
    status = json.loads(STATUS_FILE.read_text(encoding='utf-8'))
    papers = {}
    for p in (status.get('papers') or {}).values():
        if p.get('subject') != '物理':
            continue
        if p.get('year') not in (2024, 2025):
            continue
        if p.get('status') != 'blocked':
            continue
        title = p.get('title')
        pdf = p.get('source_pdf')
        if not title or not pdf or not os.path.isfile(pdf):
            continue
        papers[title] = {
            'title': title,
            'type': p.get('type'),
            'year': p.get('year'),
            'pdf': pdf,
            'json': JSON_ROOT / p['type'] / '物理' / f'{title}.json',
        }
    return papers


PAPERS = load_papers()
log(f'loaded {len(PAPERS)} papers')
STATE_DIR.mkdir(parents=True, exist_ok=True)
PAGE_CACHE_DIR.mkdir(parents=True, exist_ok=True)
BACKUP_DIR.mkdir(parents=True, exist_ok=True)
HISTORY_DIR.mkdir(parents=True, exist_ok=True)


def json_bytes(obj, status=200, extra_headers=None):
    body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
    headers = {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': str(len(body)),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
    }
    if extra_headers:
        headers.update(extra_headers)
    return status, headers, body


def render_page_png(paper: dict, page_index: int, dpi: int) -> bytes:
    key = (paper['title'], page_index, dpi)
    with _page_cache_lock:
        cached = _page_cache.get(key)
    if cached is not None:
        return cached
    cache_name = hashlib.sha1(f"{paper['title']}|{page_index}|{dpi}".encode()).hexdigest() + '.png'
    cache_path = PAGE_CACHE_DIR / cache_name
    if cache_path.is_file():
        data = cache_path.read_bytes()
    else:
        with fitz.open(paper['pdf']) as doc:
            if page_index < 0 or page_index >= len(doc):
                raise ValueError('页码越界')
            page = doc[page_index]
            zoom = dpi / 72.0
            pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
            data = pix.tobytes('png')
        tmp = cache_path.with_suffix(f'.tmp.{os.getpid()}')
        tmp.write_bytes(data)
        tmp.replace(cache_path)
    with _page_cache_lock:
        if len(_page_cache) > 40:
            _page_cache.clear()
        _page_cache[key] = data
    return data


CONTENT_OP_KINDS = {'fill-text', 'stroke-text', 'fill-path', 'stroke-path', 'fill-image', 'fill-shade'}
AUTO_TRIM_PAD_PT = 2.0


def content_bbox_in_clip(page, clip):
    """取所选区域内真正有绘制内容的包围盒（位图/矢量路径/文字），用于自动裁掉四周空白。"""
    union = None
    try:
        ops = page.get_bboxlog()
    except Exception:
        ops = []
    for kind, rect in ops:
        if kind not in CONTENT_OP_KINDS:
            continue
        try:
            r = fitz.Rect(rect)
        except Exception:
            continue
        if not (r.x0 <= r.x1 and r.y0 <= r.y1):
            continue
        # 跳过 MuPDF 对 shading 等操作返回的异常超大包围盒（如 ±2147483648）
        if not all(math.isfinite(v) for v in (r.x0, r.y0, r.x1, r.y1)):
            continue
        pr = page.rect
        if r.x0 < pr.x0 - 200 or r.y0 < pr.y0 - 200 or r.x1 > pr.x1 + 200 or r.y1 > pr.y1 + 200:
            continue
        # 轻微外扩，避免零宽高路径 / 笔画边缘被漏掉
        r = fitz.Rect(r.x0 - 0.5, r.y0 - 0.5, r.x1 + 0.5, r.y1 + 0.5)
        if not r.intersects(clip):
            continue
        inter = r & clip
        if inter.is_empty:
            continue
        union = inter if union is None else union | inter
    return union


def make_region_svg(pdf_path: str, page_index: int, rect: dict) -> bytes:
    x0 = float(rect.get('x0', 0))
    y0 = float(rect.get('y0', 0))
    x1 = float(rect.get('x1', 0))
    y1 = float(rect.get('y1', 0))
    if not all(0 <= v <= 100 for v in (x0, y0, x1, y1)):
        raise ValueError('框选坐标必须位于 0–100')
    if not (x1 > x0 and y1 > y0):
        raise ValueError('框选区域不能为空')
    if (x1 - x0) < 0.3 or (y1 - y0) < 0.3:
        raise ValueError('框选区域太小，请重新拖动')
    with fitz.open(pdf_path) as doc:
        if page_index < 0 or page_index >= len(doc):
            raise ValueError('页码越界')
        page = doc[page_index]
        w, h = page.rect.width, page.rect.height
        clip = fitz.Rect(
            page.rect.x0 + w * x0 / 100.0,
            page.rect.y0 + h * y0 / 100.0,
            page.rect.x0 + w * x1 / 100.0,
            page.rect.y0 + h * y1 / 100.0,
        )
        if clip.width < 2 or clip.height < 2:
            raise ValueError('框选区域太小')
        # 自动裁掉所选矩形内部的空白：只保留检测到的位图、矢量路径、文字的实际包围盒（留 2pt 边距）
        if page.rotation == 0:
            content = content_bbox_in_clip(page, clip)
            if content is None:
                raise ValueError('框选区域内没有检测到可提取的图片/矢量/文字，请重新框选')
            pad = AUTO_TRIM_PAD_PT
            trimmed = fitz.Rect(content.x0 - pad, content.y0 - pad, content.x1 + pad, content.y1 + pad) & clip
            if trimmed.width >= 2 and trimmed.height >= 2:
                clip = trimmed
        with fitz.open() as tmp:
            tmp.insert_pdf(doc, from_page=page_index, to_page=page_index,
                           links=False, annots=False, widgets=False)
            copy = tmp[0]
            copy.set_rotation(0)
            box = clip * page.derotation_matrix
            copy.clip_to_rect(box)
            origin = copy.cropbox_position
            copy.set_cropbox(box + (origin.x, origin.y, origin.x, origin.y))
            copy.set_rotation(page.rotation)
            svg = copy.get_svg_image(text_as_path=True)
            if len(svg.encode('utf-8')) > MAX_SVG_BYTES:
                raise ValueError('框选区域内容过大，请缩小范围')
            m = re.search(r'<svg\b[^>]*>', svg)
            if not m:
                raise ValueError('生成的 SVG 无效')
            head = m.group(0)
            wm = re.search(r'\bwidth="([0-9.]+)(?:pt|px)?"', head)
            hm = re.search(r'\bheight="([0-9.]+)(?:pt|px)?"', head)
            if wm and hm:
                wpt, hpt = float(wm.group(1)), float(hm.group(1))
                # 手动图标准：4 px/pt（约 288 DPI），显示得大一些更清楚；vector/文字仍可无损缩放
                scale = 4.0
                new_w = max(1, round(wpt * scale))
                new_h = max(1, round(hpt * scale))
                new_head = re.sub(r'\bwidth="[^"]*"', f'width="{new_w}"', head, count=1)
                new_head = re.sub(r'\bheight="[^"]*"', f'height="{new_h}"', new_head, count=1)
                svg = svg.replace(head, new_head, 1)
            return svg.encode('utf-8')


def sanitize_name_part(text: str) -> str:
    return re.sub(r'[^0-9A-Za-z\u4e00-\u9fff_.-]+', '_', str(text)).strip('_') or 'img'


def replace_in_field(holder: dict, key: str, old_image: str, occurrence: int, new_rel: str):
    original = holder.get(key)
    if not isinstance(original, str):
        raise ValueError('目标字段不存在或不是文本')
    seen = -1
    replaced = False

    def repl(m):
        nonlocal seen, replaced
        src = m.group(2).strip()
        if src != old_image:
            return m.group(0)
        seen += 1
        if seen == occurrence:
            replaced = True
            return f'![{m.group(1)}]({new_rel})'
        return m.group(0)

    updated = IMAGE_RE.sub(repl, original)
    if not replaced:
        raise ValueError('在目标字段中没有找到要替换的原图引用（可能已被修改，请刷新预览后重试）')
    holder[key] = updated


def delete_in_field(holder: dict, key: str, old_image: str, occurrence: int):
    original = holder.get(key)
    if not isinstance(original, str):
        raise ValueError('目标字段不存在或不是文本')
    seen = -1
    removed = False

    def repl(m):
        nonlocal seen, removed
        src = m.group(2).strip()
        if src != old_image:
            return m.group(0)
        seen += 1
        if seen == occurrence:
            removed = True
            return ''
        return m.group(0)

    updated = IMAGE_RE.sub(repl, original)
    if not removed:
        raise ValueError('在目标字段中没有找到要删除的图片引用（可能已被修改，请刷新预览后重试）')
    updated = re.sub(r'[ \t]+\n', '\n', updated)
    updated = re.sub(r'\n{3,}', '\n\n', updated).strip()
    holder[key] = updated


def reorder_in_field(holder: dict, key: str, old_image: str, occurrence: int, direction: str):
    original = holder.get(key)
    if not isinstance(original, str):
        raise ValueError('目标字段不存在或不是文本')
    matches = list(IMAGE_RE.finditer(original))
    same = [i for i, m in enumerate(matches) if m.group(2).strip() == old_image]
    if occurrence < 0 or occurrence >= len(same):
        raise ValueError('没有找到要移动的图片引用（可能已被修改，请刷新预览后重试）')
    idx = same[occurrence]
    if direction == 'up':
        swap_idx = idx - 1
        if swap_idx < 0:
            raise ValueError('这已经是第一张图片')
    elif direction == 'down':
        swap_idx = idx + 1
        if swap_idx >= len(matches):
            raise ValueError('这已经是最后一张图片')
    else:
        raise ValueError('移动方向无效')
    a, b = matches[idx], matches[swap_idx]
    lo, hi = (a, b) if a.start() < b.start() else (b, a)
    updated = original[:lo.start()] + hi.group(0) + original[lo.end():hi.start()] + lo.group(0) + original[hi.end():]
    holder[key] = updated
    swapped_src = matches[swap_idx].group(2).strip()
    srcs = [m.group(2).strip() for m in matches]
    srcs[idx], srcs[swap_idx] = srcs[swap_idx], srcs[idx]
    new_occ = sum(1 for i in range(swap_idx + 1) if srcs[i] == old_image) - 1
    return swapped_src, max(0, new_occ)


def validate_target(target):
    if not isinstance(target, dict):
        raise ValueError('缺少替换目标信息')
    field = str(target.get('field') or '')
    if field not in ALLOWED_FIELDS:
        raise ValueError('替换位置类型无效')
    old_image = str(target.get('oldImage') or '').strip()
    if not old_image.startswith('images/') or '/' in old_image[len('images/'):] or '..' in old_image:
        raise ValueError('原图路径无效')
    try:
        occurrence = int(target.get('occurrence', 0))
    except (TypeError, ValueError):
        occurrence = -1
    if occurrence < 0:
        raise ValueError('图片序号无效')
    return field, old_image, occurrence


def locate_target(data: dict, target: dict):
    sections = data.get('sections')
    if not isinstance(sections, list):
        raise ValueError('源 JSON 结构异常')
    field = str(target.get('field') or '')
    try:
        si = int(target.get('sectionIndex'))
        if si < 0 or si >= len(sections):
            raise ValueError('题组序号越界')
        sec = sections[si]
        if field == 'sectionContent':
            return sec, 'content', f'sec{si}'
        qi = int(target.get('questionIndex'))
        questions = sec.get('questions') or []
        if qi < 0 or qi >= len(questions):
            raise ValueError('题目序号越界')
        q = questions[qi]
        qid = q.get('id', qi + 1)
        if field in ('content', 'answer', 'analysis'):
            return q, field, f'q{qid}_{field}'
        oi = int(target.get('optionIndex'))
        options = q.get('options') or []
        if oi < 0 or oi >= len(options):
            raise ValueError('选项序号越界')
        return options[oi], 'label', f"q{qid}_opt{options[oi].get('id', oi + 1)}"
    except TypeError as e:
        raise ValueError('目标位置参数无效') from e


def _history_dir(title: str) -> Path:
    return HISTORY_DIR / hashlib.sha1(title.encode('utf-8')).hexdigest()[:12]


def load_history(title: str):
    d = _history_dir(title)
    meta_path = d / 'meta.json'
    try:
        meta = json.loads(meta_path.read_text(encoding='utf-8'))
        entries = meta.get('entries') if isinstance(meta, dict) else None
        if not isinstance(entries, list):
            entries = []
    except Exception:
        entries = []
    return d, entries


def save_history(d: Path, entries: list):
    d.mkdir(parents=True, exist_ok=True)
    tmp = d / 'meta.json.tmp'
    tmp.write_text(json.dumps({'entries': entries}, ensure_ascii=False, indent=2), encoding='utf-8')
    tmp.replace(d / 'meta.json')


def push_history(title: str, action: str, label: str, snapshot_text: str,
                 old_image: str, new_image: str | None = None):
    d, entries = load_history(title)
    d.mkdir(parents=True, exist_ok=True)
    eid = f"{int(time.time() * 1000)}-{hashlib.sha1(time.time_ns().to_bytes(8, 'big')).hexdigest()[:6]}"
    (d / f'{eid}.json').write_text(snapshot_text, encoding='utf-8')
    entry = {
        'id': eid,
        'time': int(time.time() * 1000),
        'action': action,
        'label': label,
        'oldImage': old_image,
        'newImage': new_image,
    }
    entries.append(entry)
    while len(entries) > 30:
        old = entries.pop(0)
        try:
            (d / f"{old.get('id')}.json").unlink(missing_ok=True)
        except Exception:
            pass
    save_history(d, entries)
    return entry


def drop_last_history(title: str):
    d, entries = load_history(title)
    if not entries:
        return None
    entry = entries.pop()
    save_history(d, entries)
    try:
        (d / f"{entry.get('id')}.json").unlink(missing_ok=True)
    except Exception:
        pass
    return entry


def history_state(title: str) -> dict:
    _d, entries = load_history(title)
    last = entries[-1] if entries else None
    return {
        'count': len(entries),
        'canUndo': bool(entries),
        'last': ({'action': last.get('action'), 'label': last.get('label'), 'time': last.get('time')} if last else None),
    }


def regenerate_preview():
    result = subprocess.run(
        [NODE_BIN, str(PREVIEW_SCRIPT)],
        cwd=str(GXEXERCISE_DIR),
        capture_output=True,
        text=True,
        timeout=180,
    )
    if result.returncode != 0:
        tail = (result.stderr or result.stdout or '').strip()[-1500:]
        raise RuntimeError(f'预览重新生成失败：{tail}')


def _write_json(json_path: Path, data: dict):
    json_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def handle_replace(payload: dict) -> tuple[int, dict]:
    title = str(payload.get('title') or '').strip()
    paper = PAPERS.get(title)
    if not paper:
        return 400, {'ok': False, 'error': '未知试卷标题（不在 2024/2025 物理待复核清单中）'}
    try:
        page_index = int(payload.get('pageIndex', -1))
    except (TypeError, ValueError):
        return 400, {'ok': False, 'error': '页码参数无效'}
    rect = payload.get('rect')
    if not isinstance(rect, dict):
        return 400, {'ok': False, 'error': '缺少框选区域'}
    target = payload.get('target')
    try:
        _field, old_image, occurrence = validate_target(target)
    except ValueError as e:
        return 400, {'ok': False, 'error': str(e)}
    try:
        svg = make_region_svg(paper['pdf'], page_index, rect)
    except ValueError as e:
        return 400, {'ok': False, 'error': str(e)}
    except Exception as e:
        log('make svg error', repr(e))
        return 500, {'ok': False, 'error': f'从 PDF 提取区域失败：{e}'}

    with _regenerate_lock:
        json_path = paper['json']
        snapshot = json_path.read_text(encoding='utf-8')
        data = json.loads(snapshot)
        try:
            holder, key, q_label = locate_target(data, target)
        except ValueError as e:
            return 400, {'ok': False, 'error': str(e)}
        rand = hashlib.sha1(f'{time.time_ns()}|{title}|{q_label}'.encode()).hexdigest()[:6]
        filename = f"{sanitize_name_part(title)}_manual_{sanitize_name_part(q_label)}_{rand}.svg"
        images_dir = JSON_ROOT / 'images'
        new_file = images_dir / filename
        new_rel = f'images/{filename}'
        try:
            replace_in_field(holder, key, old_image, occurrence, new_rel)
        except ValueError as e:
            return 400, {'ok': False, 'error': str(e)}
        new_file.write_bytes(svg)
        _write_json(json_path, data)
        entry = push_history(title, 'replace', q_label, snapshot, old_image, new_rel)
        try:
            regenerate_preview()
        except Exception as e:
            log('regenerate failed, rolling back', repr(e))
            try:
                new_file.unlink(missing_ok=True)
            except Exception:
                pass
            try:
                json_path.write_text(snapshot, encoding='utf-8')
            except Exception:
                pass
            try:
                drop_last_history(title)
            except Exception:
                pass
            return 500, {'ok': False, 'error': str(e)}
        log(f"replaced {title} {q_label} {old_image} -> {new_rel} (svg {len(svg)} bytes)")
        return 200, {'ok': True, 'image': new_rel, 'title': title, 'target': q_label, 'history': history_state(title)}


def append_image_in_field(holder: dict, key: str, new_rel: str, field: str):
    original = holder.get(key)
    if original is None:
        original = ''
    if not isinstance(original, str):
        raise ValueError('目标字段不存在或不是文本')
    md = f'![]({new_rel})'
    if field == 'option':
        updated = (original.rstrip() + ' ' + md) if original.strip() else md
    else:
        updated = (original.rstrip() + '\n\n' + md) if original.strip() else md
    holder[key] = updated


def handle_add(payload: dict) -> tuple[int, dict]:
    title = str(payload.get('title') or '').strip()
    paper = PAPERS.get(title)
    if not paper:
        return 400, {'ok': False, 'error': '未知试卷标题（不在 2024/2025 物理待复核清单中）'}
    try:
        page_index = int(payload.get('pageIndex', -1))
    except (TypeError, ValueError):
        return 400, {'ok': False, 'error': '页码参数无效'}
    rect = payload.get('rect')
    if not isinstance(rect, dict):
        return 400, {'ok': False, 'error': '缺少框选区域'}
    target = payload.get('target')
    if not isinstance(target, dict):
        return 400, {'ok': False, 'error': '缺少添加目标信息'}
    field = str(target.get('field') or '')
    if field not in ALLOWED_FIELDS:
        return 400, {'ok': False, 'error': '添加位置类型无效'}
    try:
        svg = make_region_svg(paper['pdf'], page_index, rect)
    except ValueError as e:
        return 400, {'ok': False, 'error': str(e)}
    except Exception as e:
        log('make svg error (add)', repr(e))
        return 500, {'ok': False, 'error': f'从 PDF 提取区域失败：{e}'}

    with _regenerate_lock:
        json_path = paper['json']
        snapshot = json_path.read_text(encoding='utf-8')
        data = json.loads(snapshot)
        try:
            holder, key, q_label = locate_target(data, target)
            rand = hashlib.sha1(f'{time.time_ns()}|{title}|{q_label}|add'.encode()).hexdigest()[:6]
            filename = f"{sanitize_name_part(title)}_manual_add_{sanitize_name_part(q_label)}_{rand}.svg"
            new_file = JSON_ROOT / 'images' / filename
            new_rel = f'images/{filename}'
            append_image_in_field(holder, key, new_rel, field)
        except ValueError as e:
            return 400, {'ok': False, 'error': str(e)}
        new_file.write_bytes(svg)
        _write_json(json_path, data)
        push_history(title, 'add', q_label, snapshot, '', new_rel)
        try:
            regenerate_preview()
        except Exception as e:
            log('regenerate failed, rolling back add', repr(e))
            try:
                new_file.unlink(missing_ok=True)
            except Exception:
                pass
            try:
                json_path.write_text(snapshot, encoding='utf-8')
            except Exception:
                pass
            try:
                drop_last_history(title)
            except Exception:
                pass
            return 500, {'ok': False, 'error': str(e)}
        log(f"added image {title} {q_label} -> {new_rel} (svg {len(svg)} bytes)")
        return 200, {'ok': True, 'image': new_rel, 'title': title, 'target': q_label, 'history': history_state(title)}


def handle_delete(payload: dict) -> tuple[int, dict]:
    title = str(payload.get('title') or '').strip()
    paper = PAPERS.get(title)
    if not paper:
        return 400, {'ok': False, 'error': '未知试卷标题（不在 2024/2025 物理待复核清单中）'}
    target = payload.get('target')
    try:
        _field, old_image, occurrence = validate_target(target)
    except ValueError as e:
        return 400, {'ok': False, 'error': str(e)}
    with _regenerate_lock:
        json_path = paper['json']
        snapshot = json_path.read_text(encoding='utf-8')
        data = json.loads(snapshot)
        try:
            holder, key, q_label = locate_target(data, target)
            delete_in_field(holder, key, old_image, occurrence)
        except ValueError as e:
            return 400, {'ok': False, 'error': str(e)}
        _write_json(json_path, data)
        push_history(title, 'delete', q_label, snapshot, old_image, None)
        try:
            regenerate_preview()
        except Exception as e:
            log('regenerate failed, rolling back delete', repr(e))
            try:
                json_path.write_text(snapshot, encoding='utf-8')
            except Exception:
                pass
            try:
                drop_last_history(title)
            except Exception:
                pass
            return 500, {'ok': False, 'error': str(e)}
        log(f"deleted image {title} {q_label} {old_image}")
        return 200, {'ok': True, 'title': title, 'target': q_label, 'deleted': old_image, 'history': history_state(title)}


def handle_undo(payload: dict) -> tuple[int, dict]:
    title = str(payload.get('title') or '').strip()
    paper = PAPERS.get(title)
    if not paper:
        return 400, {'ok': False, 'error': '未知试卷标题（不在 2024/2025 物理待复核清单中）'}
    with _regenerate_lock:
        d, entries = load_history(title)
        if not entries:
            return 400, {'ok': False, 'error': '没有可撤回的操作'}
        last = entries[-1]
        snapshot_path = d / f"{last.get('id')}.json"
        if not snapshot_path.is_file():
            return 500, {'ok': False, 'error': '撤回快照缺失，无法撤回'}
        json_path = paper['json']
        current_text = json_path.read_text(encoding='utf-8')
        restore_text = snapshot_path.read_text(encoding='utf-8')
        json_path.write_text(restore_text, encoding='utf-8')
        try:
            regenerate_preview()
        except Exception as e:
            log('regenerate failed, rolling back undo', repr(e))
            try:
                json_path.write_text(current_text, encoding='utf-8')
            except Exception:
                pass
            return 500, {'ok': False, 'error': str(e)}
        entries.pop()
        save_history(d, entries)
        try:
            snapshot_path.unlink(missing_ok=True)
        except Exception:
            pass
        # 撤回替换/添加时清理那次新生成且已不再被引用的 manual SVG
        if last.get('action') in ('replace', 'add'):
            new_image = str(last.get('newImage') or '')
            if new_image.startswith('images/') and '_manual_' in new_image and new_image not in restore_text:
                try:
                    (JSON_ROOT / new_image).unlink(missing_ok=True)
                except Exception:
                    pass
        log(f"undid {last.get('action')} {title} {last.get('label')}")
        return 200, {
            'ok': True, 'title': title,
            'undone': {'action': last.get('action'), 'label': last.get('label')},
            'history': history_state(title),
        }


def handle_reorder(payload: dict) -> tuple[int, dict]:
    title = str(payload.get('title') or '').strip()
    paper = PAPERS.get(title)
    if not paper:
        return 400, {'ok': False, 'error': '未知试卷标题（不在 2024/2025 物理待复核清单中）'}
    target = payload.get('target')
    try:
        _field, old_image, occurrence = validate_target(target)
    except ValueError as e:
        return 400, {'ok': False, 'error': str(e)}
    direction = str(payload.get('direction') or '').strip()
    if direction not in ('up', 'down'):
        return 400, {'ok': False, 'error': '移动方向无效'}
    with _regenerate_lock:
        json_path = paper['json']
        snapshot = json_path.read_text(encoding='utf-8')
        data = json.loads(snapshot)
        try:
            holder, key, q_label = locate_target(data, target)
            swapped, new_occ = reorder_in_field(holder, key, old_image, occurrence, direction)
        except ValueError as e:
            return 400, {'ok': False, 'error': str(e)}
        _write_json(json_path, data)
        push_history(title, 'reorder', q_label, snapshot, old_image, None)
        try:
            regenerate_preview()
        except Exception as e:
            log('regenerate failed, rolling back reorder', repr(e))
            try:
                json_path.write_text(snapshot, encoding='utf-8')
            except Exception:
                pass
            try:
                drop_last_history(title)
            except Exception:
                pass
            return 500, {'ok': False, 'error': str(e)}
        log(f"reordered {title} {q_label} {old_image} {direction} (swapped with {swapped})")
        return 200, {'ok': True, 'title': title, 'target': q_label, 'direction': direction,
                     'swappedWith': swapped, 'newOccurrence': new_occ, 'history': history_state(title)}


def handle_history(title: str) -> tuple[int, dict]:
    title = str(title or '').strip()
    if title not in PAPERS:
        return 400, {'ok': False, 'error': '未知试卷标题'}
    return 200, {'ok': True, 'title': title, 'history': history_state(title)}


class Handler(BaseHTTPRequestHandler):
    server_version = 'PhysicsFigureServer/1.0'

    def log_message(self, fmt, *args):
        log('http', self.address_string(), fmt % args)

    def _send(self, status: int, headers: dict, body: bytes):
        self.send_response(status)
        for k, v in headers.items():
            self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

    def _json(self, status: int, obj: dict):
        self._send(status, *json_bytes(obj, status)[1:])

    def do_GET(self):
        try:
            parsed = urllib.parse.urlparse(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            if parsed.path == '/api/health':
                return self._json(200, {'ok': True, 'service': 'physics-figure-review', 'papers': len(PAPERS)})
            if parsed.path == '/api/paper':
                title = (qs.get('title') or [''])[0].strip()
                paper = PAPERS.get(title)
                if not paper:
                    return self._json(404, {'ok': False, 'error': '未知试卷'})
                with fitz.open(paper['pdf']) as doc:
                    if len(doc) < 1:
                        return self._json(500, {'ok': False, 'error': 'PDF 没有页面'})
                    r = doc[0].rect
                    self._json(200, {'ok': True, 'title': title, 'pages': len(doc),
                                     'pageWidth': r.width, 'pageHeight': r.height})
                return
            if parsed.path == '/api/history':
                title = (qs.get('title') or [''])[0].strip()
                status, result = handle_history(title)
                return self._json(status, result)
            if parsed.path == '/api/page':
                title = (qs.get('title') or [''])[0].strip()
                paper = PAPERS.get(title)
                if not paper:
                    return self._json(404, {'ok': False, 'error': '未知试卷'})
                try:
                    page_index = int((qs.get('page') or ['0'])[0])
                    dpi = int((qs.get('dpi') or ['150'])[0])
                except ValueError:
                    return self._json(400, {'ok': False, 'error': '页码或 DPI 参数无效'})
                if dpi < 30 or dpi > 300:
                    return self._json(400, {'ok': False, 'error': 'DPI 超出范围'})
                try:
                    png = render_page_png(paper, page_index, dpi)
                except ValueError as e:
                    return self._json(400, {'ok': False, 'error': str(e)})
                headers = {
                    'Content-Type': 'image/png',
                    'Content-Length': str(len(png)),
                    'Cache-Control': 'private, max-age=86400',
                    'X-Content-Type-Options': 'nosniff',
                }
                return self._send(200, headers, png)
            return self._json(404, {'ok': False, 'error': 'not found'})
        except Exception as e:
            log('GET error', repr(e))
            return self._json(500, {'ok': False, 'error': str(e)})

    def do_POST(self):
        try:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path not in ('/api/replace', '/api/delete', '/api/add', '/api/reorder', '/api/undo'):
                return self._json(404, {'ok': False, 'error': 'not found'})
            if not check_key(self.headers.get('X-Figure-Key')):
                return self._json(401, {'ok': False, 'error': '插图替换口令错误或未提供'})
            length = int(self.headers.get('Content-Length') or '0')
            if length <= 0 or length > 64 * 1024:
                return self._json(413, {'ok': False, 'error': '请求体过大或为空'})
            raw = self.rfile.read(length)
            try:
                payload = json.loads(raw.decode('utf-8'))
            except Exception:
                return self._json(400, {'ok': False, 'error': '请求不是合法 JSON'})
            if parsed.path == '/api/delete':
                status, result = handle_delete(payload)
            elif parsed.path == '/api/add':
                status, result = handle_add(payload)
            elif parsed.path == '/api/reorder':
                status, result = handle_reorder(payload)
            elif parsed.path == '/api/undo':
                status, result = handle_undo(payload)
            else:
                status, result = handle_replace(payload)
            return self._json(status, result)
        except Exception as e:
            log('POST error', repr(e))
            return self._json(500, {'ok': False, 'error': str(e)})


def main():
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    log(f'physics figure server listening on http://{HOST}:{PORT}')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
