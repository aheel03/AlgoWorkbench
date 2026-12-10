import { useState } from 'react';
import { Binary, BookOpen, Calculator, Clock3, Combine, ShieldCheck } from 'lucide-react';
import { calculate, chooseMod, integer, powerMod, primeLabel } from './contestMath';
import './contest-tools.css';

export const contestTools = [
  { id: 'formulas', label: 'Formula list', icon: BookOpen },
  { id: 'ncr-mod', label: 'nCr mod', icon: Combine },
  { id: 'binary-exponentiation', label: 'Binary exponentiation', icon: Binary },
  { id: 'time-complexity', label: 'Time complexity', icon: Clock3 },
  { id: 'prime-checker', label: 'Prime checker', icon: ShieldCheck },
  { id: 'calculator', label: 'General calculator', icon: Calculator },
] as const;

type Section = { title: string; columns: string[]; rows: string[][] };
const formulas: Section[] = [
  { title: 'Sums and series', columns: ['Quantity', 'Formula'], rows: [
    ['First n positive integers', 'n(n + 1) / 2'], ['First n squares', 'n(n + 1)(2n + 1) / 6'],
    ['First n cubes', '[n(n + 1) / 2]²'], ['Arithmetic series, n terms', 'n(first + last) / 2'],
    ['Geometric series, n terms', 'a(1 − qⁿ) / (1 − q); for q = 1 use na'],
  ] },
  { title: 'Counting and number theory', columns: ['Quantity', 'Formula'], rows: [
    ['Choose r of n', 'C(n,r) = n! / [r!(n − r)!]'], ['Order r of n', 'P(n,r) = n! / (n − r)!'],
    ['Subsets of n elements', '2ⁿ'], ['Unordered pairs of n elements', 'n(n − 1) / 2'],
    ['LCM of positive integers', 'lcm(a,b) = a / gcd(a,b) × b'],
    ['Inverse modulo prime p, a coprime to p', 'a⁻¹ ≡ aᵖ⁻² (mod p)'],
    ['Divisors for prime factorization n = ∏ pᵢᵉⁱ', '∏ (eᵢ + 1)'],
  ] },
  { title: 'Geometry', columns: ['Quantity', 'Formula'], rows: [
    ['Squared distance', '(x₂ − x₁)² + (y₂ − y₁)²'], ['Manhattan distance', '|x₂ − x₁| + |y₂ − y₁|'],
    ['2D cross product', 'uₓvᵧ − uᵧvₓ'], ['Triangle area', '|(B − A) × (C − A)| / 2'],
    ['Simple polygon area, vertices in boundary order', '½ |Σ (xᵢyᵢ₊₁ − yᵢxᵢ₊₁)|, wrapping to the first vertex'],
  ] },
];
const complexities: Section[] = [
  { title: 'Growth rates', columns: ['Complexity', 'Example', 'Approximate work'], rows: [
    ['O(log n)', 'Binary search', 'n = 10⁹ → 30 halvings'], ['O(√n)', 'Trial division', 'n = 10¹² → 10⁶ candidates'],
    ['O(n)', 'Linear scan', 'n = 10⁷ → 10⁷ visits'], ['O(n log n)', 'Merge sort', 'n = 10⁶ → ~2 × 10⁷ element visits'],
    ['O(n²)', 'All ordered pairs', 'n = 3,000 → 9 × 10⁶ pairs'], ['O(n³)', 'Floyd–Warshall', 'n = 300 → 27 × 10⁶ updates'],
    ['O(2ⁿ)', 'Enumerate subset masks', 'n = 20 → 1,048,576 masks'], ['O(n!)', 'Enumerate permutations', 'n = 10 → 3,628,800 permutations'],
  ] },
  { title: 'C++ STL operations', columns: ['Operation', 'Complexity'], rows: [
    ['vector[i] / vector.at(i)', 'O(1)'], ['vector.push_back', 'O(1) amortized'], ['vector insert / erase in the middle', 'O(n)'],
    ['map / set find, insert, erase by key', 'O(log n)'], ['unordered_map / unordered_set lookup', 'O(1) average, O(n) worst case'],
    ['priority_queue push / pop', 'O(log n) comparisons'], ['deque push / pop at either end', 'O(1)'],
    ['sort', 'O(n log n) comparisons'], ['lower_bound on a sorted vector', 'O(log n)'],
    ['next_permutation', 'O(n) worst case'],
  ] },
];

