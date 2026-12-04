"""Core ADKOTM reconciliation, multi-formula scoring, sentiment, and 6-section R&D brief engine."""

from __future__ import annotations

import re
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

try:
    from ..schemas import (
        ADKOTM_DIMENSION_ORDER,
        ADKOTMDimensionKey,
        ActiveSlicersInput,
        ActiveSlicersMeta,
        ConsumptionCadenceSignal,
        CrossAnalysisBreakdownsBundle,
        CrossAnalysisFormulaInput,
        CurrentFormatSignal,
        EmpathyAwarenessBranch,
        EmpathyBreakdownsBundle,
        EmpathyMapQuadrants,
        EmpathyPersonaBreakdown,
        FormulaAnalysisResult,
        FormulaInterviewScoreRow,
        FormulaLiftDriver,
        FormatAndOccasionSignalsSection,
        HaruplateRdReport,
        IngredientGuardrailsSection,
        IngredientMustAvoidItem,
        IngredientMustHaveItem,
        InterviewRecordInput,
        LoyaltyVsPriceBreakdown,
        ParentPainPointItem,
        ParentPainPointsSection,
        ParticipantRole,
        ParticipantRoleSummaryRow,
        PolarityBreakdownSlice,
        PolarityOverallSummary,
        RdAttributedQuote,
        RecommendedFormatSignal,
        SensoryAndFlavourCuesSection,
        SensoryRadarAxis,
        SensoryRadarEntry,
        SentimentBreakdownsBundle,
        SentimentPolarity,
        SpendingPowerTierEntry,
        StandardTier,
        StatementPolarityEntry,
        Step3AnalyzeResponse,
        Step3CategorySummary,
        Step3RespondentRow,
        Step3VenueCount,
        Step4CompleteBreakdowns,
        StorageAndShelfLifeContextSection,
        StorageBehaviorEntry,
        StudySummaryBlock,
        TargetPriceTierSection,
        TextureAromaCue,
        TierDistributionEntry,
        TraceableStatementExportRow,
        VenueChannelEntry,
        VerifiedStatementRecord,
    )
except ImportError:
    from schemas import (
        ADKOTM_DIMENSION_ORDER,
        ADKOTMDimensionKey,
        ActiveSlicersInput,
        ActiveSlicersMeta,
        ConsumptionCadenceSignal,
        CrossAnalysisBreakdownsBundle,
        CrossAnalysisFormulaInput,
        CurrentFormatSignal,
        EmpathyAwarenessBranch,
        EmpathyBreakdownsBundle,
        EmpathyMapQuadrants,
        EmpathyPersonaBreakdown,
        FormulaAnalysisResult,
        FormulaInterviewScoreRow,
        FormulaLiftDriver,
        FormatAndOccasionSignalsSection,
        HaruplateRdReport,
        IngredientGuardrailsSection,
        IngredientMustAvoidItem,
        IngredientMustHaveItem,
        InterviewRecordInput,
        LoyaltyVsPriceBreakdown,
        ParentPainPointItem,
        ParentPainPointsSection,
        ParticipantRole,
        ParticipantRoleSummaryRow,
        PolarityBreakdownSlice,
        PolarityOverallSummary,
        RdAttributedQuote,
        RecommendedFormatSignal,
        SensoryAndFlavourCuesSection,
        SensoryRadarAxis,
        SensoryRadarEntry,
        SentimentBreakdownsBundle,
        SentimentPolarity,
        SpendingPowerTierEntry,
        StandardTier,
        StatementPolarityEntry,
        Step3AnalyzeResponse,
        Step3CategorySummary,
        Step3RespondentRow,
        Step3VenueCount,
        Step4CompleteBreakdowns,
        StorageAndShelfLifeContextSection,
        StorageBehaviorEntry,
        StudySummaryBlock,
        TargetPriceTierSection,
        TextureAromaCue,
        TierDistributionEntry,
        TraceableStatementExportRow,
        VenueChannelEntry,
        VerifiedStatementRecord,
    )

EMPTY_RD_SECTION_NOTICE = "No verified signals detected yet"
NULL_SENTINEL = "__NULL__"
NULL_TIER_LABEL = "Null / Insufficient Signals"

ADKOTM_LABELS: dict[ADKOTMDimensionKey, str] = {
    "O": "Object (O)",
    "A": "Activity (A)",
    "K": "Knowledge (K)",
    "D": "Demographic (D)",
    "T": "Timing (T)",
    "M": "Metadata (M)",
}

DEFAULT_FORMULAS: tuple[CrossAnalysisFormulaInput, ...] = (
    CrossAnalysisFormulaInput(
        id="spending_power",
        name="Spending Power Analysis",
        code="D + O + T + M",
        analysisCodes="RL + PP + PP1 + IL",
        dimensions=["D", "O", "T", "M"],
        description=(
            "Empirical cross-analysis linking Residential Location (RL), Products (PP), "
            "Brands (PP1), Purchase Cadence (T), and Venue (IL)."
        ),
        outputTiers=["High", "Medium-High", "Medium", "Low"],
        weights={"D": 25.0, "O": 30.0, "T": 15.0, "M": 30.0},
        tierThresholds=[78.0, 60.0, 42.0, 0.0],
        evaluationRules=(
            "Score neighborhood/role signals (D), product and brand premium tier (O), "
            "purchase cadence (T), and fieldwork venue tier (M)."
        ),
        isCustom=False,
    ),
    CrossAnalysisFormulaInput(
        id="gut_health_proactiveness",
        name="Gut Health Proactiveness Index",
        code="K + O + A",
        analysisCodes="AW + PP + Routine",
        dimensions=["K", "O", "A"],
        description=(
            "Evaluates proactiveness toward digestive health by linking Gut Knowledge (AW), "
            "Probiotic Purchases (PP), and Daily Dietary Habits (A)."
        ),
        outputTiers=["Proactive Leader", "Moderate Aware", "Reactive / Low Awareness"],
        weights={"K": 40.0, "O": 35.0, "A": 25.0},
        tierThresholds=[72.0, 46.0, 0.0],
        evaluationRules=(
            "Classify Proactive Leader for aware buyers with regular gut routines, "
            "Moderate Aware for partial habits, and Reactive otherwise."
        ),
        isCustom=False,
    ),
    CrossAnalysisFormulaInput(
        id="brand_loyalty",
        name="Brand Loyalty vs Price Sensitivity",
        code="O + T + M",
        analysisCodes="PP1 + Timing + IL",
        dimensions=["O", "T", "M"],
        description=(
            "Evaluates brand loyalty versus discount sensitivity across Brand Preference (PP1), "
            "Purchase Timing (T), and Shopping Venue (IL)."
        ),
        outputTiers=["Brand Loyal", "Value-Conscious / Hybrid", "Price Sensitive Deal-Seeker"],
        weights={"O": 45.0, "T": 25.0, "M": 30.0},
        tierThresholds=[72.0, 46.0, 0.0],
        evaluationRules=(
            "Classify Brand Loyal for named brand commitment with steady cadence, "
            "Value-Conscious for mixed behavior, and Price Sensitive for deal-driven hypermarket buyers."
        ),
        isCustom=False,
    ),
)

NULL_VALUE_TOKENS = {
    "",
    "null",
    "n/a",
    "na",
    "none",
    "unstated",
    "null (unstated)",
    "not mentioned",
    "unknown",
    "-",
}

META_DATA_PATTERN = re.compile(r"^(?:session\s+)?meta[\s_-]*data(?:\b|$)", re.IGNORECASE)
META_VENUE_PATTERN = re.compile(r"\bmeta[\s_-]*data\b", re.IGNORECASE)
SPEAKER_CONTENT_PATTERN = re.compile(
    r"(?:^|\n)\s*(?:\*{1,3}\s*)?(?:interviewer|parent|guardian|participant|child|respondent|subject)\s*\*{0,3}\s*:",
    re.IGNORECASE,
)
CHILD_DESCRIPTOR_PATTERN = re.compile(
    r"\b(\d+\s*(?:y/?o|yr|yrs|year|years|month|months|m/?o)|toddler|infant|baby|babies|"
    r"kid|kids|child|children|son|daughter|boy|girl|picky eater|swimmer|preschool|kindergarten)\b",
    re.IGNORECASE,
)
PREMIUM_VENUE_PATTERN = re.compile(
    r"\b(jaya grocer|village grocer|ben'?s independent|b\.i\.g|qra|the campus|ampang|"
    r"mont kiara|bangsar|damansara|publika|pavilion|klcc|mercato|cold storage|isetan)\b",
    re.IGNORECASE,
)
MID_VENUE_PATTERN = re.compile(
    r"\b(aeon|lotus|tesco|brem mall|kepong|sunway|mid valley|1 utama|guardian|watsons|caring|big pharmacy)\b",
    re.IGNORECASE,
)
VALUE_VENUE_PATTERN = re.compile(
    r"\b(mydin|99 speedmart|econsave|giant|nsk|checkers|pasar|wet market)\b",
    re.IGNORECASE,
)
CHILLED_VENUE_PATTERN = re.compile(
    r"\b(jaya grocer|village grocer|cold storage|mercato|aeon|lotus|tesco|brem mall|supermarket|grocer)\b",
    re.IGNORECASE,
)
AMBIENT_VENUE_PATTERN = re.compile(
    r"\b(pharmacy|watsons|guardian|caring|big pharmacy|alpro|the campus|clinic|online|shopee|lazada)\b",
    re.IGNORECASE,
)
PREMIUM_BRAND_PATTERN = re.compile(
    r"\b(biogaia|culturelle|blackmores|life-space|lifespace|optibac|swisse|lactokid|friso|enfagrow|pediasure|organic|holland)\b",
    re.IGNORECASE,
)
POSITIVE_HINTS = re.compile(
    r"\b(love|like|trust|prefer|great|good|effective|helps|helpful|healthy|natural|organic|"
    r"no sugar|less sugar|probiotic|immunity|regular|daily|loyal|favorite|favourite|easy|convenient|safe|clean)\b",
    re.IGNORECASE,
)
NEGATIVE_HINTS = re.compile(
    r"\b(too sweet|high sugar|artificial|preservative|expensive|pricey|costly|refuse|refuses|"
    r"won't eat|picky|constipat|bloat|diarrhea|diarrhoea|stomach|tummy|allergy|allergic|sick|"
    r"bitter|sour|chalky|artificial|worry|worried|concern|hard to|difficult|avoid|hate|dislike|melt|spoil)\b",
    re.IGNORECASE,
)

