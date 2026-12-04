"""Strict Pydantic v2 schemas for HaruPlate Empathy Study FastAPI backend."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

ADKOTMDimensionKey = Literal["O", "A", "K", "D", "T", "M"]
ParticipantRole = Literal[
    "Mum",
    "Dad",
    "Parent",
    "Grandparent",
    "Adult Self-Consumer",
]
SentimentPolarity = Literal["Positive", "Neutral", "Negative"]
StandardTier = Literal["High", "Medium-High", "Medium", "Low", "Null"]
FieldReviewStatus = Literal["ACCEPTED", "MANUAL", "STAGED", "REJECTED"]
SensoryRadarAxis = Literal["Sweet", "Bitter", "Sour", "Herbal", "Floral"]
ActiveModuleType = Literal[
    "module1_transcript",
    "module2_clean",
    "module3_decode",
    "module4_cross",
]
CopilotActionCardType = Literal[
    "Accept Tag",
    "Apply Role / Note Fix",
    "Merge Tags",
    "Apply Formula to Matrix",
    "R&D Brief",
]
ExportFormatType = Literal["json", "xlsx", "docx", "report", "pdf"]

CANONICAL_PARTICIPANT_ROLES: tuple[str, ...] = (
    "Mum",
    "Dad",
    "Parent",
    "Grandparent",
    "Adult Self-Consumer",
)
ADKOTM_DIMENSION_ORDER: tuple[ADKOTMDimensionKey, ...] = ("O", "A", "K", "D", "T", "M")


class FlexibleModel(BaseModel):
    """Base model permitting extra frontend payload fields while validating core contracts."""

    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class StrictModel(BaseModel):
    """Strict response/contract model disallowing undeclared keys."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)


class ParticipantProfile(FlexibleModel):
    role: ParticipantRole | None = None
    childAgeBracket: str | None = None
    householdContext: str | None = None
    notes: str | None = None

    @field_validator("role", mode="before")
    @classmethod
    def normalize_role(cls, value: Any) -> str | None:
        if value is None:
            return None
        text = str(value).strip()
        if not text:
            return None
        lower = text.lower()
        mapping = {
            "mum": "Mum",
            "mom": "Mum",
            "mother": "Mum",
            "mama": "Mum",
            "dad": "Dad",
            "father": "Dad",
            "papa": "Dad",
            "parent": "Parent",
            "parents": "Parent",
            "guardian": "Parent",
            "grandparent": "Grandparent",
            "grandmother": "Grandparent",
            "grandfather": "Grandparent",
            "grandma": "Grandparent",
            "grandpa": "Grandparent",
            "adult self-consumer": "Adult Self-Consumer",
            "adult self consumer": "Adult Self-Consumer",
            "self-consumer": "Adult Self-Consumer",
            "self consumer": "Adult Self-Consumer",
            "adult": "Adult Self-Consumer",
        }
        return mapping.get(lower)


class FieldStateEntry(FlexibleModel):
    status: FieldReviewStatus = "STAGED"
    code: str | None = None
    text: str | None = None
    quote: str | None = None
    evidence_quote: str | None = None
    confidence: str | None = None
    reasoning: str | None = None
    dimension: ADKOTMDimensionKey | None = None
    postAnalysisCode: str | None = None


class ADKOTMDecodePayload(FlexibleModel):
    isVerified: bool | None = None
    activities: dict[str, Any] = Field(default_factory=dict)
    demographic: dict[str, Any] = Field(default_factory=dict)
    knowledge: dict[str, Any] = Field(default_factory=dict)
    objects: dict[str, Any] = Field(default_factory=dict)
    timing: dict[str, Any] = Field(default_factory=dict)
    metadata: dict[str, Any] = Field(default_factory=dict)
    postAnalysisCodes: dict[str, Any] = Field(default_factory=dict)
    fieldStates: dict[str, FieldStateEntry] = Field(default_factory=dict)
    fieldDetails: dict[str, Any] = Field(default_factory=dict)


