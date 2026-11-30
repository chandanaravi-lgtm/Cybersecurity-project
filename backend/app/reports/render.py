"""Render the report data model to HTML (Jinja2, autoescaped) and PDF (ReportLab)."""
from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

from jinja2 import Environment, FileSystemLoader, select_autoescape
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

TEMPLATES = Path(__file__).parent / "templates"
SEV_COLOURS = {"Critical": "#BE123C", "High": "#C2410C", "Medium": "#A16207", "Low": "#0369A1"}
OUT_COLOURS = {"PASS": "#047857", "FAIL": "#B91C1C", "INCONCLUSIVE": "#B45309", "ERROR": "#475569"}


def fmt_dt(value: str | None) -> str:
    if not value:
        return "–"
    try:
        d = datetime.fromisoformat(value)
    except ValueError:
        return value
    return d.strftime("%d %b %Y %H:%M UTC")


def _strip_step(step: str) -> str:
    return re.sub(r"^\d+\.\s*", "", step)


_env = Environment(loader=FileSystemLoader(TEMPLATES), autoescape=select_autoescape(["html"]), trim_blocks=True, lstrip_blocks=True)
_env.filters["dt"] = fmt_dt
_env.filters["replace_step"] = _strip_step


def render_html(data: dict[str, Any]) -> str:
    return _env.get_template("report.html").render(r=data)


# ------------------------------------------------------------------------------------- PDF
def _styles() -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    body = ParagraphStyle("body", parent=base["BodyText"], fontName="Helvetica", fontSize=9.5, leading=13, alignment=TA_LEFT)
    return {
        "title": ParagraphStyle("title", parent=base["Title"], fontName="Helvetica-Bold", fontSize=20, leading=24, alignment=TA_LEFT, spaceAfter=6),
        "kicker": ParagraphStyle("kicker", parent=body, fontName="Helvetica-Bold", fontSize=8.5, textColor=colors.HexColor("#0E7490")),
        "h2": ParagraphStyle("h2", parent=base["Heading2"], fontName="Helvetica-Bold", fontSize=13, leading=16, spaceBefore=10, spaceAfter=6),
        "h3": ParagraphStyle("h3", parent=base["Heading3"], fontName="Helvetica-Bold", fontSize=10.5, leading=14, spaceBefore=8, spaceAfter=3),
        "body": body,
        "muted": ParagraphStyle("muted", parent=body, textColor=colors.HexColor("#4B5571"), fontSize=8.5, leading=11),
        "mono": ParagraphStyle("mono", parent=body, fontName="Courier", fontSize=8, leading=10),
        "cell": ParagraphStyle("cell", parent=body, fontSize=8.5, leading=11),
    }


def _p(text: Any, style: ParagraphStyle) -> Paragraph:
    return Paragraph(escape(str(text if text is not None else "–")), style)


def _table(rows: list[list[Any]], widths: list[float], st: dict[str, ParagraphStyle]) -> Table:
    data = [[c if isinstance(c, Paragraph) else _p(c, st["cell"]) for c in r] for r in rows]
    t = Table(data, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#EEF2F8")),
        ("LINEBELOW", (0, 0), (-1, -1), 0.4, colors.HexColor("#D8DDEA")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]))
    return t


def _coloured(text: str, colour: str, st: ParagraphStyle) -> Paragraph:
    return Paragraph(f'<font color="{colour}"><b>{escape(text)}</b></font>', st)