PRODUCT_CANONICAL_MAP: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bbiogaia(?:\s+supplement|\s+drops?)?\b", re.IGNORECASE), "BioGaia"),
    (re.compile(r"\bprobiotics?\b", re.IGNORECASE), "Probiotics"),
    (re.compile(r"\bprebiotics?\b", re.IGNORECASE), "Prebiotics"),
    (re.compile(r"\byakult(?:\s+ace|\s+light)?\b", re.IGNORECASE), "Yakult"),
    (re.compile(r"\bvitagen\b", re.IGNORECASE), "Vitagen"),
    (re.compile(r"\byogh?urt\b", re.IGNORECASE), "Yogurt"),
    (re.compile(r"\bkefir\b", re.IGNORECASE), "Kefir"),
    (re.compile(r"\bcultured\s+milk\b", re.IGNORECASE), "Cultured Milk"),
    (re.compile(r"\bvitamin\s*c\b", re.IGNORECASE), "Vitamin C"),
    (re.compile(r"\bmultivitamins?\b", re.IGNORECASE), "Multivitamin"),
]

MUST_HAVE_RULES: list[tuple[str, Literal["Nutrition & Clean Label", "Active / Functional", "TCM / Thermal"], re.Pattern[str]]] = [
    (
        "No Added Sugar / Low Sugar",
        "Nutrition & Clean Label",
        re.compile(r"\b(no added sugar|no sugar|sugar[- ]?free|low sugar|less sugar|zero sugar|unsweetened)\b", re.IGNORECASE),
    ),
    (
        "Natural Ingredients & Clean Label",
        "Nutrition & Clean Label",
        re.compile(r"\b(natural|organic|clean label|whole food|real fruit|fresh|no preservative|chemical[- ]?free)\b", re.IGNORECASE),
    ),
    (
        "Clinically Trusted Probiotics / Prebiotics",
        "Active / Functional",
        re.compile(r"\b(probiotic|prebiotic|good bacteria|live culture|lactobacillus|biogaia|bifido|fiber|fibre)\b", re.IGNORECASE),
    ),
    (
        "Pediatric Immunity & Gut Balance Actives",
        "Active / Functional",
        re.compile(r"\b(immun|digest|gut health|bowel|constipat|tummy|vitamin c|zinc|dha)\b", re.IGNORECASE),
    ),
    (
        "Gentle / Non-Heatiness Formulation",
        "TCM / Thermal",
        re.compile(r"\b(cooling|not heaty|non-heaty|gentle|soothing|herbal|tcm|balanced)\b", re.IGNORECASE),
    ),
]

MUST_AVOID_RULES: list[tuple[str, Literal["Sugar & Sweeteners", "Additives & Allergens", "TCM / Thermal"], re.Pattern[str]]] = [
    (
        "Excess Refined Sugar / Overly Sweet Profiles",
        "Sugar & Sweeteners",
        re.compile(r"\b(too sweet|high sugar|lot of sugar|sugary|refined sugar|sweetener|syrup)\b", re.IGNORECASE),
    ),
    (
        "Artificial Flavourings, Colourings & Preservatives",
        "Additives & Allergens",
        re.compile(r"\b(artificial|preservative|colouring|coloring|additive|chemical|msg|flavouring)\b", re.IGNORECASE),
    ),
    (
        "Dairy / Lactose & Common Allergen Triggers",
        "Additives & Allergens",
        re.compile(r"\b(lactose|dairy allergy|milk allergy|allergic|eczema|gluten|nut allergy)\b", re.IGNORECASE),
    ),
    (
        "Heatiness / Cold-Irritating Profiles",
        "TCM / Thermal",
        re.compile(r"\b(heaty|heatiness|too cold|iced|sore throat|cough trigger)\b", re.IGNORECASE),
    ),
]

SENSORY_AXIS_PATTERNS: dict[SensoryRadarAxis, re.Pattern[str]] = {
    "Sweet": re.compile(r"\b(sweet|honey|berry|strawberry|mango|apple|orange|fruity|grape)\b", re.IGNORECASE),
    "Bitter": re.compile(r"\b(bitter|medicine|medicinal|chalky|metallic)\b", re.IGNORECASE),
    "Sour": re.compile(r"\b(sour|tangy|tart|yogurt|yoghurt|cultured|citrus|lemon)\b", re.IGNORECASE),
    "Herbal": re.compile(r"\b(herbal|herb|tcm|ginger|barley|red date|wolfberry|goji)\b", re.IGNORECASE),
    "Floral": re.compile(r"\b(floral|chrysanthemum|chamomile|rose|osmanthus|jasmine)\b", re.IGNORECASE),
}

TEXTURE_AROMA_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("Smooth / Easy-to-Swallow Liquid", re.compile(r"\b(smooth|easy to swallow|liquid|drinkable|light texture)\b", re.IGNORECASE)),
    ("Powder Mixed into Milk or Water", re.compile(r"\b(powder|sachet|mix into milk|dissolve|sprinkle)\b", re.IGNORECASE)),
    ("Chalky / Gritty Mouthfeel", re.compile(r"\b(chalky|gritty|powdery|clump|thick|sticky)\b", re.IGNORECASE)),
    ("Chewy / Gummy / Jelly Format", re.compile(r"\b(gummy|gummies|jelly|chewy|chewable|pouch)\b", re.IGNORECASE)),
]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def clean_text(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, list):
        joined = ", ".join(str(item).strip() for item in value if str(item).strip())
        return clean_text(joined)
    text = str(value).strip()
    if not text or text.lower() in NULL_VALUE_TOKENS:
        return None
    return text


def strip_recording_extension(file_name: str) -> str:
    return re.sub(r"\.(mp3|m4a|wav|aac|ogg|txt|docx|md|pdf|csv|srt|vtt)$", "", file_name.strip(), flags=re.IGNORECASE)


def normalize_product_label(raw: str) -> str:
    cleaned = re.sub(r"\s+", " ", raw.strip())
    for pattern, canonical in PRODUCT_CANONICAL_MAP:
        if pattern.fullmatch(cleaned) or pattern.search(cleaned):
            if len(cleaned) <= len(canonical) + 12:
                return canonical
    return cleaned


def split_clean_retail_venues(raw_venue: str | None) -> list[str]:
    text = clean_text(raw_venue)
    if not text:
        return []
    seen: set[str] = set()
    venues: list[str] = []
    for part in re.split(r"[,;|\n/]+", text):
        candidate = re.sub(r"\s+", " ", part.strip())
        if not candidate or candidate.lower() in NULL_VALUE_TOKENS:
            continue
        if META_VENUE_PATTERN.search(candidate):
            continue
        key = candidate.lower()
        if key not in seen:
            seen.add(key)
            venues.append(candidate)
    return venues


def is_non_interview_meta_data(record: InterviewRecordInput) -> bool:
    if META_DATA_PATTERN.match(strip_recording_extension(record.fileName)):
        return True
    if record.isMetaDataDoc:
        transcript = record.cleanedTranscript or record.transcript or ""
        if not SPEAKER_CONTENT_PATTERN.search(transcript):
            return True
    if record.adkotmDecode:
        raw_il = (
            record.adkotmDecode.metadata.get("interviewLocation")
            or record.adkotmDecode.postAnalysisCodes.get("IL")
            or ""
        )
        if META_DATA_PATTERN.match(str(raw_il).strip()) and not (record.cleanedTranscript or record.transcript):
            return True
    return False


def is_human_verified_record(record: InterviewRecordInput) -> bool:
    if is_non_interview_meta_data(record) or not record.adkotmDecode:
        return False
    if record.reviewStatus == "human_verified" or record.step3Verified is True or record.adkotmDecode.isVerified is True:
        return True
    if record.reviewStatus == "needs_review":
        return False
    states = record.adkotmDecode.fieldStates
    if states:
        has_accepted = any(s.status in ("ACCEPTED", "MANUAL") for s in states.values())
        has_staged = any(s.status == "STAGED" for s in states.values())
        return has_accepted and not has_staged
    return record.decodeStatus == "decoded"


