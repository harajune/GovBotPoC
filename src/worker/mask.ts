const D = "[0-9０-９]";
const HYPHEN = "[-‐－―ー]";
const SPACE_OR_HYPHEN = "[\\s-‐－―ー]";
// 前後に数字が続かない（長い数字の一部ではない）ものだけを見つける。
const alone = (pattern: string) => new RegExp(`(?<!${D})(${pattern})(?!${D})`, "g");

const RULES: [RegExp, string][] = [
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "［メールアドレス］"],
  [alone(`${D}{4}${SPACE_OR_HYPHEN}?${D}{4}${SPACE_OR_HYPHEN}?${D}{4}`), "［個人番号］"],
  [alone(`[0０]${D}{1,4}(${HYPHEN}|[(（])?${D}{1,4}(${HYPHEN}|[)）])?${D}{4}`), "［電話番号］"],
  [alone(`〒\\s?${D}{3}${HYPHEN}?${D}{4}|${D}{3}${HYPHEN}${D}{4}`), "［郵便番号］"],
];

// 質問と回答を記録する前に、メールアドレス、マイナンバー、電話番号、郵便番号を伏せ字にする。
export function mask(text: string): string {
  return RULES.reduce((masked, [pattern, label]) => masked.replace(pattern, label), text);
}
