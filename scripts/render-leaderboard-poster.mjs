#!/usr/bin/env node
/**
 * 广学榜海报生成器：年度 / 月度 / 周度榜单（勤学榜 + 卓越榜 TOP 10）。
 *
 * 设计模板固定（广学红封面 + 双榜卡片），只替换周期、榜单数据与头像。
 * 数据口径与站内 /leaderboard 完全一致：
 *   - 周期按北京时间计算：周榜周一 00:00 起，月榜每月 1 日起，年榜每年 1 月 1 日起；
 *   - 勤学榜按周期内作答过的题目数排名（同一道题只计 1 道）；
 *   - 卓越榜按周期内每题最高得分累加排名（未判分题目暂不计分）。
 *
 * 用法（在题库仓库根运行）：
 *   node scripts/render-leaderboard-poster.mjs --period year
 *   node scripts/render-leaderboard-poster.mjs --period month
 *   node scripts/render-leaderboard-poster.mjs --period month --start 2026-11-01
 *   node scripts/render-leaderboard-poster.mjs --period week
 *   node scripts/render-leaderboard-poster.mjs --period week --start 2026-12-21
 *
 * 选项：
 *   --period <year|month|week>  榜单类型，默认 month
 *   --start <YYYY-MM-DD>        任选周期内的一天（缺省为当前周期）；周榜/月榜自动归一到周一/月初
 *   --out <file>                输出 PNG 路径，默认 ~/gxexercise-<annual|month|week>-leaderboard-<期次>.png
 *   --limit <n>                 每榜人数，默认 10（模板按 10 行设计，改大会截断）
 *   --no-avatar                 不下载头像，用首字色块代替（无网络时用）
 *   --help                      显示本说明
 *
 * 依赖：psql（读 DATABASE_URL，从仓库 .env 加载）、~/e2e-tools 的 playwright-core、
 * /usr/bin/microsoft-edge。字体用仓库内的 @fontsource-variable/noto-serif-sc。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { execFileSync } from "node:child_process"
import path from "node:path"
import os from "node:os"

const require = createRequire(import.meta.url)
const REPO_ROOT = path.resolve(import.meta.dirname, "..")
const E2E_TOOLS = process.env.E2E_TOOLS || path.join(os.homedir(), "e2e-tools")
const DAY_MS = 86_400_000
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000

/* ------------------------------------------------------------------ 参数 */

function parseArgs(argv) {
  const opts = {
    period: "month",
    start: null,
    out: null,
    limit: 10,
    avatars: true,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => {
      const v = argv[i + 1]
      if (v === undefined || v.startsWith("--")) throw new Error(`${arg} 缺少取值`)
      i += 1
      return v
    }
    switch (arg) {
      case "--period": opts.period = next(); break
      case "--start": opts.start = next(); break
      case "--out": opts.out = next(); break
      case "--limit": opts.limit = Number(next()); break
      case "--no-avatar": opts.avatars = false; break
      case "-h": case "--help": opts.help = true; break
      default:
        if (arg === "--") break
        throw new Error(`未知参数 ${arg}（--help 看用法）`)
    }
  }
  if (!["year", "month", "week"].includes(opts.period)) {
    throw new Error(`--period 只能是 year / month / week，收到 ${opts.period}`)
  }
  if (!Number.isInteger(opts.limit) || opts.limit < 1 || opts.limit > 10) {
    throw new Error("--limit 取 1–10 的整数（模板按 10 行设计）")
  }
  return opts
}

/* ------------------------------------------------------------------ 周期 */

function parseDateKey(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key))
  if (!m) return null
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null
  return { y, mo, d }
}

/** 北京时间的日期键 YYYY-MM-DD */
function beijingDateKey(date) {
  return new Date(date.getTime() + TZ_OFFSET_MS).toISOString().slice(0, 10)
}

function formatBeijingDate(date) {
  return beijingDateKey(date).replace(/-/g, ".")
}

