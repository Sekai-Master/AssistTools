/**
 * 画面を切り替えたあとにフォーカスを送る先（押したボタンが画面から消えるため。PointAnalyzer が使う）。
 * 開始ボタン・一覧のラストプレイの行・現在ポイントの欄・結果の見出し。
 */
export const FOCUS_ID = {
  start: "pa-start",
  lastPlayRow: "pa-row-lastplay",
  current: "pa-current",
  result: "pa-result-heading",
} as const;
