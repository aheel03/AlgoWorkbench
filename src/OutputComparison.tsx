import { useMemo, useState } from 'react';
import type { RunResult } from './types';
import './output-comparison.css';

function lines(output: string) {
  const normalized = output.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  return output === '' ? [] : normalized.split('\n');
}

function mismatches(expected: string, actual: string) {
  const expectedLines = lines(expected);
  const actualLines = lines(actual);
  const differences = [];
  for (let index = 0; index < Math.max(expectedLines.length, actualLines.length); index++) {
    const expected = expectedLines[index];
    const actual = actualLines[index];
    if (expected?.trimEnd() !== actual?.trimEnd()) differences.push({ line: index + 1, expected, actual });
  }
  return differences;
}

const pageSize = 20;

export function OutputComparison({ expected, onChange, result, busy }: {
  expected: string; onChange: (value: string) => void; result: RunResult | null; busy: boolean;
}) {
  const [page, setPage] = useState(0);
  const differences = useMemo(() => {
    if (!result || result.status !== 'success' || result.exitCode !== 0 || result.truncated) return null;
    return mismatches(expected, result.output);
  }, [expected, result]);
  const currentPage = Math.min(page, Math.max(0, Math.ceil((differences?.length ?? 0) / pageSize) - 1));
  const summary = busy ? 'Waiting for the current run.' :
    !result ? 'Run your code to compare its output.' :
    result.truncated ? 'Output was truncated. A full comparison is unavailable.' :
    !differences ? 'Comparison requires a successful run.' :
    differences.length ? `${differences.length} mismatched ${differences.length === 1 ? 'line' : 'lines'}. First mismatch on line ${differences[0].line}.` :
    'Output matches.';

  return <div className="output-comparison">
    <label htmlFor="ide-expected-output">Expected output</label>
    <textarea id="ide-expected-output" value={expected} onChange={e => { onChange(e.target.value); setPage(0); }}
      placeholder="Paste the correct output here" rows={4} spellCheck={false} aria-describedby="ide-comparison-help" />
    <p id="ide-comparison-help" className="muted small-text">Compares lines in order and ignores trailing whitespace and one final line break. Leave blank to expect no output.</p>
    <p role="status" className={differences?.length ? 'comparison-mismatch' : differences ? 'accent' : 'muted'}>{summary}</p>
    {!!differences?.length && <>
      <table className="comparison-table" aria-label="Mismatched output lines">
        <thead><tr><th scope="col">Line</th><th scope="col">Expected</th><th scope="col">Actual</th></tr></thead>
        <tbody>{differences.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(diff => (
          <tr key={diff.line}><th scope="row">{diff.line}</th>
            <td>{diff.expected === undefined ? <em>Extra line in actual output</em> : diff.expected === '' ? <em>Blank line</em> : <code>{diff.expected}</code>}</td>
            <td>{diff.actual === undefined ? <em>Missing line</em> : diff.actual === '' ? <em>Blank line</em> : <code>{diff.actual}</code>}</td>
          </tr>
        ))}</tbody>
      </table>
      {differences.length > pageSize && <div className="actions comparison-pages">
        <button className="button secondary" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Previous</button>
        <span className="muted small-text">Page {currentPage + 1} of {Math.ceil(differences.length / pageSize)}</span>
        <button className="button secondary" disabled={(currentPage + 1) * pageSize >= differences.length} onClick={() => setPage(currentPage + 1)}>Next</button>
      </div>}
    </>}
  </div>;
}
