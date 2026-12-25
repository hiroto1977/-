'use strict';
// 同じ見た目の指定 (`style={{ fontSize: 11, color: 'var(--text-mute)' }}`) を、束ねた後に 1 つへまとめる (2026-12-25)。
//
// 画面のコードは、決まった値だけの `style` を要素ごとに書く。束ねると同じ中身がそのまま並び、軽量版では
// 1,100 種類・同じ物が最大 57 回、合わせて約 57 KB が繰り返しだった。ここでは束ねて縮めた後のコードを構文木で読み、
// **値がすべて決まっている** `style` のうち 2 回以上出る物だけを、頭に置いた 1 つの定数へ向ける。
//
// 画面の形は変わらない: React は `style` の中身を読むだけで書き換えず、同じ物を渡せば比べる手間も減る。
// 書き換えてよいのは、鍵が普通の名前で、値が数・文字列・真偽・null (と符号つきの数) だけの `style` に限る ——
// 変数・関数・展開 (`...`) が 1 つでも入る物は、描くたびに値が変わりうるので触らない。
const NAME = '$style';

/** 値が決まっているか (描くたびに変わらないか)。 */
function isFixed(node) {
  if (node.type === 'Literal') return !(node.value instanceof RegExp) && node.regex === undefined;
  if (node.type === 'TemplateLiteral') return node.expressions.length === 0;
  return node.type === 'UnaryExpression' && (node.operator === '-' || node.operator === '!') && node.argument.type === 'Literal';
}

/** 値がすべて決まっている、`style` の中身か。 */
function isFixedStyle(node) {
  return (
    node.type === 'Property' && !node.computed && !node.method && node.kind === 'init' && !node.shorthand &&
    (node.key.type === 'Identifier' ? node.key.name : node.key.value) === 'style' &&
    node.value.type === 'ObjectExpression' && node.value.properties.length > 0 &&
    node.value.properties.every((p) => p.type === 'Property' && p.kind === 'init' && !p.computed && !p.method && !p.shorthand && isFixed(p.value))
  );
}

/** 構文木の中の、まとめてよい `style` の範囲。 */
function fixedStyles(root) {
  const found = [];
  const rest = [root];
  while (rest.length > 0) {
    const node = rest.pop();
    if (Array.isArray(node)) {
      for (const v of node) if (v !== null && typeof v === 'object') rest.push(v);
      continue;
    }
    if (isFixedStyle(node)) found.push([node.value.start, node.value.end]);
    for (const [key, v] of Object.entries(node)) if (key !== 'parent' && v !== null && typeof v === 'object') rest.push(v);
  }
  return found.sort((a, b) => a[0] - b[0]);
}

/**
 * @param {string} code 束ねた後のコード
 * @param {(code: string) => unknown} parse 構文木にする関数 (ESTree)
 * @returns {{ code: string, styles: number, uses: number }} まとめた後のコードと、まとめた種類・箇所の数
 */
function hoistStyles(code, parse) {
  if (code.includes(NAME)) throw new Error(`hoist-styles: 束の中に ${NAME} という名前が既に在ります`);
  const program = parse(code);
  const places = fixedStyles(program);
  const count = new Map();
  for (const [from, to] of places) count.set(code.slice(from, to), (count.get(code.slice(from, to)) ?? 0) + 1);
  // 短い物・回数の少ない物は、まとめると長くなる (`$style[123]` と区切りの分)。
  const worth = [...count].filter(([text, n]) => text.length * (n - 1) > (NAME.length + 5) * n + 1).sort((a, b) => b[1] - a[1]).map(([text]) => text);
  if (worth.length === 0) return { code, styles: 0, uses: 0 };
  const index = new Map(worth.map((text, i) => [text, i]));
  let out = '';
  let at = 0;
  let uses = 0;
  for (const [from, to] of places) {
    const i = index.get(code.slice(from, to));
    if (i === undefined) continue;
    if (code[from] !== '{' || code[to - 1] !== '}') throw new Error('hoist-styles: 構文木の位置がコードと合いません');
    out += `${code.slice(at, from)}${NAME}[${i}]`;
    at = to;
    uses += 1;
  }
  out += code.slice(at);
  // 置き場所は、頭の指示 ("use strict") と取り込みの後ろ (取り込みはどこに在っても先に働く)。
  const head = program.body.filter((n) => n.type === 'ImportDeclaration' || (n.type === 'ExpressionStatement' && typeof n.directive === 'string'));
  const cut = head.length === 0 ? 0 : head[head.length - 1].end;
  if (places.some(([from]) => from < cut)) throw new Error('hoist-styles: 取り込みより前に style が在ります');
  return { code: `${out.slice(0, cut)}${cut === 0 ? '' : ';'}const ${NAME}=[${worth.join(',')}];${out.slice(cut)}`, styles: worth.length, uses };
}

module.exports = { hoistStyles };
