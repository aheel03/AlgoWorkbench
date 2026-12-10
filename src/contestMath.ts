export function integer(text: string) {
  if (!/^[+-]?\d{1,128}$/.test(text.trim())) throw Error('Enter a whole number of up to 128 digits.');
  return BigInt(text.trim());
}

export function powerMod(base: bigint, exponent: bigint, mod: bigint) {
  if (mod < 1n) throw Error('Modulus must be at least 1.');
  if (exponent < 0n) throw Error('Exponent must be nonnegative.');
  let result = 1n % mod;
  base = (base % mod + mod) % mod;
  while (exponent > 0n) {
    if (exponent & 1n) result = result * base % mod;
    base = base * base % mod;
    exponent >>= 1n;
  }
  return result;
}

export function chooseMod(n: bigint, r: bigint, mod: bigint) {
  if (mod < 1n) throw Error('Modulus must be at least 1.');
  if (n < 0n || r < 0n) throw Error('n and r must be nonnegative.');
  if (r > n || mod === 1n) return 0n;
  const k = r < n - r ? r : n - r;
  if (!k) return 1n;
  // Exact division works for composite moduli as well. Bound the intermediate size.
  if (k > 10000n || k * BigInt(n.toString(2).length) > 500000n) {
    if (n > 1000000n) throw Error('For large r, use n up to 1,000,000.');
    // For central coefficients, factor the factorials before reducing modulo m.
    const limit = Number(n), chosen = Number(k);
    const composite = new Uint8Array(limit + 1);
    let result = 1n;
    for (let p = 2; p <= limit; p++) {
      if (composite[p]) continue;
      for (let j = p * p; j <= limit; j += p) composite[j] = 1;
      let exponent = 0;
      for (let q = p; q <= limit; q *= p) {
        exponent += Math.floor(limit / q) - Math.floor(chosen / q) - Math.floor((limit - chosen) / q);
      }
      if (exponent) result = result * powerMod(BigInt(p), BigInt(exponent), mod) % mod;
    }
    return result;
  }
  let value = 1n;
  for (let i = 1n; i <= k; i++) value = value * (n - k + i) / i;
  return value % mod;
}

export function primeLabel(text: string) {
  const n = integer(text);
  if (n < 2n) return 'Not prime';
  if (n >= 2n ** 64n) throw Error('Exceeds 64-bit range');
  if (n === 2n) return 'Prime';
  if (n % 2n === 0n) return 'Composite';
  let odd = n - 1n, shifts = 0;
  while (odd % 2n === 0n) { odd /= 2n; shifts++; }
  // Deterministic Miller–Rabin witnesses for unsigned 64-bit inputs.
  for (const base of [2n, 325n, 9375n, 28178n, 450775n, 9780504n, 1795265022n]) {
    if (base % n === 0n) continue;
    let x = powerMod(base, odd, n);
    if (x === 1n || x === n - 1n) continue;
    for (let i = 1; i < shifts && x !== n - 1n; i++) x = x * x % n;
    if (x !== n - 1n) return 'Composite';
  }
  return 'Prime';
}

// Parse arithmetic directly. A power is right associative and binds tighter than unary minus.
export function calculate(expression: string) {
  const tokens = expression.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[^\s]/gi) ?? [];
  if (tokens.length > 256) throw Error('Use up to 256 numbers and operators.');
  let index = 0;
  function take(token: string) {
    if (tokens[index] !== token) return false;
    index++;
    return true;
  }
  function unary(): number {
    if (take('-')) return -unary();
    if (take('+')) return unary();
    let value: number;
    if (take('(')) {
      value = sum();
      if (!take(')')) throw Error('Add the closing parenthesis.');
    } else {
      const token = tokens[index++];
      if (!token || !/^[\d.]/.test(token) || !Number.isFinite(Number(token))) throw Error('Enter a valid number.');
      value = Number(token);
    }
    return take('^') ? value ** unary() : value;
  }
  function product() {
    let value = unary();
    while (['*', '/', '%'].includes(tokens[index])) {
      const op = tokens[index++], right = unary();
      if (right === 0 && op !== '*') throw Error('Cannot divide by zero.');
      if (op === '*') value *= right;
      else if (op === '/') value /= right;
      else value %= right;
    }
    return value;
  }
  function sum() {
    let value = product();
    while (['+', '-'].includes(tokens[index])) {
      const op = tokens[index++];
      const right = product();
      value += op === '+' ? right : -right;
    }
    return value;
  }
  const value = sum();
  if (index !== tokens.length) throw Error('Check the operators and parentheses.');
  if (!Number.isFinite(value)) throw Error('Result is outside the finite real-number range.');
  return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(15)));
}
