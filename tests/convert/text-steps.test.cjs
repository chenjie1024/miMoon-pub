// steps-text.cjs 的单元测试：编码回退、CSV/TSV/JSON 互转、HTML 片段与限额错误。
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  decodeText,
  csvParse,
  csvStringify,
  steps,
} = require('../../electron/main/services/convert/steps-text.cjs');

const EXPECTED_STEPS = [
  'md>html', 'html>md', 'html>txt', 'txt>html',
  'csv>json', 'csv>tsv', 'csv>html',
  'tsv>csv', 'tsv>json', 'tsv>html',
  'json>csv', 'json>txt', 'json>html',
];

test('steps：声明的转换步骤齐全', () => {
  for (const name of EXPECTED_STEPS) assert.equal(typeof steps[name], 'function', name);
});

test('decodeText：识别 UTF-8 BOM 与 UTF-16LE/BE BOM', () => {
  assert.equal(decodeText(Buffer.from('\uFEFFabc', 'utf8')), 'abc');
  assert.equal(decodeText(Buffer.from([0xff, 0xfe, 0x2d, 0x4e, 0x87, 0x65])), '中文');
  assert.equal(decodeText(Buffer.from([0xfe, 0xff, 0x4e, 0x2d, 0x65, 0x87])), '中文');
});

test('decodeText：严格 UTF-8 失败后回退 GB18030', () => {
  // 这两个字节在 UTF-8 里不是合法续字节，在 GB18030 里是「中文」。
  assert.equal(decodeText(Buffer.from([0xd6, 0xd0, 0xce, 0xc4])), '中文');
  assert.equal(decodeText(Buffer.from('中文', 'utf8')), '中文');
  assert.equal(decodeText(Buffer.alloc(0)), '');
});

test('csvParse：引号、双引号转义、引号内换行、CRLF 与 BOM', () => {
  const rows = csvParse(
    '\uFEFFa,b\r\n1,"x,y"\r\n2,"他说""你好"""\r\n3,"第一行\n第二行"\r\n'
  );
  assert.deepEqual(rows, [
    ['a', 'b'],
    ['1', 'x,y'],
    ['2', '他说"你好"'],
    ['3', '第一行\n第二行'],
  ]);
  assert.deepEqual(csvParse(''), []);
  assert.deepEqual(csvParse('a,b\n'), [['a', 'b']]);
  assert.deepEqual(csvParse('a,b,,'), [['a', 'b', '', '']]);
});

test('csvStringify：UTF-8 BOM、CRLF、必要字段加引号', () => {
  const output = csvStringify([
    ['a', 'b'],
    ['x,y', '他说"hi"'],
    ['多\n行', ''],
  ]);
  assert.ok(output.startsWith('\uFEFFa,b\r\n'));
  assert.ok(output.includes('"x,y","他说""hi"""'));
  assert.ok(output.includes('"多\n行",'));
  assert.equal(csvStringify([], {}), '');
  assert.equal(csvStringify([['a', 'b']], { bom: false, delimiter: '\t' }), 'a\tb');
});

test('md>html 与 txt>html：Markdown 片段与纯文本转义', () => {
  const html = steps['md>html']({ text: '# 标题\n\n**粗体**' });
  assert.ok(html.includes('<h1>标题</h1>'));
  assert.ok(html.includes('<strong>粗体</strong>'));
  assert.equal(steps['md>html']({ text: '' }), '');
  assert.equal(
    steps['txt>html']({ input: Buffer.from('<b>x</b>') }),
    '<pre class="plain">&lt;b&gt;x&lt;/b&gt;</pre>'
  );
  assert.equal(steps['txt>html']({ text: '' }), '');
});

test('html>md 与 html>txt：复用 markup 转换并丢弃脚本', () => {
  assert.equal(
    steps['html>md']({ text: '<h1>T</h1><p>a <b>b</b></p><script>bad()</script>' }),
    '# T\n\na **b**'
  );
  assert.equal(
    steps['html>txt']({ text: '<h1>T</h1><p>a&amp;b</p><script>bad()</script>' }),
    'T\n\na&b'
  );
  assert.equal(steps['html>md']({ text: '' }), '');
  assert.equal(steps['html>txt']({ text: '' }), '');
});

