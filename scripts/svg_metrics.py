#!/usr/bin/env python3
"""SVG 图片显示尺寸统一工具。

背景：自动解析与人工框选裁剪输出的 SVG 根节点 width/height 使用了不同的 px/pt 比例
（例如自动约 2.7px/pt、人工 4px/pt、自动 PNG 按原始像素约 1.3px/pt），
导致同一张图在页面上忽大忽小，低分辨率嵌入位图被放大后发虚。

统一规则（按 CA Studio Gemini 方案）：
- 物理基准 K = 1.35 px/pt（约 97 DPI，接近网页 1:1 物理尺寸）；
- 纯矢量 SVG：S = 1.35；
- 纯嵌入位图 SVG：S = min(1.35, 位图有效像素密度 rho)，保证位图 1:1 不被放大；
- 位图 + 矢量混合 SVG：S = clamp(min(1.35, rho * 1.25), 1.0, 1.35)；
- 保留 viewBox 不变，只改写根节点 width / height。
"""
import base64
import math
import re
import struct
import xml.etree.ElementTree as ET

K_BASE = 1.35
MAX_MIXED_FACTOR = 1.25


def _local(tag):
    return tag.rsplit('}', 1)[-1] if '}' in tag else tag


def _num(v):
    if v is None:
        return None
    m = re.match(r'\s*([0-9]*\.?[0-9]+)', str(v))
    return float(m.group(1)) if m else None


def _mat_mul(A, B):
    a1, b1, c1, d1, e1, f1 = A
    a2, b2, c2, d2, e2, f2 = B
    return (
        a1 * a2 + b1 * c2, a1 * b2 + b1 * d2,
        c1 * a2 + d1 * c2, c1 * b2 + d1 * d2,
        e1 * a2 + f1 * c2 + e2, e1 * b2 + f1 * d2 + f2,
    )


def _parse_transform(s):
    M = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
    if not s:
        return M
    for m in re.finditer(r'(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)', s):
        fn = m.group(1)
        nums = [float(x) for x in re.findall(r'[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?', m.group(2))]
        if fn == 'matrix' and len(nums) == 6:
            T = tuple(nums)
        elif fn == 'translate' and nums:
            T = (1.0, 0.0, 0.0, 1.0, nums[0], nums[1] if len(nums) > 1 else 0.0)
        elif fn == 'scale' and nums:
            sx = nums[0]
            sy = nums[1] if len(nums) > 1 else sx
            T = (sx, 0.0, 0.0, sy, 0.0, 0.0)
        elif fn == 'rotate' and nums:
            a = math.radians(nums[0])
            ca, sa = math.cos(a), math.sin(a)
            if len(nums) >= 3:
                cx, cy = nums[1], nums[2]
                T = _mat_mul(_mat_mul((1, 0, 0, 1, cx, cy), (ca, sa, -sa, ca, 0, 0)), (1, 0, 0, 1, -cx, -cy))
            else:
                T = (ca, sa, -sa, ca, 0.0, 0.0)
        elif fn == 'skewX' and nums:
            T = (1.0, 0.0, math.tan(math.radians(nums[0])), 1.0, 0.0, 0.0)
        elif fn == 'skewY' and nums:
            T = (1.0, math.tan(math.radians(nums[0])), 0.0, 1.0, 0.0, 0.0)
        else:
            continue
        M = _mat_mul(M, T)
    return M


def _data_uri_size(href):
    if not href:
        return None
    m = re.search(r'data:image/(png|jpeg|jpg|webp);base64,([^"\']+)', href, re.I)
    if not m:
        return None
    try:
        raw = base64.b64decode(m.group(2))
    except Exception:
        return None
    if raw[:8] == b'\x89PNG\r\n\x1a\n' and len(raw) >= 24:
        w, h = struct.unpack('>II', raw[16:24])
        return (w, h)
    if raw[:2] == b'\xff\xd8':
        i = 2
        while i + 9 < len(raw):
            if raw[i] != 0xFF:
                i += 1
                continue
            marker = raw[i + 1]
            if marker in (0xD8, 0xD9):
                i += 2
                continue
            if i + 4 > len(raw):
                break
            seglen = struct.unpack('>H', raw[i + 2:i + 4])[0]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF) and i + 9 <= len(raw):
                h, w = struct.unpack('>HH', raw[i + 5:i + 9])
                return (w, h)
            i += 2 + seglen
    return None


def _is_white(color):
    if color is None:
        return False
    c = color.strip().lower()
    return c in ('#fff', '#ffffff', 'white', 'rgb(255,255,255)') or c.startswith('rgba(255,255,255')


def _visible_shape(el):
    tag = _local(el.tag)
    if tag == 'path':
        d = (el.get('d') or '').strip()
        if not d:
            return False
        fill = el.get('fill')
        stroke = el.get('stroke')
        if fill == 'none' and stroke in (None, 'none'):
            return False
        if _is_white(fill) and (stroke in (None, 'none') or _is_white(stroke)):
            return False
        return True
    if tag in ('rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline'):
        fill = el.get('fill')
        stroke = el.get('stroke')
        if fill == 'none' and stroke in (None, 'none'):
            return False
        if tag == 'rect' and (_is_white(fill) or (fill in (None, 'none') and stroke in (None, 'none'))):
            return False
        return True
    if tag == 'text':
        return bool(''.join(el.itertext()).strip())
    return False