function periodRange(period, now = new Date()) {
  if (period === "year") {
    const local = new Date(now.getTime() + TZ_OFFSET_MS)
    const y = local.getUTCFullYear()
    return {
      start: new Date(Date.UTC(y, 0, 1) - TZ_OFFSET_MS),
      end: new Date(Date.UTC(y + 1, 0, 1) - TZ_OFFSET_MS),
    }
  }
  const local = new Date(now.getTime() + TZ_OFFSET_MS)
  const y = local.getUTCFullYear()
  const m = local.getUTCMonth()
  const d = local.getUTCDate()
  if (period === "month") {
    return {
      start: new Date(Date.UTC(y, m, 1) - TZ_OFFSET_MS),
      end: new Date(Date.UTC(y, m + 1, 1) - TZ_OFFSET_MS),
    }
  }
  const dow = local.getUTCDay()
  const diffToMonday = (dow + 6) % 7
  const startLocal = Date.UTC(y, m, d - diffToMonday)
  return {
    start: new Date(startLocal - TZ_OFFSET_MS),
    end: new Date(startLocal + 7 * DAY_MS - TZ_OFFSET_MS),
  }
}

/** 把 --start（周期内任意一天）归一化到该周期的起始键；缺省取当前周期 */
function resolvePeriod(opts, now = new Date()) {
  if (!opts.start) {
    const range = periodRange(opts.period, now)
    return { start: range.start, end: range.end }
  }
  const p = parseDateKey(opts.start)
  if (!p) throw new Error(`--start 需要 YYYY-MM-DD，收到 ${opts.start}`)
  if (opts.period === "year") {
    return {
      start: new Date(Date.UTC(p.y, 0, 1) - TZ_OFFSET_MS),
      end: new Date(Date.UTC(p.y + 1, 0, 1) - TZ_OFFSET_MS),
    }
  }
  // 取该日北京时间中午，交给 periodRange 归一化到周一 / 月初
  const noon = new Date(Date.UTC(p.y, p.mo - 1, p.d, 12) - TZ_OFFSET_MS)
  const range = periodRange(opts.period, noon)
  return { start: range.start, end: range.end }
}

/* ------------------------------------------------------------------ 数据 */

/** 读仓库根的 .env（不覆盖已经存在的环境变量） */
function loadEnv(file = path.join(REPO_ROOT, ".env")) {
  if (!existsSync(file)) return
  for (const line of readFileSync(file, "utf-8").split("\n")) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
    if (!m) continue
    let value = m[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = value
  }
}

function queryRanking(start, end, limit) {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) throw new Error("没有 DATABASE_URL（检查仓库 .env）")
  const sql = `
    WITH best AS (
      SELECT s."userId" AS uid,
             s."questionId" AS qid,
             MAX(COALESCE(s."score", 0))::float8 AS sc
      FROM "QuestionSubmission" s
      WHERE s."createdAt" >= '${start.toISOString()}'::timestamptz
        AND s."createdAt" < '${end.toISOString()}'::timestamptz
      GROUP BY s."userId", s."questionId"
    ), agg AS (
      SELECT uid, COUNT(*)::int AS questions, SUM(sc)::float8 AS score
      FROM best GROUP BY uid
    ), rows AS (
      SELECT a.uid AS "userId",
             COALESCE(u."userName", CONCAT('用户', a.uid)) AS name,
             a.questions, a.score
      FROM agg a LEFT JOIN "User" u ON u.id = a.uid
    )
    SELECT json_build_object(
      'study', (SELECT json_agg(r) FROM (SELECT * FROM rows ORDER BY questions DESC, score DESC LIMIT ${Number(limit)}) r),
      'score', (SELECT json_agg(r) FROM (SELECT * FROM rows ORDER BY score DESC, questions DESC LIMIT ${Number(limit)}) r),
      'totalUsers', (SELECT COUNT(*) FROM rows),
      'totalQuestions', (SELECT COALESCE(SUM(questions), 0) FROM rows)
    );`
  const out = execFileSync(
    "psql",
    [databaseUrl, "-t", "-A", "-c", sql],
    { encoding: "utf-8" }
  ).trim()
  const parsed = JSON.parse(out)
  return {
    study: parsed.study ?? [],
    score: parsed.score ?? [],
    totalUsers: Number(parsed.totalUsers ?? 0),
    totalQuestions: Number(parsed.totalQuestions ?? 0),
  }
}

/* ------------------------------------------------------------------ 头像 */

function avatarMime(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return "image/png"
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg"
  if (buf.slice(0, 4).toString() === "RIFF") return "image/webp"
  return null
}

