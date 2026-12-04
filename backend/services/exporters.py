"""Sanitized export payload builders (.json, .xlsx, .docx/.pdf/report) with math-markup stripping."""

from __future__ import annotations

import base64
import io
import re
from datetime import datetime, timezone
from typing import Any

try:
    from ..schemas import (
        ExportBenchmarkRow,
        ExportReportRequest,
        ExportReportResponse,
        ExportSheetTable,
        HaruplateRdReport,
    )
    from .analysis import build_haruplate_rd_report, utc_now_iso
except ImportError:
    from schemas import (
        ExportBenchmarkRow,
        ExportReportRequest,
        ExportReportResponse,
        ExportSheetTable,
        HaruplateRdReport,
    )
    from services.analysis import build_haruplate_rd_report, utc_now_iso


def strip_math_delimiters(raw: str | int | float | None) -> str:
    """Convert raw LaTeX/math delimiters into clean plain text for reports and spreadsheets."""
    if raw is None:
        return ""
    text = str(raw)
    text = re.sub(r"\$\$([\s\S]*?)\$\$", r"\1", text)
    text = re.sub(r"\$([^$\n]+?)\$", r"\1", text)
    text = re.sub(r"\\\(([\s\S]*?)\\\)", r"\1", text)
    text = re.sub(r"\\\[([\s\S]*?)\\\]", r"\1", text)
    text = re.sub(r"\\[dt]?frac\{([^{}]+)\}\{([^{}]+)\}", r"\1/\2", text)
    text = re.sub(r"\s*\\cdot\b\s*", " · ", text)
    text = re.sub(r"\s*\\times\b\s*", " x ", text)
    text = re.sub(r"\s*\\pm\b\s*", " +/- ", text)
    text = re.sub(r"\\(?:ge|geq)\b", ">=", text)
    text = re.sub(r"\\(?:le|leq)\b", "<=", text)
    text = re.sub(r"\s*(?:\\rightarrow|\\to)\b\s*", " -> ", text)
    text = text.replace(r"\%", "%").replace(r"\&", "&")
    text = re.sub(r"\\(?:text|textbf|mathrm)\{([^}]*)\}", r"\1", text)
    text = re.sub(r"\bObject\s*\(0\)", "Object (O)", text)
    text = re.sub(r"\[0\]\s*(O\.\s*Object)", r"[O] \1", text)
    text = text.replace("—", "-").replace("–", "-")
    return re.sub(r"[ \t]{2,}", " ", text).strip()


def sanitize_nested(value: Any) -> Any:
    if isinstance(value, str):
        return strip_math_delimiters(value)
    if isinstance(value, list):
        return [sanitize_nested(item) for item in value]
    if isinstance(value, dict):
        return {k: sanitize_nested(v) for k, v in value.items()}
    return value


def _build_benchmark_summary(report: HaruplateRdReport) -> list[ExportBenchmarkRow]:
    return [
        ExportBenchmarkRow(
            formulaId=fa.formulaId,
            formulaName=strip_math_delimiters(fa.formulaName),
            formulaCode=strip_math_delimiters(fa.formulaCode),
            isActive=fa.isActive,
            scoredCount=fa.scoredCount,
            nullCount=fa.nullCount,
            avgScore=fa.avgScore,
            dominantTier=strip_math_delimiters(fa.dominantTier),
        )
        for fa in report.allFormulaAnalyses
    ]