def resolve_participant_context(record: InterviewRecordInput) -> tuple[ParticipantRole | None, str, str | None]:
    """Keep canonical participantProfile.role strictly separate from child/household context."""
    profile = record.participantProfile
    role: ParticipantRole | None = profile.role if profile else None
    household_parts: list[str] = []

    if profile:
        if clean_text(profile.householdContext):
            household_parts.append(str(profile.householdContext).strip())
        if clean_text(profile.childAgeBracket):
            age_label = str(profile.childAgeBracket).strip()
            if age_label.lower() not in " ".join(household_parts).lower():
                household_parts.append(f"Child age: {age_label}")

    if record.adkotmDecode:
        raw_fr = clean_text(
            record.adkotmDecode.postAnalysisCodes.get("FR")
            or record.adkotmDecode.demographic.get("familyRole")
            or record.adkotmDecode.demographic.get("role")
        )
        if raw_fr:
            if CHILD_DESCRIPTOR_PATTERN.search(raw_fr):
                if raw_fr.lower() not in " ".join(household_parts).lower():
                    household_parts.append(raw_fr)
            elif role is None:
                parsed = ParticipantProfile.normalize_role(raw_fr)
                if parsed is not None:
                    role = parsed  # type: ignore[assignment]

        raw_children = clean_text(
            record.adkotmDecode.demographic.get("childrenCount")
            or record.adkotmDecode.demographic.get("childAge")
            or record.adkotmDecode.demographic.get("householdComposition")
        )
        if raw_children and raw_children.lower() not in " ".join(household_parts).lower():
            household_parts.append(raw_children)

    role_label = role or "Unspecified Role"
    household_context = " · ".join(household_parts) if household_parts else None
    return role, role_label, household_context


def infer_dimension_from_field_key(field_key: str, entry_dimension: ADKOTMDimensionKey | None = None) -> tuple[ADKOTMDimensionKey, str]:
    if entry_dimension:
        return entry_dimension, field_key.split("__")[0].split(".")[-1]
    base = field_key.split("__")[0]
    lower = base.lower()
    if lower.startswith("objects.") or any(tok in lower for tok in ("product", "brand", "pp", "supplement", "format")):
        return "O", base.split(".")[-1]
    if lower.startswith("activities.") or any(tok in lower for tok in ("habit", "shopping", "routine", "eating", "activity", "pain", "barrier")):
        return "A", base.split(".")[-1]
    if lower.startswith("knowledge.") or any(tok in lower for tok in ("aware", "belief", "know", "ingredient", "aw", "health")):
        return "K", base.split(".")[-1]
    if lower.startswith("demographic.") or any(tok in lower for tok in ("role", "family", "residen", "age", "child", "fr", "rl")):
        return "D", base.split(".")[-1]
    if lower.startswith("timing.") or any(tok in lower for tok in ("freq", "cadence", "timing", "when", "occasion", "schedule")):
        return "T", base.split(".")[-1]
    return "M", base.split(".")[-1]


def score_statement_heuristic(text: str, sub_code: str = "") -> tuple[SentimentPolarity, str]:
    combined = f"{sub_code} {text}".strip()
    pos_hits = len(POSITIVE_HINTS.findall(combined))
    neg_hits = len(NEGATIVE_HINTS.findall(combined))
    if neg_hits > pos_hits and neg_hits > 0:
        return "Negative", "Friction, concern, or avoidance cue detected in verified statement"
    if pos_hits > neg_hits and pos_hits > 0:
        return "Positive", "Preference, trust, or positive habit cue detected in verified statement"
    if neg_hits > 0 and pos_hits > 0:
        return "Negative", "Mixed statement weighted toward consumer friction cue"
    return "Neutral", "Factual or descriptive ADKOTM observation"


def extract_verified_statements(
    verified_records: list[InterviewRecordInput],
    polarity_map: dict[str, StatementPolarityEntry] | None = None,
) -> list[VerifiedStatementRecord]:
    statements: list[VerifiedStatementRecord] = []
    polarity_lookup = polarity_map or {}

    for record in verified_records:
        decode = record.adkotmDecode
        if not decode:
            continue
        role, role_label, household_context = resolve_participant_context(record)
        venues = split_clean_retail_venues(
            decode.metadata.get("interviewLocation")
            or decode.postAnalysisCodes.get("IL")
            or record.sessionLocation
        )
        primary_venue = venues[0] if venues else None
        respondent_id = strip_recording_extension(record.fileName)

        has_verified_fr = False
        for raw_key, state in decode.fieldStates.items():
            if state.status not in ("ACCEPTED", "MANUAL"):
                continue
            value = clean_text(state.code) or clean_text(state.text)
            if not value:
                continue
            dim, sub_code = infer_dimension_from_field_key(raw_key, state.dimension)
            base_sub = sub_code.lower()
            if base_sub in ("familyrole", "fr") and not CHILD_DESCRIPTOR_PATTERN.search(value):
                has_verified_fr = True
            if dim == "M" and META_VENUE_PATTERN.search(value):
                cleaned_venues = split_clean_retail_venues(value)
                if not cleaned_venues:
                    continue
                value = ", ".join(cleaned_venues)
            quote = clean_text(state.quote) or clean_text(state.evidence_quote) or value
            stmt_key = f"{record.id}::{raw_key}"
            override = polarity_lookup.get(stmt_key)
            if override:
                polarity = override.polarity
                driver_note = override.driverNote or "Verified polarity override"
            else:
                polarity, driver_note = score_statement_heuristic(f"{value} {quote}", sub_code)

            statements.append(
                VerifiedStatementRecord(
                    statementKey=stmt_key,
                    recordId=record.id,
                    respondentId=respondent_id,
                    fileName=record.fileName,
                    participantRole=role,
                    participantRoleLabel=role_label,
                    householdContext=household_context,
                    venue=primary_venue,
                    dimension=dim,
                    fieldKey=raw_key,
                    subCode=state.postAnalysisCode or sub_code,
                    status=state.status,
                    value=value,
                    quote=quote,
                    polarity=polarity,
                    driverNote=driver_note,
                )
            )

        # Mirror TypeScript step4Sentiment.ts: include participantProfile-derived FR when no verified FR tag exists
        if not has_verified_fr and role is not None:
            profile_statement = f"{role} ({household_context})" if household_context else role
            stmt_key = f"{record.id}::demographic.familyRole"
            override = polarity_lookup.get(stmt_key)
            polarity = override.polarity if override else "Neutral"
            driver_note = (
                (override.driverNote or "Verified polarity override")
                if override
                else "Verified participant profile role"
            )
            statements.append(
                VerifiedStatementRecord(
                    statementKey=stmt_key,
                    recordId=record.id,
                    respondentId=respondent_id,
                    fileName=record.fileName,
                    participantRole=role,
                    participantRoleLabel=role_label,
                    householdContext=household_context,
                    venue=primary_venue,
                    dimension="D",
                    fieldKey="demographic.familyRole",
                    subCode="FR",
                    status="ACCEPTED",
                    value=role,
                    quote=profile_statement,
                    polarity=polarity,
                    driverNote=driver_note,
                )
            )
    return statements


def round_shares_to_hundred(counts: list[int]) -> list[float]:
    total = sum(counts)
    if total <= 0:
        return [0.0 for _ in counts]
    raw_tenths = [(c * 1000.0) / total for c in counts]
    floors = [int(v) for v in raw_tenths]
    remainder = 1000 - sum(floors)
    order = sorted(
        range(len(counts)),
        key=lambda idx: (raw_tenths[idx] - floors[idx], counts[idx]),
        reverse=True,
    )
    for idx in order[: max(0, remainder)]:
        floors[idx] += 1
    return [round(v / 10.0, 1) for v in floors]


