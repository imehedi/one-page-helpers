#!/usr/bin/env python3
"""Generates the two Excel workbooks shipped with the Error-Budget Workbench.

  assets/sla-tiers-template.xlsx  blank template users fill in and upload
  assets/sla-tiers-sample.xlsx    prefilled reference (also the parser test fixture)

Both use the Ubuntu font family and the mehedi.me blue palette. No formulas,
so no recalculation step is required.
"""

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

NAVY = "1E3A6E"
PALE = "EDF2FA"
BORDER_BLUE = "C4D0E8"
INK = "0D1F3C"
BODY = "4A5A74"

FONT = "Ubuntu"

HEADERS = [
    ("Name", 24),
    ("Metal", 12),
    ("Summary", 44),
    ("Service window (h/week)", 22),
    ("Availability %", 14),
    ("RTO", 12),
    ("RPO", 12),
    ("DR test", 16),
    ("Replication", 15),
    ("Standby", 11),
    ("Ticket", 9),
]

SAMPLE_ROWS = [
    ["Deferrable", "Bronze", "Internal tooling and batch reporting; disruption is absorbable.",
     40, 97.5, "5d", "Last backup", "Every 3 years", "None", "None", "P4"],
    ["Core operations", "Silver", "Supports day-to-day delivery of a core business process.",
     60, 99, "48h", "24h", "Every 2 years", "Async", "Cold", "P3"],
    ["Business critical", "Gold", "Direct revenue or customer impact within the hour.",
     "24x365", 99.5, "8h", "15m", "Annual", "Async", "Warm", "P2"],
    ["Operationally critical", "Platinum", "Real-time operations; an outage halts the business.",
     "24x365", 99.9, "1h", "Zero", "Twice a year", "Sync", "Hot", "P1"],
    ["National infrastructure", "Platinum", "Safety of supply; regulator-visible obligations.",
     "24x365", 99.95, "Zero", "Zero", "Quarterly", "Sync + mirror", "Hot", "P1"],
]

EXAMPLE_ROW = SAMPLE_ROWS[2]  # one realistic row for the template's Example sheet

NOTES = [
    ("How to use this workbook", ""),
    ("", ""),
    ("1.", "Fill one row per SLA tier on the 'Tiers' sheet, starting at row 2. Keep the header row exactly as it is."),
    ("2.", "In the Error-Budget Workbench, choose 'Upload Excel / JSON' (or the Import button) and select this file."),
    ("3.", "Data lives in your browser session only; upload again in a new session."),
    ("", ""),
    ("Accepted values", ""),
    ("Service window", "Hours per week 1-168, or a keyword: 24x365 (168), extended (60), business (40)."),
    ("Availability %", "A number above 0 and below 100, e.g. 99.9"),
    ("RTO", "Duration like 30m, 8h, 5d, or a bare number of minutes. 'Zero' = instant failover. 'None' = no commitment."),
    ("RPO", "Same duration formats. 'Zero' = no data loss. 'Last backup' = restore from last backup."),
    ("Metal", "Bronze, Silver, Gold, or Platinum (dropdown)."),
    ("Replication", "None, Async, Sync, or Sync + mirror (dropdown)."),
    ("Standby", "None, Cold, Warm, or Hot (dropdown)."),
    ("Ticket", "Highest incident priority the tier can raise: P1-P4 (dropdown)."),
    ("DR test", "Free text cadence, e.g. Annual, Quarterly, Every 2 years."),
]

thin = Side(style="thin", color=BORDER_BLUE)


def style_header(ws):
    for col, (title, width) in enumerate(HEADERS, start=1):
        cell = ws.cell(row=1, column=col, value=title)
        cell.font = Font(name=FONT, bold=True, color="FFFFFF", size=10)
        cell.fill = PatternFill("solid", fgColor=NAVY)
        cell.alignment = Alignment(vertical="center", wrap_text=True)
        cell.border = Border(bottom=thin)
        ws.column_dimensions[get_column_letter(col)].width = width
    ws.row_dimensions[1].height = 28
    ws.freeze_panes = "A2"


def add_validations(ws, last_row=200):
    def dv(options, cols):
        v = DataValidation(
            type="list",
            formula1='"' + ",".join(options) + '"',
            allow_blank=True,
            showErrorMessage=True,
        )
        ws.add_data_validation(v)
        for col in cols:
            v.add(f"{col}2:{col}{last_row}")

    dv(["Bronze", "Silver", "Gold", "Platinum"], ["B"])
    dv(["None", "Async", "Sync", "Sync + mirror"], ["I"])
    dv(["None", "Cold", "Warm", "Hot"], ["J"])
    dv(["P1", "P2", "P3", "P4"], ["K"])


def write_rows(ws, rows, start=2):
    for r, row in enumerate(rows, start=start):
        for c, value in enumerate(row, start=1):
            cell = ws.cell(row=r, column=c, value=value)
            cell.font = Font(name=FONT, size=10, color=INK)
            cell.alignment = Alignment(vertical="top", wrap_text=(c == 3))
            cell.border = Border(bottom=thin)
            if c == 5:
                cell.number_format = "0.00"


def notes_sheet(wb):
    ws = wb.create_sheet("Notes")
    ws.column_dimensions["A"].width = 18
    ws.column_dimensions["B"].width = 100
    for r, (a, b) in enumerate(NOTES, start=1):
        ca = ws.cell(row=r, column=1, value=a)
        cb = ws.cell(row=r, column=2, value=b)
        heading = b == "" and a != "" and not a.endswith(".")
        ca.font = Font(name=FONT, size=12 if r == 1 else 10, bold=heading, color=INK)
        cb.font = Font(name=FONT, size=10, color=BODY)
        cb.alignment = Alignment(wrap_text=True, vertical="top")
    ws.sheet_view.showGridLines = False


def legend(ws, row, text):
    cell = ws.cell(row=row, column=1, value=text)
    cell.font = Font(name=FONT, size=9, italic=True, color=BODY)
    cell.fill = PatternFill("solid", fgColor=PALE)
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=len(HEADERS))


def build_template(path):
    wb = Workbook()
    ws = wb.active
    ws.title = "Tiers"
    style_header(ws)
    add_validations(ws)
    notes_sheet(wb)
    ex = wb.create_sheet("Example")
    style_header(ex)
    write_rows(ex, [EXAMPLE_ROW])
    legend(ex, 3, "Example only: the app imports the 'Tiers' sheet. Copy this format, do not fill this sheet in.")
    ws.sheet_view.tabSelected = True
    wb.save(path)


def build_sample(path):
    wb = Workbook()
    ws = wb.active
    ws.title = "Tiers"
    style_header(ws)
    write_rows(ws, SAMPLE_ROWS)
    add_validations(ws)
    legend(ws, len(SAMPLE_ROWS) + 3,
           "Reference data: five illustrative tiers. Edit or replace, then upload to the Error-Budget Workbench.")
    notes_sheet(wb)
    wb.save(path)


if __name__ == "__main__":
    build_template("assets/sla-tiers-template.xlsx")
    build_sample("assets/sla-tiers-sample.xlsx")
    print("workbooks written")
