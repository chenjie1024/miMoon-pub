// 严格 SemVer（只接受 major.minor.patch）：版本比较不引入第三方依赖。

const PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;

// 解析版本号；非法返回 null。
function parse(version) {
  const match = PATTERN.exec(String(version == null ? '' : version).trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

// 校验是否为严格版本号。
function valid(version) {
  return parse(version) !== null;
}

// 比较两个版本；任一非法返回 null。
function compare(left, right) {
  const a = parse(left);
  const b = parse(right);
  if (!a || !b) return null;
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  }
  return 0;
}

// left 是否比 right 新。
function isNewer(left, right) {
  return compare(left, right) === 1;
}

module.exports = {
  parse,
  valid,
  compare,
  isNewer,
};