def analyze_step3_records(records: list[InterviewRecordInput]) -> Step3AnalyzeResponse:
    excluded_meta = 0
    excluded_unverified = 0
    verified: list[InterviewRecordInput] = []

    for rec in records:
        if is_non_interview_meta_data(rec):
            excluded_meta += 1
        elif is_human_verified_record(rec):
            verified.append(rec)
        else:
            excluded_unverified += 1

    statements = extract_verified_statements(verified)
    accepted_total = sum(1 for s in statements if s.status == "ACCEPTED")
    manual_total = sum(1 for s in statements if s.status == "MANUAL")

    dim_signal_sets: dict[ADKOTMDimensionKey, set[tuple[str, str]]] = {d: set() for d in ADKOTM_DIMENSION_ORDER}
    dim_stmt_counts: dict[ADKOTMDimensionKey, int] = {d: 0 for d in ADKOTM_DIMENSION_ORDER}
    dim_accepted_counts: dict[ADKOTMDimensionKey, int] = {d: 0 for d in ADKOTM_DIMENSION_ORDER}
    dim_manual_counts: dict[ADKOTMDimensionKey, int] = {d: 0 for d in ADKOTM_DIMENSION_ORDER}
    dim_record_ids: dict[ADKOTMDimensionKey, set[str]] = {d: set() for d in ADKOTM_DIMENSION_ORDER}

    for st in statements:
        dim_stmt_counts[st.dimension] += 1
        if st.status == "ACCEPTED":
            dim_accepted_counts[st.dimension] += 1
        else:
            dim_manual_counts[st.dimension] += 1
        dim_record_ids[st.dimension].add(st.recordId)
        dim_signal_sets[st.dimension].add((st.recordId, st.value.lower()))

    signal_counts = [len(dim_signal_sets[d]) for d in ADKOTM_DIMENSION_ORDER]
    rounded_shares = round_shares_to_hundred(signal_counts)

    category_breakdown: list[Step3CategorySummary] = []
    for idx, dim in enumerate(ADKOTM_DIMENSION_ORDER):
        reach = len(dim_record_ids[dim])
        reach_pct = round((reach / len(verified)) * 100.0, 1) if verified else 0.0
        category_breakdown.append(
            Step3CategorySummary(
                dimension=dim,
                label=ADKOTM_LABELS[dim],
                signalMentions=signal_counts[idx],
                sharePct=rounded_shares[idx],
                decodedStatements=dim_stmt_counts[dim],
                acceptedStatements=dim_accepted_counts[dim],
                manualStatements=dim_manual_counts[dim],
                interviewReach=reach,
                interviewReachPct=reach_pct,
            )
        )

    venue_counter: dict[str, int] = defaultdict(int)
    respondents: list[Step3RespondentRow] = []
    stmt_by_record: dict[str, list[VerifiedStatementRecord]] = defaultdict(list)
    for st in statements:
        stmt_by_record[st.recordId].append(st)

    for rec in verified:
        decode = rec.adkotmDecode
        role, role_label, household_context = resolve_participant_context(rec)
        raw_il = (
            (decode.metadata.get("interviewLocation") if decode else None)
            or (decode.postAnalysisCodes.get("IL") if decode else None)
            or rec.sessionLocation
        )
        venues = split_clean_retail_venues(raw_il)
        for venue in venues:
            venue_counter[venue] += 1

        raw_rl = clean_text(
            (decode.demographic.get("residentialLocation") if decode else None)
            or (decode.postAnalysisCodes.get("RL") if decode else None)
        )
        raw_aw = clean_text(
            (decode.knowledge.get("awarenessLevel") if decode else None)
            or (decode.postAnalysisCodes.get("AW") if decode else None)
        ) or "Unstated"

        products_raw = clean_text(
            (decode.objects.get("productsPurchased") if decode else None)
            or (decode.postAnalysisCodes.get("PP") if decode else None)
        )
        brands_raw = clean_text(
            (decode.objects.get("brandsMentioned") if decode else None)
            or (decode.objects.get("brandPreferences") if decode else None)
            or (decode.postAnalysisCodes.get("PP1") if decode else None)
        )
        products = (
            [normalize_product_label(p) for p in re.split(r"[,;|\n]+", products_raw) if p.strip()]
            if products_raw
            else []
        )
        brands = (
            [normalize_product_label(b) for b in re.split(r"[,;|\n]+", brands_raw) if b.strip()]
            if brands_raw
            else []
        )

        respondents.append(
            Step3RespondentRow(
                recordId=rec.id,
                respondentId=strip_recording_extension(rec.fileName),
                fileName=rec.fileName,
                participantRole=role,
                participantRoleLabel=role_label,
                householdContext=household_context,
                residentialLocation=raw_rl,
                venues=venues,
                awareness=raw_aw,
                productsPurchased=products,
                brandsMentioned=brands,
                verifiedStatementCount=len(stmt_by_record[rec.id]),
            )
        )

    sorted_venues = sorted(venue_counter.items(), key=lambda item: (-item[1], item[0].lower()))
    venue_shares = round_shares_to_hundred([count for _, count in sorted_venues])
    venue_distribution = [
        Step3VenueCount(venue=venue, interviewCount=count, sharePct=venue_shares[idx])
        for idx, (venue, count) in enumerate(sorted_venues)
    ]

    share_sum = round(sum(c.sharePct for c in category_breakdown), 1)
    reconciliation_note = (
        f"Reconciled {len(verified)} verified interviews ({excluded_meta} Meta Data excluded, "
        f"{excluded_unverified} unverified excluded) with {len(statements)} verified statements "
        f"({accepted_total} accepted + {manual_total} manual) and {sum(signal_counts)} distinct ADKOTM signals."
    )

    return Step3AnalyzeResponse(
        generatedAt=utc_now_iso(),
        totalSubmittedRecords=len(records),
        excludedMetaDataCount=excluded_meta,
        excludedUnverifiedCount=excluded_unverified,
        verifiedInterviewCount=len(verified),
        totalDecodedStatements=len(statements),
        acceptedStatementCount=accepted_total,
        manualStatementCount=manual_total,
        totalSignalMentions=sum(signal_counts),
        shareSumPct=share_sum,
        categoryBreakdown=category_breakdown,
        venueDistribution=venue_distribution,
        respondents=respondents,
        reconciliationNote=reconciliation_note,
    )


def normalize_formula_weights(formula: CrossAnalysisFormulaInput) -> dict[ADKOTMDimensionKey, float]:
    dims = formula.dimensions or ["D", "O", "T", "M"]
    raw_weights = [max(0.0, float(formula.weights.get(d, 0.0))) for d in dims]
    total = sum(raw_weights)
    if total <= 0:
        equal = round(100.0 / len(dims), 2)
        return {d: equal for d in dims}
    return {d: round((raw_weights[i] / total) * 100.0, 2) for i, d in enumerate(dims)}


def _score_dimension_ratio(
    record: InterviewRecordInput,
    dim: ADKOTMDimensionKey,
    record_statements: list[VerifiedStatementRecord],
) -> tuple[float | None, str | None]:
    decode = record.adkotmDecode
    if not decode:
        return None, None
    dim_stmts = [s for s in record_statements if s.dimension == dim]
    joined = " ".join(f"{s.value} {s.quote}" for s in dim_stmts)

    if dim == "M":
        venues = split_clean_retail_venues(
            decode.metadata.get("interviewLocation")
            or decode.postAnalysisCodes.get("IL")
            or record.sessionLocation
        )
        if not venues and not dim_stmts:
            return None, None
        venue_text = " ".join(venues) or joined
        if PREMIUM_VENUE_PATTERN.search(venue_text):
            return 0.92, venues[0] if venues else venue_text[:48]
        if MID_VENUE_PATTERN.search(venue_text):
            return 0.68, venues[0] if venues else venue_text[:48]
        if VALUE_VENUE_PATTERN.search(venue_text):
            return 0.42, venues[0] if venues else venue_text[:48]
        return 0.60, venues[0] if venues else venue_text[:48]

    if dim == "O":
        obj_text = " ".join(
            filter(
                None,
                [
                    clean_text(decode.objects.get("productsPurchased")),
                    clean_text(decode.objects.get("brandsMentioned")),
                    clean_text(decode.objects.get("brandPreferences")),
                    clean_text(decode.postAnalysisCodes.get("PP")),
                    clean_text(decode.postAnalysisCodes.get("PP1")),
                    joined,
                ],
            )
        )
        if not obj_text:
            return None, None
        if PREMIUM_BRAND_PATTERN.search(obj_text):
            return 0.90, obj_text[:54]
        if re.search(r"\b(probiotic|prebiotic|supplement|yakult|vitagen|yogurt|yoghurt)\b", obj_text, re.IGNORECASE):
            return 0.72, obj_text[:54]
        return 0.52, obj_text[:54]

    if dim == "D":
        role, _, hh = resolve_participant_context(record)
        rl = clean_text(decode.demographic.get("residentialLocation") or decode.postAnalysisCodes.get("RL"))
        demo_text = " ".join(filter(None, [role, hh, rl, joined]))
        if not demo_text:
            return None, None
        if rl and PREMIUM_VENUE_PATTERN.search(rl):
            return 0.88, rl
        if role and hh:
            return 0.74, f"{role} ({hh})"[:54]
        return 0.58, (rl or role or demo_text)[:54]

    if dim == "K":
        aw = clean_text(decode.knowledge.get("awarenessLevel") or decode.postAnalysisCodes.get("AW"))
        know_text = " ".join(filter(None, [aw, joined]))
        if not know_text:
            return None, None
        if re.search(r"\b(high|aware|yes|proactive|probiotic|gut|microbiome|immunity)\b", know_text, re.IGNORECASE):
            return 0.86, (aw or know_text)[:54]
        if re.search(r"\b(low|not aware|unaware|no|never heard)\b", know_text, re.IGNORECASE):
            return 0.30, (aw or know_text)[:54]
        return 0.58, (aw or know_text)[:54]

    if dim == "T":
        time_text = " ".join(
            filter(
                None,
                [
                    clean_text(decode.timing.get("purchaseFrequency")),
                    clean_text(decode.timing.get("consumptionTiming")),
                    joined,
                ],
            )
        )
        if not time_text:
            return None, None
        if re.search(r"\b(daily|every day|everyday|morning|regular|weekly)\b", time_text, re.IGNORECASE):
            return 0.85, time_text[:54]
        if re.search(r"\b(monthly|sometimes|occasional|when sick)\b", time_text, re.IGNORECASE):
            return 0.55, time_text[:54]
        return 0.62, time_text[:54]

    # Activity (A)
    act_text = " ".join(
        filter(
            None,
            [
                clean_text(decode.activities.get("shoppingBehavior")),
                clean_text(decode.activities.get("dailyRoutine")),
                joined,
            ],
        )
    )
    if not act_text:
        return None, None
    if re.search(r"\b(label|ingredient|check|research|routine|habit|daily|cook|prepare)\b", act_text, re.IGNORECASE):
        return 0.82, act_text[:54]
    return 0.58, act_text[:54]


def map_tier_to_standard(tier: str | None, output_tiers: list[str]) -> StandardTier:
    if not tier or tier == NULL_TIER_LABEL:
        return "Null"
    lower = tier.strip().lower()
    if lower == "high":
        return "High"
    if lower in ("medium-high", "medium high"):
        return "Medium-High"
    if lower == "medium":
        return "Medium"
    if lower == "low":
        return "Low"
    if tier in output_tiers:
        idx = output_tiers.index(tier)
        if idx == 0:
            return "High"
        if idx == 1 and len(output_tiers) >= 4:
            return "Medium-High"
        if idx == 1:
            return "Medium"
        if idx == 2 and len(output_tiers) >= 4:
            return "Medium"
        return "Low"
    return "Medium"


