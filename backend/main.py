"""FastAPI application entrypoint for HaruPlate Malaysia Empathy Study (Cloud Run port 8080)."""

from __future__ import annotations

import logging
import os
from typing import Any

from fastapi import APIRouter, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("haruplate.empathy_study")

try:
    from .schemas import (
        CopilotAssistRequest,
        CopilotAssistResponse,
        ExportReportRequest,
        ExportReportResponse,
        Step3AnalyzeRequest,
        Step3AnalyzeResponse,
        Step4AnalyzeRequest,
        Step4AnalyzeResponse,
    )
    from .services.analysis import analyze_step3_records, build_haruplate_rd_report, utc_now_iso
    from .services.copilot import run_copilot_assist
    from .services.exporters import build_export_payload
except ImportError:
    from schemas import (
        CopilotAssistRequest,
        CopilotAssistResponse,
        ExportReportRequest,
        ExportReportResponse,
        Step3AnalyzeRequest,
        Step3AnalyzeResponse,
        Step4AnalyzeRequest,
        Step4AnalyzeResponse,
    )
    from services.analysis import analyze_step3_records, build_haruplate_rd_report, utc_now_iso
    from services.copilot import run_copilot_assist
    from services.exporters import build_export_payload

logger = logging.getLogger("haruplate.empathy_study")


def _resolve_allowed_origins() -> list[str]:
    raw = os.getenv("CORS_ALLOWED_ORIGINS", "").strip()
    if raw:
        return [origin.strip() for origin in raw.split(",") if origin.strip()]
    return [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        "http://localhost:8080",
        "http://127.0.0.1:8080",
    ]


app = FastAPI(
    title="HaruPlate Empathy Study API",
    description=(
        "HaruPlate Malaysia (Pealet Sdn. Bhd.) ADKOTM analysis, step-aware AI Copilot, "
        "and R&D Product Brief export service."
    ),
    version="1.0.0",
)

allowed_origins = _resolve_allowed_origins()
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials="*" not in allowed_origins,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


def _error_response(
    status_code: int,
    code: str,
    message: str,
    details: Any = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "code": code,
            "message": message,
            "details": details,
        },
    )


@app.exception_handler(RequestValidationError)
async def handle_validation_error(
    _request: Request,
    exc: RequestValidationError,
) -> JSONResponse:
    sanitized_errors = [
        {
            "field": ".".join(str(part) for part in err.get("loc", [])),
            "reason": str(err.get("msg", "Invalid value")),
            "type": str(err.get("type", "validation_error")),
        }
        for err in exc.errors()
    ]
    return _error_response(
        status_code=422,
        code="VALIDATION_ERROR",
        message="Request payload failed schema validation.",
        details=sanitized_errors,
    )


@app.exception_handler(StarletteHTTPException)
async def handle_http_error(
    _request: Request,
    exc: StarletteHTTPException,
) -> JSONResponse:
    code_map = {
        400: "BAD_REQUEST",
        401: "UNAUTHORIZED",
        403: "FORBIDDEN",
        404: "NOT_FOUND",
        405: "METHOD_NOT_ALLOWED",
        429: "RATE_LIMITED",
    }
    status = int(exc.status_code)
    safe_msg = str(exc.detail) if status < 500 and exc.detail else "Server request could not be completed."
    return _error_response(
        status_code=status,
        code=code_map.get(status, f"HTTP_{status}"),
        message=safe_msg,
        details=None,
    )


@app.exception_handler(Exception)
async def handle_unexpected_error(
    request: Request,
    exc: Exception,
) -> JSONResponse:
    logger.exception("Unhandled exception on %s %s", request.method, request.url.path, exc_info=exc)
    return _error_response(
        status_code=500,
        code="INTERNAL_SERVER_ERROR",
        message="An unexpected internal error occurred. Please retry.",
        details=None,
    )


@app.get("/health", tags=["Health"])
def health_check() -> dict[str, Any]:
    """Readiness probe for Google Cloud Run; never exposes API secrets."""
    return {
        "status": "ok",
        "service": "haruplate-empathy-study-fastapi",
        "organization": "Pealet Sdn. Bhd. (HaruPlate Malaysia)",
        "tagline": "family habits, decoded into better food",
        "region": os.getenv("CLOUD_RUN_REGION", "asia-southeast1"),
        "port": int(os.getenv("PORT", "8080")),
        "geminiConfigured": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "timestamp": utc_now_iso(),
    }


v1_router = APIRouter(prefix="/api/v1", tags=["Empathy Study v1"])


@v1_router.post("/analyze/step3", response_model=Step3AnalyzeResponse)
def analyze_step3(payload: Step3AnalyzeRequest) -> Step3AnalyzeResponse:
    """Reconcile verified Step 3 ADKOTM counts and venues in FastAPI's threadpool."""
    return analyze_step3_records(payload.records)


@v1_router.post("/analyze/step4", response_model=Step4AnalyzeResponse)
def analyze_step4(payload: Step4AnalyzeRequest) -> Step4AnalyzeResponse:
    """Compute Step 4 polarity breakdowns, multi-formula scores, and 6-section R&D brief."""
    report, step3_summary = build_haruplate_rd_report(
        records=payload.records,
        formulas=payload.formulas,
        active_formula_id=payload.activeFormulaId,
        polarity_map=payload.polarityMap,
        active_slicers=payload.activeSlicers,
    )
    return Step4AnalyzeResponse(
        report=report,
        reconciledStep3Summary=step3_summary,
    )


@v1_router.post("/copilot/assist", response_model=CopilotAssistResponse)
async def copilot_assist(payload: CopilotAssistRequest) -> CopilotAssistResponse:
    """Step-aware AI Copilot endpoint using async HTTP I/O when calling Gemini."""
    return await run_copilot_assist(payload)


@v1_router.post("/export/report", response_model=ExportReportResponse)
def export_report(payload: ExportReportRequest) -> ExportReportResponse:
    """Generate plain-text-sanitized .json, .xlsx, or .docx/report payloads."""
    return build_export_payload(payload)


app.include_router(v1_router)
