/**
 * 语文题组命名：和英语一致，优先用文章标题/主题作为题组名。
 *
 * 例：
 *   多文本阅读 · 生态艺术        -> 生态艺术
 *   名著阅读 · 《红楼梦》        -> 《红楼梦》
 *   作文 · 柔软的力量            -> 柔软的力量
 *   默写                        -> 试卷名·默写
 *
 * 默写没有文章标题，始终用「试卷名·默写」；
 * 作文/微写作在标题只是「二选一/三选一」时也回退到「试卷名·类别」。
 */
const GENERIC_WRITING_TITLES = new Set(["二选一", "三选一"]);

export function chineseGroupTitle(paperTitle: string, category: string, sectionTitle: string): string {
  const fallback = `${paperTitle}·${category}`;
  if (category === "默写") return fallback;

  const title = (sectionTitle || "").trim();
  const sep = " · ";
  const i = title.indexOf(sep);
  if (i < 0) return fallback;

  const topic = title.slice(i + sep.length).trim();
  if (!topic) return fallback;
  if ((category === "作文" || category === "微写作") && GENERIC_WRITING_TITLES.has(topic)) {
    return fallback;
  }
  return topic;
}