def classify_score_tier(score: int | None, formula: CrossAnalysisFormulaInput) -> tuple[str | None, StandardTier]:
    if score is None:
        return None, "Null"
    tiers = formula.outputTiers or ["High", "Medium-High", "Medium", "Low"]
    thresholds = formula.tierThresholds or [78.0, 60.0, 42.0, 0.0]
    for idx, tier_name in enumerate(tiers):
        cutoff = thresholds[idx] if idx < len(thresholds) else 0.0
        if score >= cutoff:
            return tier_name, map_tier_to_standard(tier_name, tiers)
    last_tier = tiers[-1]
    return last_tier, map_tier_to_standard(last_tier, tiers)


def evaluate_formula_for_records(
    records: list[InterviewRecordInput],
    statements: list[VerifiedStatementRecord],
    formula: CrossAnalysisFormulaInput,
    is_active: bool,
) -> FormulaAnalysisResult:
    weights = normalize_formula_weights(formula)
    stmt_by_record: dict[str, list[VerifiedStatementRecord]] = defaultdict(list)
    for st in statements:
        stmt_by_record[st.recordId].append(st)

    interview_rows: list[FormulaInterviewScoreRow] = []
    dim_earned_totals: dict[ADKOTMDimensionKey, float] = {d: 0.0 for d in formula.dimensions}
    dim_stated_counts: dict[ADKOTMDimensionKey, int] = {d: 0 for d in formula.dimensions}
    dim_sample_signals: dict[ADKOTMDimensionKey, list[str]] = {d: [] for d in formula.dimensions}

    scores_list: list[int] = []
    tier_counts: dict[str, int] = defaultdict(int)
    std_tier_counts: dict[StandardTier, int] = {
        "High": 0,
        "Medium-High": 0,
        "Medium": 0,
        "Low": 0,
        "Null": 0,
    }

    for rec in records:
        role, role_label, household_context = resolve_participant_context(rec)
        decode = rec.adkotmDecode
        venues = split_clean_retail_venues(
            (decode.metadata.get("interviewLocation") if decode else None)
            or (decode.postAnalysisCodes.get("IL") if decode else None)
            or rec.sessionLocation
        )
        primary_venue = venues[0] if venues else None
        rec_stmts = stmt_by_record[rec.id]

        stated_dims = 0
        earned_sum = 0.0
        stated_weight_sum = 0.0
        for dim in formula.dimensions:
            ratio, summary = _score_dimension_ratio(rec, dim, rec_stmts)
            if ratio is not None:
                stated_dims += 1
                dim_weight = weights.get(dim, 0.0)
                earned = ratio * dim_weight
                earned_sum += earned
                stated_weight_sum += dim_weight
                dim_earned_totals[dim] += earned
                dim_stated_counts[dim] += 1
                if summary and len(dim_sample_signals[dim]) < 3:
                    dim_sample_signals[dim].append(summary)

        # Require at least 2 stated dimensions (or 1 if formula only has 1 dimension)
        min_required = 1 if len(formula.dimensions) <= 1 else 2
        score: int | None = None
        if stated_dims >= min_required and stated_weight_sum > 0:
            score = max(0, min(100, int(round((earned_sum / stated_weight_sum) * 100.0))))
            scores_list.append(score)

        tier_label, std_tier = classify_score_tier(score, formula)
        tier_key = tier_label or NULL_TIER_LABEL
        tier_counts[tier_key] += 1
        std_tier_counts[std_tier] += 1

        interview_rows.append(
            FormulaInterviewScoreRow(
                recordId=rec.id,
                respondentId=strip_recording_extension(rec.fileName),
                participantRole=role,
                participantRoleLabel=role_label,
                householdContext=household_context,
                venue=primary_venue,
                score=score,
                tier=tier_label,
                standardTier=std_tier,
            )
        )

    total_n = len(records)
    tier_distribution: list[TierDistributionEntry] = []
    ordered_tiers = list(formula.outputTiers)
    if tier_counts.get(NULL_TIER_LABEL, 0) > 0:
        ordered_tiers.append(NULL_TIER_LABEL)

    for tier_name in ordered_tiers:
        count = tier_counts.get(tier_name, 0)
        is_null = tier_name == NULL_TIER_LABEL
        pct = round((count / total_n) * 100.0, 1) if total_n > 0 else 0.0
        tier_distribution.append(
            TierDistributionEntry(
                tier=tier_name,
                standardTier="Null" if is_null else map_tier_to_standard(tier_name, formula.outputTiers),
                count=count,
                pct=pct,
                isNull=is_null,
            )
        )

    non_null_tiers = [t for t in tier_distribution if not t.isNull and t.count > 0]
    dominant_tier = (
        max(non_null_tiers, key=lambda t: t.count).tier
        if non_null_tiers
        else NULL_TIER_LABEL
    )

    lift_drivers: list[FormulaLiftDriver] = []
    for dim in formula.dimensions:
        stated_n = dim_stated_counts[dim]
        weight = weights.get(dim, 0.0)
        avg_earned = round(dim_earned_totals[dim] / stated_n, 1) if stated_n > 0 else 0.0
        avg_pct = round((avg_earned / weight) * 100.0, 1) if weight > 0 else 0.0
        lift_drivers.append(
            FormulaLiftDriver(
                dimension=dim,
                weight=weight,
                avgEarned=avg_earned,
                avgPctOfWeight=min(100.0, avg_pct),
                statedCount=stated_n,
                totalInterviews=total_n,
                topSignalSummary="; ".join(dim_sample_signals[dim]) if dim_sample_signals[dim] else None,
            )
        )
    lift_drivers.sort(key=lambda d: (-d.avgEarned, -d.weight))

    return FormulaAnalysisResult(
        formulaId=formula.id,
        formulaName=formula.name,
        formulaCode=formula.code,
        description=formula.description,
        isCustom=formula.isCustom,
        isActive=is_active,
        dimensions=formula.dimensions,
        weights=weights,
        outputTiers=formula.outputTiers,
        scoredCount=len(scores_list),
        nullCount=total_n - len(scores_list),
        avgScore=int(round(sum(scores_list) / len(scores_list))) if scores_list else None,
        minScore=min(scores_list) if scores_list else None,
        maxScore=max(scores_list) if scores_list else None,
        dominantTier=dominant_tier,
        tierDistribution=tier_distribution,
        standardTierDistribution=std_tier_counts,
        topLiftDrivers=lift_drivers,
        interviewScores=interview_rows,
    )


def apply_slicers_to_records(
    verified_records: list[InterviewRecordInput],
    active_formula: CrossAnalysisFormulaInput,
    all_statements: list[VerifiedStatementRecord],
    slicers: ActiveSlicersInput,
) -> tuple[list[InterviewRecordInput], ActiveSlicersMeta]:
    preview = evaluate_formula_for_records(verified_records, all_statements, active_formula, is_active=True)
    score_by_id = {row.recordId: row for row in preview.interviewScores}

    filtered: list[InterviewRecordInput] = []
    search_term = slicers.search.strip().lower()

    for rec in verified_records:
        score_row = score_by_id.get(rec.id)
        role, role_label, hh = resolve_participant_context(rec)
        decode = rec.adkotmDecode
        venues = split_clean_retail_venues(
            (decode.metadata.get("interviewLocation") if decode else None)
            or (decode.postAnalysisCodes.get("IL") if decode else None)
            or rec.sessionLocation
        )
        aw = clean_text(
            (decode.knowledge.get("awarenessLevel") if decode else None)
            or (decode.postAnalysisCodes.get("AW") if decode else None)
        )
        pp = clean_text(
            (decode.objects.get("productsPurchased") if decode else None)
            or (decode.postAnalysisCodes.get("PP") if decode else None)
        )

        if slicers.hideNulls and (score_row is None or score_row.score is None):
            continue

        if slicers.tier != "ALL":
            if slicers.tier == NULL_SENTINEL:
                if score_row is not None and score_row.tier is not None:
                    continue
            else:
                if score_row is None or (score_row.tier or "").lower() != slicers.tier.lower():
                    continue

        if slicers.FR != "ALL":
            if slicers.FR == NULL_SENTINEL:
                if role is not None:
                    continue
            elif (role or role_label).lower() != slicers.FR.lower():
                continue

        if slicers.IL != "ALL":
            if slicers.IL == NULL_SENTINEL:
                if venues:
                    continue
            elif not any(v.lower() == slicers.IL.lower() for v in venues):
                continue

        if slicers.AW != "ALL":
            if slicers.AW == NULL_SENTINEL:
                if aw is not None:
                    continue
            elif (aw or "").lower() != slicers.AW.lower():
                continue

        if slicers.PP != "ALL":
            if slicers.PP == NULL_SENTINEL:
                if pp is not None:
                    continue
            elif slicers.PP.lower() not in (pp or "").lower():
                continue

        if search_term:
            haystack = " ".join(
                filter(
                    None,
                    [
                        rec.fileName,
                        role_label,
                        hh,
                        " ".join(venues),
                        aw,
                        pp,
                        rec.cleanedTranscript or rec.transcript or "",
                    ],
                )
            ).lower()
            if search_term not in haystack:
                continue

        filtered.append(rec)

    active_count = sum(
        [
            1 if slicers.tier != "ALL" else 0,
            1 if slicers.FR != "ALL" else 0,
            1 if slicers.IL != "ALL" else 0,
            1 if slicers.AW != "ALL" else 0,
            1 if slicers.PP != "ALL" else 0,
            1 if slicers.hideNulls else 0,
            1 if bool(search_term) else 0,
        ]
    )

    meta = ActiveSlicersMeta(
        tier=slicers.tier,
        FR=slicers.FR,
        IL=slicers.IL,
        AW=slicers.AW,
        PP=slicers.PP,
        hideNulls=slicers.hideNulls,
        search=slicers.search,
        activeFilterCount=active_count,
        totalVerifiedPoolCount=len(verified_records),
        exportedVerifiedCount=len(filtered),
    )
    return filtered, meta


