export type DocumentSegmentationMode = 'multi_respondent' | 'single_interviewee';

export interface ParticipantBlock {
  participantId: string; // e.g. 'P1', 'P2', 'P3'
  headerLabel?: string;
  text: string;
  startOffset: number;
  endOffset: number;
}

export interface DocumentSegmentationResult {
  mode: DocumentSegmentationMode;
  blocks: ParticipantBlock[];
}

export interface QuoteScopeOptions {
  participantId?: string;
  occurrenceIndex?: number;
}

export interface ScopedQuoteMatch {
  matchedText: string;
  start: number;
  end: number;
  participantId: string;
  occurrenceIndex: number;
}

/**
 * Matches standalone respondent/demographic profile headers ONLY when they occupy
 * their own line (max ~36 chars) — never inline sentences like "mummy don't like..."
 * or "as a mummy, I always buy...".
 */
const STANDALONE_HEADER_RE =
  /^(?:(?:fr|rl|p|respondent|participant|interviewee|family|case|subject)\s*#?\s*\d{1,3}|(?:mummy|mum|mom|mother|daddy|dad|papa|father|parents?|couple|grandma|grandmother|grandpa|grandfather|grandparent|elderly|senior|auntie|uncle|pregnant\s+mummy|young\s+mummy|working\s+mummy|housewife)(?:\s*(?:#?\d{1,2}|\([^)]{1,18}\)))?)\s*:?$/i;

/**
 * Explicit numbered participant tags (e.g. "FR 1", "RL 2", "Respondent 3", "P2")
 * are strong structural headers on their own.
 */
const EXPLICIT_NUMBERED_HEADER_RE =
  /^(?:fr|rl|p|respondent|participant|interviewee|family|case|subject)\s*#?\s*\d{1,3}\s*:?$/i;

/**
 * Fresh demographic profile opener lines after a blank line when role header is omitted
 * (e.g. "3yo boy", "5yo girl 2yo boy", "Live in kepong", "Live in Puchong").
 */
const DIRECT_DEMOGRAPHIC_OPENER_RE =
  /^(?:\d{1,2}\s*(?:yo|y\/o|yrs?\s*old|years?\s*old)\s*(?:boy|girl|kid|child|son|daughter)|(?:live(?:s|ing)?|stay(?:s|ing)?)\s+in\s+[a-z])/i;

/**
 * Fresh demographic cluster signals expected immediately after a standalone header
 * in Mode A (Multi-Respondent Field Notes): child age/gender, family size, or location.
 */
const DEMOGRAPHIC_CLUSTER_RE =
  /(?:\b\d{1,2}\s*(?:yo|y\/o|yrs?|years?\s*old|months?\s*old|mths?|mo)\b|\b(?:boy|girl|son|daughter|kids?|children|toddler|baby|twins|infant|pregnant)\b|\b(?:live|lives|living|stay|stays|staying|from)\s+(?:in|at|near)\b|\b(?:seri\s+kembangan|kota\s+kemuning|setia\s+alam|batu\s+caves|sungai\s+buloh|ampang|puchong|cheras|subang|kepong|shah\s+alam|klang|pj|petaling\s+jaya|damansara|setapak|sentul|wangsa\s+maju|kajang|bangi|cyberjaya|putrajaya|kl|kuala\s+lumpur|selangor|mont\s+kiara|bangsar|sri\s+petaling|bukit\s+jalil|sunway|usj|ara\s+damansara|elmina|publika|klcc|rawang|selayang|gombak|balakong|semenyih)\b|\b(?:age\s*\d{2}|\d{2}s\b|retiree|retired|housewife|working\s+mum|working\s+mom)\b)/i;

interface LineSpan {
  text: string;
  trimmed: string;
  start: number;
  end: number;
}

function scanLineSpans(transcript: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let cursor = 0;
  const len = transcript.length;

  while (cursor <= len) {
    const nlIdx = transcript.indexOf('\n', cursor);
    const lineEnd = nlIdx === -1 ? len : nlIdx;
    const raw = transcript.slice(cursor, lineEnd).replace(/\r$/, '');
    spans.push({
      text: raw,
      trimmed: raw.trim(),
      start: cursor,
      end: cursor + raw.length,
    });
    if (nlIdx === -1) break;
    cursor = nlIdx + 1;
  }

  return spans;
}

function isInlineDialogueTranscript(lines: LineSpan[]): boolean {
  let speakerColonCount = 0;
  for (const l of lines) {
    if (/^(?:\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s*)?(?:interviewer|researcher|moderator|participant|respondent|speaker\s*\d*)\s*:/i.test(l.trimmed)) {
      speakerColonCount++;
    }
  }
  return speakerColonCount >= 3;
}

/**
 * Context-Aware Participant Segmentation (Mode A vs. Mode B):
 * - Mode A (Multi-Respondent Field Notes / FR / RL Logs): Triggers ONLY when >= 2 standalone
 *   participant headers appear at the start of the file or after a blank line AND are followed
 *   within 1–4 non-empty lines by a fresh demographic cluster (child age/gender or location).
 * - Mode B (Single-Interviewee Transcript): Continuous dialogue or files without repeated
 *   standalone demographic profile headers are treated as a single participant ('P1').
 * - Inline Word Protection: Words like "mummy" or "daddy" inside a sentence NEVER split blocks.
 */
export function segmentTranscriptParticipants(transcript: string): DocumentSegmentationResult {
  if (!transcript || !transcript.trim()) {
    return {
      mode: 'single_interviewee',
      blocks: [{ participantId: 'P1', text: transcript || '', startOffset: 0, endOffset: (transcript || '').length }],
    };
  }

  const lines = scanLineSpans(transcript);

  // Continuous Interviewer/Participant Q&A dialogue -> always Mode B (Single-Interviewee)
  if (isInlineDialogueTranscript(lines)) {
    return {
      mode: 'single_interviewee',
      blocks: [
        {
          participantId: 'P1',
          text: transcript,
          startOffset: 0,
          endOffset: transcript.length,
        },
      ],
    };
  }

  const candidateSplitIndices: Array<{ lineIndex: number; headerLabel: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trimmed || line.trimmed.length > 36) continue;

    // Must be at start of document (first non-empty line) OR immediately preceded by a blank line
    const isFirstContentLine = lines.slice(0, i).every((prev) => !prev.trimmed);
    const precededByBlankLine = i > 0 && !lines[i - 1].trimmed;
    if (!isFirstContentLine && !precededByBlankLine) continue;

    // Must be a standalone header line OR a direct demographic profile opener after a blank line
    const isStandaloneHeader = STANDALONE_HEADER_RE.test(line.trimmed);
    const isDirectDemoOpener =
      !isStandaloneHeader &&
      precededByBlankLine &&
      line.trimmed.length <= 45 &&
      DIRECT_DEMOGRAPHIC_OPENER_RE.test(line.trimmed);
    if (!isStandaloneHeader && !isDirectDemoOpener) continue;

    // Inspect the next 1..4 non-empty lines before the next blank line for a fresh demographic cluster
    const isExplicitNumbered = EXPLICIT_NUMBERED_HEADER_RE.test(line.trimmed);
    let hasFreshDemographicCluster = isExplicitNumbered || isDirectDemoOpener;
    let inspected = 0;
    for (let j = i + 1; j < lines.length && inspected < 4; j++) {
      if (!lines[j].trimmed) break;
      inspected++;
      if (DEMOGRAPHIC_CLUSTER_RE.test(lines[j].trimmed)) {
        hasFreshDemographicCluster = true;
        break;
      }
    }

    if (hasFreshDemographicCluster) {
      candidateSplitIndices.push({
        lineIndex: i,
        headerLabel: line.trimmed.replace(/:$/, '').trim(),
      });
    }
  }

  // Check if there is a leading respondent block before candidateSplitIndices[0]
  // (e.g., Block 1 starts directly with "Live in Puchong\nBuy BioGaia..." followed by "\n\nMummy\n6yo boy...")
  const firstHeaderIdx = candidateSplitIndices[0]?.lineIndex ?? -1;
  const leadingNonEmpty =
    firstHeaderIdx > 0 ? lines.slice(0, firstHeaderIdx).filter((l) => Boolean(l.trimmed)) : [];
  const hasLeadingDemographicBlock =
    leadingNonEmpty.length > 0 &&
    leadingNonEmpty.some((l) => DEMOGRAPHIC_CLUSTER_RE.test(l.trimmed));

  const effectiveStarts: Array<{ lineIndex: number; headerLabel?: string }> = [];
  if (hasLeadingDemographicBlock) {
    const firstNonEmptyIdx = lines.findIndex((l) => Boolean(l.trimmed));
    effectiveStarts.push({
      lineIndex: Math.max(0, firstNonEmptyIdx),
      headerLabel: leadingNonEmpty[0].trimmed.slice(0, 32),
    });
  }
  for (const cand of candidateSplitIndices) {
    effectiveStarts.push(cand);
  }

  // Trigger Mode A ONLY when >= 2 validated respondent blocks exist
  if (effectiveStarts.length < 2) {
    return {
      mode: 'single_interviewee',
      blocks: [
        {
          participantId: 'P1',
          text: transcript,
          startOffset: 0,
          endOffset: transcript.length,
        },
      ],
    };
  }

  const blocks: ParticipantBlock[] = [];
  for (let b = 0; b < effectiveStarts.length; b++) {
    const startLineIdx = b === 0 ? 0 : effectiveStarts[b].lineIndex;
    const endLineIdx =
      b + 1 < effectiveStarts.length ? effectiveStarts[b + 1].lineIndex - 1 : lines.length - 1;

    // Trim trailing blank lines from this block's offset range
    let trimmedEndIdx = endLineIdx;
    while (trimmedEndIdx > startLineIdx && !lines[trimmedEndIdx].trimmed) {
      trimmedEndIdx--;
    }

    const startOffset = lines[startLineIdx].start;
    const endOffset = lines[trimmedEndIdx].end;
    blocks.push({
      participantId: `P${b + 1}`,
      headerLabel: effectiveStarts[b].headerLabel,
      text: transcript.slice(startOffset, endOffset),
      startOffset,
      endOffset,
    });
  }

  return {
    mode: 'multi_respondent',
    blocks,
  };
}

