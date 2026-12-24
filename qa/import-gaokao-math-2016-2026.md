# 2016–2026 北京高考数学真题导入报告（MathBank 精修包，15 套 / 307 题）

- 完成时间：2026-12-24
- 导入脚本：`/home/gxwtf/gxexercise/scripts/import-gaokao-math-2016-2026.ts`
- 数据源（只读，未改动）：`/home/gxwtf/jingshibang/output_json_math_v2_gaokao_math_2016_2026/`
- 图片落盘目录：`/home/gxwtf/jingshibang/output_docx_to_md/真题/数学/<title>/images/`
- 备份：`/home/gxwtf/jingshibang/_backup_import_gaokao_math_20261224/gxexercise.dump`（23MB，`pg_dump -Fc`）
- 导入前基线快照：同备份目录下 `baseline_counts.txt`、`baseline_by_subject.txt`、`baseline_nontarget_papers.txt`、`baseline_submissions.txt`、`baseline_json_sha256.txt`、`baseline_images_sha256.txt`
- dry-run 报告：`/home/gxwtf/gxexercise/qa/import-gaokao-math-2016-2026-dryrun.md`
- 全量 apply 报告：`/home/gxwtf/gxexercise/qa/import-gaokao-math-2016-2026-apply.md`

## 一、脚本能力与执行过程

脚本支持 `--dry-run`（默认，不写库不拷图）/ `--apply` / `--only <title 子串>` / `--limit` / `--report`：

- 读取 15 套 JSON，按 `title + subject='数学'` 查 DB。
- 新卷：事务内创建 `TestPaper / QuestionGroup / PaperItem / Question / GroupItem`。
- 已有卷：先统计试卷/题组/小题作答，>0 则整卷中止并报告（不删作答）；=0 则事务内安全删除旧卷及关联数据后重建（被其它试卷/题组引用的数据不删）。
- 图片先校验源文件，缺失或结构异常则该卷跳过（失败）并报告；URL 按 `encodeImageDest` 规则改写为 `/exam-images/真题/数学/<title>/images/<file>`。
- 幂等：重复运行可安全重跑。

执行顺序：

1. **全量 dry-run**（未写库、未拷图）：
   - 目标 15 套，**新建 8 / 重建(无作答) 7 / 中止 0 / 失败 0**
   - 图片引用校验 67 张、**缺失 0**；实际复制 0
   - 结构检查 15 套全部通过（每卷 sections=8、2016–2019 为 20 题、2020–2026 为 21 题、总分 150、题组小计合计 150）
2. **抽样 apply**：
   - `--apply --only "2016北京高考真题数学（文）"`：新建 1 套（8 组 / 20 题，复制图片 7 张）成功
   - `--apply --only "2025北京高考真题数学"`：重建 1 套（8 组 / 21 题，作答 0/0/0，复制图片 4 张）成功
3. **全量 apply**（抽样后 15 套均已存在：1 套新建 + 14 套重建）：
   - **新建 7 / 重建(无作答) 8 / 中止 0 / 失败 0**
   - 图片引用校验缺失 0；本次实际复制 56 张；三次 apply 累计复制 67 张（7+4+56）
4. 独立验证（Prisma 校验脚本 + SQL + 磁盘/curl 检查，均通过）。

## 二、导入前后数据库数字

| 项目 | 导入前 | 导入后 | 变化 |
| --- | ---: | ---: | ---: |
| TestPaper | 2054 | 2062 | +8 |
| Question | 60896 | 61056 | +160（7 套旧卷 147 题删除 + 15 套新 307 题） |
| QuestionGroup | 13584 | 13648 | +64（56 组旧卷删除 + 120 组新） |
| PaperItem | - | 13648 | 与 QuestionGroup 一致 |
| GroupItem | - | 61054 | - |
| TestPaperSubmission | 6 | 6 | 0 |
| QuestionGroupSubmission | 371 | 371 | 0 |
| QuestionSubmission | 2041 | 2041 | 0 |
| 数学试卷 | 303 | 311 | +8 |
| 物理试卷 | 208 | 208 | 0 |
| 数学+物理 | 511 | 519 | +8 |

其他学科试卷数不变：化学 264、历史 185、地理 185、政治 184、生物 179、英语 443、语文 103。

## 三、独立验证结果

