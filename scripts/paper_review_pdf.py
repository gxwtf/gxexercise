#!/usr/bin/env python3
"""试卷人工审核工作流用 PDF 工具（由 Next API 调用）：
  meta <pdf>                               -> JSON {pages,width,height}
  page <pdf> <pageIndex> <dpi>             -> PNG 写到 stdout
  crop <pdf> <pageIndex> <x0> <y0> <x1> <y1> (百分比 0-100) -> SVG 写到 stdout
crop 会按 PDF 实际绘制对象包围盒自动裁掉空白（位图/矢量/文字转曲；输出 SVG 的显示尺寸由
scripts/svg_metrics.py 按统一规则计算，避免与自动提取图差距过大或把低清位图放大发虚）。
"""
import json
import math
import re
import sys

try:
    import pymupdf as fitz
except Exception:
    try:
        import fitz  # type: ignore
    except Exception as e:
        print(json.dumps({"ok": False, "error": f"PyMuPDF 不可用: {e}"}), file=sys.stderr)
        sys.exit(1)

from svg_metrics import normalize_svg_text

CONTENT_OP_KINDS = {'fill-text', 'stroke-text', 'fill-path', 'stroke-path', 'fill-image', 'fill-shade'}
PAD_PT = 2.0


def content_bbox(page, clip):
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
        if not all(math.isfinite(v) for v in (r.x0, r.y0, r.x1, r.y1)):
            continue
        pr = page.rect
        if r.x0 < pr.x0 - 200 or r.y0 < pr.y0 - 200 or r.x1 > pr.x1 + 200 or r.y1 > pr.y1 + 200:
            continue
        r = fitz.Rect(r.x0 - 0.5, r.y0 - 0.5, r.x1 + 0.5, r.y1 + 0.5)
        if not r.intersects(clip):
            continue
        inter = r & clip
        if inter.is_empty:
            continue
        union = inter if union is None else union | inter
    return union


def _is_background_drawing(d, page_rect):
    """跳过整页白底/边框等背景绘制，避免框选任意位置都被扩到整页。"""
    rect = fitz.Rect(d.get('rect', (0, 0, 0, 0)))
    fill = d.get('fill')
    color = d.get('color')
    if fill and not color and all(c >= 0.98 for c in fill):
        return True
    if rect.width >= page_rect.width * 0.98 and rect.height >= page_rect.height * 0.98 and not color:
        return True
    return False


def expand_clip_to_full_elements(page, clip):
    """框选区域选中「所有与选区相交的元素」，并把每个元素完整包围盒并入裁剪范围。

    例如只框选了图片的一部分，也会把整张图片完整加进去；矢量路径、文字词同理。
    返回 None 表示选区没有命中任何元素。
    """
    page_rect = page.rect
    selected = []
    clip = fitz.Rect(clip)

    def hit(r):
        try:
            inter = clip & r
        except Exception:
            return False
        return (not inter.is_empty) and inter.get_area() > 0.01

    # 1) 位图：命中局部 → 整张图
    try:
        for info in page.get_image_info(xrefs=True):
            r = fitz.Rect(info.get('bbox', (0, 0, 0, 0)))
            if r.is_empty or r.is_infinite:
                continue
            if hit(r):
                selected.append(r & page_rect)
    except Exception:
        pass

    # 2) 矢量绘制元素：命中局部 → 整条路径的包围盒
    try:
        for d in page.get_drawings():
            r = fitz.Rect(d.get('rect', (0, 0, 0, 0)))
            if r.is_empty or r.is_infinite or _is_background_drawing(d, page_rect):
                continue
            if hit(r):
                selected.append(r & page_rect)
    except Exception:
        pass

    # 3) 文字：按词粒度命中（框到某个词的一部分 → 整个词）
    try:
        for w in page.get_text('words'):
            if len(w) < 5 or not str(w[4]).strip():
                continue
            r = fitz.Rect(w[0], w[1], w[2], w[3])
            if r.is_empty or r.is_infinite:
                continue
            if hit(r):
                selected.append(r & page_rect)
    except Exception:
        pass

    selected = [r for r in selected if not r.is_empty and not r.is_infinite and r.width > 0 and r.height > 0]
    if not selected:
        return None
    union = fitz.Rect(selected[0])
    for r in selected[1:]:
        union |= r
    union &= page_rect
    if union.is_empty or union.width < 2 or union.height < 2:
        return None
    return union


