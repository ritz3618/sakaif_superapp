-- 筋トレ記録(2026-12-18 PR #96。ユーザー依頼): セットの種類とメモ(今のアプリと同じく、セットごとのメモ欄)。
-- kind: 空はふつうのセット、'up' はアップ(ウォームアップ)、'drop' はドロップ(直前のセットに付くセット)。
-- アップとドロップはセット数に数えない(部位のセット数・そろそろ・週ごとのセット数・分析のきついセット)。負荷量には入れる。
ALTER TABLE training_sets ADD COLUMN kind TEXT;
ALTER TABLE training_sets ADD COLUMN memo TEXT;
