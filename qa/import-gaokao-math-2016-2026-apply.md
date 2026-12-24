# 2016–2026 北京高考数学真题导入报告（apply）

- 生成时间：2026-12-24T01:19:23.148Z
- 脚本：scripts/import-gaokao-math-2016-2026.ts
- 数据源：`/home/gxwtf/jingshibang/output_json_math_v2_gaokao_math_2016_2026`
- 模式：apply
- 参数：--only=无，--limit=0，--report=qa/import-gaokao-math-2016-2026-apply.md
- 目标：共 15 套，本次选中 15 套；发现 JSON 15 个
- 导入前全库计数：TestPaper 2055 / Question 60916 / QuestionGroup 13592；提交 tsub 6 / gsub 371 / qsub 2041

## 汇总

| 项目 | 数量 |
| --- | --- |
| 新建 | 7 |
| 重建（无作答） | 8 |
| 中止（有作答） | 0 |
| 失败（缺图/结构异常等） | 0 |
| 图片引用校验缺失 | 0 |
| 图片实际复制 | 56 |
| 结构检查问题 | 0 |

## 各卷明细

| 卷名 | 动作 | 已有 | 题组 | 题目 | 图片引用 | 图片缺失 | 结构检查 | 作答(前) | paperId | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2016北京高考真题数学（理） | create | 否 | 8 | 20 | 4 | 0 | 通过 | - | cmy0viypf00003xu6ja2br1mu | 图片校验通过 4/4，实际复制 4；事务内新建完成；sections=8；questions=20（选择 8/填空 6/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2016北京高考真题数学（文） | rebuild-no-subs | 是 | 8 | 20 | 7 | 0 | 通过 | 0/0/0 | cmy0viyse001l3xu6jq1uk86v | 图片校验通过 7/7，实际复制 0；事务内安全删除旧卷并重建完成；sections=8；questions=20（选择 8/填空 6/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2017北京高考真题数学（理） | create | 否 | 8 | 20 | 5 | 0 | 通过 | - | cmy0viyt000363xu6wv2j1z9m | 图片校验通过 5/5，实际复制 5；事务内新建完成；sections=8；questions=20（选择 8/填空 6/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2017北京高考真题数学（文） | create | 否 | 8 | 20 | 4 | 0 | 通过 | - | cmy0viytl004r3xu6kchew12f | 图片校验通过 4/4，实际复制 4；事务内新建完成；sections=8；questions=20（选择 8/填空 6/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2018北京高考真题数学（理） | create | 否 | 8 | 20 | 3 | 0 | 通过 | - | cmy0viyu3006c3xu6bt6dfhph | 图片校验通过 3/3，实际复制 3；事务内新建完成；sections=8；questions=20（选择 8/填空 6/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2018北京高考真题数学（文） | create | 否 | 8 | 20 | 4 | 0 | 通过 | - | cmy0viyul007x3xu62x6p4fos | 图片校验通过 4/4，实际复制 4；事务内新建完成；sections=8；questions=20（选择 8/填空 6/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2019北京高考真题数学（理） | create | 否 | 8 | 20 | 4 | 0 | 通过 | - | cmy0viyv1009i3xu6kf3ykrra | 图片校验通过 4/4，实际复制 4；事务内新建完成；sections=8；questions=20（选择 8/填空 6/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2019北京高考真题数学（文） | create | 否 | 8 | 20 | 4 | 0 | 通过 | - | cmy0viyvm00b33xu6dqt6hjdh | 图片校验通过 4/4，实际复制 4；事务内新建完成；sections=8；questions=20（选择 8/填空 6/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2020北京高考真题数学 | rebuild-no-subs | 是 | 8 | 21 | 3 | 0 | 通过 | 0/0/0 | cmy0viyxt00co3xu6n3wp5p1n | 图片校验通过 3/3，实际复制 3；事务内安全删除旧卷并重建完成；sections=8；questions=21（选择 10/填空 5/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2021北京高考真题数学 | rebuild-no-subs | 是 | 8 | 21 | 9 | 0 | 通过 | 0/0/0 | cmy0viyzg00eb3xu6snoh46ps | 图片校验通过 9/9，实际复制 9；事务内安全删除旧卷并重建完成；sections=8；questions=21（选择 10/填空 5/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2022北京高考真题数学 | rebuild-no-subs | 是 | 8 | 21 | 2 | 0 | 通过 | 0/0/0 | cmy0viz1600fy3xu675o03t47 | 图片校验通过 2/2，实际复制 2；事务内安全删除旧卷并重建完成；sections=8；questions=21（选择 10/填空 5/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2023北京高考真题数学 | rebuild-no-subs | 是 | 8 | 21 | 8 | 0 | 通过 | 0/0/0 | cmy0viz2u00hl3xu6k2c2tpbl | 图片校验通过 8/8，实际复制 8；事务内安全删除旧卷并重建完成；sections=8；questions=21（选择 10/填空 5/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2024北京高考真题数学 | rebuild-no-subs | 是 | 8 | 21 | 3 | 0 | 通过 | 0/0/0 | cmy0viz4y00j83xu6f39v2ylr | 图片校验通过 3/3，实际复制 3；事务内安全删除旧卷并重建完成；sections=8；questions=21（选择 10/填空 5/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2025北京高考真题数学 | rebuild-no-subs | 是 | 8 | 21 | 4 | 0 | 通过 | 0/0/0 | cmy0viz7400kv3xu6i50ebrj7 | 图片校验通过 4/4，实际复制 0；事务内安全删除旧卷并重建完成；sections=8；questions=21（选择 10/填空 5/解答 6）；scoreSum=150，totalScore=150，duration=120 |
| 2026北京高考真题数学 | rebuild-no-subs | 是 | 8 | 21 | 3 | 0 | 通过 | 0/0/0 | cmy0viz9a00mi3xu631bhwyfe | 图片校验通过 3/3，实际复制 3；事务内安全删除旧卷并重建完成；sections=8；questions=21（选择 10/填空 5/解答 6）；scoreSum=150，totalScore=150，duration=120 |

## 失败清单

（无）

