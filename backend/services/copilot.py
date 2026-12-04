"""Step-aware AI Copilot service with strict zero-hallucination evidence guardrails."""

from __future__ import annotations

import os
import re
from collections import defaultdict
from typing import Any

import httpx

try:
    from ..schemas import (
        ADKOTM_DIMENSION_ORDER,
        ADKOTMDimensionKey,
        CopilotActionCard,
        CopilotAssistRequest,
        CopilotAssistResponse,
        CopilotCitation,
        CrossAnalysisFormulaInput,
        InterviewRecordInput,
        ParticipantRole,
        VerifiedStatementRecord,
    )
    from .analysis import (
        CHILD_DESCRIPTOR_PATTERN,
        build_haruplate_rd_report,
        clean_text,
        extract_verified_statements,
        is_human_verified_record,
        is_non_interview_meta_data,
        normalize_product_label,
        resolve_participant_context,
        split_clean_retail_venues,
        strip_recording_extension,
        utc_now_iso,
    )
except ImportError:
    from schemas import (
        ADKOTM_DIMENSION_ORDER,
        ADKOTMDimensionKey,
        CopilotActionCard,
        CopilotAssistRequest,
        CopilotAssistResponse,
        CopilotCitation,
        CrossAnalysisFormulaInput,
        InterviewRecordInput,
        ParticipantRole,
        VerifiedStatementRecord,
    )
    from services.analysis import (
        CHILD_DESCRIPTOR_PATTERN,
        build_haruplate_rd_report,
        clean_text,
        extract_verified_statements,
        is_human_verified_record,
        is_non_interview_meta_data,
        normalize_product_label,
        resolve_participant_context,
        split_clean_retail_venues,
        strip_recording_extension,
        utc_now_iso,
    )

INSUFFICIENT_EVIDENCE_PHRASE = "Insufficient verified evidence (0 matching interviews)"

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
COPILOT_MODEL_CHAIN: tuple[tuple[str, str], ...] = (
    ("gemini-3.5-flash-lite", "MINIMAL"),
    ("gemini-4-hydrogen", "LOW"),
)

SIGNAL_RULES: list[tuple[ADKOTMDimensionKey, str, str, re.Pattern[str]]] = [
    (
        "O",
        "objects.productsPurchased",
        "Probiotic / Supplement Purchase",
        re.compile(r"\b(biogaia|yakult|vitagen|probiotic|prebiotic|yogurt|yoghurt|kefir|supplement|vitamin)\b", re.IGNORECASE),
    ),
    (
        "K",
        "knowledge.awarenessLevel",
        "Gut Health / Ingredient Knowledge",
        re.compile(r"\b(gut health|good bacteria|live culture|no sugar|less sugar|preservative|artificial|ingredient list)\b", re.IGNORECASE),
    ),
    (
        "A",
        "activities.shoppingBehavior",
        "Shopping / Feeding Habit",
        re.compile(r"\b(check(?:s|ing)?\s+(?:the\s+)?label|read(?:s|ing)?\s+label|mix(?:es|ing)?\s+into\s+milk|picky eater|refus(?:e|es)\s+to)\b", re.IGNORECASE),
    ),
    (
        "T",
        "timing.consumptionTiming",
        "Consumption / Purchase Cadence",
        re.compile(r"\b(every morning|every day|everyday|daily|twice a week|once a week|monthly|before school|after dinner)\b", re.IGNORECASE),
    ),
    (
        "M",
        "metadata.interviewLocation",
        "Retail Venue Context",
        re.compile(r"\b(jaya grocer|village grocer|aeon|brem mall|the campus|watsons|guardian|caring pharmacy|lotus)\b", re.IGNORECASE),
    ),
]


def _split_sentences(text: str) -> list[str]:
    raw_parts = re.split(r"(?<=[.!?])\s+|\n+", text)
    return [part.strip() for part in raw_parts if len(part.strip()) >= 14]