function Reference({ sections }: { sections: Section[] }) {
  return <>
    <nav className="reference-links" aria-label="Reference sections">{sections.map((s, i) =>
      <a key={s.title} className="button secondary" href={`#section-${i}`}>{s.title}</a>
    )}</nav>
    {sections.map((s, i) => <section className="panel reference-panel" key={s.title} id={`section-${i}`}>
      <div className="panel-header"><h2>{s.title}</h2></div>
      <table><thead><tr>{s.columns.map(col => <th key={col} scope="col">{col}</th>)}</tr></thead>
        <tbody>{s.rows.map(row => <tr key={row[0]}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table>
    </section>)}
  </>;
}

function readable(compute: () => string) {
  try { return compute(); } catch (error) { return error instanceof Error ? error.message : 'Check your input.'; }
}

function PrimeChecker() {
  const [input, setInput] = useState('');
  const tokens = input.trim() ? input.trim().split(/[\s,]+/).filter(Boolean) : [];
  return <section className="panel contest-card">
    <label>Numbers<textarea value={input} onChange={e => setInput(e.target.value)} maxLength={4096} rows={3}
      placeholder="12 17 100 7" aria-describedby="prime-help" /></label>
    <p id="prime-help" className="muted">Separate up to 100 integers with spaces, commas, or new lines. Supports positive integers below 2⁶⁴.</p>
    <div aria-live="polite">{tokens.length > 100 ? 'Enter up to 100 integers.' : tokens.map((token, i) =>
      <div key={i} className="prime-row"><code>{token}</code><strong>{readable(() => primeLabel(token))}</strong></div>)}</div>
  </section>;
}

const calculatorForms = {
  'ncr-mod': { fields: ['n', 'r', 'Modulus'], examples: ['10', '3', '1000'], help: 'Choose r items from n, then take the remainder. Any positive modulus works.' },
  'binary-exponentiation': { fields: ['Base', 'Exponent', 'Modulus'], examples: ['2', '10', '1000'], help: 'Compute baseᵉˣᵖ mod m. Use a nonnegative exponent and a positive modulus.' },
  calculator: { fields: ['Expression'], examples: ['(12 + 8) * 3 / 2'], help: 'Use +, −, *, /, % (remainder), ^ (power), and parentheses. Decimal results use floating-point arithmetic.' },
};

function CalculatorForm({ kind }: { kind: keyof typeof calculatorForms }) {
  const { fields, examples, help } = calculatorForms[kind];
  const [values, setValues] = useState<string[]>(() => fields.map(() => ''));
  const complete = values.every(v => v.trim());
  const answer = complete ? readable(() => {
    if (kind === 'calculator') return calculate(values[0].replaceAll('−', '-'));
    const [a, b, m] = values.map(integer);
    return String(kind === 'ncr-mod' ? chooseMod(a, b, m) : powerMod(a, b, m));
  }) : 'Enter ' + fields.map(f => f.toLowerCase()).join(', ') + ' to see the result.';
  return <section className="panel contest-card">
    <p className="muted">{help}</p>
    <div className="contest-fields">{fields.map((field, i) => <label key={field}>{field}
      <input value={values[i]} maxLength={kind === 'calculator' ? 512 : 129} placeholder={examples[i]} autoComplete="off"
        onChange={e => setValues(values.map((v, j) => j === i ? e.target.value : v))} /></label>)}</div>
    <div className="contest-result"><span>Result</span><output aria-live="polite">{answer}</output></div>
  </section>;
}

export function ContestTool({ tool }: { tool: typeof contestTools[number] }) {
  return <section className="page-content contest-tool">
    <div className="page-heading"><h1><tool.icon size={23} />{tool.label}</h1></div>
    {tool.id === 'formulas' ? <Reference sections={formulas} /> : tool.id === 'time-complexity' ? <Reference sections={complexities} />
      : tool.id === 'prime-checker' ? <PrimeChecker /> : <CalculatorForm kind={tool.id} />}
  </section>;
}