async function loadAvatars(ids, enabled) {
  const dir = path.join(os.homedir(), ".cache", "gxexercise-poster", "avatars")
  const result = new Map()
  if (!enabled) return result
  mkdirSync(dir, { recursive: true })
  await Promise.all(
    [...new Set(ids)].map(async (id) => {
      const file = path.join(dir, `${id}.img`)
      let buf = null
      if (existsSync(file) && statSync(file).size > 100) {
        buf = readFileSync(file)
      } else {
        try {
          const res = await fetch(`https://gxwtf.cn/avatar?userId=${id}&s=160`, {
            signal: AbortSignal.timeout(15000),
          })
          // 注意：没有自定义头像的用户接口会返回 400，但 body 仍是有效 PNG（默认头像），
          // 所以只按图片魔数判断，不看 HTTP 状态码。
          const candidate = Buffer.from(await res.arrayBuffer())
          if (candidate.length > 100 && avatarMime(candidate)) {
            writeFileSync(file, candidate)
            buf = candidate
          }
        } catch {
          // 下载失败就走首字占位，不阻塞出图
        }
      }
      if (buf) {
        const mime = avatarMime(buf)
        if (mime) result.set(Number(id), `data:${mime};base64,${buf.toString("base64")}`)
      }
    })
  )
  return result
}

/* ------------------------------------------------------------------ 文案 */

function roundOne(n) {
  return Math.round(Number(n) * 10) / 10
}

function fmtNum(n) {
  const v = roundOne(n)
  return Number.isInteger(v) ? String(v) : v.toFixed(1)
}

function periodCopy(period, start, end) {
  const startKey = beijingDateKey(start)
  const startP = parseDateKey(startKey)
  const lastDay = new Date(end.getTime() - DAY_MS)
  const endKey = beijingDateKey(lastDay)
  const endP = parseDateKey(endKey)
  const rangeText = `${formatBeijingDate(start)} — ${formatBeijingDate(lastDay)}`
  if (period === "year") {
    return {
      rankLabel: "年度榜单",
      title: `${startP.y} 年度广学榜`,
      periodLine: `统计周期 ${rangeText}（北京时间）`,
      scope: "年度",
      periodNoun: "全年",
      fileKey: String(startP.y),
      fileType: "annual",
    }
  }
  if (period === "month") {
    return {
      rankLabel: "月度榜单",
      title: `${startP.y} 年 ${startP.mo} 月广学榜`,
      periodLine: `统计周期 ${rangeText}（北京时间）`,
      scope: "本月",
      periodNoun: "本月",
      fileKey: `${startP.y}-${String(startP.mo).padStart(2, "0")}`,
      fileType: "month",
    }
  }
  const title =
    startP.y === endP.y
      ? `${startP.y}.${String(startP.mo).padStart(2, "0")}.${String(startP.d).padStart(2, "0")} – ${String(endP.mo).padStart(2, "0")}.${String(endP.d).padStart(2, "0")} 广学榜`
      : `${formatBeijingDate(start)} – ${formatBeijingDate(lastDay)} 广学榜`
  return {
    rankLabel: "周度榜单",
    title,
    periodLine: `统计周期 ${rangeText}（北京时间）`,
    scope: "本周",
    periodNoun: "本周",
    fileKey: startKey,
    fileType: "week",
  }
}

/* ------------------------------------------------------------------ 渲染 */

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])

const fallbackPalette = ["#A31F24", "#B87333", "#3F6F8F", "#5A7D4A", "#7C5C9E", "#9B5A5A"]