def _scan_step3_missed_signals(
    target_records: list[InterviewRecordInput],
) -> tuple[list[CopilotActionCard], list[CopilotCitation]]:
    cards: list[CopilotActionCard] = []
    citations: list[CopilotCitation] = []

    for rec in target_records:
        transcript = rec.cleanedTranscript or rec.transcript or ""
        if not transcript.strip():
            continue
        existing_quotes = ""
        if rec.adkotmDecode:
            existing_quotes = " ".join(
                f"{st.code or ''} {st.text or ''} {st.quote or ''} {st.evidence_quote or ''}"
                for st in rec.adkotmDecode.fieldStates.values()
                if st.status in ("ACCEPTED", "MANUAL")
            ).lower()

        respondent = strip_recording_extension(rec.fileName)
        _, role_label, hh = resolve_participant_context(rec)
        venues = split_clean_retail_venues(
            (rec.adkotmDecode.metadata.get("interviewLocation") if rec.adkotmDecode else None)
            or rec.sessionLocation
        )

        for sentence in _split_sentences(transcript):
            lower_sentence = sentence.lower()
            if lower_sentence[:40] in existing_quotes:
                continue
            for dim, field_key, label, pattern in SIGNAL_RULES:
                match = pattern.search(sentence)
                if not match:
                    continue
                if match.group(0).lower() in existing_quotes:
                    continue
                card_id = f"missed-{rec.id}-{dim}-{len(cards) + 1}"
                cards.append(
                    CopilotActionCard(
                        id=card_id,
                        actionType="Accept Tag",
                        title=f"Accept [{dim}] {label}",
                        summary=f"Found uncoded signal '{match.group(0)}' in {respondent}.",
                        targetRecordId=rec.id,
                        dimension=dim,
                        fieldKey=field_key,
                        proposedValue=match.group(0).strip(),
                        evidenceQuote=sentence,
                        payload={
                            "recordId": rec.id,
                            "dimension": dim,
                            "fieldKey": field_key,
                            "value": match.group(0).strip(),
                            "quote": sentence,
                        },
                    )
                )
                citations.append(
                    CopilotCitation(
                        interviewId=rec.id,
                        respondentLabel=respondent,
                        participantRole=role_label,
                        householdContext=hh,
                        venue=venues[0] if venues else None,
                        isVerified=is_human_verified_record(rec),
                        quote=sentence,
                    )
                )
                if len(cards) >= 6:
                    return cards, citations
                break
    return cards, citations


