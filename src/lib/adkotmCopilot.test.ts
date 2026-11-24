import test from 'node:test';
import assert from 'node:assert/strict';
import type { InterviewRecord } from '../types';
import {
  extractLocationFromFilename,
  stripRecordingExtension,
  verifyEvidenceQuote,
  enforceStrictGrounding,
  syncFlatDecodeFromFieldStates,
  computeReviewProgress,
  isHumanVerifiedRecord,
  buildTranscriptHighlightSegments,
  buildTranscriptCroppingSegments,
  buildUpdatedFieldItemFromEdit,
  nudgeSpanBoundary,
  resolveFieldSpanOffsets,
  snapCropBoundaryToWord,
  scanMissedSignals,
  proposeTaxonomyNormalizations,
  applyTaxonomyNormalizations,
} from './adkotmCopilot';

test('stripRecordingExtension strips media and text extensions cleanly', () => {
  assert.equal(stripRecordingExtension('AEON Mall Shah Alam 10/29.m4a'), 'AEON Mall Shah Alam 10/29');
  assert.equal(stripRecordingExtension('Interview 1.mp3'), 'Interview 1');
  assert.equal(stripRecordingExtension('Notes.txt'), 'Notes');
});

test('extractLocationFromFilename parses mall/venue names and ignores generic names', () => {
  assert.equal(extractLocationFromFilename('AEON Mall Shah Alam 10/29.m4a'), 'AEON Mall Shah Alam');
  assert.equal(extractLocationFromFilename('Brem Mall Kepong NSK 10-26 (2).m4a'), 'Brem Mall Kepong NSK');
  assert.equal(extractLocationFromFilename('Jaya Grocer Elmina 291026 Part 1.m4a'), 'Jaya Grocer Elmina');
  assert.equal(extractLocationFromFilename('Recording 1.m4a'), null);
  assert.equal(extractLocationFromFilename('Interview 4.txt'), null);
});

test('verifyEvidenceQuote matches exact and whitespace/smart-quote normalized substrings', () => {
  const transcript = 'Every morning I give my kids Yakult after breakfast. We stay in Kepong.';
  const exact = verifyEvidenceQuote(transcript, 'give my kids Yakult after breakfast');
  assert.ok(exact);
  assert.equal(exact.matchedText, 'give my kids Yakult after breakfast');

  const norm = verifyEvidenceQuote(transcript, 'we stay in kepong');
  assert.ok(norm);
  assert.equal(norm.matchedText, 'We stay in Kepong');

  const missing = verifyEvidenceQuote(transcript, 'drinks goat milk every night');
  assert.equal(missing, null);
});

test('enforceStrictGrounding nulls ungrounded fields and falls back IL from filename', () => {
  const transcript = 'I always buy Yakult at the supermarket because my daughter likes it.';
  const grounded = enforceStrictGrounding(
    {
      productsPurchased: {
        code: 'Probiotic Drinks',
        evidence_quote: 'buy Yakult at the supermarket',
        confidence: 'HIGH',
      },
      residentialLocation: {
        code: 'Subang Jaya',
        evidence_quote: 'I live in Subang Jaya', // fabricated quote not in transcript!
        confidence: 'HIGH',
      },
      dailyRoutine: {
        code: 'Morning gym routine',
        evidence_quote: null, // missing quote!
        confidence: 'REVIEW_NEEDED',
      },
    },
    transcript,
    'AEON Mall Shah Alam 10/29.m4a'
  );

  assert.equal(grounded.productsPurchased.code, 'Probiotic Drinks');
  assert.equal(grounded.productsPurchased.status, 'STAGED');
  assert.equal(grounded.productsPurchased.confidence, 'HIGH');

  assert.equal(grounded.residentialLocation.code, null);
  assert.equal(grounded.residentialLocation.confidence, 'NULL');

  assert.equal(grounded.dailyRoutine.code, null);
  assert.equal(grounded.dailyRoutine.confidence, 'NULL');

  assert.equal(grounded.interviewLocation.code, 'AEON Mall Shah Alam');
  assert.equal(grounded.interviewLocation.confidence, 'HIGH');
  assert.equal(grounded.interviewLocation.source, 'filename_metadata');
});