function normalizeSpanText(input: string): { normalized: string; indexMap: number[] } {
  let normalized = '';
  const indexMap: number[] = [];
  let prevSpace = false;

  for (let i = 0; i < input.length; i++) {
    let ch = input[i];
    if (ch === '\u2018' || ch === '\u2019') ch = "'";
    else if (ch === '\u201C' || ch === '\u201D') ch = '"';

    if (/\s/.test(ch)) {
      if (!prevSpace && normalized.length > 0) {
        normalized += ' ';
        indexMap.push(i);
        prevSpace = true;
      }
    } else {
      normalized += ch.toLowerCase();
      indexMap.push(i);
      prevSpace = false;
    }
  }

  if (normalized.endsWith(' ')) {
    normalized = normalized.slice(0, -1);
    indexMap.pop();
  }

  return { normalized, indexMap };
}

function findNthMatchInSlice(
  slice: string,
  baseOffset: number,
  cleanedQuote: string,
  occurrenceIndex: number
): { matchedText: string; start: number; end: number; resolvedOccurrence: number } | null {
  const targetOcc = Math.max(0, Number.isFinite(occurrenceIndex) ? Math.floor(occurrenceIndex) : 0);

  // 1. Exact case-sensitive occurrences
  const exactHits: Array<{ start: number; end: number }> = [];
  let pos = 0;
  while (pos <= slice.length) {
    const idx = slice.indexOf(cleanedQuote, pos);
    if (idx === -1) break;
    exactHits.push({ start: idx, end: idx + cleanedQuote.length });
    pos = idx + 1;
  }

  if (exactHits.length > 0) {
    const chosenIdx = Math.min(targetOcc, exactHits.length - 1);
    const hit = exactHits[chosenIdx];
    return {
      matchedText: slice.slice(hit.start, hit.end),
      start: baseOffset + hit.start,
      end: baseOffset + hit.end,
      resolvedOccurrence: chosenIdx,
    };
  }

  // 2. Normalized whitespace + case-insensitive occurrences
  const normT = normalizeSpanText(slice);
  const normQ = normalizeSpanText(cleanedQuote).normalized;
  if (!normQ || normQ.length < 2) return null;

  const normHits: Array<{ start: number; end: number }> = [];
  let nPos = 0;
  while (nPos <= normT.normalized.length) {
    const idx = normT.normalized.indexOf(normQ, nPos);
    if (idx === -1) break;
    const startOrig = normT.indexMap[idx];
    const lastNormPos = idx + normQ.length - 1;
    const endOrig = (normT.indexMap[lastNormPos] ?? startOrig) + 1;
    normHits.push({ start: startOrig, end: endOrig });
    nPos = idx + 1;
  }

  if (normHits.length === 0) return null;
  const chosenIdx = Math.min(targetOcc, normHits.length - 1);
  const hit = normHits[chosenIdx];
  return {
    matchedText: slice.slice(hit.start, hit.end),
    start: baseOffset + hit.start,
    end: baseOffset + hit.end,
    resolvedOccurrence: chosenIdx,
  };
}