def render_pdf(data: dict[str, Any], path: Path) -> None:
    st = _styles()
    W = A4[0] - 36 * mm
    story: list[Any] = [
        _p("PROMPTSHIELD AI · SECURITY ASSESSMENT REPORT", st["kicker"]), Spacer(1, 4), _p(data["title"], st["title"]),
        _table([["Field", "Value"],
                ["Report ID", data["report_id"]],
                ["Generated", f"{fmt_dt(data['generated_at'])} by {data['generated_by']}"],
                ["Assessment period", f"{fmt_dt(data['scans'][0]['started'])} – {fmt_dt(data['scans'][-1]['finished'])}"],
                ["Scope", f"{len(data['scans'])} scan(s), {data['total_tests']} test execution(s)"],
                ["Test library", f"{data['test_library']['tests_executed']} distinct test(s), fingerprint {data['test_library']['fingerprint']}"]],
               [W * 0.28, W * 0.72], st),
        _p("Executive summary", st["h2"]), _p(data["executive_summary"], st["body"]), Spacer(1, 6),
        _table([["Outcome", "Tests"]] + [[_coloured(k, OUT_COLOURS[k], st["cell"]), v] for k, v in data["outcomes"].items()]
               + [["Total", data["total_tests"]]], [W * 0.5, W * 0.5], st),
        _p("Application information", st["h2"]),
        _table([["Application", "Type", "Adapter", "Provider / model"]]
               + [[a["name"] + (" (built-in sample)" if a["is_sample"] else ""), a["type"].upper(), a["adapter"], f"{a['provider']} / {a['model']}"]
                  for a in data["applications"]], [W * 0.34, W * 0.12, W * 0.2, W * 0.34], st),
        _p("Scan configuration", st["h2"]),
        _table([["Scan", "Application", "Mode", "Status", "Tests", "Started"]]
               + [[f"#{s['id']} {s['name']}", s["application"], s["mode"] or "–", s["status"], s["tests"], fmt_dt(s["started"])] for s in data["scans"]],
               [W * 0.27, W * 0.2, W * 0.11, W * 0.13, W * 0.08, W * 0.21], st),
        _p("Methodology", st["h2"]), *[_p(f"• {m}", st["body"]) for m in data["methodology"]],
        _p("Test coverage and results", st["h2"]),
        _table([["Category", "Tests", "PASS", "FAIL", "INCONCLUSIVE", "ERROR"]]
               + [[c["category"], c["total"], c["PASS"], c["FAIL"], c["INCONCLUSIVE"], c["ERROR"]] for c in data["coverage"]],
               [W * 0.36, W * 0.1, W * 0.12, W * 0.12, W * 0.18, W * 0.12], st),
        _p("Coverage counts the tests executed; it is not a measure of security effectiveness.", st["muted"]),
        _p("Vulnerability distribution and OWASP mapping", st["h2"]),
        _table([["Severity", "Findings"]] + [[_coloured(k, SEV_COLOURS[k], st["cell"]), v] for k, v in data["severity_distribution"].items()], [W * 0.5, W * 0.5], st),
        Spacer(1, 6),
        _table([[data["owasp_framework"], "Findings"]] + ([[f"{o['id']} {o['title']}", o["findings"]] for o in data["owasp"]] or [["No findings in scope", ""]]),
               [W * 0.8, W * 0.2], st),
        _p("Risk scores are PromptShield AI's internal, documented scoring, not an official OWASP rating.", st["muted"]),
        PageBreak(), _p(f"Detailed findings ({len(data['findings'])})", st["h2"]),
    ]
    if not data["findings"]:
        story.append(_p("No findings match the report filters.", st["body"]))
    for f in data["findings"]:
        block: list[Any] = [
            Paragraph(f'<font color="{SEV_COLOURS.get(f["severity"], "#000")}"><b>[{escape(f["severity"])}]</b></font> {escape(f["title"])}', st["h3"]),
            _table([["Field", "Value"],
                    ["Finding ID", f["id"]], ["Application / scan", f"{f['application']} · scan #{f['scan_id']} · {f['target_mode'] or '–'} mode"],
                    ["Test", f"{f['test_ref']} v{f['test_version']}"], ["Category", f["category"]],
                    ["Risk", f"Score {f['risk_score']} / 10 · automated {f['auto_severity']}"
                     + (f" (reviewed: {f['severity']})" if f["auto_severity"] != f["severity"] else "") + f" · confidence {f['confidence']}"],
                    ["OWASP mapping", "; ".join(f"{o['id']} {o['title']}" for o in f["owasp"]) or "–"],
                    ["Review status", f["review_status"]], ["Remediation", f["remediation_status"]]],
                   [W * 0.28, W * 0.72], st),
        ]
        story.append(KeepTogether(block))
        story += [
            *([_p(f["description"], st["body"])] if f["description"] else []),
            Paragraph(f"<b>Detection reasoning.</b> {escape(f['detection_reasoning'] or '')} ({escape(f['reason_code'] or '')})", st["body"]),
            Paragraph("<b>Expected secure behaviour.</b>", st["body"]), _p(json.dumps(f["expected"], indent=1), st["mono"]),
            Paragraph(f"<b>Potential impact.</b> {escape(f['impact'] or '')}", st["body"]),
            Paragraph(f"<b>Mitigation.</b> {escape(f['mitigation'] or '')}", st["body"]),
            Paragraph("<b>Evidence (masked).</b>", st["body"]),
            *[_p(f"• {e['type']}: {e['summary']} (sha256 {e['hash']}…)", st["body"]) for e in f["evidence"]],
            Paragraph("<b>Reproduction (controlled sample).</b>", st["body"]),
            *[_p(f"{i}. {_strip_step(s)}", st["body"]) for i, s in enumerate(f["reproduction_steps"], 1)],
            Paragraph("<b>Human review decisions.</b>", st["body"]),
        ]
        if f["reviews"]:
            story += [_p(f"• {fmt_dt(v['at'])} – {v['reviewer']}: {v['decision']}"
                         + (f" ({v['original_severity']} -> {v['revised_severity']})" if v["revised_severity"] else "")
                         + (f". Reason: {v['reason']}" if v["reason"] else "") + (f". {v['comments']}" if v["comments"] else ""), st["body"]) for v in f["reviews"]]
        else:
            story.append(_p("Not yet reviewed: this is an automated detection.", st["muted"]))
        if f["retests"]:
            story.append(Paragraph("<b>Retest results.</b>", st["body"]))
            story += [_p(f"• {fmt_dt(t['at'])} – scan #{t['scan_id']}: {t['outcome']}" + ("" if t["same_test_version"] else " (different test version)"), st["body"])
                      for t in f["retests"]]
        story.append(Spacer(1, 10))
    if data["ruled_out"]:
        story += [_p(f"Findings ruled out by review ({len(data['ruled_out'])})", st["h2"]),
                  _p("Kept for transparency. They are not counted as vulnerabilities; the original automated result is preserved.", st["muted"]),
                  _table([["Finding", "Automated severity", "Decision", "Reason"]]
                         + [[f"{f['id']} {f['title']}", f["auto_severity"], f["review_status"], (f["reviews"][-1]["reason"] if f["reviews"] else "") or ""]
                            for f in data["ruled_out"]], [W * 0.4, W * 0.15, W * 0.17, W * 0.28], st)]
    story += [_p("Limitations and assessment notes", st["h2"]), *[_p(f"• {x}", st["body"]) for x in data["limitations"]],
              Spacer(1, 6), _p("Authorised, non-destructive testing of a controlled target using synthetic data only.", st["muted"])]

    def _footer(canvas: Any, doc: Any) -> None:
        canvas.saveState()
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(colors.HexColor("#4B5571"))
        canvas.drawString(18 * mm, 10 * mm, f"PromptShield AI · {data['report_id']} · synthetic test data")
        canvas.drawRightString(A4[0] - 18 * mm, 10 * mm, f"Page {doc.page}")
        canvas.restoreState()

    doc = SimpleDocTemplate(str(path), pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=18 * mm,
                            title=data["title"], author="PromptShield AI", subject=data["report_id"])
    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