test('csv>json：首行表头、空表头 columnN、重复表头加后缀', () => {
  const json = steps['csv>json']({
    text: 'name,,name\n张三,1,李四\n',
  });
  assert.deepEqual(JSON.parse(json), [{ name: '张三', column2: '1', name_2: '李四' }]);
  assert.equal(steps['csv>json']({ text: '' }), '[]');
  assert.equal(steps['csv>json']({ text: 'a,b\n' }), '[]');
});

test('csv>tsv 与 csv>html：输出 BOM/CRLF 与安全表格', () => {
  const tsv = steps['csv>tsv']({ text: 'a,b\n1,"x,y"\n' });
  assert.ok(tsv.startsWith('\uFEFF'));
  assert.ok(tsv.includes('a\tb\r\n1\tx,y'));

  const html = steps['csv>html']({ text: '名称,值\n<脚本>,1\n' });
  assert.ok(html.includes('<table>'));
  assert.ok(html.includes('<th>名称</th>'));
  assert.ok(html.includes('<td>&lt;脚本&gt;</td>'));
  assert.equal(steps['csv>html']({ text: '' }), '');
});

test('tsv>csv、tsv>json 与 tsv>html', () => {
  const csv = steps['tsv>csv']({ text: 'a\tb\r\n1\t2\r\n' });
  assert.ok(csv.startsWith('\uFEFFa,b\r\n1,2'));

  const json = steps['tsv>json']({ text: 'a\tb\n1\t2\n' });
  assert.deepEqual(JSON.parse(json), [{ a: '1', b: '2' }]);

  const html = steps['tsv>html']({ text: 'a\tb\n1\t2\n' });
  assert.ok(html.includes('<td>1</td><td>2</td>'));
});

test('json>csv：对象数组、标量数组、单对象与嵌套值', () => {
  const objects = steps['json>csv']({
    text: JSON.stringify([{ a: 1, b: { x: 2 } }, { b: 3, c: null }]),
  });
  assert.ok(objects.startsWith('\uFEFFa,b,c\r\n'));
  assert.ok(objects.includes('1,"{""x"":2}",'));
  assert.ok(objects.includes(',3,'));

  assert.equal(steps['json>csv']({ text: '[1,"a"]' }), '\uFEFFvalue\r\n1\r\na');
  assert.equal(steps['json>csv']({ text: '{"a":1,"b":2}' }), '\uFEFFa,b\r\n1,2');
  assert.equal(steps['json>csv']({ text: '[]' }), '');
});

test('json>txt 与 json>html：对象数组表格、其它美化 JSON', () => {
  assert.equal(
    steps['json>txt']({ text: '[{"a":1},{"a":2}]' }),
    'a\n1\n2'
  );
  assert.equal(steps['json>txt']({ text: '{"a":1}' }), '{\n  "a": 1\n}');

  const table = steps['json>html']({ text: '[{"a":"<x>"}]' });
  assert.ok(table.includes('<table>'));
  assert.ok(table.includes('&lt;x&gt;'));
  assert.ok(!table.includes('<x>'));
  assert.equal(steps['json>html']({ text: '1' }), '<pre>1</pre>');
  assert.equal(steps['json>html']({ text: '[]' }), '');
});

test('json 输入错误：解析失败、元素混排、顶层标量都抛中文错误', () => {
  assert.throws(() => steps['json>csv']({ text: '{bad' }), /JSON 解析失败/);
  assert.throws(() => steps['json>csv']({ text: '[1,[2]]' }), /无法转换/);
  assert.throws(() => steps['json>csv']({ text: '"x"' }), /顶层/);
});

test('限额：行数、单元格与文本大小超限时抛中文错误', () => {
  assert.throws(
    () => steps['csv>json']({ text: 'a\n1\n2\n', limits: { maxRows: 2 } }),
    /行数超过/
  );
  assert.throws(
    () => steps['csv>json']({ text: 'a,b\n1,2\n', limits: { maxCells: 3 } }),
    /单元格数量超过/
  );
  assert.throws(
    () => steps['md>html']({ text: 'hello', limits: { maxTextBytes: 2 } }),
    /文本超过/
  );
});