/**
 * Resolves exact character offsets for an evidence quote scoped by
 * { participantId, occurrenceIndex } so repeated phrases across multi-respondent
 * logs (e.g. "Mummy", "Live in Ampang", brand names) always highlight accurately.
 */
export function verifyScopedEvidenceQuote(
  transcript: string,
  quote: string | null | undefined,
  scope?: QuoteScopeOptions,
  precomputedBlocks?: ParticipantBlock[]
): ScopedQuoteMatch | null {
  if (!transcript || !quote) return null;
  const cleanedQuote = String(quote).trim().replace(/^["']+|["']+$/g, '').trim();
  if (cleanedQuote.length < 2) return null;

  const blocks = precomputedBlocks || segmentTranscriptParticipants(transcript).blocks;
  const occ = scope?.occurrenceIndex ?? 0;

  // If participantId is specified, search strictly inside that participant block first
  if (scope?.participantId) {
    const targetBlock = blocks.find(
      (b) => b.participantId.toUpperCase() === scope.participantId!.toUpperCase()
    );
    if (targetBlock) {
      const hit = findNthMatchInSlice(targetBlock.text, targetBlock.startOffset, cleanedQuote, occ);
      if (hit) {
        return {
          matchedText: hit.matchedText,
          start: hit.start,
          end: hit.end,
          participantId: targetBlock.participantId,
          occurrenceIndex: hit.resolvedOccurrence,
        };
      }
    }
  }

  // Fallback: match against full transcript using occurrenceIndex and resolve owning participantId
  const fullHit = findNthMatchInSlice(transcript, 0, cleanedQuote, occ);
  if (!fullHit) return null;

  const ownerBlock =
    blocks.find((b) => fullHit.start >= b.startOffset && fullHit.start <= b.endOffset) || blocks[0];

  return {
    matchedText: fullHit.matchedText,
    start: fullHit.start,
    end: fullHit.end,
    participantId: ownerBlock?.participantId || 'P1',
    occurrenceIndex: fullHit.resolvedOccurrence,
  };
}

/**
 * Formats a prompt-ready segmentation guide showing Mode A (P1..Pn blocks) or Mode B (P1).
 */
export function formatSegmentationPromptBlock(seg: DocumentSegmentationResult): string {
  if (seg.mode === 'multi_respondent') {
    const blockList = seg.blocks
      .map(
        (b) =>
          `--- [${b.participantId}${b.headerLabel ? ` · ${b.headerLabel}` : ''}] ---\n${b.text}`
      )
      .join('\n\n');
    return `DOCUMENT MODE DETECTED: Mode A (Multi-Respondent Field Notes — ${seg.blocks.length} participants: ${seg.blocks.map((b) => b.participantId).join(', ')})
Tag EVERY participant block from top to bottom with equal ADKOTM density. Always attach exact "participant_id" ("P1".."P${seg.blocks.length}") and 0-based "occurrence_index" within that participant block for every quote.

SEGMENTED TRANSCRIPT:
${blockList}`;
  }

  return `DOCUMENT MODE DETECTED: Mode B (Single-Interviewee Transcript — 1 participant: P1)
Treat the entire document as participant "P1". Never split on inline mentions of "mummy" or "daddy" inside regular sentences. Tag every line from top to bottom with equal ADKOTM density and set "participant_id": "P1" with 0-based "occurrence_index".

TRANSCRIPT:
${seg.blocks[0]?.text || ''}`;
}