test('enforceStrictGrounding atomizes semicolon-bundled codes and deduplicates >= 60% same-dimension overlaps', () => {
  const transcript = 'i take one in the morning. one dose of probiotics. Amway has many products.';
  const grounded = enforceStrictGrounding(
    {
      supplementProducts: {
        code: 'Probiotics; Amway products',
        evidence_quote: 'one dose of probiotics.',
        confidence: 'HIGH',
      },
      productCategory: {
        code: 'probiotic',
        evidence_quote: 'one dose of probiotics.',
        confidence: 'HIGH',
      },
      productsPurchased: {
        code: 'Dietary Supplements',
        evidence_quote: 'one dose of probiotics.',
        confidence: 'HIGH',
      },
      brandPreferences: {
        code: 'Amway',
        evidence_quote: 'Amway',
        confidence: 'HIGH',
      },
      consumptionTiming: {
        code: 'Morning; every meal',
        evidence_quote: 'in the morning',
        confidence: 'HIGH',
      },
    },
    transcript,
    'Jaya Grocer Elmina Lakeside Mall (3) 10-29.m4a'
  );

  // Semicolon-bundled cross-sentence leak must be atomized to quote-grounded clause only
  assert.equal(grounded.supplementProducts.code, 'Probiotics');
  assert.equal(grounded.consumptionTiming.code, 'Morning');

  // Redundant same-dimension O overlaps on the exact same phrase must be deduplicated
  assert.equal(grounded.productCategory.code, null);
  assert.equal(grounded.productsPurchased.code, null);

  // Distinct brand (PP1) on non-overlapping phrase must be preserved
  assert.equal(grounded.brandPreferences.code, 'Amway');
});

test('syncFlatDecodeFromFieldStates keeps REJECTED fields out of flat postAnalysisCodes', () => {
  const synced = syncFlatDecodeFromFieldStates({
    productsPurchased: {
      code: 'Probiotic Drinks',
      evidence_quote: 'buy Yakult',
      confidence: 'HIGH',
      status: 'ACCEPTED',
    },
    residentialLocation: {
      code: 'Kepong',
      evidence_quote: 'stay in Kepong',
      confidence: 'REVIEW_NEEDED',
      status: 'REJECTED',
    },
  });

  assert.equal(synced.postAnalysisCodes.PP, 'Probiotic Drinks');
  assert.equal(synced.objects.productsPurchased, 'Probiotic Drinks');
  assert.equal(synced.postAnalysisCodes.RL, null);
  assert.equal(synced.demographic.residentialLocation, null);
  assert.equal(synced.evidenceQuotes.length, 1);
  assert.equal(synced.evidenceQuotes[0].quote, 'buy Yakult');
});

test('buildTranscriptHighlightSegments maps quotes to non-overlapping dimension spans', () => {
  const transcript = 'I stay in Kepong. Every morning my child drinks Yakult.';
  const segments = buildTranscriptHighlightSegments(transcript, {
    residentialLocation: {
      code: 'Kepong',
      evidence_quote: 'stay in Kepong',
      confidence: 'HIGH',
      status: 'ACCEPTED',
    },
    productsPurchased: {
      code: 'Probiotic Drinks',
      evidence_quote: 'drinks Yakult',
      confidence: 'HIGH',
      status: 'STAGED',
    },
  });

  const highlighted = segments.filter((s) => s.fieldKey);
  assert.equal(highlighted.length, 2);
  assert.equal(highlighted[0].dimension, 'D');
  assert.equal(highlighted[0].text, 'stay in Kepong');
  assert.equal(highlighted[1].dimension, 'O');
  assert.equal(highlighted[1].text, 'drinks Yakult');
});

test('buildTranscriptHighlightSegments attaches shared fieldKeys when two fields quote the same span', () => {
  const transcript = 'I always buy Vitagen and Yakult for my children.';
  const segments = buildTranscriptHighlightSegments(transcript, {
    productsPurchased: {
      code: 'Probiotic Drinks',
      evidence_quote: 'buy Vitagen and Yakult',
      confidence: 'HIGH',
      status: 'ACCEPTED',
    },
    brandPreferences: {
      code: 'Vitagen, Yakult',
      evidence_quote: 'buy Vitagen and Yakult',
      confidence: 'HIGH',
      status: 'STAGED',
    },
  });

  const highlighted = segments.filter((s) => s.fieldKey);
  assert.equal(highlighted.length, 1);
  assert.ok(highlighted[0].fieldKeys?.includes('productsPurchased'));
  assert.ok(highlighted[0].fieldKeys?.includes('brandPreferences'));
});