def analyze_svg(svg_text):
    """返回 {vw,vh,kind,S,rho,new_w,new_h,old_w,old_h}；解析失败返回 None。"""
    root = ET.fromstring(svg_text)
    vb = root.get('viewBox')
    if vb:
        nums = [float(x) for x in re.findall(r'[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?', vb)]
        if len(nums) < 4:
            return None
        vx, vy, vw, vh = nums[:4]
    else:
        vw = _num(root.get('width'))
        vh = _num(root.get('height'))
        if not vw or not vh:
            return None
    if vw <= 0 or vh <= 0:
        return None

    id_map = {}
    for el in root.iter():
        eid = el.get('id')
        if eid:
            id_map[eid] = el

    images = []
    has_vector = False

    def use_is_visible(el):
        href = el.get('{http://www.w3.org/1999/xlink}href') or el.get('href') or ''
        if not href.startswith('#'):
            return False
        tgt = id_map.get(href[1:])
        if tgt is None:
            return False
        if _visible_shape(tgt):
            return True
        return _local(tgt.tag) in ('svg', 'g', 'symbol') and any(_visible_shape(c) for c in tgt.iter())

    def walk(el, ctm):
        nonlocal has_vector
        tag = _local(el.tag)
        if tag in ('defs', 'clipPath', 'mask', 'pattern', 'marker', 'linearGradient', 'radialGradient'):
            return
        ctm2 = _mat_mul(ctm, _parse_transform(el.get('transform')))
        if tag == 'image':
            iw = _num(el.get('width'))
            ih = _num(el.get('height'))
            href = el.get('{http://www.w3.org/1999/xlink}href') or el.get('href') or ''
            px = _data_uri_size(href)
            if px is None and iw and ih:
                px = (int(iw), int(ih))
            if iw and ih and px:
                sx = math.hypot(ctm2[0], ctm2[1])
                sy = math.hypot(ctm2[2], ctm2[3])
                disp_w = iw * sx
                disp_h = ih * sy
                cands = []
                if disp_w > 0 and px[0] > 0:
                    cands.append(px[0] / disp_w)
                if disp_h > 0 and px[1] > 0:
                    cands.append(px[1] / disp_h)
                if cands:
                    images.append({'rho': min(cands), 'area': abs(disp_w * disp_h)})
        elif tag == 'use':
            if use_is_visible(el):
                has_vector = True
        elif _visible_shape(el):
            has_vector = True
        for child in list(el):
            walk(child, ctm2)

    walk(root, (1.0, 0.0, 0.0, 1.0, 0.0, 0.0))
    images.sort(key=lambda x: x['area'], reverse=True)
    primary = images[0] if images else None
    has_image = primary is not None

    if not has_image:
        kind = 'vector'
        S = K_BASE
    elif not has_vector:
        kind = 'bitmap'
        S = min(K_BASE, primary['rho'])
    else:
        kind = 'mixed'
        S = max(1.0, min(K_BASE, primary['rho'] * MAX_MIXED_FACTOR))

    new_w = max(1, int(round(vw * S)))
    new_h = max(1, int(round(vh * S)))
    return {
        'vw': vw, 'vh': vh, 'kind': kind, 'S': S,
        'rho': primary['rho'] if primary else None,
        'new_w': new_w, 'new_h': new_h,
        'old_w': _num(root.get('width')), 'old_h': _num(root.get('height')),
    }


def rewrite_svg_size(svg_text, new_w, new_h):
    m = re.search(r'<svg\b[^>]*>', svg_text)
    if not m:
        return svg_text
    head = m.group(0)
    head2 = re.sub(r'\bwidth="[^"]*"', f'width="{new_w}"', head, count=1)
    head2 = re.sub(r'\bheight="[^"]*"', f'height="{new_h}"', head2, count=1)
    if 'width=' not in head2:
        head2 = head2.replace('<svg', f'<svg width="{new_w}"', 1)
    if 'height=' not in head2:
        head2 = head2.replace('<svg', f'<svg height="{new_h}"', 1)
    return svg_text.replace(head, head2, 1)


def normalize_svg_text(svg_text):
    """规范化 SVG 根节点 width/height；返回 (new_svg_text, info)。解析失败时抛异常。"""
    info = analyze_svg(svg_text)
    if not info:
        return svg_text, None
    old_w, old_h = info['old_w'], info['old_h']
    if old_w is not None and old_h is not None and abs(old_w - info['new_w']) <= 0.5 and abs(old_h - info['new_h']) <= 0.5:
        return svg_text, info
    return rewrite_svg_size(svg_text, info['new_w'], info['new_h']), info


if __name__ == '__main__':
    import json
    import sys
    for path in sys.argv[1:]:
        text = open(path, encoding='utf-8', errors='ignore').read()
        _, info = normalize_svg_text(text)
        print(path, json.dumps(info, ensure_ascii=False))
