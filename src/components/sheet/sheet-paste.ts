/**
 * The most rows one paste may add to the built-in sheet.
 *
 * Univer turns a paste into a table and adds its rows in one call (`push(...rows)`), which runs out
 * of stack somewhere past 120,000 rows: the paste fails with "Maximum call stack size exceeded"
 * and nothing goes in. 100,000 rows pastes in a few seconds and reaches teammates soon after.
 */
export const MAX_PASTE_ROWS = 100_000;

/**
 * How many rows a paste would add: a line of plain text is a row, and so is a table row of HTML
 * (what's copied from a web page or another spreadsheet). Univer uses the HTML when there is any.
 * A cell with a line break inside quotes is counted twice, which only matters near the limit.
 */
export function pastedRowCount(text: string | undefined, html: string | undefined) {
  if (html) {
    const rows = html.match(/<tr[\s>]/gi)?.length ?? 0;
    if (rows > 0) return rows;
  }
  if (!text) return 0;
  let rows = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    // \r\n is one break; a lone \r or \n is one too.
    if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) rows++;
  }
  // A trailing line break doesn't start another row.
  return /[\r\n]$/.test(text) ? rows - 1 : rows;
}
