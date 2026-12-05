"""
文部科学省「日本食品標準成分表（八訂）増補2023年」第2章(データ)の Excel から、
食事記録で使う列(食品番号・食品名・エネルギー・たんぱく質・脂質・炭水化物)だけを取り出して、
server/mext-data.ts を作る。開発の環境(Linux)で1回だけ動かすもので、利用者の Mac には何も入れない。

  python3 -I mext-convert.py <第2章のExcel> <出力先 mext-data.ts>

出典: 文部科学省「日本食品標準成分表（八訂）増補2023年」
  https://www.mext.go.jp/a_menu/syokuhinseibun/mext_00001.html
  (2026-03-27 公開の Excel。同日の正誤表の訂正は反映済みであることを確かめた)
利用条件: 文部科学省ウェブサイト利用規約(出典の記載で商用も可。数値データは著作権の対象外)
  https://www.mext.go.jp/b_menu/1351168.htm

値の読み方(成分表の記号): Tr(微量)・(Tr) は 0、( ) つきの推定値は中の数、-(未測定)と空欄は 0。

作り直したら、server/mext.ts の MEXT_VERSION を変える(次の定期実行から入れ直す)。
"""
import re
import sys

import openpyxl

SOURCE_FILE = "20260327-mxt_kagsei-mext-000029402_02.xlsx"
# 成分識別子の行(12行目)の列: ENERC_KCAL, PROT-(たんぱく質), FAT-(脂質), CHOCDF-(炭水化物)
COLUMNS = {"ENERC_KCAL": None, "PROT-": None, "FAT-": None, "CHOCDF-": None}


def value(cell):
    if cell is None:
        return 0.0
    if isinstance(cell, (int, float)):
        return float(cell)
    text = str(cell).strip().strip("()")
    if text in ("", "-", "*", "Tr"):
        return 0.0
    return float(text)


def fmt(n):
    return str(int(n)) if n == int(n) else f"{n:.1f}".rstrip("0").rstrip(".")


def main(src, dst):
    ws = openpyxl.load_workbook(src, read_only=True, data_only=True)["表全体"]
    rows = list(ws.iter_rows(values_only=True))
    ids = rows[11]
    for i, name in enumerate(ids):
        if name in COLUMNS:
            COLUMNS[name] = i
    assert all(v is not None for v in COLUMNS.values()), COLUMNS
    lines = []
    for r in rows[12:]:
        code = r[1]
        if not code:
            continue
        name = re.sub(r"\s+", " ", str(r[3]).replace("　", " ")).strip()
        assert "\t" not in name and "`" not in name and "\\" not in name and "$" not in name
        kcal, p, f, c = (value(r[COLUMNS[k]]) for k in ("ENERC_KCAL", "PROT-", "FAT-", "CHOCDF-"))
        lines.append("\t".join([str(code), name, fmt(kcal), fmt(p), fmt(f), fmt(c)]))
    with open(dst, "w", encoding="utf-8") as out:
        out.write("/**\n")
        out.write(" * 文部科学省「日本食品標準成分表（八訂）増補2023年」から、食品番号・食品名・エネルギー(kcal)・\n")
        out.write(" * たんぱく質・脂質・炭水化物(可食部100gあたり、g)を取り出したもの(tools/mext-convert.py で作る。手で直さない)。\n")
        out.write(f" * 元のファイル: {SOURCE_FILE}(2026-03-27 公開。同日の正誤表の訂正は反映済み)\n")
        out.write(" * 出典: https://www.mext.go.jp/a_menu/syokuhinseibun/mext_00001.html\n")
        out.write(" * 記号は数に直した: Tr・(Tr) は 0、( ) つきの推定値は中の数、-(未測定)は 0。\n")
        out.write(" */\n")
        out.write(f"/** 1行が1食品: 食品番号 TAB 食品名 TAB kcal TAB たんぱく質 TAB 脂質 TAB 炭水化物({len(lines)}食品) */\n")
        out.write("export const MEXT_TSV = `\n")
        out.write("\n".join(lines))
        out.write("\n`;\n")
    print(len(lines), "foods")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