def _scan_step3_contradictions_and_roles(
    target_records: list[InterviewRecordInput],
) -> tuple[list[CopilotActionCard], list[CopilotCitation]]:
    cards: list[CopilotActionCard] = []
    citations: list[CopilotCitation] = []

    for rec in target_records:
        decode = rec.adkotmDecode
        if not decode:
            continue
        respondent = strip_recording_extension(rec.fileName)
        raw_fr = clean_text(
            decode.postAnalysisCodes.get("FR")
            or decode.demographic.get("familyRole")
            or decode.demographic.get("role")
        )
        transcript = rec.cleanedTranscript or rec.transcript or ""
        role, role_label, hh = resolve_participant_context(rec)

        # Catch child descriptor mistakenly stored in Family Role [FR]
        if raw_fr and CHILD_DESCRIPTOR_PATTERN.search(raw_fr):
            inferred_role: ParticipantRole = role or "Parent"
            if re.search(r"\b(my husband|as a mum|as a mom|breastfeed|maternity)\b", transcript, re.IGNORECASE):
                inferred_role = "Mum"
            elif re.search(r"\b(my wife|as a dad|as a father)\b", transcript, re.IGNORECASE):
                inferred_role = "Dad"
            cards.append(
                CopilotActionCard(
                    id=f"role-fix-{rec.id}",
                    actionType="Apply Role / Note Fix",
                    title=f"Separate role from household note ({respondent})",
                    summary=(
                        f"FR currently holds child descriptor '{raw_fr}'. Move it to householdContext "
                        f"and set participantProfile.role to '{inferred_role}'."
                    ),
                    targetRecordId=rec.id,
                    dimension="D",
                    fieldKey="demographic.familyRole",
                    proposedValue=inferred_role,
                    evidenceQuote=raw_fr,
                    payload={
                        "recordId": rec.id,
                        "participantRole": inferred_role,
                        "moveToHouseholdContext": raw_fr,
                    },
                )
            )
            citations.append(
                CopilotCitation(
                    interviewId=rec.id,
                    respondentLabel=respondent,
                    participantRole=role_label,
                    householdContext=hh,
                    isVerified=is_human_verified_record(rec),
                    quote=f"Coded FR='{raw_fr}'",
                )
            )

        # Catch missing canonical role when speaker cues identify Mum/Dad/Grandparent
        elif role is None and transcript:
            inferred: ParticipantRole | None = None
            match_quote = ""
            for candidate_role, pat in (
                ("Mum", re.compile(r"[^.!?\n]*\b(my husband|as a mum|as a mother)\b[^.!?\n]*", re.IGNORECASE)),
                ("Dad", re.compile(r"[^.!?\n]*\b(my wife|as a dad|as a father)\b[^.!?\n]*", re.IGNORECASE)),
                ("Grandparent", re.compile(r"[^.!?\n]*\b(my grandchild|my grandson|my granddaughter)\b[^.!?\n]*", re.IGNORECASE)),
                ("Parent", re.compile(r"[^.!?\n]*\b(my kid|my kids|my child|my children|my son|my daughter)\b[^.!?\n]*", re.IGNORECASE)),
            ):
                m = pat.search(transcript)
                if m:
                    inferred = candidate_role  # type: ignore[assignment]
                    match_quote = m.group(0).strip()
                    break
            if inferred:
                cards.append(
                    CopilotActionCard(
                        id=f"role-infer-{rec.id}",
                        actionType="Apply Role / Note Fix",
                        title=f"Set participant role to {inferred} ({respondent})",
                        summary=f"Transcript phrasing supports canonical role '{inferred}'.",
                        targetRecordId=rec.id,
                        dimension="D",
                        fieldKey="demographic.familyRole",
                        proposedValue=inferred,
                        evidenceQuote=match_quote,
                        payload={
                            "recordId": rec.id,
                            "participantRole": inferred,
                            "moveToHouseholdContext": None,
                        },
                    )
                )
                citations.append(
                    CopilotCitation(
                        interviewId=rec.id,
                        respondentLabel=respondent,
                        participantRole="Unspecified Role",
                        householdContext=hh,
                        isVerified=is_human_verified_record(rec),
                        quote=match_quote,
                    )
                )
    return cards[:6], citations[:6]


def _scan_step3_duplicate_tags(
    eligible_records: list[InterviewRecordInput],
) -> list[CopilotActionCard]:
    variants_by_canonical: dict[str, set[str]] = defaultdict(set)
    records_by_canonical: dict[str, set[str]] = defaultdict(set)

    for rec in eligible_records:
        decode = rec.adkotmDecode
        if not decode:
            continue
        raw_fields = [
            clean_text(decode.objects.get("productsPurchased")),
            clean_text(decode.objects.get("brandsMentioned")),
            clean_text(decode.objects.get("brandPreferences")),
            clean_text(decode.postAnalysisCodes.get("PP")),
            clean_text(decode.postAnalysisCodes.get("PP1")),
        ]
        for raw_val in raw_fields:
            if not raw_val:
                continue
            for token in re.split(r"[,;|\n]+", raw_val):
                cleaned = token.strip()
                if not cleaned:
                    continue
                canonical = normalize_product_label(cleaned)
                variants_by_canonical[canonical].add(cleaned)
                records_by_canonical[canonical].add(rec.id)

    cards: list[CopilotActionCard] = []
    for canonical, variants in sorted(variants_by_canonical.items()):
        non_canonical = sorted(v for v in variants if v != canonical)
        if not non_canonical:
            continue
        cards.append(
            CopilotActionCard(
                id=f"merge-{canonical.lower().replace(' ', '-')}",
                actionType="Merge Tags",
                title=f"Merge {len(variants)} variants into '{canonical}'",
                summary=f"Standardize {', '.join(non_canonical)} -> {canonical} across {len(records_by_canonical[canonical])} interview(s).",
                dimension="O",
                fieldKey="objects.productsPurchased",
                proposedValue=canonical,
                payload={
                    "canonicalTag": canonical,
                    "sourceVariants": sorted(variants),
                    "affectedRecordIds": sorted(records_by_canonical[canonical]),
                },
            )
        )
    return cards[:6]


