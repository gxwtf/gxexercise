/**
 * 修复英语学科题库里渲染不出来的图片引用（2026-11-19）。
 *
 * 背景：旧链路 src/parser.py 的 _clean_article_spacing 会把图片扩展名拆坏
 * （image3.png → image3. png）、留下相对路径 images/...、以及 .wmf 空装饰图引用，
 * 导致这些英语套卷的图片 404。此脚本只修图片引用，不动标题/分值/作答。
 *
 * 处理两类：
 *   1. 相对路径 / 带空格扩展名 / %20 编码 → 改写成 nginx 可服务的绝对 /exam-images/... 地址
 *      （前提：目标图片文件真实存在，已逐一核验）。
 *   2. 空的 .wmf 装饰图（6x8 空白小图）→ 删除引用（不留残缺 markdown）。
 *
 * 用法：
 *   npx tsx scripts/fix-english-images.ts            # dry-run，只看不写
 *   npx tsx scripts/fix-english-images.ts --apply    # 真正写库
 */
import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
const apply = process.argv.includes("--apply");

const IMG_EXAM = "/exam-images";

/** (表, id, 字段, 替换对数组)。replacements 里的每一项都必须命中，否则中止该行（防静默失败）。 */
interface Fix {
  table: "group" | "question";
  id: string;
  field: string;
  replacements: [string, string][];      // 精确字符串替换
  regexes?: [RegExp, string][];          // 全局正则替换
}

const XC = "/exam-images/上期末/英语/2023北京西城高三（上）期末英语（教师版）/images";
const FT = "/exam-images/二模/英语/2014北京丰台高三二模英语（教师版）/images";
const SJS = "/exam-images/上期末/英语/2026北京石景山高三（上）期末英语（教师版）/images";
const GK = "/exam-images/真题/英语/2026北京高考真题英语/images";

const fixes: Fix[] = [
  {
    table: "group", id: "cmw6iizsf0019uxu6ktjplw9q", field: "content",
    replacements: [
      ["![](images/image3. png)", `![](${XC}/image3.png)`],
      ["21![](images/image4. wmf) The collections", "21 The collections"],
    ],
  },
  {
    table: "group", id: "cmw6iizsy001huxu649egm9zx", field: "content",
    replacements: [
      ["A few days ago![](images/image5. wmf) my husband", "A few days ago my husband"],
      ["](images/image6. png)", `](${XC}/image6.png)`],
    ],
  },
  {
    table: "group", id: "cmw6iizvr002vuxu6giyqjr1w", field: "content",
    replacements: [
      ["1![](images/image7. wmf)介绍设计想法；", "1介绍设计想法；"],
    ],
  },
  {
    table: "group", id: "cmw6iodpb002pu3u65navvrk5", field: "content",
    replacements: [
      ["![](images/image3. png)", `![](${FT}/image3.png)`],
    ],
  },
  {
    table: "group", id: "cmvdatizd00196wu6g983y5xe", field: "content",
    replacements: [],
    regexes: [[/image(\d+)\.%20png/g, "image$1.png"]],
  },
  {
    table: "question", id: "cmw6iizvv002xuxu6hgj3omsg", field: "content",
    replacements: [
      ["1![](images/image7.wmf)介绍设计想法；", "1介绍设计想法；"],
    ],
  },
  {
    table: "question", id: "cmw6iodpf002ru3u6w4nv6i82", field: "content",
    replacements: [
      ["![](images/image3.png)", `![](${FT}/image3.png)`],
    ],
  },
  {
    table: "question", id: "cmw30003b002reeu6i2g8q3sl", field: "content",
    replacements: [
      ["![](images/image1.png)", `![](${SJS}/image1.png)`],
    ],
  },
  {
    table: "question", id: "cmvbtarcw06ldzxu6bpe3jxg2", field: "content",
    replacements: [
      ["![](/exam-images/一模/英语/2022北京房山高三一模英语（教师版）/images/image5.wmf)", ""],
    ],
  },
  {
    table: "question", id: "cmvbtaruv06uczxu6pwvh2fb7", field: "content",
    replacements: [
      ["![](/exam-images/一模/英语/2022北京石景山高三一模英语（教师版）/images/image6.wmf)", ""],
    ],
  },
  {
    table: "question", id: "cmvc0nyjm07balnu69xajlrye", field: "content",
    replacements: [
      ["![](/exam-images/上期末/英语/2023北京朝阳高三（上）期末英语（教师版）/images/image4.wmf)", ""],
    ],
  },
];

async function main() {
  let changed = 0;
  const skipped: string[] = [];
  for (const fx of fixes) {
    const row = fx.table === "group"
      ? await prisma.questionGroup.findUnique({ where: { id: fx.id } })
      : await prisma.question.findUnique({ where: { id: fx.id } });
    if (!row) { skipped.push(`${fx.table} ${fx.id}: 记录不存在`); continue; }
    const cur = String((row as any)[fx.field] ?? "");
    let next = cur;
    let matched = true;
    for (const [old, neu] of fx.replacements) {
      if (!cur.includes(old)) { matched = false; skipped.push(`${fx.table} ${fx.id} .${fx.field}: 未命中 "${old.slice(0, 40)}"`); break; }
      next = next.split(old).join(neu);
    }
    for (const [re, neu] of fx.regexes || []) {
      next = next.replace(re, neu);
    }
    if (!matched) continue;
    if (next === cur) { skipped.push(`${fx.table} ${fx.id} .${fx.field}: 无变化`); continue; }
    changed++;
    console.log(`\n=== ${fx.table} ${fx.id} .${fx.field} (${fx.table === "group" ? (row as any).title : row.source})`);
    console.log(`  旧: ${cur.slice(0, 200)}...`);
    console.log(`  新: ${next.slice(0, 200)}...`);
    if (apply) {
      if (fx.table === "group") await prisma.questionGroup.update({ where: { id: fx.id }, data: { content: next } });
      else await prisma.question.update({ where: { id: fx.id }, data: { content: next } });
    }
  }
  console.log(`\n=== 将修改 ${changed} 行（${apply ? "已写库" : "dry-run"}）`);
  if (skipped.length) { console.log("跳过/未命中:"); for (const s of skipped) console.log("  " + s); }
  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