test('scanMissedSignals detects uncoded constipation, swimmer, and local brand cues', () => {
  const transcript =
    'I buy Yakult for my family. Lately my younger son has constipation and he is a competitive swimmer. We also tried Biogaya and Amway supplements.';
  const fieldStates = {
    brandPreferences: {
      code: 'Yakult',
      evidence_quote: 'I buy Yakult for my family.',
      confidence: 'HIGH' as const,
      status: 'ACCEPTED' as const,
    },
  };

  const signals = scanMissedSignals(transcript, fieldStates);
  const keywords = signals.map((s) => (s.matchedKeyword || '').toLowerCase());
  assert.ok(keywords.some((k) => k.includes('constipation')));
  assert.ok(keywords.some((k) => k.includes('swimmer')));
  assert.ok(keywords.some((k) => k.includes('biogaya')));
  assert.ok(keywords.some((k) => k.includes('amway')));
});

test('Human Verified gating excludes staged AI drafts and includes human_verified records', () => {
  const stagedRecord: InterviewRecord = {
    id: 'rec_1',
    fileName: 'Test 1.m4a',
    fileType: 'audio',
    mimeType: 'audio/mp4',
    source: 'local_upload',
    uploadedAt: 1,
    status: 'completed',
    transcript: 'I drink Yakult.',
    decodeStatus: 'decoded',
    reviewStatus: 'needs_review',
    adkotmDecode: syncFlatDecodeFromFieldStates({
      productsPurchased: {
        code: 'Probiotic Drinks',
        evidence_quote: 'drink Yakult',
        confidence: 'REVIEW_NEEDED',
        status: 'STAGED',
      },
    }),
  };

  assert.equal(computeReviewProgress(stagedRecord).status, 'needs_review');
  assert.equal(computeReviewProgress(stagedRecord).flagCount, 1);
  assert.equal(isHumanVerifiedRecord(stagedRecord), false);

  const verifiedRecord: InterviewRecord = {
    ...stagedRecord,
    reviewStatus: 'human_verified',
  };
  assert.equal(isHumanVerifiedRecord(verifiedRecord), true);
});

test('proposeTaxonomyNormalizations and applyTaxonomyNormalizations standardize PP while preserving PP1 brands', () => {
  const r1: InterviewRecord = {
    id: 'r1',
    fileName: 'AEON Mall 10/29.m4a',
    fileType: 'audio',
    mimeType: 'audio/mp4',
    source: 'local_upload',
    uploadedAt: 1,
    status: 'completed',
    transcript: 'We buy Vitagen and Yakult.',
    decodeStatus: 'decoded',
    reviewStatus: 'human_verified',
    adkotmDecode: syncFlatDecodeFromFieldStates({
      productsPurchased: {
        code: 'Vitagen and Yakult',
        evidence_quote: 'buy Vitagen and Yakult',
        confidence: 'HIGH',
        status: 'ACCEPTED',
      },
      brandPreferences: {
        code: 'Vitagen',
        evidence_quote: 'buy Vitagen and Yakult',
        confidence: 'HIGH',
        status: 'ACCEPTED',
      },
    }),
  };

  const proposals = proposeTaxonomyNormalizations([r1]);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].normalizedValue, 'Probiotic Drinks');
  assert.equal(proposals[0].preservedBrands['r1'], 'Vitagen, Yakult');

  const updated = applyTaxonomyNormalizations([r1], proposals, [proposals[0].id]);
  assert.equal(updated[0].adkotmDecode?.postAnalysisCodes.PP, 'Probiotic Drinks');
  assert.equal(updated[0].adkotmDecode?.postAnalysisCodes.PP1, 'Vitagen, Yakult');

  // Compound source label matching 2 rules must NEVER generate two conflicting overwrite proposals
  const r2: InterviewRecord = {
    id: 'r2',
    fileName: 'Lotus Cheras (6) 10/29.m4a',
    fileType: 'audio',
    mimeType: 'audio/mp4',
    source: 'local_upload',
    uploadedAt: 2,
    status: 'completed',
    transcript: 'We buy yogurt and Yakult.',
    decodeStatus: 'decoded',
    reviewStatus: 'needs_review',
    adkotmDecode: syncFlatDecodeFromFieldStates({
      productsPurchased: {
        code: 'Yogurt and Probiotic Drinks',
        evidence_quote: 'buy yogurt and Yakult',
        confidence: 'HIGH',
        status: 'STAGED',
      },
      brandPreferences: {
        code: 'Yakult',
        evidence_quote: 'Yakult',
        confidence: 'HIGH',
        status: 'STAGED',
      },
    }),
  };

  const r2Proposals = proposeTaxonomyNormalizations([r2]);
  assert.equal(r2Proposals.length, 1);
  assert.equal(r2Proposals[0].normalizedValue, 'Probiotic Drinks');
  assert.equal(r2Proposals[0].preservedBrands['r2'], 'Yakult');
});

