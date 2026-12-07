-- 有効な版（models.active = 1）を引く読み方を、表の全走査から索引の 1 行に替える（2026-12-07 の監査で見つけた）
--
-- ★ track-record（サイト）・30 分ごとの収集（activeModel）・開始の告知（activeSpecialEvents）・版の切り替え（putModel）が
--   毎回 `WHERE active = 1` で models を全部なめていた。版は学習のたびに 1 行増え、消さないので、読み取り行数が版の数だけ伸びる。
-- ★ 条件つき索引（WHERE active = 1）にする。索引に入るのは有効な 1 行だけなので、
--   作るときの書き込みは 1 行ぶん（全体の索引なら版の数だけ書く）。版の切り替えでも索引の書き込みは 2 行（外す 1・入れる 1）しか増えない。
--   作るときに表を 1 回なめる（読み取りは版の数ぶん）。
CREATE INDEX IF NOT EXISTS models_active ON models(active) WHERE active = 1;