function buildHtml({ data, copy, start, end, now, avatars, logoDataUri }) {
  const fallbackAvatar = (name, id) => {
    const ch = Array.from(String(name || "?"))[0] || "?"
    const bg = fallbackPalette[Number(id) % fallbackPalette.length]
    return `<div class="avatar-fallback" style="background:${bg}">${esc(ch)}</div>`
  }

  const rows = (list, kind) =>
    list
      .map((row, i) => {
        const rank = i + 1
        const top = rank <= 3 ? ` top${rank}` : ""
        const av = avatars.get(Number(row.userId))
        const value = kind === "study" ? row.questions : row.score
        const unit = kind === "study" ? "题" : "分"
        return `
        <div class="row${top}">
          <div class="rank"><span class="rank-num">${rank}</span></div>
          <div class="avatar">${av ? `<img src="${av}" alt="">` : fallbackAvatar(row.name, row.userId)}</div>
          <div class="who">
            <div class="name">${esc(row.name)}</div>
            <div class="meta">${
              kind === "study"
                ? `${copy.scope}得分 ${fmtNum(row.score)} 分`
                : `${copy.scope}做题 ${row.questions} 道`
            }</div>
          </div>
          <div class="value"><span class="num">${fmtNum(value)}</span><span class="unit">${unit}</span></div>
        </div>`
      })
      .join("")

  const bookIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5V5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2Z"/><path d="M8 7h7M8 11h7M8 15h4"/></svg>`
  const trophyIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 5H5v1a3 3 0 0 0 3 3M16 5h3v1a3 3 0 0 1-3 3"/><path d="M12 13v4M9 20h6M10 17h4"/></svg>`

  const board = (kind, title, subtitle, icon) => {
    const list = kind === "study" ? data.study : data.score
    return `
    <article class="board ${kind}">
      <div class="board-head">
        <div class="board-icon">${icon}</div>
        <div class="board-titles">
          <div class="board-title">${title}</div>
          <div class="board-sub">${subtitle}</div>
        </div>
        <div class="board-tag">TOP ${list.length}</div>
      </div>
      <div class="rows">${rows(list, kind)}</div>
    </article>`
  }

  const startP = parseDateKey(beijingDateKey(start))
  const yearWatermark = startP ? startP.y : ""
  const asOf = new Date(Math.min(now.getTime(), end.getTime() - DAY_MS))

  // 标题按长度降字号，保证不挤压右侧统计
  const titleClass =
    copy.title.length > 20 ? " xlong" : copy.title.length > 12 ? " long" : ""

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${esc(copy.title)}</title>
<link rel="stylesheet" href="file://${path.join(REPO_ROOT, "node_modules", "@fontsource-variable", "noto-serif-sc", "index.css")}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 1440px; }
  body {
    background: #f3ede2;
    color: #2a211c;
    font-family: "Droid Sans Fallback", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .serif, .board-title, .num, .rank-num, .year, h1, .stat .num {
    font-family: "Noto Serif SC Variable", "Songti SC", "SimSun", serif;
  }
  .poster {
    width: 1440px;
    background:
      radial-gradient(900px 420px at 8% 8%, rgba(163, 31, 36, .08), transparent 60%),
      radial-gradient(800px 420px at 100% 100%, rgba(190, 140, 60, .12), transparent 60%),
      #f3ede2;
    padding-bottom: 30px;
  }
  .hero {
    position: relative;
    overflow: hidden;
    padding: 42px 64px 46px;
    color: #fff;
    background:
      radial-gradient(620px 360px at 92% -10%, rgba(255, 214, 150, .22), transparent 70%),
      linear-gradient(128deg, #7d1418 0%, #a31f24 52%, #7b1519 100%);
    border-radius: 0 0 34px 34px;
    box-shadow: 0 18px 40px rgba(90, 20, 22, .22);
  }
  .hero::before {
    content: "";
    position: absolute;
    width: 540px; height: 540px;
    right: -150px; top: -260px;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, .14);
  }
  .hero::after {
    content: "";
    position: absolute;
    width: 360px; height: 360px;
    right: 40px; top: -170px;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, .1);
  }
  .hero-head { display: flex; align-items: center; justify-content: space-between; position: relative; z-index: 1; }
  .brand { display: flex; align-items: center; gap: 14px; }
  .logo {
    width: 54px; height: 54px;
    border-radius: 14px;
    background: #fff;
    padding: 5px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, .18);
    overflow: hidden;
  }
  .logo img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .eyebrow { font-size: 12px; letter-spacing: 2.5px; color: rgba(255, 235, 210, .78); }
  .brand-name { font-size: 19px; font-weight: 700; letter-spacing: 1px; margin-top: 3px; }
  .year {
    font-size: 92px;
    line-height: .9;
    font-weight: 800;
    color: rgba(255, 255, 255, .13);
    letter-spacing: 2px;
  }
  .hero-main {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 30px;
    position: relative;
    z-index: 1;
    margin-top: 34px;
  }
  h1 { font-size: 62px; line-height: 1.12; font-weight: 800; letter-spacing: 3px; }
  h1.long { font-size: 50px; letter-spacing: 2px; }
  h1.xlong { font-size: 42px; letter-spacing: 1px; }
  .sub {
    margin-top: 12px;
    font-size: 25px;
    font-weight: 600;
    letter-spacing: 7px;
    color: #f2d6a2;
  }
  .period { margin-top: 14px; font-size: 14.5px; color: rgba(255, 255, 255, .72); letter-spacing: .5px; }
  .stats { display: flex; gap: 14px; padding-bottom: 4px; }
  .stat {
    min-width: 122px;
    padding: 14px 20px 12px;
    border-radius: 16px;
    background: rgba(255, 255, 255, .1);
    border: 1px solid rgba(255, 255, 255, .16);
    text-align: center;
  }
  .stat .num { font-size: 34px; font-weight: 800; line-height: 1; color: #fff; }
  .stat .lab { margin-top: 8px; font-size: 12px; color: rgba(255, 255, 255, .74); letter-spacing: .5px; }
  .boards {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 26px;
    padding: 34px 56px 0;
    align-items: start;
  }
  .board {
    background: #fffdf9;
    border-radius: 22px;
    padding: 22px 22px 18px;
    box-shadow: 0 12px 30px rgba(80, 50, 20, .1), 0 1px 0 rgba(255, 255, 255, .8) inset;
    border: 1px solid rgba(120, 80, 40, .1);
  }
  .board.study { border-top: 4px solid #a31f24; }
  .board.score { border-top: 4px solid #b8862b; }
  .board-head { display: flex; align-items: center; gap: 13px; padding: 2px 4px 16px; border-bottom: 1px solid #eee3d3; }
  .board-icon { width: 42px; height: 42px; border-radius: 12px; display: grid; place-items: center; flex: none; }
  .board-icon svg { width: 23px; height: 23px; }
  .study .board-icon { background: rgba(163, 31, 36, .1); color: #a31f24; }
  .score .board-icon { background: rgba(184, 134, 43, .13); color: #9a6a10; }
  .board-title { font-size: 26px; font-weight: 800; letter-spacing: 2px; line-height: 1.1; }
  .study .board-title { color: #8d1b20; }
  .score .board-title { color: #8a5d0b; }
  .board-sub { margin-top: 4px; font-size: 12px; color: #8a7a68; letter-spacing: .3px; }
  .board-tag {
    margin-left: auto;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 1.5px;
    color: #9b8b78;
    border: 1px solid #e4d7c4;
    border-radius: 999px;
    padding: 5px 10px;
    background: #fbf6ee;
  }
  .rows { display: flex; flex-direction: column; gap: 5px; margin-top: 12px; }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    height: 62px;
    padding: 0 12px 0 8px;
    border-radius: 13px;
  }
  .row.top1 { background: linear-gradient(90deg, rgba(212, 160, 23, .16), rgba(212, 160, 23, .02)); }
  .row.top2 { background: linear-gradient(90deg, rgba(138, 148, 166, .14), rgba(138, 148, 166, .02)); }
  .row.top3 { background: linear-gradient(90deg, rgba(184, 115, 51, .15), rgba(184, 115, 51, .02)); }
  .rank { width: 32px; display: grid; place-items: center; flex: none; }
  .rank-num { font-size: 17px; font-weight: 700; color: #a39481; }
  .top1 .rank-num, .top2 .rank-num, .top3 .rank-num {
    width: 28px; height: 28px;
    border-radius: 50%;
    display: grid; place-items: center;
    font-size: 14px;
    color: #fff;
    box-shadow: 0 2px 6px rgba(80, 50, 10, .2);
  }
  .top1 .rank-num { background: linear-gradient(135deg, #e3b343, #b9861b); }
  .top2 .rank-num { background: linear-gradient(135deg, #aab4c4, #7d8999); }
  .top3 .rank-num { background: linear-gradient(135deg, #cd8f5c, #9f632f); }
  .avatar {
    width: 46px; height: 46px;
    border-radius: 50%;
    overflow: hidden;
    flex: none;
    background: #efe6d8;
    box-shadow: 0 0 0 2px #fffdf9, 0 0 0 3px #eadfce;
  }
  .avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .avatar-fallback { width: 100%; height: 100%; display: grid; place-items: center; color: #fff; font-size: 19px; font-weight: 700; }
  .who { flex: 1; min-width: 0; }
  .name { font-size: 16.5px; font-weight: 700; color: #2a211c; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .meta { margin-top: 3px; font-size: 11.5px; color: #968571; }
  .value { flex: none; text-align: right; white-space: nowrap; }
  .value .num { font-size: 26px; font-weight: 800; line-height: 1; }
  .study .value .num { color: #9b1c22; }
  .score .value .num { color: #9a6a10; }
  .value .unit { font-size: 12px; color: #9b8b78; margin-left: 3px; }
  .foot {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 30px;
    padding: 26px 64px 0;
    color: #8b7b68;
    font-size: 12.5px;
    line-height: 1.9;
  }
  .foot .tagline {
    margin-top: 6px;
    font-family: "Noto Serif SC Variable", "Songti SC", "SimSun", serif;
    font-size: 17px;
    letter-spacing: 2px;
    color: #9a6a4a;
  }
  .foot-right { text-align: right; white-space: nowrap; }
  .foot-right strong { color: #6f5d4a; letter-spacing: 1px; }
</style>
</head>
<body>
<div class="poster">
  <header class="hero">
    <div class="hero-head">
      <div class="brand">
        <div class="logo"><img src="${logoDataUri}" alt=""></div>
        <div>
          <div class="eyebrow">广学题库 · GUANGXUE EXERCISE</div>
          <div class="brand-name">广学榜 · ${copy.rankLabel}</div>
        </div>
      </div>
      <div class="year">${yearWatermark}</div>
    </div>
    <div class="hero-main">
      <div>
        <h1 class="${titleClass.trim()}">${esc(copy.title)}</h1>
        <div class="sub">勤学榜 · 卓越榜</div>
        <div class="period">${esc(copy.periodLine)}</div>
      </div>
      <div class="stats">
        <div class="stat"><div class="num">${data.totalUsers}</div><div class="lab">位同学参与</div></div>
        <div class="stat"><div class="num">${data.totalQuestions}</div><div class="lab">道题被写下</div></div>
      </div>
    </div>
  </header>

  <section class="boards">
    ${board("study", "勤学榜", `按${copy.scope}做题数量排名`, bookIcon)}
    ${board("score", "卓越榜", `按${copy.scope}得分排名 · 同题取最高分`, trophyIcon)}
  </section>

  <footer class="foot">
    <div>
      <div>统计口径：同一道题只计 1 道；卓越榜按${copy.periodNoun}每题最高得分累加，未判分题目暂不计分。</div>
      <div class="tagline">日积跬步，终至千里。</div>
    </div>
    <div class="foot-right">
      <div><strong>广学题库</strong> · ti.gxwtf.cn</div>
      <div>数据截至 ${formatBeijingDate(asOf)}</div>
    </div>
  </footer>
</div>
</body>
</html>`
}

/* ------------------------------------------------------------------ 主流程 */

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(readFileSync(import.meta.filename, "utf-8").split("*/")[0])
    return
  }
  loadEnv()
  const now = new Date()
  const { start, end } = resolvePeriod(opts, now)
  const data = queryRanking(start, end, opts.limit)
  const copy = periodCopy(opts.period, start, end)
  const ids = [...data.study, ...data.score].map((r) => Number(r.userId))
  const avatars = await loadAvatars(ids, opts.avatars)

  const logoDataUri = `data:image/png;base64,${readFileSync(
    path.join(REPO_ROOT, "public", "icon-512.png")
  ).toString("base64")}`

  const html = buildHtml({
    data,
    copy,
    start,
    end,
    now,
    avatars,
    logoDataUri,
  })
  const tmpDir = path.join(os.tmpdir(), "gxexercise-poster")
  mkdirSync(tmpDir, { recursive: true })
  const htmlPath = path.join(tmpDir, `${copy.fileType}-${copy.fileKey}.html`)
  writeFileSync(htmlPath, html)

  const out =
    opts.out ||
    path.join(os.homedir(), `gxexercise-${copy.fileType}-leaderboard-${copy.fileKey}.png`)

  let chromium
  try {
    ;({ chromium } = require(path.join(E2E_TOOLS, "node_modules", "playwright-core")))
  } catch {
    throw new Error(
      `加载 playwright-core 失败（找的是 ${E2E_TOOLS}/node_modules）。` +
        `先执行：mkdir -p ${E2E_TOOLS} && cd ${E2E_TOOLS} && npm init -y && npm i playwright-core`
    )
  }
  const browser = await chromium.launch({
    executablePath: "/usr/bin/microsoft-edge",
    headless: true,
    args: ["--no-sandbox", "--disable-gpu", "--allow-file-access-from-files"],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1600 }, deviceScaleFactor: 2 })
    await page.goto("file://" + htmlPath, { waitUntil: "load" })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(800)
    await page.locator(".poster").screenshot({ path: out })
  } finally {
    await browser.close()
  }
  console.log(`✓ ${copy.title}`)
  console.log(`  周期：${beijingDateKey(start)} ~ ${beijingDateKey(new Date(end.getTime() - DAY_MS))}`)
  console.log(`  参与：${data.totalUsers} 人 / ${data.totalQuestions} 道题`)
  console.log(`  图片：${out}（${statSync(out).size} bytes）`)
}

main().catch((err) => {
  console.error(`✗ ${err.message}`)
  process.exit(1)
})
