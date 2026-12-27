#!/usr/bin/env python3
"""一次性/可重复执行的 SVG 显示尺寸归一化脚本。

用法：
  python3 scripts/normalize_exam_svgs.py [--dry-run] [--no-backup] [目录...]
默认扫描 /home/gxwtf/jingshibang/output_docx_to_md 下全部 .svg，
按 scripts/svg_metrics.py 的统一规则改写根节点 width/height（viewBox 不动）。
写入前会把原文件备份到 ~/backups/exam-svg-normalize-<时间戳>/（保留相对路径）。
"""
import argparse
import json
import os
import shutil
import sys
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from svg_metrics import normalize_svg_text  # noqa: E402

DEFAULT_ROOT = '/home/gxwtf/jingshibang/output_docx_to_md'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--no-backup', action='store_true')
    ap.add_argument('roots', nargs='*', default=[DEFAULT_ROOT])
    args = ap.parse_args()

    files = []
    for root in args.roots:
        if os.path.isfile(root) and root.endswith('.svg'):
            files.append(root)
            continue
        for dp, _, fns in os.walk(root):
            for fn in fns:
                if fn.endswith('.svg'):
                    files.append(os.path.join(dp, fn))

    stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
    backup_root = os.path.expanduser(f'~/backups/exam-svg-normalize-{stamp}')
    stats = {'total': len(files), 'changed': 0, 'unchanged': 0, 'error': 0, 'kinds': {}}
    report = []

    for path in files:
        try:
            raw = open(path, encoding='utf-8', errors='ignore').read()
            new_svg, info = normalize_svg_text(raw)
            if info is None:
                stats['error'] += 1
                report.append({'path': path, 'status': 'parse_fail'})
                continue
            kind = info['kind']
            stats['kinds'][kind] = stats['kinds'].get(kind, 0) + 1
            if new_svg == raw:
                stats['unchanged'] += 1
                continue
            stats['changed'] += 1
            item = {
                'path': path, 'status': 'changed', 'kind': kind,
                'old': [info['old_w'], info['old_h']],
                'new': [info['new_w'], info['new_h']],
                'rho': info['rho'], 'scale': info['S'],
            }
            report.append(item)
            if not args.dry_run:
                if not args.no_backup:
                    rel = os.path.relpath(path, os.path.commonpath([path, DEFAULT_ROOT]) if path.startswith(DEFAULT_ROOT) else '/')
                    dst = os.path.join(backup_root, rel)
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    if not os.path.exists(dst):
                        shutil.copy2(path, dst)
                with open(path, 'w', encoding='utf-8') as f:
                    f.write(new_svg)
        except Exception as e:
            stats['error'] += 1
            report.append({'path': path, 'status': 'error', 'error': str(e)})

    print(json.dumps(stats, ensure_ascii=False, indent=2))
    if not args.dry_run and not args.no_backup and stats['changed']:
        print('backup:', backup_root)
    out = '/tmp/svg-normalize-report.json'
    try:
        with open(out, 'w', encoding='utf-8') as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
        print('report:', out)
    except Exception:
        pass


if __name__ == '__main__':
    main()