def _build_formula_from_prompt(message: str) -> CrossAnalysisFormulaInput:
    dim_weights: dict[ADKOTMDimensionKey, float] = {}
    for match in re.finditer(r"\b([OAKDTM])\b\s*[:=]?\s*(\d{1,3})\s*%?", message):
        dim = match.group(1).upper()
        if dim in ADKOTM_DIMENSION_ORDER:
            dim_weights[dim] = float(match.group(2))  # type: ignore[index]

    lower = message.lower()
    if not dim_weights:
        if any(tok in lower for tok in ("sugar", "clean label", "ingredient", "allergen", "health")):
            dim_weights = {"K": 40.0, "O": 35.0, "A": 25.0}
            name = "Clean-Label & Sugar Sensitivity Index"
        elif any(tok in lower for tok in ("venue", "retail", "store", "grocer", "price", "spend")):
            dim_weights = {"M": 35.0, "O": 35.0, "D": 20.0, "T": 10.0}
            name = "Retail Channel & Price Readiness Index"
        else:
            dim_weights = {"O": 35.0, "K": 30.0, "A": 20.0, "T": 15.0}
            name = "Custom ADKOTM Formulation Fit Index"
    else:
        name = "Custom Weighted ADKOTM Index"

    dims: list[ADKOTMDimensionKey] = list(dim_weights.keys())
    total_w = sum(dim_weights.values()) or 100.0
    normalized = {d: round((w / total_w) * 100.0, 1) for d, w in dim_weights.items()}
    code = " + ".join(dims)
    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")

    return CrossAnalysisFormulaInput(
        id=f"custom_{slug}",
        name=name,
        code=code,
        analysisCodes=code,
        dimensions=dims,
        description=f"Custom weighted ADKOTM model built from prompt: {message[:120]}",
        outputTiers=["High", "Medium-High", "Medium", "Low"],
        weights=normalized,
        tierThresholds=[78.0, 60.0, 42.0, 0.0],
        evaluationRules=f"Weighted evaluation across {code} using verified ADKOTM signals.",
        isCustom=True,
    )


