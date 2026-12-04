import React from 'react';

interface CopilotMarkdownProps {
  content: string;
  className?: string;
}

/**
 * Renders inline Markdown tokens safely as React nodes:
 * - **bold** / __bold__
 * - *italic* / _italic_
 * - `inline code`
 * - [label](url) links
 * - [P1 · ...] citation chips
 */
function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Combined tokenizer for code, bold, italic, markdown links, and bracketed participant citations
  const tokenRegex =
    /(`[^`]+`|\*\*[^*\n]+?\*\*|__[^_\n]+?__|(?<!\*)\*[^*\n]+?\*(?!\*)|\[[^\]]+\]\(https?:\/\/[^)]+\)|\[(?:P\d+|[A-Za-z0-9_-]+\s*·)[^\]]{2,80}\])/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${tokenIdx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="px-1.5 py-0.5 mx-0.5 rounded-md text-[12.5px] font-mono font-medium bg-[#EAF1FA] text-[#234B78] dark:bg-[#528BCA]/20! dark:text-[#93C5FD]!"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      nodes.push(
        <strong key={key} className="font-semibold text-[#131C18] dark:text-[#F8FAFC]!">
          {renderInline(token.slice(2, -2), `${key}-b`)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic text-[#334155] dark:text-[#CBD5E1]!">
          {renderInline(token.slice(1, -1), `${key}-i`)}
        </em>
      );
    } else if (token.startsWith('[') && token.includes('](') && token.endsWith(')')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (linkMatch) {
        nodes.push(
          <a
            key={key}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#528BCA] hover:underline font-medium"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('[') && token.endsWith(']')) {
      nodes.push(
        <span
          key={key}
          className="inline-flex items-center px-2 py-0.5 mx-0.5 rounded-full text-[11.5px] font-semibold bg-[#EAF1FA] text-[#234B78] dark:bg-[#528BCA]/20! dark:text-[#93C5FD]! align-baseline"
        >
          {token.slice(1, -1)}
        </span>
      );
    } else {
      nodes.push(token);
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

/**
 * Clean, zero-XSS structured Markdown renderer for Empathy Copilot chat replies.
 * Supports headings (#..####), bold/italic, inline code, citation pills, bulleted & numbered lists,
 * blockquotes, horizontal rules, fenced code blocks, and GFM tables.
 */
export const CopilotMarkdown: React.FC<CopilotMarkdownProps> = ({ content, className = '' }) => {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Skip blank lines
    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre
          key={`b-${blockKey++}`}
          className="my-2.5 p-3 rounded-xl bg-[#F2F5F3] dark:bg-white/[0.06]! text-[12.5px] font-mono text-[#1E293B] dark:text-[#E2E8F0]! overflow-x-auto leading-relaxed"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push(
        <hr
          key={`b-${blockKey++}`}
          className="my-3 border-0 border-t border-[#E2E6E4] dark:border-white/[0.08]!"
        />
      );
      i++;
      continue;
    }

    // Headings (# .. ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].replace(/\s+#+$/, '').trim();
      const key = `b-${blockKey++}`;
      if (level === 1) {
        blocks.push(
          <h2
            key={key}
            className="font-heading text-[17px] font-bold text-[#131C18] dark:text-[#F8FAFC]! mt-4 mb-1.5 first:mt-0 tracking-[-0.01em]"
          >
            {renderInline(headingText, key)}
          </h2>
        );
      } else if (level === 2) {
        blocks.push(
          <h3
            key={key}
            className="font-heading text-[15.5px] font-bold text-[#1C1B1F] dark:text-[#F8FAFC]! mt-3.5 mb-1.5 first:mt-0 tracking-[-0.01em]"
          >
            {renderInline(headingText, key)}
          </h3>
        );
      } else if (level === 3) {
        blocks.push(
          <h4
            key={key}
            className="font-heading text-[14.5px] font-semibold text-[#234B78] dark:text-[#93C5FD]! mt-3 mb-1 first:mt-0"
          >
            {renderInline(headingText, key)}
          </h4>
        );
      } else {
        blocks.push(
          <h5
            key={key}
            className="font-heading text-[13.5px] font-semibold text-[#2F7A6B] dark:text-[#96D6C7]! mt-2.5 mb-1 first:mt-0"
          >
            {renderInline(headingText, key)}
          </h5>
        );
      }
      i++;
      continue;
    }

    // GFM Markdown Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = parseTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      const key = `b-${blockKey++}`;
      blocks.push(
        <div
          key={key}
          className="my-3 overflow-x-auto rounded-xl border border-[#E2E6E4] dark:border-white/[0.1]!"
        >
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#F2F5F3] dark:bg-white/[0.06]! border-b border-[#E2E6E4] dark:border-white/[0.1]!">
                {headers.map((h, hIdx) => (
                  <th
                    key={`${key}-h-${hIdx}`}
                    className="px-3 py-2 font-heading font-semibold text-[#1E293B] dark:text-[#F8FAFC]! whitespace-nowrap"
                  >
                    {renderInline(h, `${key}-h-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6E4] dark:divide-white/[0.08]!">
              {rows.map((row, rIdx) => (
                <tr key={`${key}-r-${rIdx}`} className="bg-white dark:bg-transparent!">
                  {headers.map((_, cIdx) => (
                    <td
                      key={`${key}-c-${rIdx}-${cIdx}`}
                      className="px-3 py-2 text-[#334155] dark:text-[#CBD5E1]! align-top leading-snug"
                    >
                      {renderInline(row[cIdx] || '-', `${key}-c-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Blockquote (> ...)
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      const key = `b-${blockKey++}`;
      blocks.push(
        <blockquote
          key={key}
          className="my-2.5 pl-3.5 pr-3 py-2 rounded-r-xl border-l-[3px] border-[#528BCA] bg-[#F4F8FC] dark:bg-[#528BCA]/10! text-[13.5px] italic text-[#334155] dark:text-[#CBD5E1]! leading-relaxed"
        >
          {renderInline(quoteLines.join(' '), key)}
        </blockquote>
      );
      continue;
    }

    // Unordered list (- / * / •)
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      const key = `b-${blockKey++}`;
      blocks.push(
        <ul key={key} className="my-2 space-y-1.5 pl-1">
          {items.map((item, idx) => (
            <li
              key={`${key}-li-${idx}`}
              className="flex items-start gap-2 text-[14.5px] leading-relaxed text-[#1E293B] dark:text-[#E2E8F0]!"
            >
              <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[#528BCA] shrink-0" />
              <span className="flex-1 min-w-0">{renderInline(item, `${key}-li-${idx}`)}</span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list (1. / 2. / ...)
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: { num: string; text: string }[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        const m = lines[i].trim().match(/^(\d+)[.)]\s+(.+)$/);
        if (m) items.push({ num: m[1], text: m[2] });
        i++;
      }
      const key = `b-${blockKey++}`;
      blocks.push(
        <ol key={key} className="my-2 space-y-1.5 pl-1">
          {items.map((item, idx) => (
            <li
              key={`${key}-ol-${idx}`}
              className="flex items-start gap-2 text-[14.5px] leading-relaxed text-[#1E293B] dark:text-[#E2E8F0]!"
            >
              <span className="font-heading text-xs font-bold text-[#528BCA] tabular-nums mt-0.5 min-w-[18px] shrink-0">
                {item.num}.
              </span>
              <span className="flex-1 min-w-0">{renderInline(item.text, `${key}-ol-${idx}`)}</span>
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Standard paragraph (collect consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s+|```|[-*•]\s+|\d+[.)]\s+|>\s?|---+|\*\*\*+|___+)/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    if (paraLines.length > 0) {
      const key = `b-${blockKey++}`;
      blocks.push(
        <p
          key={key}
          className="my-2 first:mt-0 last:mb-0 text-[14.5px] leading-relaxed text-[#1E293B] dark:text-[#E2E8F0]!"
        >
          {renderInline(paraLines.join(' '), key)}
        </p>
      );
    }
  }

  return <div className={`space-y-0.5 break-words ${className}`}>{blocks}</div>;
};