def _build_polarity_overall(statements: list[VerifiedStatementRecord]) -> PolarityOverallSummary:
    total = len(statements)
    pos = sum(1 for s in statements if s.polarity == "Positive")
    neu = sum(1 for s in statements if s.polarity == "Neutral")
    neg = sum(1 for s in statements if s.polarity == "Negative")
    shares = round_shares_to_hundred([pos, neu, neg])
    net = int(round(shares[0] - shares[2])) if total > 0 else 0
    return PolarityOverallSummary(
        totalStatements=total,
        positiveCount=pos,
        neutralCount=neu,
        negativeCount=neg,
        positivePct=shares[0],
        neutralPct=shares[1],
        negativePct=shares[2],
        netScore=net,
    )


def _group_polarity_slices(
    grouped: dict[str, list[VerifiedStatementRecord]],
    total_interviews: int,
    label_map: dict[str, tuple[str, str | None, ADKOTMDimensionKey | None]] | None = None,
) -> list[PolarityBreakdownSlice]:
    slices: list[PolarityBreakdownSlice] = []
    for key, stmts in grouped.items():
        if not stmts:
            continue
        pos = sum(1 for s in stmts if s.polarity == "Positive")
        neu = sum(1 for s in stmts if s.polarity == "Neutral")
        neg = sum(1 for s in stmts if s.polarity == "Negative")
        shares = round_shares_to_hundred([pos, neu, neg])
        record_ids = {s.recordId for s in stmts}
        label, sub_label, dim = (
            label_map[key] if label_map and key in label_map else (key, None, None)
        )
        top_driver = stmts[0].driverNote if stmts else None
        slices.append(
            PolarityBreakdownSlice(
                key=key,
                label=label,
                subLabel=sub_label,
                dimension=dim,
                statements=len(stmts),
                interviewCount=len(record_ids),
                totalInterviews=total_interviews,
                positiveCount=pos,
                neutralCount=neu,
                negativeCount=neg,
                positivePct=shares[0],
                neutralPct=shares[1],
                negativePct=shares[2],
                netScore=int(round(shares[0] - shares[2])),
                topDriverNote=top_driver,
            )
        )
    slices.sort(key=lambda s: (-s.statements, s.label.lower()))
    return slices


def _build_empathy_personas(
    records: list[InterviewRecordInput],
    statements: list[VerifiedStatementRecord],
) -> EmpathyBreakdownsBundle:
    by_role_records: dict[str, list[InterviewRecordInput]] = defaultdict(list)
    by_role_stmts: dict[str, list[VerifiedStatementRecord]] = defaultdict(list)
    hh_by_role: dict[str, set[str]] = defaultdict(set)

    for rec in records:
        _, role_label, hh = resolve_participant_context(rec)
        by_role_records[role_label].append(rec)
        if hh:
            hh_by_role[role_label].add(hh)

    for st in statements:
        by_role_stmts[st.participantRoleLabel].append(st)

    personas: list[EmpathyPersonaBreakdown] = []
    for role_label, role_records in sorted(by_role_records.items(), key=lambda item: (-len(item[1]), item[0])):
        role_stmts = by_role_stmts[role_label]
        with_aw = 0
        without_aw = 0
        with_branches: dict[str, set[str]] = defaultdict(set)
        without_branches: dict[str, set[str]] = defaultdict(set)

        for rec in role_records:
            decode = rec.adkotmDecode
            aw = clean_text(
                (decode.knowledge.get("awarenessLevel") if decode else None)
                or (decode.postAnalysisCodes.get("AW") if decode else None)
            )
            pp = clean_text(
                (decode.objects.get("productsPurchased") if decode else None)
                or (decode.postAnalysisCodes.get("PP") if decode else None)
            ) or "General Nutrition"
            brands_raw = clean_text(
                (decode.objects.get("brandsMentioned") if decode else None)
                or (decode.postAnalysisCodes.get("PP1") if decode else None)
            )
            brands = (
                [normalize_product_label(b) for b in re.split(r"[,;|\n]+", brands_raw) if b.strip()]
                if brands_raw
                else []
            )
            is_aware = bool(aw and re.search(r"\b(yes|aware|high|moderate|probiotic|gut)\b", aw, re.IGNORECASE))
            if is_aware:
                with_aw += 1
                with_branches[normalize_product_label(pp)].update(brands)
            else:
                without_aw += 1
                without_branches[normalize_product_label(pp)].update(brands)

        says = [s.quote for s in role_stmts[:4]]
        thinks = [s.value for s in role_stmts if s.dimension == "K"][:4]
        feels = [s.value for s in role_stmts if s.polarity in ("Positive", "Negative")][:4]
        does = [s.value for s in role_stmts if s.dimension in ("A", "O", "T")][:4]
        pains = [s.value for s in role_stmts if s.polarity == "Negative"][:5]
        gains = [s.value for s in role_stmts if s.polarity == "Positive"][:5]

        awareness_rate = round((with_aw / len(role_records)) * 100.0, 1) if role_records else 0.0
        personas.append(
            EmpathyPersonaBreakdown(
                roleKey=role_label.lower().replace(" ", "_"),
                participantRole=role_label,
                householdContexts=sorted(hh_by_role[role_label]),
                interviewCount=len(role_records),
                withAwarenessCount=with_aw,
                withoutAwarenessCount=without_aw,
                awarenessRatePct=awareness_rate,
                empathyMap=EmpathyMapQuadrants(
                    says=says,
                    thinks=thinks,
                    feels=feels,
                    does=does,
                    pains=pains,
                    gains=gains,
                ),
                withAwarenessBranches=[
                    EmpathyAwarenessBranch(label=k, count=max(1, len(v)), brands=sorted(v))
                    for k, v in with_branches.items()
                ],
                withoutAwarenessBranches=[
                    EmpathyAwarenessBranch(label=k, count=max(1, len(v)), brands=sorted(v))
                    for k, v in without_branches.items()
                ],
            )
        )

    return EmpathyBreakdownsBundle(totalPersonas=len(personas), personas=personas)


def _to_quote(st: VerifiedStatementRecord) -> RdAttributedQuote:
    return RdAttributedQuote(
        respondentId=st.respondentId,
        participantRole=st.participantRoleLabel,
        householdContext=st.householdContext,
        polarity=st.polarity,
        quote=st.quote,
    )