def make_crop_svg(pdf_path, page_index, x0, y0, x1, y1):
    if not all(0 <= v <= 100 for v in (x0, y0, x1, y1)):
        raise ValueError('框选坐标必须位于 0–100')
    if not (x1 > x0 and y1 > y0):
        raise ValueError('框选区域不能为空')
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
        if page.rotation == 0:
            snapped = expand_clip_to_full_elements(page, clip)
            if snapped is not None:
                clip = snapped
            else:
                content = content_bbox(page, clip)
                if content is None:
                    raise ValueError('框选区域内没有检测到可提取的图片/矢量/文字，请重新框选')
                trimmed = fitz.Rect(content.x0 - PAD_PT, content.y0 - PAD_PT, content.x1 + PAD_PT, content.y1 + PAD_PT) & clip
                if trimmed.width >= 2 and trimmed.height >= 2:
                    clip = trimmed
        with fitz.open() as tmp:
            tmp.insert_pdf(doc, from_page=page_index, to_page=page_index, links=False, annots=False, widgets=False)
            copy = tmp[0]
            copy.set_rotation(0)
            box = clip * page.derotation_matrix
            copy.clip_to_rect(box)
            origin = copy.cropbox_position
            copy.set_cropbox(box + (origin.x, origin.y, origin.x, origin.y))
            copy.set_rotation(page.rotation)
            svg = copy.get_svg_image(text_as_path=True)
            if len(svg.encode('utf-8')) > 8 * 1024 * 1024:
                raise ValueError('框选区域内容过大，请缩小范围')
            m = re.search(r'<svg\b[^>]*>', svg)
            if not m:
                raise ValueError('生成的 SVG 无效')
            try:
                svg, _ = normalize_svg_text(svg)
            except Exception:
                # 极端情况下按物理尺寸兜底（1.35 px/pt）
                head = m.group(0)
                wm = re.search(r'\bwidth="([0-9.]+)(?:pt|px)?"', head)
                hm = re.search(r'\bheight="([0-9.]+)(?:pt|px)?"', head)
                if wm and hm:
                    wpt, hpt = float(wm.group(1)), float(hm.group(1))
                    new_w = max(1, round(wpt * 1.35))
                    new_h = max(1, round(hpt * 1.35))
                    new_head = re.sub(r'\bwidth="[^"]*"', f'width="{new_w}"', head, count=1)
                    new_head = re.sub(r'\bheight="[^"]*"', f'height="{new_h}"', new_head, count=1)
                    svg = svg.replace(head, new_head, 1)
            return svg.encode('utf-8')


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'meta':
        with fitz.open(sys.argv[2]) as doc:
            r = doc[0].rect if len(doc) else fitz.Rect(0, 0, 0, 0)
            print(json.dumps({'ok': True, 'pages': len(doc), 'width': r.width, 'height': r.height}))
        return
    if cmd == 'page':
        pdf = sys.argv[2]
        page_index = int(sys.argv[3])
        dpi = int(sys.argv[4])
        with fitz.open(pdf) as doc:
            if page_index < 0 or page_index >= len(doc):
                raise ValueError('页码越界')
            zoom = dpi / 72.0
            pix = doc[page_index].get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
            sys.stdout.buffer.write(pix.tobytes('png'))
        return
    if cmd == 'crop':
        pdf = sys.argv[2]
        page_index = int(sys.argv[3])
        x0, y0, x1, y1 = map(float, sys.argv[4:8])
        data = make_crop_svg(pdf, page_index, x0, y0, x1, y1)
        sys.stdout.buffer.write(data)
        return
    raise ValueError('未知命令')


if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        print(json.dumps({'ok': False, 'error': str(e)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
