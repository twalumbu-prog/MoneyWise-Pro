"""Helpers for the Smart Import test library: write files the way real businesses do, and record what must come out."""
import json, os, random
from datetime import date, datetime, timedelta
from openpyxl import Workbook
from openpyxl.styles import Font
from docx import Document
from reportlab.lib.pagesizes import A4, landscape
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer, PageBreak
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib import colors
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import xlwt

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'files')
os.makedirs(OUT, exist_ok=True)
CASES = []
S = getSampleStyleSheet()
random.seed(260)
D = lambda y, m, d: date(y, m, d)
iso = lambda d: d.isoformat() if isinstance(d, (date, datetime)) else d
path = lambda f: os.path.join(OUT, f)

def case(id, who, file, why, expect, group, answers=None, needs_ai=False, hint=None):
    """expect keys: moves[[date,amount,in|out]], opening[[date,amount]], balances[[account,date,amount,type]],
    periods[[account,end,amount,type]], journals[[date,lines,debit]], parties[[name,phone]], products[[name,price]],
    kind, asks[issue id prefixes], alarms(False = no failed check may show), refuse(True = must say it can't / nothing to import)."""
    e = json.loads(json.dumps(expect, default=iso))
    CASES.append(dict(id=id, group=group, who=who, file=file, why=why, expect=e, answers=answers or [], needsAi=needs_ai, hint=hint))

def xlsx(file, sheets, widths=None, merges=None, hidden=None, formats=None):
    wb = Workbook(); wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for r, row in enumerate(rows, 1):
            for c, v in enumerate(row, 1):
                if v is None or v == '': continue
                fmt = None
                if isinstance(v, tuple): v, fmt = v
                cell = ws.cell(r, c, v)
                if fmt: cell.number_format = fmt
                elif isinstance(v, (date, datetime)): cell.number_format = 'DD/MM/YYYY'
        for m in (merges or {}).get(name, []): ws.merge_cells(m)
        if hidden and name in hidden: ws.sheet_state = 'hidden'
    wb.save(path(file))

def xls(file, sheets):
    wb = xlwt.Workbook()
    ds = xlwt.easyxf(num_format_str='DD/MM/YYYY')
    for name, rows in sheets.items():
        ws = wb.add_sheet(name)
        for r, row in enumerate(rows):
            for c, v in enumerate(row):
                if v is None or v == '': continue
                if isinstance(v, date): ws.write(r, c, v, ds)
                else: ws.write(r, c, v)
    wb.save(path(file))

def text(file, content, enc='utf-8'):
    with open(path(file), 'wb') as f: f.write(content.encode(enc))

def csv(file, rows, sep=',', enc='utf-8', bom=False):
    def q(v):
        v = '' if v is None else str(v)
        return '"' + v.replace('"', '""') + '"' if (sep in v or '"' in v or '\n' in v) else v
    text(file, ('\ufeff' if bom else '') + '\r\n'.join(sep.join(q(v) for v in r) for r in rows) + '\r\n', enc)

def pdf(file, blocks, wide=False, grid=True, footer=None, font=8):
    """blocks: str = paragraph, list = table, None = page break. right-aligns nothing on purpose: many exports don't."""
    doc = SimpleDocTemplate(path(file), pagesize=landscape(A4) if wide else A4, leftMargin=28, rightMargin=28, topMargin=30, bottomMargin=34)
    fl = []
    cell = S['BodyText'].clone('c'); cell.fontSize = font; cell.leading = font + 2
    for b in blocks:
        if b is None: fl.append(PageBreak())
        elif isinstance(b, str): fl += [Paragraph(b, S['BodyText']), Spacer(1, 4)]
        else:
            opts = {}
            if isinstance(b, dict): opts, b = b, b['rows']
            st = [('FONTSIZE', (0, 0), (-1, -1), font), ('VALIGN', (0, 0), (-1, -1), 'TOP')]
            if grid: st.append(('GRID', (0, 0), (-1, -1), 0.3, colors.grey))
            for c in opts.get('right', []): st.append(('ALIGN', (c, 0), (c, -1), 'RIGHT'))
            rows = [[Paragraph(str(v), cell) if c in opts.get('wrap', []) else ('' if v is None else str(v)) for c, v in enumerate(r)] for r in b]
            fl += [Table(rows, colWidths=opts.get('widths'), repeatRows=opts.get('repeat', 1), style=TableStyle(st)), Spacer(1, 8)]
    def foot(c, d):
        if footer: c.setFont('Helvetica', 7); c.drawString(28, 18, footer.replace('{p}', str(d.page)))
    doc.build(fl, onFirstPage=foot, onLaterPages=foot)

def docx(file, blocks):
    d = Document()
    for b in blocks:
        if isinstance(b, str): d.add_paragraph(b)
        elif isinstance(b, tuple): d.add_heading(b[0], 1)
        else:
            t = d.add_table(rows=0, cols=max(len(r) for r in b)); t.style = 'Table Grid'
            for r in b:
                cells = t.add_row().cells
                for i, v in enumerate(r): cells[i].text = '' if v is None else str(v)
    d.save(path(file))

FONTS = {'hand': '/System/Library/Fonts/Supplemental/Bradley Hand Bold.ttf', 'note': '/System/Library/Fonts/Noteworthy.ttc', 'type': '/System/Library/Fonts/Supplemental/Courier New.ttf'}
def photo(file, rows, widths, font='hand', size=30, tilt=0.0, blur=0.0, paper=(250, 246, 232), lines=True, pdf_out=None, quality=80):
    f = ImageFont.truetype(FONTS[font], size)
    W, H = sum(widths) + 100, 90 + len(rows) * (size + 22) + 60
    im = Image.new('RGB', (W, H), paper); dr = ImageDraw.Draw(im)
    for i, r in enumerate(rows):
        y = 60 + i * (size + 22)
        if lines: dr.line((30, y + size + 12, W - 30, y + size + 12), fill=(170, 190, 220), width=2)
        x = 50
        for v, w in zip(r, widths):
            dr.text((x + random.randint(-3, 3), y + random.randint(-3, 3)), '' if v is None else str(v), font=f, fill=(25, 35, 110) if font != 'type' else (30, 30, 30)); x += w
    if tilt: im = im.rotate(tilt, expand=True, fillcolor=(120, 100, 80), resample=Image.BICUBIC)
    if blur: im = im.filter(ImageFilter.GaussianBlur(blur))
    im.save(path(file), quality=quality) if file.endswith('.jpg') else im.save(path(file), 'PDF')

def save():
    json.dump({'cases': CASES}, open(os.path.join(HERE, 'catalogue.json'), 'w'), indent=1, ensure_ascii=False)
    print(len(CASES), 'cases,', len(os.listdir(OUT)), 'files')