class InterviewRecordInput(FlexibleModel):
    id: str
    fileName: str
    transcript: str | None = None
    cleanedTranscript: str | None = None
    folderName: str | None = None
    sessionLocation: str | None = None
    isMetaDataDoc: bool = False
    reviewStatus: str | None = None
    decodeStatus: str | None = None
    step3Verified: bool | None = None
    participantProfile: ParticipantProfile | None = None
    adkotmDecode: ADKOTMDecodePayload | None = None
    crossAnalysisEvaluations: dict[str, Any] = Field(default_factory=dict)


class CrossAnalysisFormulaInput(FlexibleModel):
    id: str
    name: str
    code: str
    analysisCodes: str = ""
    dimensions: list[ADKOTMDimensionKey] = Field(default_factory=lambda: ["D", "O", "T", "M"])
    description: str = ""
    outputTiers: list[str] = Field(
        default_factory=lambda: ["High", "Medium-High", "Medium", "Low"]
    )
    weights: dict[ADKOTMDimensionKey, float] = Field(default_factory=dict)
    tierThresholds: list[float] = Field(default_factory=lambda: [78.0, 60.0, 42.0, 0.0])
    evaluationRules: str = ""
    isCustom: bool = False


class StatementPolarityEntry(FlexibleModel):
    polarity: SentimentPolarity
    driverNote: str | None = None
    source: Literal["ai", "heuristic", "manual"] = "heuristic"


class ActiveSlicersInput(FlexibleModel):
    tier: str = "ALL"
    FR: str = "ALL"
    IL: str = "ALL"
    AW: str = "ALL"
    PP: str = "ALL"
    hideNulls: bool = False
    search: str = ""


class ActiveSlicersMeta(StrictModel):
    tier: str = "ALL"
    FR: str = "ALL"
    IL: str = "ALL"
    AW: str = "ALL"
    PP: str = "ALL"
    hideNulls: bool = False
    search: str = ""
    activeFilterCount: int = 0
    totalVerifiedPoolCount: int = 0
    exportedVerifiedCount: int = 0


class VerifiedStatementRecord(StrictModel):
    statementKey: str
    recordId: str
    respondentId: str
    fileName: str
    participantRole: ParticipantRole | None = None
    participantRoleLabel: str
    householdContext: str | None = None
    venue: str | None = None
    dimension: ADKOTMDimensionKey
    fieldKey: str
    subCode: str
    status: Literal["ACCEPTED", "MANUAL"]
    value: str
    quote: str
    polarity: SentimentPolarity
    driverNote: str


class Step3CategorySummary(StrictModel):
    dimension: ADKOTMDimensionKey
    label: str
    signalMentions: int = Field(ge=0)
    sharePct: float = Field(ge=0.0, le=100.0)
    decodedStatements: int = Field(ge=0)
    acceptedStatements: int = Field(ge=0)
    manualStatements: int = Field(ge=0)
    interviewReach: int = Field(ge=0)
    interviewReachPct: float = Field(ge=0.0, le=100.0)


class Step3VenueCount(StrictModel):
    venue: str
    interviewCount: int = Field(ge=0)
    sharePct: float = Field(ge=0.0, le=100.0)


class Step3RespondentRow(StrictModel):
    recordId: str
    respondentId: str
    fileName: str
    participantRole: ParticipantRole | None = None
    participantRoleLabel: str
    householdContext: str | None = None
    residentialLocation: str | None = None
    venues: list[str] = Field(default_factory=list)
    awareness: str
    productsPurchased: list[str] = Field(default_factory=list)
    brandsMentioned: list[str] = Field(default_factory=list)
    verifiedStatementCount: int = Field(ge=0)


class Step3AnalyzeRequest(FlexibleModel):
    records: list[InterviewRecordInput] = Field(default_factory=list)


class Step3AnalyzeResponse(StrictModel):
    schemaVersion: Literal["haruplate-step3-v1"] = "haruplate-step3-v1"
    generatedAt: str
    totalSubmittedRecords: int = Field(ge=0)
    excludedMetaDataCount: int = Field(ge=0)
    excludedUnverifiedCount: int = Field(ge=0)
    verifiedInterviewCount: int = Field(ge=0)
    totalDecodedStatements: int = Field(ge=0)
    acceptedStatementCount: int = Field(ge=0)
    manualStatementCount: int = Field(ge=0)
    totalSignalMentions: int = Field(ge=0)
    shareSumPct: float = Field(ge=0.0, le=100.0)
    categoryBreakdown: list[Step3CategorySummary]
    venueDistribution: list[Step3VenueCount]
    respondents: list[Step3RespondentRow]
    reconciliationNote: str