async def _try_gemini_grounded_reply(
    prompt_text: str,
    evidence_block: str,
) -> tuple[str | None, str | None]:
    """Call Gemini strictly on server using GEMINI_API_KEY; falls back cleanly if unavailable."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None, None

    system_instruction = (
        "You are the HaruPlate Malaysia (Pealet Sdn. Bhd.) Empathy Study Copilot. "
        "Cite only the verified evidence supplied below. Never invent respondents, counts, or quotes. "
        "If verified evidence does not cover the question, respond with: "
        f"'{INSUFFICIENT_EVIDENCE_PHRASE}'."
    )

    async with httpx.AsyncClient(timeout=20.0) as client:
        for model_name, thinking_level in COPILOT_MODEL_CHAIN:
            url = f"{GEMINI_API_BASE}/{model_name}:generateContent"
            payload: dict[str, Any] = {
                "systemInstruction": {"parts": [{"text": system_instruction}]},
                "contents": [
                    {
                        "role": "user",
                        "parts": [
                            {
                                "text": f"Question: {prompt_text}\n\nVerified Evidence:\n{evidence_block}"
                            }
                        ],
                    }
                ],
                "generationConfig": {
                    "temperature": 0.15,
                    "thinkingConfig": {"thinkingLevel": thinking_level},
                },
            }
            try:
                response = await client.post(
                    url,
                    params={"key": api_key},
                    json=payload,
                )
                if response.status_code != 200:
                    continue
                data = response.json()
                candidates = data.get("candidates") or []
                if not candidates:
                    continue
                parts = candidates[0].get("content", {}).get("parts") or []
                text = "".join(str(p.get("text", "")) for p in parts).strip()
                if text:
                    return text, model_name
            except Exception:
                continue
    return None, None


def _select_relevant_statements(
    message: str,
    statements: list[VerifiedStatementRecord],
    limit: int = 6,
) -> list[VerifiedStatementRecord]:
    query_tokens = {
        tok
        for tok in re.findall(r"[a-z0-9]{3,}", message.lower())
        if tok not in {"the", "and", "for", "with", "from", "what", "how", "are", "top", "compare", "summarize"}
    }
    if not query_tokens:
        return statements[:limit]

    scored: list[tuple[int, VerifiedStatementRecord]] = []
    for st in statements:
        haystack = f"{st.value} {st.quote} {st.venue or ''} {st.participantRoleLabel} {st.subCode}".lower()
        hits = sum(1 for tok in query_tokens if tok in haystack)
        if hits > 0:
            scored.append((hits, st))

    scored.sort(key=lambda item: (-item[0], item[1].respondentId))
    return [st for _, st in scored[:limit]]


async def run_copilot_assist(request: CopilotAssistRequest) -> CopilotAssistResponse:
    eligible = [r for r in request.records if not is_non_interview_meta_data(r)]
    verified = [r for r in eligible if is_human_verified_record(r)]
    lower_msg = request.message.lower()

    # Step 3: Decode Themes (gap scan, contradiction/role audit, near-duplicate normalization)
    if request.activeModule == "module3_decode":
        target_records = (
            [r for r in eligible if r.id == request.selectedRecordId]
            if request.selectedRecordId
            else eligible
        )
        if not target_records:
            return CopilotAssistResponse(
                activeModule=request.activeModule,
                reply=f"{INSUFFICIENT_EVIDENCE_PHRASE}. Import and decode an interview transcript in Step 3 first.",
                modelUsed="guardrail-verified-check",
                insufficientEvidence=True,
                timestamp=utc_now_iso(),
            )

        wants_merge = any(k in lower_msg for k in ("normalize", "duplicate", "merge", "taxonomy"))
        wants_role = any(k in lower_msg for k in ("contradiction", "role", "participant", "household"))
        wants_gap = any(k in lower_msg for k in ("missed", "gap", "scan", "uncoded", "signal")) or not (
            wants_merge or wants_role
        )

        action_cards: list[CopilotActionCard] = []
        citations: list[CopilotCitation] = []
        summary_parts: list[str] = []

        if wants_gap:
            gap_cards, gap_cites = _scan_step3_missed_signals(target_records)
            action_cards.extend(gap_cards)
            citations.extend(gap_cites)
            summary_parts.append(
                f"Missed-signal scan found {len(gap_cards)} uncoded ADKOTM candidate(s)."
            )

        if wants_role:
            role_cards, role_cites = _scan_step3_contradictions_and_roles(target_records)
            action_cards.extend(role_cards)
            citations.extend(role_cites)
            summary_parts.append(
                f"Role & contradiction check flagged {len(role_cards)} participant profile fix(es)."
            )

        if wants_merge:
            merge_cards = _scan_step3_duplicate_tags(eligible)
            action_cards.extend(merge_cards)
            summary_parts.append(
                f"Taxonomy normalizer found {len(merge_cards)} near-duplicate tag merge group(s)."
            )

        reply = " ".join(summary_parts) if summary_parts else "Step 3 decode audit completed."
        if not action_cards:
            reply += " No uncoded signals, role conflicts, or duplicate product tags were detected."

        return CopilotAssistResponse(
            activeModule=request.activeModule,
            reply=reply,
            modelUsed="step3-deterministic-auditor",
            insufficientEvidence=False,
            citations=citations[:8],
            actionCards=action_cards[:8],
            timestamp=utc_now_iso(),
        )

    # Step 4: Cross-Analysis / Synthesize Insights
    is_formula_request = bool(
        re.search(r"\b(create|build|design|make|propose|weight|weighted)\b.*\b(formula|model|index|score)\b", lower_msg)
    )
    if is_formula_request:
        formula = _build_formula_from_prompt(request.message)
        card = CopilotActionCard(
            id=f"apply-formula-{formula.id}",
            actionType="Apply Formula to Matrix",
            title=f"Apply {formula.name} ({formula.code})",
            summary=f"Weights: {', '.join(f'{k} {int(round(v))}%' for k, v in formula.weights.items())}",
            payload=formula.model_dump(),
        )
        return CopilotAssistResponse(
            activeModule=request.activeModule,
            reply=(
                f"Prepared weighted ADKOTM formula '{formula.name}' ({formula.code}) with normalized weights: "
                + ", ".join(f"{k}: {int(round(v))}%" for k, v in formula.weights.items())
                + ". Click Apply Formula to Matrix to score verified interviews."
            ),
            modelUsed="step4-formula-builder",
            insufficientEvidence=False,
            actionCards=[card],
            suggestedFormula=formula,
            timestamp=utc_now_iso(),
        )

    report, _ = build_haruplate_rd_report(
        records=request.records,
        formulas=request.formulas,
        active_formula_id=request.activeFormulaId,
        polarity_map=request.polarityMap,
        active_slicers=request.activeSlicers,
    )

    if report.studySummary.verifiedInterviews == 0:
        return CopilotAssistResponse(
            activeModule=request.activeModule,
            reply=(
                f"{INSUFFICIENT_EVIDENCE_PHRASE} in the active Step 4 verified slice. "
                "Verify at least one interview in Step 3 or broaden active slicers before synthesizing insights."
            ),
            modelUsed="guardrail-verified-check",
            insufficientEvidence=True,
            timestamp=utc_now_iso(),
        )

    filtered_ids = {row.recordId for row in (report.step4Breakdowns.crossAnalysisAndMatrix.activeFormula.interviewScores if report.step4Breakdowns.crossAnalysisAndMatrix.activeFormula else [])}
    active_verified = [r for r in verified if not filtered_ids or r.id in filtered_ids]
    verified_statements = extract_verified_statements(active_verified, request.polarityMap)

    if not verified_statements:
        return CopilotAssistResponse(
            activeModule=request.activeModule,
            reply=f"{INSUFFICIENT_EVIDENCE_PHRASE}. No verified (accepted or manual) ADKOTM statements exist in this slice.",
            modelUsed="guardrail-verified-check",
            insufficientEvidence=True,
            timestamp=utc_now_iso(),
        )

    # 6-Section R&D Brief generation request
    is_rd_brief_request = bool(
        re.search(r"\b(r&d|rd brief|formulation brief|6[- ]?section|product brief)\b", lower_msg)
    )
    if is_rd_brief_request:
        brief_card = CopilotActionCard(
            id="rd-brief-card",
            actionType="R&D Brief",
            title="6-Section HaruPlate R&D Formulation Brief",
            summary=(
                f"Compiled from {report.studySummary.verifiedInterviews} verified interviews and "
                f"{report.studySummary.totalVerifiedStatements} verified statements."
            ),
            payload={
                "schemaVersion": report.schemaVersion,
                "activeFormulaId": report.activeFormulaId,
                "painPointCount": len(report.parentPainPoints.items),
                "mustHaveCount": len(report.ingredientGuardrails.mustHave),
                "mustAvoidCount": len(report.ingredientGuardrails.mustAvoid),
                "recommendedTargetTier": report.targetPriceTier.recommendedTargetTier,
            },
        )
        citations = [
            CopilotCitation(
                interviewId=st.recordId,
                respondentLabel=st.respondentId,
                participantRole=st.participantRoleLabel,
                householdContext=st.householdContext,
                venue=st.venue,
                isVerified=True,
                quote=st.quote,
            )
            for st in verified_statements[:5]
        ]
        top_pains = ", ".join(p.painTheme for p in report.parentPainPoints.items[:3]) or "None detected"
        return CopilotAssistResponse(
            activeModule=request.activeModule,
            reply=(
                f"Compiled the 6-section HaruPlate R&D brief across {report.studySummary.verifiedInterviews} "
                f"verified interviews ({report.studySummary.totalVerifiedStatements} verified statements). "
                f"Top parent pain points: {top_pains}. "
                f"Storage mode: {report.storageAndShelfLifeContext.dominantChannelMode}. "
                f"Target price tier: {report.targetPriceTier.recommendedTargetTier}."
            ),
            modelUsed="step4-rd-brief-builder",
            insufficientEvidence=False,
            citations=citations,
            actionCards=[brief_card],
            rdBrief=report,
            timestamp=utc_now_iso(),
        )

    # Venue comparison guardrail (e.g. "Compare Jaya Grocer vs AEON")
    compare_match = re.search(r"compare\s+([a-z0-9 '&-]+?)\s+(?:vs\.?|versus|and)\s+([a-z0-9 '&-]+)", lower_msg)
    if compare_match:
        left_q = compare_match.group(1).strip()
        right_q = compare_match.group(2).strip()
        left_stmts = [s for s in verified_statements if left_q in (s.venue or "").lower() or left_q in s.quote.lower()]
        right_stmts = [s for s in verified_statements if right_q in (s.venue or "").lower() or right_q in s.quote.lower()]
        if not left_stmts and not right_stmts:
            return CopilotAssistResponse(
                activeModule=request.activeModule,
                reply=f"{INSUFFICIENT_EVIDENCE_PHRASE} matching '{left_q}' or '{right_q}' in verified interviews.",
                modelUsed="guardrail-verified-check",
                insufficientEvidence=True,
                timestamp=utc_now_iso(),
            )
        chosen = (left_stmts[:3] + right_stmts[:3])
        citations = [
            CopilotCitation(
                interviewId=st.recordId,
                respondentLabel=st.respondentId,
                participantRole=st.participantRoleLabel,
                householdContext=st.householdContext,
                venue=st.venue,
                isVerified=True,
                quote=st.quote,
            )
            for st in chosen
        ]
        reply = (
            f"Verified comparison ({left_q} vs {right_q}): "
            f"{left_q} has {len({s.recordId for s in left_stmts})} verified interview(s) ({len(left_stmts)} statements); "
            f"{right_q} has {len({s.recordId for s in right_stmts})} verified interview(s) ({len(right_stmts)} statements)."
        )
        return CopilotAssistResponse(
            activeModule=request.activeModule,
            reply=reply,
            modelUsed="step4-verified-comparison",
            insufficientEvidence=False,
            citations=citations,
            timestamp=utc_now_iso(),
        )

    # General Step 4 evidence-backed Q&A
    matched_stmts = _select_relevant_statements(request.message, verified_statements, limit=6)
    if not matched_stmts:
        return CopilotAssistResponse(
            activeModule=request.activeModule,
            reply=f"{INSUFFICIENT_EVIDENCE_PHRASE} matching your question in the verified dataset.",
            modelUsed="guardrail-verified-check",
            insufficientEvidence=True,
            timestamp=utc_now_iso(),
        )

    citations = [
        CopilotCitation(
            interviewId=st.recordId,
            respondentLabel=st.respondentId,
            participantRole=st.participantRoleLabel,
            householdContext=st.householdContext,
            venue=st.venue,
            isVerified=True,
            quote=st.quote,
        )
        for st in matched_stmts
    ]
    evidence_block = "\n".join(
        f"- [{st.respondentId} | {st.participantRoleLabel} | {st.venue or 'Unstated Venue'} | {st.dimension}/{st.polarity}] \"{st.quote}\""
        for st in matched_stmts
    )

    gemini_reply, gemini_model = await _try_gemini_grounded_reply(request.message, evidence_block)
    if gemini_reply and gemini_model:
        return CopilotAssistResponse(
            activeModule=request.activeModule,
            reply=gemini_reply,
            modelUsed=gemini_model,
            insufficientEvidence=INSUFFICIENT_EVIDENCE_PHRASE.lower() in gemini_reply.lower(),
            citations=citations,
            timestamp=utc_now_iso(),
        )

    # Deterministic grounded synthesis when GEMINI_API_KEY is unset or unreachable
    unique_interviews = len({s.recordId for s in matched_stmts})
    highlights = "; ".join(f"[{s.respondentId}] {s.value}" for s in matched_stmts[:3])
    return CopilotAssistResponse(
        activeModule=request.activeModule,
        reply=(
            f"Based on {unique_interviews} verified interview(s) and {len(matched_stmts)} matched "
            f"statement(s): {highlights}."
        ),
        modelUsed="step4-grounded-fallback",
        insufficientEvidence=False,
        citations=citations,
        timestamp=utc_now_iso(),
    )
