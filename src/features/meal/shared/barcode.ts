/**
 * 食品のバーコード(JAN/EAN/UPC。手順4、13-14)の形をそろえる。
 * 数字だけにして、桁数(8・12・13・14)とチェックデジットを確かめる。UPC-A(12桁)は、頭に0を付けて EAN-13 と同じ形にする
 * (同じ商品が UPC-A と EAN-13 のどちらで読まれても、同じバーコードとして扱うため)。
 */

/** GTIN のチェックデジット(右端)が正しいか。右から2桁目から順に 3・1・3・1… の重みをかける */
export function hasValidCheckDigit(code: string): boolean {
  if (!/^\d{8,14}$/.test(code)) return false;
  const digits = [...code].map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((total, d, i) => total + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** バーコードの文字列をそろえる。だめなら null */
export function normalizeBarcode(raw: string): string | null {
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^\d+$/.test(digits) || ![8, 12, 13, 14].includes(digits.length)) return null;
  const code = digits.length === 12 ? `0${digits}` : digits;
  return hasValidCheckDigit(code) ? code : null;
}