test('buildTranscriptHighlightSegments splits partially overlapping and nested multi-category spans cleanly', () => {
  const transcript = 'We usually buy Yakult for our child every weekend.';
  const segments = buildTranscriptHighlightSegments(transcript, {
    productsPurchased: {
      code: 'Probiotic Drinks',
      evidence_quote: 'usually buy Yakult for our child',
      confidence: 'HIGH',
      status: 'ACCEPTED',
    },
    brandPreferences: {
      code: 'Yakult',
      evidence_quote: 'Yakult for our child every weekend.',
      confidence: 'HIGH',
      status: 'STAGED',
    },
  });

  const highlighted = segments.filter((s) => s.fieldKey);
  assert.equal(highlighted.length, 3);
  assert.equal(highlighted[0].text, 'usually buy');
  assert.deepEqual(highlighted[0].fieldKeys, ['productsPurchased']);
  assert.equal(highlighted[1].text, 'Yakult for our child');
  assert.ok(highlighted[1].fieldKeys?.includes('productsPurchased'));
  assert.ok(highlighted[1].fieldKeys?.includes('brandPreferences'));
  assert.equal(highlighted[2].text, 'every weekend.');
  assert.deepEqual(highlighted[2].fieldKeys, ['brandPreferences']);
  // Ensure no highlighted segment starts or ends with whitespace or is pure whitespace
  for (const h of highlighted) {
    assert.equal(h.text, h.text.trim());
    assert.ok(h.text.length > 0);
  }

  // Nested multi-category overlap: Object (O) phrases inside Activity (A) clauses
  const nestedTranscript =
    'i take one in the morning. one dose of probiotics. when i eat alone, i make sure to have vegetables.';
  const nestedSegments = buildTranscriptHighlightSegments(nestedTranscript, {
    dailyRoutine: {
      code: 'Morning probiotic intake',
      evidence_quote: 'i take one in the morning. one dose of probiotics.',
      confidence: 'HIGH',
      status: 'STAGED',
    },
    supplementProducts: {
      code: 'Probiotics',
      evidence_quote: 'dose of probiotics',
      confidence: 'HIGH',
      status: 'STAGED',
    },
    foodConsumptionBehaviour: {
      code: 'Includes vegetables when eating alone',
      evidence_quote: 'when i eat alone, i make sure to have vegetables.',
      confidence: 'HIGH',
      status: 'STAGED',
    },
    foodProducts: {
      code: 'Vegetables',
      evidence_quote: 'vegetables',
      confidence: 'HIGH',
      status: 'STAGED',
    },
  });

  const probioticsSeg = nestedSegments.find((s) => s.text === 'dose of probiotics');
  assert.ok(probioticsSeg);
  assert.deepEqual(probioticsSeg.dimensions, ['A', 'O']);
  assert.deepEqual(probioticsSeg.fieldKeys, ['dailyRoutine', 'supplementProducts']);

  const vegSeg = nestedSegments.find((s) => s.text === 'vegetables');
  assert.ok(vegSeg);
  assert.deepEqual(vegSeg.dimensions, ['A', 'O']);
  assert.deepEqual(vegSeg.fieldKeys, ['foodConsumptionBehaviour', 'foodProducts']);
});