class PolarityOverallSummary(StrictModel):
    totalStatements: int = Field(ge=0)
    positiveCount: int = Field(ge=0)
    neutralCount: int = Field(ge=0)
    negativeCount: int = Field(ge=0)
    positivePct: float = Field(ge=0.0, le=100.0)
    neutralPct: float = Field(ge=0.0, le=100.0)
    negativePct: float = Field(ge=0.0, le=100.0)
    netScore: int


class PolarityBreakdownSlice(StrictModel):
    key: str
    label: str
    subLabel: str | None = None
    dimension: ADKOTMDimensionKey | None = None
    statements: int = Field(ge=0)
    interviewCount: int = Field(ge=0)
    totalInterviews: int = Field(ge=0)
    positiveCount: int = Field(ge=0)
    neutralCount: int = Field(ge=0)
    negativeCount: int = Field(ge=0)
    positivePct: float = Field(ge=0.0, le=100.0)
    neutralPct: float = Field(ge=0.0, le=100.0)
    negativePct: float = Field(ge=0.0, le=100.0)
    netScore: int
    topDriverNote: str | None = None


class TierDistributionEntry(StrictModel):
    tier: str
    standardTier: StandardTier
    count: int = Field(ge=0)
    pct: float = Field(ge=0.0, le=100.0)
    isNull: bool = False


class FormulaLiftDriver(StrictModel):
    dimension: ADKOTMDimensionKey
    weight: float = Field(ge=0.0, le=100.0)
    avgEarned: float = Field(ge=0.0)
    avgPctOfWeight: float = Field(ge=0.0, le=100.0)
    statedCount: int = Field(ge=0)
    totalInterviews: int = Field(ge=0)
    topSignalSummary: str | None = None


class FormulaInterviewScoreRow(StrictModel):
    recordId: str
    respondentId: str
    participantRole: ParticipantRole | None = None
    participantRoleLabel: str
    householdContext: str | None = None
    venue: str | None = None
    score: int | None = None
    tier: str | None = None
    standardTier: StandardTier = "Null"


class FormulaAnalysisResult(StrictModel):
    formulaId: str
    formulaName: str
    formulaCode: str
    description: str
    isCustom: bool = False
    isActive: bool = False
    dimensions: list[ADKOTMDimensionKey]
    weights: dict[ADKOTMDimensionKey, float]
    outputTiers: list[str]
    scoredCount: int = Field(ge=0)
    nullCount: int = Field(ge=0)
    avgScore: int | None = None
    minScore: int | None = None
    maxScore: int | None = None
    dominantTier: str
    tierDistribution: list[TierDistributionEntry]
    standardTierDistribution: dict[StandardTier, int]
    topLiftDrivers: list[FormulaLiftDriver]
    interviewScores: list[FormulaInterviewScoreRow]


class RdAttributedQuote(StrictModel):
    respondentId: str
    participantRole: str
    householdContext: str | None = None
    polarity: SentimentPolarity | None = None
    quote: str


class ParentPainPointItem(StrictModel):
    painTheme: str
    frequency: int = Field(ge=1)
    interviewReach: int = Field(ge=1)
    participantRoles: list[str]
    householdContexts: list[str]
    source: Literal["negative_statement", "empathy_map_pain", "both"]
    quotes: list[RdAttributedQuote]


class ParentPainPointsSection(StrictModel):
    title: str
    emptyNotice: str | None = None
    items: list[ParentPainPointItem]


class IngredientMustHaveItem(StrictModel):
    constraint: str
    category: Literal["Nutrition & Clean Label", "Active / Functional", "TCM / Thermal"]
    mentions: int = Field(ge=1)
    participantRoles: list[str]
    quotes: list[RdAttributedQuote]