1. **目标卷清单**：DB 中 `subject='数学' AND title LIKE '%高考真题数学%'` 共 **15 套**，每套 `title+subject` 唯一；全库 `title+subject` 重复数 0。
2. **题组/题目结构**：
   - 2016–2019 文/理 8 套：每套 8 组 / 20 题（选择 8、填空 6、解答 6），共 160 题；
   - 2020–2026 7 套：每套 8 组 / 21 题（选择 10、填空 5、解答 6），共 147 题；
   - 合计 **307 题**；每卷 `totalScore=150`、`duration=120`、题组分数合计 150；`description`、`tags`、`category/source/grade/year/tags` 等约定均校验通过；选择题均有 4 个 options，非选择题 options 均为 null。
3. **内容抽查**：
   - 2025 第 12 题：`questionType=input2`，content 含 2 个 `<Input2></Input2>`，answer 为 `$1$；$15$`；
   - 2025 第 14 题：`questionType=input2`，answer `60`，options 为 null；
   - 2025 第 15 题：`questionType=input2`，answer `②③`，options 为 null；
   - 2025 卷 sections：选择 10 题 / 填空 5 题 / 第16题–第21题各 1 题，labels 为 `选择,填空,第16题,第17题,第18题,第19题,第20题,第21题`；
   - 2016（文）第 1 题：`single` + 4 个 options + answer `C`；
   - 2016（理）存在，8 组 / 20 题。
4. **图片验证**：
   - DB 中 15 套解析 content/options/answer/analysis 及题组 content：共引用 **67 个唯一 `/exam-images/真题/数学/...` URL**（60 PNG + 7 JPG，出现 67 次），全部为 `/exam-images/真题/数学/<自身 title>/images/` 前缀；
   - 逐条映射到 `/home/gxwtf/jingshibang/output_docx_to_md/` 磁盘检查：**缺失 0**，文件均存在且非空；
   - 导入只新增复制 67 张引用图片到 15 个 title 的 `images/`，**未删除旧文件**（旧 7 套目录文件数均不少于导入前）；
   - 公开 HTTPS curl 抽测（中文路径）：
     - PNG：`https://ti.gxwtf.cn/exam-images/真题/数学/2016北京高考真题数学（文）/images/gaokao_7a71cdfa4e56352174e19c4012cf8dc740c7fe897e019801b43edcc8a37f1371.png` → **200** (`image/png`, 15244 bytes)
     - JPG：`https://ti.gxwtf.cn/exam-images/真题/数学/2021北京高考真题数学/images/wusan_gk_de33bd3fdef542b203045a22273dd541.jpg` → **200** (`image/jpeg`, 5659 bytes)
     - URL 编码与原始中文路径两种写法均返回 200。
5. **提交与数据完整性**：
   - 全库提交计数仍为 `6 / 371 / 2041`；与导入前基线逐行 diff（ID + 关联字段）完全一致；
   - 提交外键悬空检查（tsub→TestPaper/User、gsub→QuestionGroup/User/testSubmission、qsub→Question/User/groupSubmission）全部为 0；GroupItem/PaperItem 关联悬空也为 0；
   - 非目标试卷（2047 条）按 `id|subject|title|updatedAt` 与导入前基线逐行 diff 完全一致；其他学科试卷数不变；
   - 数据源 JSON 目录 15 份 JSON + `conversion-report.json/.md` 共 17 个文件 sha256 不变；`images/` 67 个文件 sha256 不变；
   - 预览目录 `/home/gxwtf/gxwtf_docs/preview-gaokao-math-2016-2026-20261224` mtime 仍为 09:15（导入前），未改动。
6. **额外自检**：`pnpm check:home-sample` 运行通过（末行 `PASS：题池里没有残留的图片/公式/标签标记`）。

## 四、失败清单

无。dry-run / 抽样 apply / 全量 apply 均 0 失败、0 中止（有作答卷）、0 图片缺失、0 结构异常。

## 五、备注

- 未执行 `git commit`；未改动 `scripts/import-math-physics-v2.ts`、`sync-json-to-db.ts` 等旧脚本。
- 生产库仅改动本次 15 套高考真题数学对应的 `TestPaper / QuestionGroup / PaperItem / Question / GroupItem`，未改动其他试卷及任何提交数据。