def _build_xlsx_sheets(report: HaruplateRdReport) -> list[ExportSheetTable]:
    sheets: list[ExportSheetTable] = []

    # Sheet 1: 6-Section Executive R&D Brief
    brief_rows: list[list[str | int | float | None]] = [
        ["Study Summary", "Verified Interviews", report.studySummary.verifiedInterviews, ""],
        ["Study Summary", "Verified Statements (Accepted + Manual)", report.studySummary.totalVerifiedStatements, ""],
        ["Study Summary", "Active Formula", f"{report.studySummary.activeFormulaName} ({report.studySummary.activeFormulaCode})", ""],
        [
            "Study Summary",
            "Overall Polarity",
            f"Positive {report.studySummary.overallPolarity.positivePct}% | Neutral {report.studySummary.overallPolarity.neutralPct}% | Negative {report.studySummary.overallPolarity.negativePct}%",
            f"Net {report.studySummary.overallPolarity.netScore}",
        ],
    ]
    for item in report.parentPainPoints.items:
        brief_rows.append(
            [
                "1. Parent Pain Points",
                item.painTheme,
                f"{item.frequency} mentions ({item.interviewReach} interviews)",
                ", ".join(item.participantRoles),
            ]
        )
    for mh in report.ingredientGuardrails.mustHave:
        brief_rows.append(["2. Guardrails (Must-Have)", mh.constraint, mh.category, f"{mh.mentions} mentions"])
    for ma in report.ingredientGuardrails.mustAvoid:
        brief_rows.append(["2. Guardrails (Must-Avoid)", ma.constraint, ma.category, f"{ma.mentions} mentions"])
    for r in report.sensoryAndFlavourCues.radarDimensions:
        brief_rows.append(
            [
                "3. Sensory Radar",
                r.dimension,
                r.netPreference,
                f"+{r.likedCount} / {r.neutralCount} / -{r.dislikedCount}",
            ]
        )
    for fmt in report.formatAndOccasionSignals.recommendedFormats:
        brief_rows.append(["4. Format Signals", fmt.format, fmt.fitScore, fmt.rationale])
    brief_rows.append(
        [
            "5. Storage & Shelf-Life",
            report.storageAndShelfLifeContext.dominantChannelMode,
            f"{report.storageAndShelfLifeContext.recommendedShelfLifeMonths or 'N/A'} months",
            report.storageAndShelfLifeContext.recommendedFillingMethod,
        ]
    )
    brief_rows.append(
        [
            "6. Target Price Tier",
            report.targetPriceTier.recommendedTargetTier,
            f"Avg Spending Power: {report.targetPriceTier.spendingPowerAvgScore or 'N/A'}",
            report.targetPriceTier.cogsGuidance,
        ]
    )
    sheets.append(
        ExportSheetTable(
            sheetName="R&D Product Brief",
            headers=["Section", "Finding / Metric", "Value / Fit", "Context / Notes"],
            rows=brief_rows,
        )
    )

    # Sheet 2: Formula Comparison Matrix (all formulas side-by-side per verified interview)
    formula_headers: list[str] = ["Respondent", "Participant Role", "Household Context", "Retail Venue [IL]"]
    for fa in report.allFormulaAnalyses:
        formula_headers.append(f"{fa.formulaName} Score")
        formula_headers.append(f"{fa.formulaName} Tier")

    score_lookup: dict[tuple[str, str], tuple[int | None, str]] = {}
    base_rows = report.allFormulaAnalyses[0].interviewScores if report.allFormulaAnalyses else []
    for fa in report.allFormulaAnalyses:
        for row in fa.interviewScores:
            score_lookup[(fa.formulaId, row.recordId)] = (row.score, row.tier or "Null")

    matrix_rows: list[list[str | int | float | None]] = []
    for base in base_rows:
        line: list[str | int | float | None] = [
            base.respondentId,
            base.participantRoleLabel,
            base.householdContext or "-",
            base.venue or "-",
        ]
        for fa in report.allFormulaAnalyses:
            sc, tr = score_lookup.get((fa.formulaId, base.recordId), (None, "Null"))
            line.append(sc if sc is not None else "Null")
            line.append(tr)
        matrix_rows.append(line)

    sheets.append(
        ExportSheetTable(
            sheetName="Formula Comparison Matrix",
            headers=formula_headers,
            rows=matrix_rows,
        )
    )

    # Sheet 3: Complete Polarity Breakdowns
    pol = report.step4Breakdowns.sentimentAndPolarity
    pol_rows: list[list[str | int | float | None]] = []
    for group_name, slices in (
        ("By Participant Role", pol.byParticipantRole),
        ("By Household Context", pol.byHouseholdContext),
        ("By ADKOTM Category", pol.byAdkotmCategory),
        ("By Sub-Code", pol.bySubCode),
        ("By Retail Venue [IL]", pol.byVenue),
        ("By Product / Brand Tag", pol.byProductBrand),
    ):
        for sl in slices:
            pol_rows.append(
                [
                    group_name,
                    sl.label,
                    sl.statements,
                    f"{sl.interviewCount}/{sl.totalInterviews}",
                    f"{sl.positivePct}%",
                    f"{sl.neutralPct}%",
                    f"{sl.negativePct}%",
                    sl.netScore,
                ]
            )
    sheets.append(
        ExportSheetTable(
            sheetName="Polarity Breakdowns",
            headers=["Breakdown", "Segment", "Statements", "Interviews", "Positive %", "Neutral %", "Negative %", "Net"],
            rows=pol_rows,
        )
    )

    # Sheet 4: Traceable Verified Statements
    stmt_rows: list[list[str | int | float | None]] = [
        [
            st.respondentId,
            st.participantRole,
            st.householdContext or "-",
            st.adkotmCode,
            st.subCode,
            st.polarity,
            st.quote,
        ]
        for st in report.traceableStatements
    ]
    sheets.append(
        ExportSheetTable(
            sheetName="Verified Statements",
            headers=["Respondent", "Participant Role", "Household Context", "ADKOTM", "Sub-Code", "Polarity", "Verbatim Quote"],
            rows=stmt_rows,
        )
    )
    return sheets