class IngredientMustAvoidItem(StrictModel):
    constraint: str
    category: Literal["Sugar & Sweeteners", "Additives & Allergens", "TCM / Thermal"]
    mentions: int = Field(ge=1)
    participantRoles: list[str]
    quotes: list[RdAttributedQuote]


class IngredientGuardrailsSection(StrictModel):
    title: str
    emptyNotice: str | None = None
    mustHave: list[IngredientMustHaveItem]
    mustAvoid: list[IngredientMustAvoidItem]


class SensoryRadarEntry(StrictModel):
    dimension: SensoryRadarAxis
    likedCount: int = Field(ge=0)
    dislikedCount: int = Field(ge=0)
    neutralCount: int = Field(ge=0)
    netPreference: Literal["Liked", "Disliked", "Mixed", "Unstated"]
    quotes: list[RdAttributedQuote]


class TextureAromaCue(StrictModel):
    cue: str
    preference: Literal["Liked", "Disliked"]
    mentions: int = Field(ge=1)
    quotes: list[RdAttributedQuote]


class SensoryAndFlavourCuesSection(StrictModel):
    title: str
    emptyNotice: str | None = None
    radarDimensions: list[SensoryRadarEntry]
    textureAndAromaCues: list[TextureAromaCue]


class RecommendedFormatSignal(StrictModel):
    format: Literal["Powder Sachet", "RTD 100ml", "Foil Pouch"]
    fitScore: Literal["High", "Medium", "Exploratory"]
    rationale: str
    supportingMentions: int = Field(ge=0)


class CurrentFormatSignal(StrictModel):
    format: str
    mentions: int = Field(ge=1)
    interviewReach: int = Field(ge=1)
    positivePct: float = Field(ge=0.0, le=100.0)
    negativePct: float = Field(ge=0.0, le=100.0)


class ConsumptionCadenceSignal(StrictModel):
    cadence: str
    mentions: int = Field(ge=1)
    quotes: list[RdAttributedQuote]


class FormatAndOccasionSignalsSection(StrictModel):
    title: str
    emptyNotice: str | None = None
    recommendedFormats: list[RecommendedFormatSignal]
    currentFormats: list[CurrentFormatSignal]
    consumptionCadence: list[ConsumptionCadenceSignal]


class VenueChannelEntry(StrictModel):
    venue: str
    channelType: Literal[
        "Ambient Retail / Pharmacy",
        "Chilled Grocer / Supermarket",
        "Hybrid Retail",
    ]
    interviews: int = Field(ge=1)


class StorageBehaviorEntry(StrictModel):
    behavior: str
    mode: Literal["Ambient", "Chilled"]
    mentions: int = Field(ge=1)
    quotes: list[RdAttributedQuote]


class StorageAndShelfLifeContextSection(StrictModel):
    title: str
    emptyNotice: str | None = None
    ambientSignals: int = Field(ge=0)
    chilledSignals: int = Field(ge=0)
    dominantChannelMode: Literal[
        "Ambient-First",
        "Chilled-First",
        "Hybrid Ambient & Chilled",
        "Unstated",
    ]
    recommendedShelfLifeMonths: Literal[12, 18, 24] | None = None
    recommendedFillingMethod: str
    venueBreakdown: list[VenueChannelEntry]
    storageBehaviors: list[StorageBehaviorEntry]


class SpendingPowerTierEntry(StrictModel):
    tier: str
    count: int = Field(ge=0)
    pct: float = Field(ge=0.0, le=100.0)


class LoyaltyVsPriceBreakdown(StrictModel):
    brandLoyalCount: int = Field(ge=0)
    balancedCount: int = Field(ge=0)
    priceSensitiveCount: int = Field(ge=0)
    loyaltyToPriceRatio: str


class TargetPriceTierSection(StrictModel):
    title: str
    emptyNotice: str | None = None
    spendingPowerAvgScore: int | None = None
    spendingPowerTiers: list[SpendingPowerTierEntry]
    brandLoyaltyVsPriceSensitivity: LoyaltyVsPriceBreakdown
    recommendedTargetTier: str
    cogsGuidance: str


