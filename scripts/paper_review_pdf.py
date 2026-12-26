#!/usr/bin/env python3
"""试卷人工审核工作流用 PDF 工具（由 Next API 调用）：
  meta <pdf>                               -> JSON {pages,width,height}
  page <pdf> <pageIndex> <dpi>             -> PNG 写到 stdout
  crop <pdf> <pageIndex> <x0> <y0> <x1> <y1> (百分比 0-100) -> SVG 写到 stdout
crop 会按 PDF 实际绘制对象包围盒自动裁掉空白（位图/矢量/文字转曲，SVG 约 4px/pt 显示）。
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

CONTENT_OP_KINDS = {'fill-text', 'stroke-text', 'fill-path', 'stroke-path', 'fill-image', 'fill-shade'}
PAD_PT = 2.0
SCALE = 4.0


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
            head = m.group(0)
            wm = re.search(r'\bwidth="([0-9.]+)(?:pt|px)?"', head)
            hm = re.search(r'\bheight="([0-9.]+)(?:pt|px)?"', head)
            if wm and hm:
                wpt, hpt = float(wm.group(1)), float(hm.group(1))
                new_w = max(1, round(wpt * SCALE))
                new_h = max(1, round(hpt * SCALE))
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
