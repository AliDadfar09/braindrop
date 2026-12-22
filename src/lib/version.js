// Check common npm ranges against an already resolved version. Unsupported
// syntax returns null so the caller can report uncertainty instead of guessing.
function testPart(version, part) {
  const match = /^(\^|~|>=?|<=?|=)?v?(\d+)(?:\.(\d+|[x*]))?(?:\.(\d+|[x*]))?$/i.exec(part);
  if (!match) return null;
  const [, op, ...raw] = match;
  const precision = raw.findIndex(s => !s || /^[x*]$/i.test(s));
  const length = precision < 0 ? 3 : precision;
  if (raw.slice(length).some(s => s && /^\d/.test(s))) return null;
  const target = raw.map((n, i) => i < length ? Number(n) : 0);
  if (!target.every(Number.isSafeInteger)) return null;
  const compare = count => {
    for (let i = 0; i < count; i++) if (version[i] !== target[i]) return version[i] - target[i];
    return 0;
  };
  switch (op) {
    case ">": return compare(length) > 0;
    case ">=": return compare(length) >= 0;
    case "<": return compare(length) < 0;
    case "<=": return compare(length) <= 0;
    case "~": return compare(3) >= 0 && compare(Math.min(2, length)) === 0;
    case "^": {
      const first = target.findIndex(n => n !== 0);
      return compare(3) >= 0 && compare(first < 0 ? length : first + 1) === 0;
    }
    default: return compare(length) === 0;
  }
}

export function satisfiesNpm(version, range) {
  if (!version) return null;
  if (!range || /^[x*]$/i.test(range)) return true;
  const numbers = /^(\d+)\.(\d+)\.(\d+)(?:\+[-.\w]+)?$/.exec(version)?.slice(1).map(Number);
  if (!numbers || !numbers.every(Number.isSafeInteger)) return null;
  const branches = range.split("||").map(branch => {
    const checks = branch.trim().replace(/([~^]|[><]=?|=)\s+/g, "$1").split(/\s+/).map(part => testPart(numbers, part));
    return checks.includes(null) ? null : checks.every(Boolean);
  });
  if (branches.includes(true)) return true;
  return branches.includes(null) ? null : false;
}