def _render_xlsx_binary_base64(sheets: list[ExportSheetTable]) -> str | None:
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
    except ImportError:
        return None

    wb = Workbook()
    header_fill = PatternFill(start_color="EAF1FA", end_color="EAF1FA", fill_type="solid")
    header_font = Font(bold=True, color="0F172A")

    for idx, sheet in enumerate(sheets):
        ws = wb.active if idx == 0 else wb.create_sheet()
        ws.title = sheet.sheetName[:31]
        ws.append(sheet.headers)
        for col_idx in range(1, len(sheet.headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(wrap_text=True, vertical="center")
        ws.freeze_panes = "A2"

        for row in sheet.rows:
            ws.append(row)
            current_row = ws.max_row
            max_lines = 1
            for col_idx, val in enumerate(row, start=1):
                cell = ws.cell(row=current_row, column=col_idx)
                cell.alignment = Alignment(wrap_text=True, vertical="top")
                text_val = str(val or "")
                estimated_lines = max(text_val.count("\n") + 1, (len(text_val) // 46) + 1)
                max_lines = max(max_lines, estimated_lines)
            ws.row_dimensions[current_row].height = min(220, max(20, max_lines * 15 + 6))

        for col_idx, header in enumerate(sheet.headers, start=1):
            col_letter = ws.cell(row=1, column=col_idx).column_letter
            width = max(14, min(48, len(header) + 8))
            if "quote" in header.lower() or "context" in header.lower() or "notes" in header.lower():
                width = 48
            ws.column_dimensions[col_letter].width = width

    buf = io.BytesIO()
    wb.save(buf)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _build_document_sections(
    report: HaruplateRdReport,
    benchmarks: list[ExportBenchmarkRow],
) -> list[dict[str, Any]]:
    """Active formula deep-dive + benchmark summary + 6-section R&D brief for DOCX/PDF reports."""
    active = report.step4Breakdowns.crossAnalysisAndMatrix.activeFormula
    return [
        {
            "section": "Executive Study Overview",
            "organization": report.organization,
            "tagline": report.tagline,
            "verifiedInterviews": report.studySummary.verifiedInterviews,
            "totalVerifiedStatements": report.studySummary.totalVerifiedStatements,
            "activeFormula": {
                "id": report.activeFormulaId,
                "name": report.studySummary.activeFormulaName,
                "code": report.studySummary.activeFormulaCode,
                "avgScore": active.avgScore if active else None,
                "dominantTier": active.dominantTier if active else "Null",
                "tierDistribution": [t.model_dump() for t in active.tierDistribution] if active else [],
                "topLiftDrivers": [d.model_dump() for d in active.topLiftDrivers] if active else [],
            },
            "allFormulaBenchmarkSummary": [b.model_dump() for b in benchmarks],
        },
        {"section": report.parentPainPoints.title, "data": report.parentPainPoints.model_dump()},
        {"section": report.ingredientGuardrails.title, "data": report.ingredientGuardrails.model_dump()},
        {"section": report.sensoryAndFlavourCues.title, "data": report.sensoryAndFlavourCues.model_dump()},
        {"section": report.formatAndOccasionSignals.title, "data": report.formatAndOccasionSignals.model_dump()},
        {"section": report.storageAndShelfLifeContext.title, "data": report.storageAndShelfLifeContext.model_dump()},
        {"section": report.targetPriceTier.title, "data": report.targetPriceTier.model_dump()},
        {
            "section": "Step 4 Complete Breakdowns (Sentiment & Empathy Map)",
            "sentimentAndPolarity": report.step4Breakdowns.sentimentAndPolarity.model_dump(),
            "empathyMapAndAwareness": report.step4Breakdowns.empathyMapAndAwareness.model_dump(),
        },
    ]


def build_export_payload(request: ExportReportRequest) -> ExportReportResponse:
    raw_report, _ = build_haruplate_rd_report(
        records=request.records,
        formulas=request.formulas,
        active_formula_id=request.activeFormulaId,
        polarity_map=request.polarityMap,
        active_slicers=request.activeSlicers,
    )
    sanitized_dict = sanitize_nested(raw_report.model_dump())
    clean_report = HaruplateRdReport.model_validate(sanitized_dict)
    benchmarks = _build_benchmark_summary(clean_report)
    date_stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    if request.format == "json":
        return ExportReportResponse(
            format="json",
            filename=f"haruplate-rd-study-{date_stamp}.json",
            mimeType="application/json",
            generatedAt=utc_now_iso(),
            sanitizedPlainText=True,
            activeFormulaId=clean_report.activeFormulaId,
            formulaBenchmarkSummary=benchmarks,
            report=clean_report,
        )

    if request.format == "xlsx":
        sheets = _build_xlsx_sheets(clean_report)
        binary_b64 = _render_xlsx_binary_base64(sheets) if request.includeBinary else None
        return ExportReportResponse(
            format="xlsx",
            filename=f"HaruPlate-RD-Product-Brief-{date_stamp}.xlsx",
            mimeType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            generatedAt=utc_now_iso(),
            sanitizedPlainText=True,
            activeFormulaId=clean_report.activeFormulaId,
            formulaBenchmarkSummary=benchmarks,
            report=clean_report,
            sheets=sheets,
            binaryBase64=binary_b64,
        )

    # docx / pdf / report: active formula deep-dive + benchmark summary + 6-section R&D brief
    doc_sections = _build_document_sections(clean_report, benchmarks)
    ext = "docx" if request.format == "docx" else ("pdf" if request.format == "pdf" else "json")
    mime_map = {
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pdf": "application/pdf",
        "report": "application/json",
    }
    return ExportReportResponse(
        format=request.format,
        filename=f"HaruPlate-RD-Product-Brief-{date_stamp}.{ext}",
        mimeType=mime_map[request.format],
        generatedAt=utc_now_iso(),
        sanitizedPlainText=True,
        activeFormulaId=clean_report.activeFormulaId,
        formulaBenchmarkSummary=benchmarks,
        documentSections=doc_sections,
    )