test('resolveFieldSpanOffsets, snapCropBoundaryToWord, and nudgeSpanBoundary trim spans cleanly', () => {
  const transcript = 'She is a child. already grown up, already adult. boy.';
  const fieldStates = {
    householdComposition: {
      code: 'Adult son',
      evidence_quote: 'child. already grown up, already adult. boy.',
      confidence: 'HIGH' as const,
      status: 'STAGED' as const,
      source: 'transcript' as const,
    },
  };

  const resolved = resolveFieldSpanOffsets(transcript, fieldStates, 'householdComposition');
  assert.ok(resolved);
  assert.equal(resolved.matchedText, 'child. already grown up, already adult. boy.');

  // Snap raw drag near "already" (start) and after "adult." (end)
  const snappedStart = snapCropBoundaryToWord(
    transcript,
    transcript.indexOf('already adult.') + 2,
    'start',
    resolved.start,
    resolved.end
  );
  assert.equal(transcript.slice(snappedStart, resolved.end), 'already adult. boy.');

  // Nudge start +1w (shrink) and -1w (expand)
  const shrunkStart = nudgeSpanBoundary(transcript, resolved.start, resolved.end, 'start', 1);
  assert.equal(shrunkStart.text, 'already grown up, already adult. boy.');

  const expandedStart = nudgeSpanBoundary(transcript, shrunkStart.start, shrunkStart.end, 'start', -1);
  assert.equal(expandedStart.text, 'child. already grown up, already adult. boy.');

  // Nudge end -1w and +1w, plus clamp check so start never exceeds end
  const shrunkEnd = nudgeSpanBoundary(transcript, shrunkStart.start, shrunkStart.end, 'end', -1);
  assert.equal(shrunkEnd.text, 'already grown up, already adult.');
  assert.ok(shrunkEnd.start < shrunkEnd.end);
});

test('buildTranscriptCroppingSegments preserves contiguous transcript offsets and other highlights', () => {
  const transcript = 'I stay in Kepong. child. already grown up, already adult. boy.';
  const fieldStates = {
    residentialLocation: {
      code: 'Kepong',
      evidence_quote: 'stay in Kepong',
      confidence: 'HIGH' as const,
      status: 'ACCEPTED' as const,
    },
    householdComposition: {
      code: 'Adult son',
      evidence_quote: 'child. already grown up, already adult. boy.',
      confidence: 'HIGH' as const,
      status: 'STAGED' as const,
    },
  };

  const cropStart = transcript.indexOf('already adult.');
  const cropEnd = transcript.length;
  const segs = buildTranscriptCroppingSegments(
    transcript,
    fieldStates,
    'householdComposition',
    cropStart,
    cropEnd
  );

  assert.equal(segs.map((s) => s.text).join(''), transcript);
  const activeCrop = segs.find((s) => s.isActiveCrop);
  assert.ok(activeCrop);
  assert.equal(activeCrop.text, 'already adult. boy.');
  assert.equal(activeCrop.fieldKey, 'householdComposition');
  assert.ok(segs.some((s) => !s.isActiveCrop && s.fieldKey === 'residentialLocation' && s.text === 'stay in Kepong'));
});

test('buildUpdatedFieldItemFromEdit preserves ACCEPTED status and promotes STAGED drafts to MANUAL', () => {
  const accepted = buildUpdatedFieldItemFromEdit(
    {
      code: 'Buy',
      evidence_quote: 'so buy it',
      confidence: 'HIGH',
      status: 'ACCEPTED',
      source: 'transcript',
    },
    {
      code: 'Purchases yogurt for child',
      evidence_quote: 'buy it',
    }
  );
  assert.equal(accepted.status, 'ACCEPTED');
  assert.equal(accepted.code, 'Purchases yogurt for child');
  assert.equal(accepted.evidence_quote, 'buy it');
  assert.equal(accepted.confidence, 'HIGH');

  const staged = buildUpdatedFieldItemFromEdit(
    {
      code: 'Adult child',
      evidence_quote: 'child. already grown up, already adult. boy.',
      confidence: 'REVIEW_NEEDED',
      status: 'STAGED',
      source: 'transcript',
    },
    {
      code: 'Adult son',
      evidence_quote: 'already adult. boy.',
    }
  );
  assert.equal(staged.status, 'MANUAL');
  assert.equal(staged.confidence, 'HIGH');
  assert.equal(staged.evidence_quote, 'already adult. boy.');
});