class EmpathyMapQuadrants(StrictModel):
    says: list[str] = Field(default_factory=list)
    thinks: list[str] = Field(default_factory=list)
    feels: list[str] = Field(default_factory=list)
    does: list[str] = Field(default_factory=list)
    pains: list[str] = Field(default_factory=list)
    gains: list[str] = Field(default_factory=list)


class EmpathyAwarenessBranch(StrictModel):
    label: str
    count: int = Field(ge=0)
    brands: list[str] = Field(default_factory=list)


class EmpathyPersonaBreakdown(StrictModel):
    roleKey: str
    participantRole: str
    householdContexts: list[str]
    interviewCount: int = Field(ge=0)
    withAwarenessCount: int = Field(ge=0)
    withoutAwarenessCount: int = Field(ge=0)
    awarenessRatePct: float = Field(ge=0.0, le=100.0)
    empathyMap: EmpathyMapQuadrants
    withAwarenessBranches: list[EmpathyAwarenessBranch]
    withoutAwarenessBranches: list[EmpathyAwarenessBranch]


class SentimentBreakdownsBundle(StrictModel):
    overall: PolarityOverallSummary
    byParticipantRole: list[PolarityBreakdownSlice]
    byHouseholdContext: list[PolarityBreakdownSlice]
    byAdkotmCategory: list[PolarityBreakdownSlice]
    bySubCode: list[PolarityBreakdownSlice]
    byVenue: list[PolarityBreakdownSlice]
    byProductBrand: list[PolarityBreakdownSlice]


class CrossAnalysisBreakdownsBundle(StrictModel):
    activeFormulaId: str
    activeFormulaName: str
    activeFormulaCode: str
    activeFormula: FormulaAnalysisResult | None = None
    allFormulas: list[FormulaAnalysisResult]
    activeSlicers: ActiveSlicersMeta


class EmpathyBreakdownsBundle(StrictModel):
    totalPersonas: int = Field(ge=0)
    personas: list[EmpathyPersonaBreakdown]


class Step4CompleteBreakdowns(StrictModel):
    sentimentAndPolarity: SentimentBreakdownsBundle
    crossAnalysisAndMatrix: CrossAnalysisBreakdownsBundle
    empathyMapAndAwareness: EmpathyBreakdownsBundle


class ParticipantRoleSummaryRow(StrictModel):
    role: str
    householdSummary: str | None = None
    interviews: int = Field(ge=0)
    statements: int = Field(ge=0)
    positivePct: float = Field(ge=0.0, le=100.0)
    neutralPct: float = Field(ge=0.0, le=100.0)
    negativePct: float = Field(ge=0.0, le=100.0)


class StudySummaryBlock(StrictModel):
    verifiedInterviews: int = Field(ge=0)
    totalVerifiedStatements: int = Field(ge=0)
    acceptedStatements: int = Field(ge=0)
    manualStatements: int = Field(ge=0)
    excludedMetaDataCount: int = Field(ge=0)
    activeFormulaName: str
    activeFormulaCode: str
    overallPolarity: PolarityOverallSummary
    participantRoleBreakdown: list[ParticipantRoleSummaryRow]


class TraceableStatementExportRow(StrictModel):
    respondentId: str
    participantRole: str
    householdContext: str | None = None
    adkotmCode: ADKOTMDimensionKey
    subCode: str
    polarity: SentimentPolarity
    driverNote: str
    quote: str


class HaruplateRdReport(StrictModel):
    schemaVersion: Literal["haruplate-rd-v1"] = "haruplate-rd-v1"
    generatedAt: str
    organization: Literal["Pealet Sdn. Bhd. (HaruPlate Malaysia)"] = (
        "Pealet Sdn. Bhd. (HaruPlate Malaysia)"
    )
    tagline: Literal["family habits, decoded into better food"] = (
        "family habits, decoded into better food"
    )
    activeFormulaId: str
    activeSlicers: ActiveSlicersMeta
    allFormulaAnalyses: list[FormulaAnalysisResult]
    step4Breakdowns: Step4CompleteBreakdowns
    studySummary: StudySummaryBlock
    parentPainPoints: ParentPainPointsSection
    ingredientGuardrails: IngredientGuardrailsSection
    sensoryAndFlavourCues: SensoryAndFlavourCuesSection
    formatAndOccasionSignals: FormatAndOccasionSignalsSection
    storageAndShelfLifeContext: StorageAndShelfLifeContextSection
    targetPriceTier: TargetPriceTierSection
    traceableStatements: list[TraceableStatementExportRow]


