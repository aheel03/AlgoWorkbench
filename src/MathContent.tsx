import { useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { Code2, Eye, Pencil, Sigma } from 'lucide-react';
import 'katex/dist/katex.min.css';

/** Normalize \(...\) and \[...\] math delimiters outside code spans/blocks into $/$$ for remark-math. */
export function normalizeLatexDelimiters(input: string): string {
  const parts = input.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner}$`);
    })
    .join('');
}

export function MathMarkdown({ content, className = '' }: { content: string; className?: string }) {
  const normalized = useMemo(() => normalizeLatexDelimiters(content), [content]);
  return (
    <div className={`math-markdown ${className}`.trim()}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: 'ignore' }]]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}

type Snippet = { label: string; title: string; before: string; after?: string; placeholder?: string; math?: boolean };

const MATH_SNIPPETS: Snippet[] = [
  { label: '$x$', title: 'Inline LaTeX ($...$)', before: '$', after: '$', placeholder: 'x^2 + y^2 = z^2' },
  { label: '$$', title: 'Display LaTeX block ($$...$$)', before: '\n$$\n', after: '\n$$\n', placeholder: '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}' },
  { label: 'a/b', title: 'Fraction (\\frac)', before: '\\frac{', after: '}{b}', placeholder: 'a', math: true },
  { label: 'Σ', title: 'Summation (\\sum)', before: '\\sum_{i=1}^{n} ', after: '', placeholder: 'a_i', math: true },
  { label: 'C(n,k)', title: 'Binomial coefficient (\\binom)', before: '\\binom{', after: '}{k}', placeholder: 'n', math: true },
  { label: '≤', title: 'Less or equal (\\le)', before: '\\le ', after: '', placeholder: '', math: true },
  { label: 'mod', title: 'Modulo (\\pmod)', before: '\\equiv ', after: ' \\pmod{m}', placeholder: 'r', math: true },
  { label: 'O(·)', title: 'Complexity notation', before: 'O(', after: ')', placeholder: 'n \\log n', math: true },
  { label: '```', title: 'Code block', before: '\n```cpp\n', after: '\n```\n', placeholder: '// code here' },
];

function isInsideMath(text: string, pos: number): boolean {
  let inInline = false;
  let inDisplay = false;
  let inCode = false;
  let inFence = false;
  for (let i = 0; i < pos; i++) {
    if (!inCode && text.startsWith('```', i)) {
      inFence = !inFence;
      i += 2;
      continue;
    }
    if (inFence) continue;
    if (text[i] === '`') {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (!inInline && text.startsWith('$$', i)) {
      inDisplay = !inDisplay;
      i++;
      continue;
    }
    if (!inDisplay && text[i] === '$') {
      inInline = !inInline;
    }
  }
  return inInline || inDisplay;
}

export function MathMarkdownEditor({
  value,
  onChange,
  placeholder = 'Write with Markdown and LaTeX ($inline$ or $$block$$)…',
  ariaLabel = 'Markdown and LaTeX editor',
  minRows = 10,
  maxLength = 40000,
  compact = false,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  minRows?: number;
  maxLength?: number;
  compact?: boolean;
}) {
  const [mode, setMode] = useState<'write' | 'preview' | 'split'>(compact ? 'write' : 'split');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function insertSnippet(snippet: Snippet) {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const wrapMath = Boolean(snippet.math) && !isInsideMath(value, start);
    const before = `${wrapMath ? '$' : ''}${snippet.before}`;
    const after = `${snippet.after || ''}${wrapMath ? '$' : ''}`;
    const selected = value.slice(start, end) || snippet.placeholder || '';
    const inserted = `${before}${selected}${after}`;
    const next = `${value.slice(0, start)}${inserted}${value.slice(end)}`.slice(0, maxLength);
    onChange(next);
    if (!el) return;
    const cursorStart = start + before.length;
    const cursorEnd = cursorStart + selected.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(cursorStart, cursorEnd);
    });
  }

  return (
    <div className={`math-editor ${compact ? 'compact' : ''}`}>
      <div className="math-editor-toolbar">
        <div className="math-editor-tabs" role="tablist" aria-label="Editor view mode">
          <button type="button" role="tab" aria-selected={mode === 'write'} className={mode === 'write' ? 'active' : ''} onClick={() => setMode('write')}>
            <Pencil size={13} /> Write
          </button>
          {!compact && (
            <button type="button" role="tab" aria-selected={mode === 'split'} className={`split-tab ${mode === 'split' ? 'active' : ''}`} onClick={() => setMode('split')}>
              <Code2 size={13} /> Split
            </button>
          )}
          <button type="button" role="tab" aria-selected={mode === 'preview'} className={mode === 'preview' ? 'active' : ''} onClick={() => setMode('preview')}>
            <Eye size={13} /> Preview
          </button>
        </div>

        <div className="math-snippet-bar" aria-label="LaTeX quick insert">
          <span className="math-snippet-hint" title="Supports $...$ inline and $$...$$ block LaTeX">
            <Sigma size={12} /> LaTeX
          </span>
          {MATH_SNIPPETS.map(snippet => (
            <button
              key={snippet.label}
              type="button"
              className="math-snippet-btn"
              title={snippet.title}
              onClick={() => {
                if (mode === 'preview') setMode(compact ? 'write' : 'split');
                insertSnippet(snippet);
              }}
            >
              {snippet.label}
            </button>
          ))}
        </div>
      </div>

      <div className={`math-editor-panes mode-${mode}`}>
        {mode !== 'preview' && (
          <textarea
            ref={textareaRef}
            aria-label={ariaLabel}
            className="math-editor-input"
            rows={minRows}
            maxLength={maxLength}
            placeholder={placeholder}
            value={value}
            onChange={e => onChange(e.target.value)}
          />
        )}
        {mode !== 'write' && (
          <div className="math-editor-preview" aria-label="Live LaTeX preview">
            {value.trim() ? (
              <MathMarkdown content={value} />
            ) : (
              <p className="muted small-text">Nothing to preview yet. Use <code>$...$</code> for inline math or <code>$$...$$</code> for display equations.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
