const pad2 = (n: number) => String(n).padStart(2, '0');

/** 保存するファイルの名前。いつ保存したか分かるよう、先頭に yyyymmddhhmmss_（端末の時刻）を付ける。 */
export const stampedName = (name: string, at = new Date()) =>
  `${at.getFullYear()}${[at.getMonth() + 1, at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds()].map(pad2).join('')}_${name}`;