class Step4AnalyzeRequest(FlexibleModel):
    records: list[InterviewRecordInput] = Field(default_factory=list)
    formulas: list[CrossAnalysisFormulaInput] = Field(default_factory=list)
    activeFormulaId: str = "spending_power"
    polarityMap: dict[str, StatementPolarityEntry] = Field(default_factory=dict)
    activeSlicers: ActiveSlicersInput = Field(default_factory=ActiveSlicersInput)


class Step4AnalyzeResponse(StrictModel):
    report: HaruplateRdReport
    reconciledStep3Summary: Step3AnalyzeResponse


class CopilotCitation(StrictModel):
    interviewId: str
    respondentLabel: str
    participantRole: str | None = None
    householdContext: str | None = None
    venue: str | None = None
    isVerified: bool = True
    quote: str


class CopilotActionCard(StrictModel):
    id: str
    actionType: CopilotActionCardType
    title: str
    summary: str
    targetRecordId: str | None = None
    dimension: ADKOTMDimensionKey | None = None
    fieldKey: str | None = None
    proposedValue: str | None = None
    evidenceQuote: str | None = None
    payload: dict[str, Any] = Field(default_factory=dict)


class CopilotAssistRequest(FlexibleModel):
    message: str = Field(min_length=1)
    activeModule: ActiveModuleType = "module4_cross"
    records: list[InterviewRecordInput] = Field(default_factory=list)
    selectedRecordId: str | None = None
    formulas: list[CrossAnalysisFormulaInput] = Field(default_factory=list)
    activeFormulaId: str = "spending_power"
    polarityMap: dict[str, StatementPolarityEntry] = Field(default_factory=dict)
    activeSlicers: ActiveSlicersInput = Field(default_factory=ActiveSlicersInput)
    history: list[dict[str, str]] = Field(default_factory=list)


class CopilotAssistResponse(StrictModel):
    success: bool = True
    activeModule: ActiveModuleType
    reply: str
    modelUsed: str
    insufficientEvidence: bool = False
    citations: list[CopilotCitation] = Field(default_factory=list)
    actionCards: list[CopilotActionCard] = Field(default_factory=list)
    suggestedFormula: CrossAnalysisFormulaInput | None = None
    rdBrief: HaruplateRdReport | None = None
    timestamp: str


class ExportReportRequest(FlexibleModel):
    format: ExportFormatType = "json"
    records: list[InterviewRecordInput] = Field(default_factory=list)
    formulas: list[CrossAnalysisFormulaInput] = Field(default_factory=list)
    activeFormulaId: str = "spending_power"
    polarityMap: dict[str, StatementPolarityEntry] = Field(default_factory=dict)
    activeSlicers: ActiveSlicersInput = Field(default_factory=ActiveSlicersInput)
    includeBinary: bool = False


class ExportBenchmarkRow(StrictModel):
    formulaId: str
    formulaName: str
    formulaCode: str
    isActive: bool
    scoredCount: int = Field(ge=0)
    nullCount: int = Field(ge=0)
    avgScore: int | None = None
    dominantTier: str


class ExportSheetTable(StrictModel):
    sheetName: str
    headers: list[str]
    rows: list[list[str | int | float | None]]


class ExportReportResponse(StrictModel):
    schemaVersion: Literal["haruplate-rd-v1"] = "haruplate-rd-v1"
    format: ExportFormatType
    filename: str
    mimeType: str
    generatedAt: str
    sanitizedPlainText: bool = True
    activeFormulaId: str
    formulaBenchmarkSummary: list[ExportBenchmarkRow]
    report: HaruplateRdReport | None = None
    sheets: list[ExportSheetTable] | None = None
    documentSections: list[dict[str, Any]] | None = None
    binaryBase64: str | None = None