def build_haruplate_rd_report(
    records: list[InterviewRecordInput],
    formulas: list[CrossAnalysisFormulaInput] | None = None,
    active_formula_id: str = "spending_power",
    polarity_map: dict[str, StatementPolarityEntry] | None = None,
    active_slicers: ActiveSlicersInput | None = None,
) -> tuple[HaruplateRdReport, Step3AnalyzeResponse]:
    step3_summary = analyze_step3_records(records)
    verified_pool = [r for r in records if is_human_verified_record(r)]

    # Merge built-in formulas with any custom formulas provided by the caller
    formula_list: list[CrossAnalysisFormulaInput] = list(DEFAULT_FORMULAS)
    known_ids = {f.id for f in formula_list}
    for custom in formulas or []:
        if custom.id in known_ids:
            formula_list = [custom if f.id == custom.id else f for f in formula_list]
        else:
            formula_list.append(custom)
            known_ids.add(custom.id)

    active_formula = next((f for f in formula_list if f.id == active_formula_id), formula_list[0])
    slicers_input = active_slicers or ActiveSlicersInput()

    pool_statements = extract_verified_statements(verified_pool, polarity_map)
    filtered_records, slicers_meta = apply_slicers_to_records(
        verified_pool, active_formula, pool_statements, slicers_input
    )
    filtered_ids = {r.id for r in filtered_records}
    statements = [s for s in pool_statements if s.recordId in filtered_ids]

    all_formula_analyses = [
        evaluate_formula_for_records(
            filtered_records,
            statements,
            formula,
            is_active=(formula.id == active_formula.id),
        )
        for formula in formula_list
    ]
    active_analysis = next(
        (fa for fa in all_formula_analyses if fa.formulaId == active_formula.id),
        all_formula_analyses[0] if all_formula_analyses else None,
    )

    overall_polarity = _build_polarity_overall(statements)
    total_interviews = len(filtered_records)

    by_role_map: dict[str, list[VerifiedStatementRecord]] = defaultdict(list)
    by_hh_map: dict[str, list[VerifiedStatementRecord]] = defaultdict(list)
    by_dim_map: dict[str, list[VerifiedStatementRecord]] = defaultdict(list)
    by_sub_map: dict[str, list[VerifiedStatementRecord]] = defaultdict(list)
    by_venue_map: dict[str, list[VerifiedStatementRecord]] = defaultdict(list)
    by_product_map: dict[str, list[VerifiedStatementRecord]] = defaultdict(list)

    for st in statements:
        by_role_map[st.participantRoleLabel].append(st)
        if st.householdContext:
            by_hh_map[st.householdContext].append(st)
        by_dim_map[st.dimension].append(st)
        by_sub_map[f"{st.dimension}:{st.subCode}"].append(st)
        if st.venue:
            by_venue_map[st.venue].append(st)
        if st.dimension == "O":
            for token in re.split(r"[,;|\n]+", st.value):
                cleaned_tok = token.strip()
                if cleaned_tok:
                    by_product_map[normalize_product_label(cleaned_tok)].append(st)

    dim_label_map: dict[str, tuple[str, str | None, ADKOTMDimensionKey | None]] = {
        d: (ADKOTM_LABELS[d], d, d) for d in ADKOTM_DIMENSION_ORDER
    }
    sub_label_map: dict[str, tuple[str, str | None, ADKOTMDimensionKey | None]] = {}
    for key, stmts in by_sub_map.items():
        dim_k = stmts[0].dimension
        sub_label_map[key] = (stmts[0].subCode, ADKOTM_LABELS[dim_k], dim_k)

    sentiment_bundle = SentimentBreakdownsBundle(
        overall=overall_polarity,
        byParticipantRole=_group_polarity_slices(by_role_map, total_interviews),
        byHouseholdContext=_group_polarity_slices(by_hh_map, total_interviews),
        byAdkotmCategory=_group_polarity_slices(by_dim_map, total_interviews, dim_label_map),
        bySubCode=_group_polarity_slices(by_sub_map, total_interviews, sub_label_map),
        byVenue=_group_polarity_slices(by_venue_map, total_interviews),
        byProductBrand=_group_polarity_slices(by_product_map, total_interviews),
    )

    empathy_bundle = _build_empathy_personas(filtered_records, statements)

    # Section 1: Parent Pain Points
    pain_groups: dict[str, list[VerifiedStatementRecord]] = defaultdict(list)
    for st in statements:
        if st.polarity == "Negative":
            theme_key = st.value[:72]
            pain_groups[theme_key].append(st)

    pain_items: list[ParentPainPointItem] = []
    for theme, stmts in sorted(pain_groups.items(), key=lambda kv: (-len(kv[1]), kv[0].lower())):
        roles = sorted({s.participantRoleLabel for s in stmts})
        hhs = sorted({s.householdContext for s in stmts if s.householdContext})
        pain_items.append(
            ParentPainPointItem(
                painTheme=theme,
                frequency=len(stmts),
                interviewReach=len({s.recordId for s in stmts}),
                participantRoles=roles,
                householdContexts=hhs,
                source="both" if any(s.dimension in ("A", "K") for s in stmts) else "negative_statement",
                quotes=[_to_quote(s) for s in stmts[:3]],
            )
        )
    parent_pain_points = ParentPainPointsSection(
        title="1. Parent Pain Points & Friction Drivers",
        emptyNotice=None if pain_items else EMPTY_RD_SECTION_NOTICE,
        items=pain_items[:12],
    )

    # Section 2: Ingredient Guardrails
    must_have_items: list[IngredientMustHaveItem] = []
    must_avoid_items: list[IngredientMustAvoidItem] = []
    guardrail_stmts = [s for s in statements if s.dimension in ("M", "K", "O", "A")]
    for label, cat, pattern in MUST_HAVE_RULES:
        matched = [s for s in guardrail_stmts if s.polarity != "Negative" and pattern.search(f"{s.value} {s.quote}")]
        if matched:
            must_have_items.append(
                IngredientMustHaveItem(
                    constraint=label,
                    category=cat,
                    mentions=len(matched),
                    participantRoles=sorted({s.participantRoleLabel for s in matched}),
                    quotes=[_to_quote(s) for s in matched[:3]],
                )
            )
    for label, cat, pattern in MUST_AVOID_RULES:
        matched = [s for s in guardrail_stmts if pattern.search(f"{s.value} {s.quote}")]
        if matched:
            must_avoid_items.append(
                IngredientMustAvoidItem(
                    constraint=label,
                    category=cat,
                    mentions=len(matched),
                    participantRoles=sorted({s.participantRoleLabel for s in matched}),
                    quotes=[_to_quote(s) for s in matched[:3]],
                )
            )
    ingredient_guardrails = IngredientGuardrailsSection(
        title="2. Ingredient & Nutrition Guardrails",
        emptyNotice=None if (must_have_items or must_avoid_items) else EMPTY_RD_SECTION_NOTICE,
        mustHave=sorted(must_have_items, key=lambda x: -x.mentions),
        mustAvoid=sorted(must_avoid_items, key=lambda x: -x.mentions),
    )

    # Section 3: Sensory & Flavour Cues
    radar_entries: list[SensoryRadarEntry] = []
    any_sensory = False
    for axis, pattern in SENSORY_AXIS_PATTERNS.items():
        matched = [s for s in statements if pattern.search(f"{s.value} {s.quote}")]
        liked = sum(1 for s in matched if s.polarity == "Positive")
        disliked = sum(1 for s in matched if s.polarity == "Negative")
        neutral = sum(1 for s in matched if s.polarity == "Neutral")
        if matched:
            any_sensory = True
        if liked == 0 and disliked == 0 and neutral == 0:
            net_pref: Literal["Liked", "Disliked", "Mixed", "Unstated"] = "Unstated"
        elif liked > disliked:
            net_pref = "Liked"
        elif disliked > liked:
            net_pref = "Disliked"
        else:
            net_pref = "Mixed"
        radar_entries.append(
            SensoryRadarEntry(
                dimension=axis,
                likedCount=liked,
                dislikedCount=disliked,
                neutralCount=neutral,
                netPreference=net_pref,
                quotes=[_to_quote(s) for s in matched[:2]],
            )
        )

    texture_cues: list[TextureAromaCue] = []
    for cue_label, pattern in TEXTURE_AROMA_PATTERNS:
        matched = [s for s in statements if pattern.search(f"{s.value} {s.quote}")]
        if matched:
            any_sensory = True
            neg_c = sum(1 for s in matched if s.polarity == "Negative")
            pos_c = sum(1 for s in matched if s.polarity != "Negative")
            texture_cues.append(
                TextureAromaCue(
                    cue=cue_label,
                    preference="Disliked" if neg_c > pos_c else "Liked",
                    mentions=len(matched),
                    quotes=[_to_quote(s) for s in matched[:2]],
                )
            )
    sensory_cues = SensoryAndFlavourCuesSection(
        title="3. Sensory, Flavour & Texture Cues",
        emptyNotice=None if any_sensory else EMPTY_RD_SECTION_NOTICE,
        radarDimensions=radar_entries,
        textureAndAromaCues=texture_cues,
    )

    # Section 4: Format & Occasion Signals
    sachet_hits = sum(1 for s in statements if re.search(r"\b(powder|sachet|mix|milk|water|travel)\b", f"{s.value} {s.quote}", re.IGNORECASE))
    rtd_hits = sum(1 for s in statements if re.search(r"\b(drink|bottle|yakult|vitagen|rtd|100ml|ready)\b", f"{s.value} {s.quote}", re.IGNORECASE))
    pouch_hits = sum(1 for s in statements if re.search(r"\b(pouch|jelly|puree|snack|school|lunchbox)\b", f"{s.value} {s.quote}", re.IGNORECASE))

    recommended_formats = [
        RecommendedFormatSignal(
            format="Powder Sachet",
            fitScore="High" if sachet_hits >= 2 else ("Medium" if sachet_hits == 1 else "Exploratory"),
            rationale="Mixes easily into child milk or water with ambient stability and controlled dosing.",
            supportingMentions=sachet_hits,
        ),
        RecommendedFormatSignal(
            format="RTD 100ml",
            fitScore="High" if rtd_hits >= 2 else ("Medium" if rtd_hits == 1 else "Exploratory"),
            rationale="Matches familiar cultured-drink consumption cues for busy morning routines.",
            supportingMentions=rtd_hits,
        ),
        RecommendedFormatSignal(
            format="Foil Pouch",
            fitScore="High" if pouch_hits >= 2 else ("Medium" if pouch_hits == 1 else "Exploratory"),
            rationale="Supports portable after-school or on-the-go snacking occasions.",
            supportingMentions=pouch_hits,
        ),
    ]

    current_formats: list[CurrentFormatSignal] = []
    for prod_name, prod_stmts in sorted(by_product_map.items(), key=lambda kv: (-len(kv[1]), kv[0].lower()))[:8]:
        pos_c = sum(1 for s in prod_stmts if s.polarity == "Positive")
        neg_c = sum(1 for s in prod_stmts if s.polarity == "Negative")
        shares = round_shares_to_hundred([pos_c, len(prod_stmts) - pos_c - neg_c, neg_c])
        current_formats.append(
            CurrentFormatSignal(
                format=prod_name,
                mentions=len(prod_stmts),
                interviewReach=len({s.recordId for s in prod_stmts}),
                positivePct=shares[0],
                negativePct=shares[2],
            )
        )

    cadence_groups: dict[str, list[VerifiedStatementRecord]] = defaultdict(list)
    for st in statements:
        if st.dimension == "T":
            cadence_groups[st.value[:64]].append(st)
    cadence_signals = [
        ConsumptionCadenceSignal(
            cadence=cad,
            mentions=len(stmts),
            quotes=[_to_quote(s) for s in stmts[:2]],
        )
        for cad, stmts in sorted(cadence_groups.items(), key=lambda kv: (-len(kv[1]), kv[0].lower()))[:6]
    ]
    format_signals = FormatAndOccasionSignalsSection(
        title="4. Format & Consumption Occasion Signals",
        emptyNotice=None if (current_formats or cadence_signals or sachet_hits or rtd_hits or pouch_hits) else EMPTY_RD_SECTION_NOTICE,
        recommendedFormats=recommended_formats,
        currentFormats=current_formats,
        consumptionCadence=cadence_signals,
    )

    # Section 5: Storage & Shelf-Life Context
    venue_counts: dict[str, int] = defaultdict(int)
    for rec in filtered_records:
        decode = rec.adkotmDecode
        raw_il = (
            (decode.metadata.get("interviewLocation") if decode else None)
            or (decode.postAnalysisCodes.get("IL") if decode else None)
            or rec.sessionLocation
        )
        for v in split_clean_retail_venues(raw_il):
            venue_counts[v] += 1

    ambient_signals = 0
    chilled_signals = 0
    venue_breakdown: list[VenueChannelEntry] = []
    for venue, count in sorted(venue_counts.items(), key=lambda kv: (-kv[1], kv[0].lower())):
        is_chilled = bool(CHILLED_VENUE_PATTERN.search(venue))
        is_ambient = bool(AMBIENT_VENUE_PATTERN.search(venue))
        if is_chilled and not is_ambient:
            ch_type: Literal["Ambient Retail / Pharmacy", "Chilled Grocer / Supermarket", "Hybrid Retail"] = "Chilled Grocer / Supermarket"
            chilled_signals += count
        elif is_ambient and not is_chilled:
            ch_type = "Ambient Retail / Pharmacy"
            ambient_signals += count
        else:
            ch_type = "Hybrid Retail"
            ambient_signals += count
            chilled_signals += count
        venue_breakdown.append(VenueChannelEntry(venue=venue, channelType=ch_type, interviews=count))

    storage_behaviors: list[StorageBehaviorEntry] = []
    chilled_stmts = [s for s in statements if re.search(r"\b(fridge|chilled|cold|refrigerat|fresh milk|yakult|vitagen)\b", f"{s.value} {s.quote}", re.IGNORECASE)]
    ambient_stmts = [s for s in statements if re.search(r"\b(pantry|shelf|room temp|travel|sachet|powder|pharmacy|bag)\b", f"{s.value} {s.quote}", re.IGNORECASE)]
    if chilled_stmts:
        chilled_signals += len(chilled_stmts)
        storage_behaviors.append(
            StorageBehaviorEntry(
                behavior="Chilled / Cold-Chain Handling",
                mode="Chilled",
                mentions=len(chilled_stmts),
                quotes=[_to_quote(s) for s in chilled_stmts[:2]],
            )
        )
    if ambient_stmts:
        ambient_signals += len(ambient_stmts)
        storage_behaviors.append(
            StorageBehaviorEntry(
                behavior="Ambient Pantry & On-the-Go Storage",
                mode="Ambient",
                mentions=len(ambient_stmts),
                quotes=[_to_quote(s) for s in ambient_stmts[:2]],
            )
        )

    if ambient_signals == 0 and chilled_signals == 0:
        dominant_mode: Literal["Ambient-First", "Chilled-First", "Hybrid Ambient & Chilled", "Unstated"] = "Unstated"
        shelf_months: Literal[12, 18, 24] | None = None
        filling_method = "Pending verified venue or storage signals"
    elif ambient_signals > chilled_signals * 1.4:
        dominant_mode = "Ambient-First"
        shelf_months = 18
        filling_method = "Nitrogen-flushed dry-fill sachet or retort/aseptic ambient pack"
    elif chilled_signals > ambient_signals * 1.4:
        dominant_mode = "Chilled-First"
        shelf_months = 12
        filling_method = "Cold-chain pasteurized fill with protective live-culture barrier"
    else:
        dominant_mode = "Hybrid Ambient & Chilled"
        shelf_months = 18
        filling_method = "Aseptic ambient-stable filling compatible with chilled grocer merchandising"

    storage_section = StorageAndShelfLifeContextSection(
        title="5. Storage, Channel & Shelf-Life Context",
        emptyNotice=None if (venue_breakdown or storage_behaviors) else EMPTY_RD_SECTION_NOTICE,
        ambientSignals=ambient_signals,
        chilledSignals=chilled_signals,
        dominantChannelMode=dominant_mode,
        recommendedShelfLifeMonths=shelf_months,
        recommendedFillingMethod=filling_method,
        venueBreakdown=venue_breakdown,
        storageBehaviors=storage_behaviors,
    )

    # Section 6: Target Price Tier & COGS Guidance
    sp_analysis = next((f for f in all_formula_analyses if f.formulaId == "spending_power"), active_analysis)
    bl_analysis = next((f for f in all_formula_analyses if f.formulaId == "brand_loyalty"), None)

    sp_tiers = (
        [
            SpendingPowerTierEntry(tier=t.tier, count=t.count, pct=t.pct)
            for t in sp_analysis.tierDistribution
            if not t.isNull
        ]
        if sp_analysis
        else []
    )
    loyal_count = sum(
        t.count for t in (bl_analysis.tierDistribution if bl_analysis else []) if "loyal" in t.tier.lower()
    )
    balanced_count = sum(
        t.count for t in (bl_analysis.tierDistribution if bl_analysis else []) if "hybrid" in t.tier.lower() or "value" in t.tier.lower()
    )
    price_count = sum(
        t.count for t in (bl_analysis.tierDistribution if bl_analysis else []) if "price" in t.tier.lower() or "deal" in t.tier.lower()
    )
    ratio_str = f"{loyal_count}:{price_count}" if (loyal_count or price_count) else "0:0"

    sp_avg = sp_analysis.avgScore if sp_analysis else None
    if sp_avg is None:
        rec_tier = "Insufficient verified scoring signals"
        cogs_guidance = "Verify at least 2 ADKOTM dimensions per interview to derive target price tier."
    elif sp_avg >= 75:
        rec_tier = "Premium Specialty (RM 75-110 / pack)"
        cogs_guidance = "Supports clinically documented probiotic strains and clean-label natural actives."
    elif sp_avg >= 58:
        rec_tier = "Masstige Urban Family (RM 45-74 / pack)"
        cogs_guidance = "Balance hero functional active dosage with accessible repeat-purchase pack sizing."
    else:
        rec_tier = "Value Everyday Family (RM 25-44 / pack)"
        cogs_guidance = "Prioritize cost-efficient shelf-stable format and core gut-health actives."

    target_price_section = TargetPriceTierSection(
        title="6. Target Price Tier & Commercial Positioning",
        emptyNotice=None if sp_avg is not None else EMPTY_RD_SECTION_NOTICE,
        spendingPowerAvgScore=sp_avg,
        spendingPowerTiers=sp_tiers,
        brandLoyaltyVsPriceSensitivity=LoyaltyVsPriceBreakdown(
            brandLoyalCount=loyal_count,
            balancedCount=balanced_count,
            priceSensitiveCount=price_count,
            loyaltyToPriceRatio=ratio_str,
        ),
        recommendedTargetTier=rec_tier,
        cogsGuidance=cogs_guidance,
    )

    # Role breakdown summary
    role_rows: list[ParticipantRoleSummaryRow] = []
    for role_slice in sentiment_bundle.byParticipantRole:
        hhs = sorted(
            {
                s.householdContext
                for s in by_role_map[role_slice.label]
                if s.householdContext
            }
        )
        role_rows.append(
            ParticipantRoleSummaryRow(
                role=role_slice.label,
                householdSummary="; ".join(hhs[:3]) if hhs else None,
                interviews=role_slice.interviewCount,
                statements=role_slice.statements,
                positivePct=role_slice.positivePct,
                neutralPct=role_slice.neutralPct,
                negativePct=role_slice.negativePct,
            )
        )

    study_summary = StudySummaryBlock(
        verifiedInterviews=len(filtered_records),
        totalVerifiedStatements=len(statements),
        acceptedStatements=sum(1 for s in statements if s.status == "ACCEPTED"),
        manualStatements=sum(1 for s in statements if s.status == "MANUAL"),
        excludedMetaDataCount=step3_summary.excludedMetaDataCount,
        activeFormulaName=active_formula.name,
        activeFormulaCode=active_formula.code,
        overallPolarity=overall_polarity,
        participantRoleBreakdown=role_rows,
    )

    report = HaruplateRdReport(
        generatedAt=utc_now_iso(),
        activeFormulaId=active_formula.id,
        activeSlicers=slicers_meta,
        allFormulaAnalyses=all_formula_analyses,
        step4Breakdowns=Step4CompleteBreakdowns(
            sentimentAndPolarity=sentiment_bundle,
            crossAnalysisAndMatrix=CrossAnalysisBreakdownsBundle(
                activeFormulaId=active_formula.id,
                activeFormulaName=active_formula.name,
                activeFormulaCode=active_formula.code,
                activeFormula=active_analysis,
                allFormulas=all_formula_analyses,
                activeSlicers=slicers_meta,
            ),
            empathyMapAndAwareness=empathy_bundle,
        ),
        studySummary=study_summary,
        parentPainPoints=parent_pain_points,
        ingredientGuardrails=ingredient_guardrails,
        sensoryAndFlavourCues=sensory_cues,
        formatAndOccasionSignals=format_signals,
        storageAndShelfLifeContext=storage_section,
        targetPriceTier=target_price_section,
        traceableStatements=[
            TraceableStatementExportRow(
                respondentId=st.respondentId,
                participantRole=st.participantRoleLabel,
                householdContext=st.householdContext,
                adkotmCode=st.dimension,
                subCode=st.subCode,
                polarity=st.polarity,
                driverNote=st.driverNote,
                quote=st.quote,
            )
            for st in statements
        ],
    )
    return report, step3_summary
