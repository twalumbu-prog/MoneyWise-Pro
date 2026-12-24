"""Builds every test file and catalogue.json. All businesses, people and figures are invented. Run: python generate.py
Needs: openpyxl reportlab python-docx pillow xlwt"""
from lib import *

k = lambda n: f'{n:,.2f}'
def run_bal(start, moves):
    b, out = start, []
    for m in moves: b = round(b + (m[1] if m[2] == 'in' else -m[1]), 2); out.append(b)
    return out

# ═══ A. Cash books kept by hand ═══════════════════════════════════════════════════════════════════════════════════════
G = 'A. Cash books'
m = [[D(2025,1,3),850,'in'],[D(2025,1,3),420,'in'],[D(2025,1,4),2300,'out'],[D(2025,1,7),250,'out'],[D(2025,2,1),640,'in'],[D(2025,2,5),1800,'out']]
xlsx('A01_tuckshop_daily_book.xlsx', {'Daily book': [['MWILA STORES DAILY BOOK 2025'],[],['Date','Details','Cash in','Mobile in','Paid out'],['JANUARY'],['02/01','Balance b/f',1200],['03/01','Sales',850,420],['04/01','Mealie meal stock','','',2300],['07/01','ZESCO units','','',250],['','TOTAL JANUARY',850,420,2550],['FEBRUARY'],['01/02','Sales',640],['05/02','Shop rent','','',1800],['','TOTAL FEBRUARY',640,'',1800]]})
case('A01','Tuckshop owner','A01_tuckshop_daily_book.xlsx','Month headings, day/month with no year, two money-in columns',dict(kind='money_movements',moves=m,opening=[[D(2025,1,2),1200]],asks=['wallet:'],alarms=False),G)

sh, m, bal = {}, [], 500
for mo, name in ((1,'Jan 2025'),(2,'Feb 2025'),(3,'March 2025')):
    a = [[D(2025,mo,4),1000+mo*10,'in'],[D(2025,mo,11),300+mo,'out'],[D(2025,mo,20),450,'out']]
    b = run_bal(bal, a)
    sh[name] = [[f'LUSE SALON CASH BOOK {name.upper()}'],['Date','Particulars','Receipts','Payments','Balance'],[D(2025,mo,1),'Balance b/f','','',bal]] + [[x[0],['Hair services','Hair products','Rent part'][i],x[1] if x[2]=='in' else '',x[1] if x[2]=='out' else '',b[i]] for i,x in enumerate(a)] + [['','Balance c/f','','',b[-1]]]
    m += a; bal = b[-1]
xlsx('A02_salon_sheet_per_month.xlsx', sh)
case('A02','Salon','A02_salon_sheet_per_month.xlsx','One sheet per month; each month repeats the balance brought forward, which must only be counted once',dict(kind='money_movements',moves=m,opening=[[D(2025,1,1),500]],alarms=False),G)

m = [[D(2025,5,2),600,'in'],[D(2025,5,2),150,'out'],[D(2025,5,3),820,'in'],[D(2025,5,5),75,'out']]
xlsx('A03_nyanja_headings.xlsx', {'Sheet1': [['Buku la ndalama - May 2025'],['Tsiku','Zofotokoza','Ndalama zolowa','Ndalama zotuluka'],[D(2025,5,2),'Zogulitsa',600,''],[D(2025,5,2),'Transport','',150],[D(2025,5,3),'Zogulitsa',820,''],[D(2025,5,5),'Airtime','',75]]})
case('A03','Market trader writing in Nyanja','A03_nyanja_headings.xlsx','Column names in Nyanja (money in / money out)',dict(kind='money_movements',moves=m),G)

xlsx('A04_bemba_headings.xlsx', {'Sheet1': [['Ibuku lya ndalama 2025'],['Ubushiku','Ifyacitike','Indalama ishaingile','Indalama ishafumine'],[D(2025,5,2),'Ifyashitishiwe',600,''],[D(2025,5,2),'Transport','',150],[D(2025,5,3),'Ifyashitishiwe',820,''],[D(2025,5,5),'Airtime','',75]]})
case('A04','Market trader writing in Bemba','A04_bemba_headings.xlsx','Column names in Bemba',dict(kind='money_movements',moves=m),G)

m = [[D(2025,6,1),1500,'in'],[D(2025,6,2),400,'out'],[D(2025,6,3),220,'out'],[D(2025,6,4),980,'in']]
xlsx('A05_in_out_type_column.xlsx', {'Transactions': [['Date','Description','Type','Amount'],[m[0][0],'Sales','Income',1500],[m[1][0],'Fuel','Expense',400],[m[2][0],'Lunch for workers','Expense',220],[m[3][0],'Sales','Income',980]]})
case('A05','Freelance builder','A05_in_out_type_column.xlsx','One amount column; a Type column says income or expense',dict(kind='money_movements',moves=m),G)

xlsx('A06_in_out_words.xlsx', {'Book': [['Date','Item','In/Out','Amount (K)'],[m[0][0],'Sales','IN',1500],[m[1][0],'Fuel','OUT',400],[m[2][0],'Lunch','OUT',220],[m[3][0],'Sales','IN',980]]})
case('A06','Barber shop','A06_in_out_words.xlsx','An In/Out column decides the direction',dict(kind='money_movements',moves=m),G)

L = [[D(2025,3,2),'Offertory',1250],[D(2025,3,9),'Tithes',3400],[D(2025,3,16),'Building fund',800],[D(2025,3,23),'Offertory',1100]]
R = [[D(2025,3,3),'Electricity',300],[D(2025,3,10),'Pastor allowance',2000],[D(2025,3,18),'Cement',950]]
rows = [['ST MARKS CHURCH - CASH BOOK MARCH 2025'],['RECEIPTS','','','','PAYMENTS'],['Date','Particulars','Amount','','Date','Particulars','Amount']]
for i in range(4): rows.append((L[i] if i < len(L) else ['','','']) + [''] + (R[i] if i < len(R) else ['','','']))
rows.append(['','Total',6550,'','','Total',3250])
xlsx('A07_two_sided_cash_book.xlsx', {'March': rows})
case('A07','Church treasurer','A07_two_sided_cash_book.xlsx','Textbook two-sided cash book: receipts on the left, payments on the right',dict(kind='money_movements',moves=[[x[0],x[2],'in'] for x in L]+[[x[0],x[2],'out'] for x in R],alarms=False),G)

rows = [['LUKUNDO CATERING - EXPENSE ANALYSIS 2025'],['Date','Details','Food','Transport','Wages','Airtime','Total']]
ex = [[D(2025,4,1),'Shoprite',[540,0,0,0]],[D(2025,4,2),'Yango and talk time',[0,80,0,50]],[D(2025,4,5),'Casuals',[0,0,600,0]],[D(2025,4,6),'Market',[310,40,0,0]]]
m = []
for d0, t, v in ex: rows.append([d0,t]+[x or '' for x in v]+[sum(v)]); m += [[d0,x,'out'] for x in v if x]
rows.append(['','TOTAL',850,120,600,50,1620])
xlsx('A08_analysed_expense_columns.xlsx', {'Expenses': rows})
case('A08','Caterer','A08_analysed_expense_columns.xlsx','One column per expense type plus a Total column that must not be counted again',dict(kind='money_movements',moves=m,alarms=False),G)

rows = [['Date','Cash','Airtel Money','MTN MoMo','Swipe','Total']]; m = []
for i in range(6):
    v = [400+i*15, 200+i*7, 90+i*3, 150 if i % 2 else 0]; d0 = D(2025,7,1+i)
    rows.append([d0]+[x or '' for x in v]+[sum(v)]); m += [[d0,x,'in'] for x in v if x]
xlsx('A09_daily_takings_by_method.xlsx', {'Daily takings July': [['Daily takings July 2025']]+rows})
case('A09','Restaurant','A09_daily_takings_by_method.xlsx','Takings split by payment method with a Total column',dict(kind='money_movements',moves=m,asks=['wallet:']),G)

m = [[D(2025,8,1),45,'out'],[D(2025,8,2),120,'out'],[D(2025,8,2),60,'out'],[D(2025,8,4),300,'out']]
xlsx('A10_no_header_row.xlsx', {'Sheet1': [[m[0][0],'Airtime',45],[m[1][0],'Transport to Soweto',120],[m[2][0],'Lunch',60],[m[3][0],'Shop rent balance',300]]})
case('A10','Kantemba owner','A10_no_header_row.xlsx','A bare list with no column names: it cannot know if this is money in or out, so it must ask',dict(kind='money_movements',asks=['direction:'],moves=m),G,answers=[{'issue':'direction:','pick':'Money out'}])

vals = [('K250',250),('K1,200.50',1200.5),('ZMW300',300),('ZMW 1 450.00',1450),('K 2 500',2500),('350/=',350),('k75',75),('1.5k',1500),('K2,000.00 ',2000),('K1.200,00',1200)]
xlsx('A11_messy_amounts.xlsx', {'Payments 2025': [['Date','Details','Money out']]+[[D(2025,2,1+i),f'Payment {chr(65+i)}',v[0]] for i,v in enumerate(vals)]+[[D(2025,2,20),'Gift from uncle','Nil'],[D(2025,2,21),'Free delivery','-']]})
case('A11','Hardware shop','A11_messy_amounts.xlsx','Amounts typed as text: K250, ZMW300, 350/=, 1.5k, spaces for thousands',dict(kind='money_movements',moves=[[D(2025,2,1+i),v[1],'out'] for i,v in enumerate(vals)]),G)

ds = [('1st Jan',D(2025,1,1)),('Jan 3',D(2025,1,3)),('5.1.25',D(2025,1,5)),('Mon 6 Jan 2025',D(2025,1,6)),('Tuesday 07/01/2025',D(2025,1,7)),('08-Jan',D(2025,1,8)),('"',D(2025,1,8)),('',D(2025,1,8)),('9/1',D(2025,1,9)),('10 January, 2025',D(2025,1,10)),('11/01/2025 14:35',D(2025,1,11)),('2025/01/12',D(2025,1,12))]
xlsx('A12_messy_dates.xlsx', {'Book 2025': [['Date','Details','Amount out']]+[[x[0],f'Item {i+1}',100+i] for i,x in enumerate(ds)]})
case('A12','Poultry farmer','A12_messy_dates.xlsx','Dates typed twelve different ways, ditto marks and blanks included',dict(kind='money_movements',moves=[[x[1],100+i,'out'] for i,x in enumerate(ds)]),G)

xlsx('A13_impossible_dates.xlsx', {'Book 2025': [['Date','Details','Money in'],['28/02/2025','Sales',500],['31/02/2025','Sales',600],['05/03/2052','Sales',700],['06/03/2025','Sales',800]]})
case('A13','Grocery shop','A13_impossible_dates.xlsx','31 February and a sale in 2052: both must be held for checking, never guessed',dict(kind='money_movements',moves=[[D(2025,2,28),500,'in'],['?',600,'in'],['?',700,'in'],[D(2025,3,6),800,'in']],held=2,asks=['dates']),G)

rows = [['CHONGWE TRADERS THREE COLUMN CASH BOOK 2025'],['','','RECEIPTS','','PAYMENTS',''],['Date','Particulars','Cash','Bank','Cash','Bank'],[D(2025,9,1),'Balance b/d',300,5000],[D(2025,9,2),'Sales',900,2400],[D(2025,9,3),'Rent','','','',1500],[D(2025,9,4),'Cash banked','',700,700,''],[D(2025,9,5),'Wages','','',400,'']]
xlsx('A14_three_column_cash_book.xlsx', {'Sept': rows}, merges={'Sept':['C2:D2','E2:F2']})
case('A14','Wholesale trader','A14_three_column_cash_book.xlsx','Two rows of headings (Receipts and Payments over Cash and Bank)',dict(kind='money_movements',opening=[[D(2025,9,1),300],[D(2025,9,1),5000]],moves=[[D(2025,9,2),900,'in'],[D(2025,9,2),2400,'in'],[D(2025,9,3),1500,'out'],[D(2025,9,4),700,'in'],[D(2025,9,4),700,'out'],[D(2025,9,5),400,'out']]),G)

m = [[D(2025,10,d),a,'in'] for d,a in ((1,20),(1,20),(1,20),(2,35),(2,20),(2,20))]
xlsx('A15_identical_small_sales.xlsx', {'Sales Oct 2025': [['Date','Item','Money in']]+[[x[0],'Boiled egg' if x[1]==20 else 'Pie',x[1]] for x in m]+[['','Total',135]]})
case('A15','Snack stand','A15_identical_small_sales.xlsx','Three real K20 sales on one day look identical; dropping them loses money',dict(kind='money_movements',moves=m),G)

rows, m = [['KAPUTA FARM 2025'],['Date','Details','Money in','Money out']], []
for d0,t,i,o in ((D(2025,1,5),'Maize sales',4000,0),(D(2025,1,9),'Fertiliser',0,2500)): rows.append([d0,t,i or '',o or '']); m.append([d0,i or o,'in' if i else 'out'])
rows += [[],['Details','Date','Paid out','Received']]
for d0,t,i,o in ((D(2025,2,3),'Goat sales',1800,0),(D(2025,2,8),'Vet',0,350)): rows.append([t,d0,o or '',i or '']); m.append([d0,i or o,'in' if i else 'out'])
xlsx('A16_two_tables_one_sheet.xlsx', {'Farm': rows})
case('A16','Smallholder farmer','A16_two_tables_one_sheet.xlsx','A second table lower down with its columns in a different order',dict(kind='money_movements',moves=m),G)

xlsx('A17_old_kwacha.xlsx', {'Cash book 2011': [['Cash book 2011'],['Date','Details','Money in','Money out'],[D(2011,3,1),'Sales',2500000,''],[D(2011,3,2),'Rent','',1200000]]})
case('A17','Long-running family shop','A17_old_kwacha.xlsx','2011 figures are in old kwacha (divide by 1,000 since January 2013); must be pointed out',dict(kind='money_movements',moves=[[D(2011,3,1),2500000,'in'],[D(2011,3,2),1200000,'out']],asks=['oldkwacha']),G)

xlsx('A18_rounded_display.xlsx', {'Book 2025': [['Date','Details','Money out'],[D(2025,3,1),'Fuel',(456.78,'#,##0')],[D(2025,3,2),'Parts',(1234.56,'"K"#,##0')],[D(2025,3,3),'Tiles',(12500,'#,##0,"K"')]]})
case('A18','Mechanic','A18_rounded_display.xlsx','Excel shows rounded figures (457) but the cell holds 456.78: the true value must be used',dict(kind='money_movements',moves=[[D(2025,3,1),456.78,'out'],[D(2025,3,2),1234.56,'out'],[D(2025,3,3),12500,'out']]),G)

m = [[D(2025,11,3),500,'in'],[D(2025,11,4),90,'out']]
xlsx('A19_owner_mistyped_total.xlsx', {'Nov 2025': [['Date','Details','Money in','Money out'],[m[0][0],'Sales',500,''],[m[1][0],'Bus fare','',90],['','Total',5000,90]]})
case('A19','Cosmetics seller','A19_owner_mistyped_total.xlsx','The written total (5,000) does not match the rows (500): must be flagged, rows kept',dict(kind='money_movements',moves=m,asks=['chk:sum']),G)

# ═══ B. Mobile money ══════════════════════════════════════════════════════════════════════════════════════════════════
G = 'B. Mobile money'
T = [('MP250301.0912.A11','2025-03-01 09:12:44','Cash In','Agent 4471','SUCCESS',800,0,'in'),('PP250302.1410.B20','2025-03-02 14:10:02','Merchant Payment','ZESCO','SUCCESS',-150,1.5,'out'),('PP250303.1801.C33','2025-03-03 18:01:20','Send Money','Mary B','FAILED',-300,0,None),('CO250304.0730.D41','2025-03-04 07:30:09','Cash Out','Agent 1200','SUCCESS',-200,5,'out')]
b, rows, m = 100, [['Airtel Money Statement'],['Wallet: 0977000001','','Period: 01-03-2025 to 05-03-2025'],[],['Transaction ID','Date','Transaction Type','To/From','Status','Amount','Fee','Balance']], []
for t in T:
    if t[4]=='SUCCESS': b = round(b+t[5]-t[6],2); m.append([t[1][:10],abs(t[5]),t[7]]); 
    if t[4]=='SUCCESS' and t[6]: m.append([t[1][:10],t[6],'out'])
    rows.append([t[0],t[1],t[2],t[3],t[4],t[5],t[6],b])
csv('B01_airtel_style_statement.csv', rows)
case('B01','Airtel Money merchant','B01_airtel_style_statement.csv','Signed amounts, a Fee column, and a failed transfer that must not be recorded',dict(kind='money_movements',moves=m,alarms=False),G)

T = [('2025-04-01 10:00:11','Payment received from John',250,'in'),('2025-04-01 12:30:00','Transfer to Peter',100,'out'),('2025-04-02 08:00:00','Airtime purchase',20,'out'),('2025-04-03 16:45:30','Deposit',500,'in')]
b, rows, m = 40, [['Id','Date','Type','Description','Debit','Credit','Balance']], []
for i,t in enumerate(T): b += t[2] if t[3]=='in' else -t[2]; rows.append([90001+i,t[0],'TRANSFER',t[1],t[2] if t[3]=='out' else '',t[2] if t[3]=='in' else '',b]); m.append([t[0][:10],t[2],t[3]])
xlsx('B02_mtn_style_newest_first.xlsx', {'Statement': [rows[0]]+rows[:0:-1]})
case('B02','MTN MoMo user','B02_mtn_style_newest_first.xlsx','Newest transaction first: the running balance is right when read upwards',dict(kind='money_movements',moves=m,alarms=False),G)

xlsx('B03_agent_float_book.xlsx', {'Agent book': [['Booth 12 - mobile money agent daily summary 2025'],['Date','Opening float','Deposits','Withdrawals','Commission','Closing float'],[D(2025,5,1),5000,3000,1200,45,3200],[D(2025,5,2),3200,2100,2600,52,3700]]})
case('B03','Mobile money agent','B03_agent_float_book.xlsx','Customers\' deposits are not the agent\'s income; the only income is commission. Must ask, not import quietly',dict(asks=['agentfloat']),G)

rows = [['Date','Time','Details','Amount','Status'],['2025-06-01','08:10','From 0966000002',400,'Completed'],['2025-06-01','09:20','To 0977000003',-150,'Completed'],['2025-06-01','09:22','Reversal To 0977000003',150,'Completed'],['2025-06-02','11:00','To Shop',-60,'Pending'],['2025-06-02','12:00','To Shop',-60,'Completed']]
csv('B04_reversal_and_pending.csv', rows)
case('B04','Boutique','B04_reversal_and_pending.csv','A reversal stays (it returns the money); a pending row must not be recorded',dict(kind='money_movements',moves=[['2025-06-01',400,'in'],['2025-06-01',150,'out'],['2025-06-01',150,'in'],['2025-06-02',60,'out']]),G)

# ═══ C. Bank statements ═══════════════════════════════════════════════════════════════════════════════════════════════
G = 'C. Bank statements'
def stmt(n, start, y=2025, mo=1, per_day=3):
    b, rows, m = start, [], []
    for i in range(n):
        d0 = D(y,mo,1)+timedelta(days=i//per_day); inn = i % 3 == 0; a = round(100+i*37.35 % 900,2)
        b = round(b+(a if inn else -a/4),2); a = a if inn else round(a/4,2)
        rows.append([d0,('TRF FROM CUSTOMER ' if inn else 'POS PURCHASE ')+str(1000+i),a if not inn else None,a if inn else None]); m.append([d0,a,'in' if inn else 'out'])
    bs = run_bal(start,m)
    return [r+[bs[i]] for i,r in enumerate(rows)], m, bs[-1]

r, m, end = stmt(14, 12000)
xls('C01_bank_preamble.xls', {'Statement': [['ACCOUNT STATEMENT'],['Account Name','MWANSA HARDWARE LTD'],['Account Number','0012345600199'],['Currency','ZMW'],['Period','01/01/2025 - 31/01/2025'],[],['Transaction Date','Value Date','Description','Debit','Credit','Balance'],['','','Opening Balance','','',12000]]+[[x[0],x[0],x[1],x[2],x[3],x[4]] for x in r]+[['','','Closing Balance','','',end],[],['This is a computer generated statement']]})
case('C01','Hardware company','C01_bank_preamble.xls','Old .xls with account details above the table',dict(kind='money_movements',moves=m,opening=[['*',12000]],alarms=False),G)

rows, m, b = [['Statement for account 62000000001'],['Statement period: 1 March 2025 to 31 March 2025'],[],['Date','Description','Amount','Balance','Accrued Charges']], [], 3000
for d,t,a,di in ((3,'FNB App Payment From Client',2500,'in'),(4,'POS Purchase Pick n Pay',430.5,'out'),(7,'Fuel Purchase Total',600,'out'),(12,'Magtape Credit',1800,'in')):
    b = round(b+(a if di=='in' else -a),2); m.append([D(2025,3,d),a,di]); rows.append([f'{d:02d} Mar',t,k(a)+('Cr' if di=='in' else ''),k(b)+'Cr',''])
csv('C02_cr_suffix_statement.csv', rows)
case('C02','Consultancy','C02_cr_suffix_statement.csv','Money in is marked "Cr" and money out has no mark; dates have no year',dict(kind='money_movements',moves=m,alarms=False),G)

r, m, end = stmt(95, 48250.75)
fm = lambda x: [x[0].strftime('%d/%m/%Y'),x[1],k(x[2]) if x[2] else '',k(x[3]) if x[3] else '',k(x[4])]
pdf('C03_digital_pdf_statement.pdf', ['<b>KABWE COMMERCIAL BANK</b>','Statement of account: LUAPULA FISHERIES LTD, account 1002003004, currency ZMW',dict(rows=[['Date','Narration','Debit','Credit','Balance'],['01/01/2025','Balance brought forward','','',k(48250.75)]]+[fm(x) for x in r]+[['','Closing balance','','',k(end)]],right=[2,3,4],widths=[65,220,70,70,80])], footer='Page {p} - Statement generated electronically', grid=False)
case('C03','Fish wholesaler','C03_digital_pdf_statement.pdf','Digital PDF over several pages, headings repeated on each page',dict(kind='money_movements',moves=m,opening=[[D(2025,1,1),48250.75]],alarms=False),G)

r, m, end = stmt(40, 9000)
pages = []; cur = 9000
for p in range(4):
    ch = r[p*10:p*10+10]
    pages += [dict(rows=[['Date','Details','Withdrawals','Deposits','Balance'],['','Balance brought forward','','',k(cur)]]+[fm(x) for x in ch]+[['','Balance carried forward','','',k(ch[-1][4])]],right=[2,3,4],widths=[65,220,70,70,80]), None]; cur = ch[-1][4]
pdf('C04_page_carried_forward.pdf', ['<b>COPPER TRUST BANK</b> Statement 2025']+pages[:-1])
case('C04','Transport operator','C04_page_carried_forward.pdf','Every page carries the balance forward; only the first is an opening balance',dict(kind='money_movements',moves=m,opening=[['*',9000]],alarms=False),G)

r, m, end = stmt(6, 1500)
xlsx('C05_dollar_account.xlsx', {'USD account': [['Account currency: USD'],['Date','Description','Debit (USD)','Credit (USD)','Balance (USD)']]+[list(x) for x in r]})
case('C05','Safari lodge','C05_dollar_account.xlsx','A dollar account: $100 must never be recorded as K100 without asking',dict(kind='money_movements',moves=m,asks=['currency']),G)

ds = [(D(2025,3,1),500,'in'),(D(2025,4,2),120,'out'),(D(2025,5,3),80,'out'),(D(2025,6,7),900,'in')]
csv('C06_csv_day_first_ambiguous.csv', [['Date','Description','Money in','Money out']]+[[x[0].strftime('%d/%m/%Y'),f'Item {i}',x[1] if x[2]=='in' else '',x[1] if x[2]=='out' else ''] for i,x in enumerate(ds)])
case('C06','Printing shop','C06_csv_day_first_ambiguous.csv','CSV dates like 01/03/2025 mean 1 March in Zambia, not 3 January',dict(kind='money_movements',moves=[list(x) for x in ds]),G)

r, m, end = stmt(9, 700)
csv('C07_semicolon_decimal_comma.csv', [['Datum','Description','Debit','Credit','Balance']]+[[x[0].strftime('%d.%m.%Y'),x[1]]+[('' if v is None else f'{v:.2f}'.replace('.',',')) for v in x[2:]] for x in r], sep=';')
case('C07','NGO with a European donor','C07_semicolon_decimal_comma.csv','Semicolons between columns and commas for decimals',dict(kind='money_movements',moves=m,alarms=False),G)

csv('C08_windows_encoding.csv', [['Date','Description','Money in','Money out'],['02/06/2025','Café Zoë – catering','1,200.00',''],['03/06/2025','Fuel – "Total" station','','350.00']], enc='cp1252')
case('C08','Events company','C08_windows_encoding.csv','Old Windows text encoding with accents, quotes and dashes',dict(kind='money_movements',moves=[[D(2025,6,2),1200,'in'],[D(2025,6,3),350,'out']],text=['Café Zoë']),G)

text('C09_tab_delimited.txt', 'Date\tDetails\tDebit\tCredit\tBalance\n'+'\n'.join('\t'.join([x[0].strftime('%d/%m/%Y'),x[1]]+['' if v is None else k(v) for v in x[2:]]) for x in r))
case('C09','Clinic','C09_tab_delimited.txt','A plain text export with tabs between columns',dict(kind='money_movements',moves=m,alarms=False),G)

pdf('C10_wrapped_narration.pdf', ['<b>LUSAKA MERCHANT BANK</b> Account statement 2025',dict(rows=[['Date','Description','Debit','Credit','Balance']]+[[x[0].strftime('%d/%m/%Y'),x[1]+' REF 99887766 INVOICE SETTLEMENT FOR GOODS SUPPLIED TO KITWE BRANCH',k(x[2]) if x[2] else '',k(x[3]) if x[3] else '',k(x[4])] for x in r],wrap=[1],widths=[65,170,70,70,80])])
case('C10','Building contractor','C10_wrapped_narration.pdf','PDF where each description wraps over several lines',dict(kind='money_movements',moves=m,alarms=False),G)

# ═══ D. Sales, stock and invoice registers ════════════════════════════════════════════════════════════════════════════
G = 'D. Sales, stock, invoices'
it = [(D(2025,2,1),'Cement 50kg',10,165),(D(2025,2,1),'Roofing nails',4,45),(D(2025,2,3),'Paint 5L',2,320)]
xlsx('D01_sales_register_qty_price.xlsx', {'Sales': [['Date','Item','Qty','Unit price','Total']]+[[a,b,c,p,c*p] for a,b,c,p in it]+[['','','','TOTAL',2470]]})
case('D01','Hardware shop','D01_sales_register_qty_price.xlsx','Quantity x price = total: only the total is money, and the sheet name says it is sales',dict(kind='money_movements',moves=[[a,c*p,'in'] for a,b,c,p in it]),G)

xlsx('D02_invoice_register.xlsx', {'Invoices 2025': [['Date','Invoice No','Customer','Invoice amount','Amount paid','Balance'],[D(2025,3,1),'INV-001','Zambezi Lodge',5000,5000,0],[D(2025,3,5),'INV-002','Kafue School',3200,1000,2200],[D(2025,3,9),'INV-003','Mr Tembo',800,0,800]]})
case('D02','Printing company','D02_invoice_register.xlsx','Invoiced, paid and still owed: only what was paid came in, and it is money in, not out',dict(kind='money_movements',moves=[[D(2025,3,1),5000,'in'],[D(2025,3,5),1000,'in']],asks=['owed']),G)

xlsx('D03_price_list.xlsx', {'Price list': [['CHILENJE WHOLESALE PRICE LIST'],['Code','Product','Unit','Wholesale price','Retail price'],['A1','Sugar 2kg','each','K52','K58'],['A2','Cooking oil 2L','each','K88.50','K95'],['A3','Mealie meal 25kg','bag','K240','K265']]})
case('D03','Wholesaler','D03_price_list.xlsx','Two prices per product; the selling price must be one number, not two joined',dict(kind='products',products=[['Sugar 2kg',58],['Cooking oil 2L',95],['Mealie meal 25kg',265]]),G)

xlsx('D04_stock_sheet.xlsx', {'Stock take': [['STOCK TAKE 31 DEC 2025'],['Item','Opening stock','Purchases','Sold','Closing stock','Unit cost','Value'],['Rice 5kg',20,50,45,25,90,2250],['Beans 1kg',10,30,28,12,38,456],['Total','','','','','',2706]]})
case('D04','Mini-mart','D04_stock_sheet.xlsx','Stock movement sheet: products with quantities, not money in and out',dict(kind='products',products=[['Rice 5kg',None],['Beans 1kg',None]]),G)

xlsx('D05_customer_debts.xlsx', {'Customers owing': [['Name','Phone','Amount owed'],['Joseph Banda','977123456',450],['Ruth Zulu','0966 222 333',1200],['Kelvin Sakala','+260 955 111 222',300]]})
case('D05','Village shop with credit customers','D05_customer_debts.xlsx','Names, phones (one missing its first 0) and what each owes; the debts must not vanish without a word',dict(kind='parties',parties=[['Joseph Banda','0977123456'],['Ruth Zulu','0966222333'],['Kelvin Sakala','0955111222']],asks=['owed']),G)

xlsx('D06_supplier_list.xlsx', {'Suppliers': [['Supplier name','TPIN','Contact person','Cell','Town'],['Trade Kings Depot','1001234567','Moses','0977000111','Lusaka'],['Zambeef Outlet','1007654321','Grace','0966000222','Kitwe']]})
case('D06','Restaurant','D06_supplier_list.xlsx','Suppliers with TPIN and a contact person',dict(kind='parties',partyKind='suppliers',parties=[['Trade Kings Depot','0977000111'],['Zambeef Outlet','0966000222']]),G)

xlsx('D07_credit_sales_status.xlsx', {'Sales 2025': [['Date','Customer','Item','Amount','Status'],[D(2025,4,1),'Bwalya','Chairs',900,'Paid'],[D(2025,4,2),'Mutinta','Table',1500,'Not paid'],[D(2025,4,3),'Phiri','Bed',2100,'PAID'],[D(2025,4,4),'Daka','Stool',150,'Credit']]})
case('D07','Carpenter','D07_credit_sales_status.xlsx','Unpaid sales are not money received',dict(kind='money_movements',moves=[[D(2025,4,1),900,'in'],[D(2025,4,3),2100,'in']]),G,answers=[{'issue':'direction:','pick':'Money in'}])

# ═══ E. Payroll and statutory ═════════════════════════════════════════════════════════════════════════════════════════
G = 'E. Payroll and tax'
xlsx('E01_payroll_sheet.xlsx', {'March 2025': [['PAYROLL MARCH 2025'],['No','Employee name','NRC','Basic pay','Housing','Gross pay','NAPSA','PAYE','NHIMA','Net pay'],[1,'Agness Mwale','111111/11/1',4000,1200,5200,260,0,40,4900],[2,'Brian Kunda','222222/22/1',7000,2100,9100,455,1020,70,7555],['','Total','',11000,3300,14300,715,1020,110,12455]]})
case('E01','Private school','E01_payroll_sheet.xlsx','A payroll sheet is people plus pay: staff may be added, but pay must not become random transactions',dict(kind='parties',partyKind='employees',parties=[['Agness Mwale',''],['Brian Kunda','']],asks=['payroll']),G)

xlsx('E02_turnover_tax_by_month.xlsx', {'Turnover 2024': [['ZRA turnover tax summary 2024'],['Month','Turnover','Tax paid'],['January',42000,2100],['February',38500,1925],['March',51000,2550],['Total',131500,6575]]})
p = [['Turnover',D(2024,1,31),42000,'INCOME'],['Turnover',D(2024,2,29),38500,'INCOME'],['Turnover',D(2024,3,31),51000,'INCOME'],['Tax paid',D(2024,1,31),2100,'EXPENSE'],['Tax paid',D(2024,2,29),1925,'EXPENSE'],['Tax paid',D(2024,3,31),2550,'EXPENSE']]
case('E02','Sole trader','E02_turnover_tax_by_month.xlsx','Months run down the page instead of across',dict(kind='period_totals',periods=p),G)

csv('E03_contribution_schedule.csv', [['Employer No','Year','Month','SSN','NRC','Surname','First name','Date of birth','Gross wage','Employee share','Employer share'],['100100','2025','6','900000001','111111/11/1','Mwale','Agness','01/02/1990','5200.00','260.00','260.00'],['100100','2025','6','900000002','222222/22/1','Kunda','Brian','15/07/1985','9100.00','455.00','455.00']])
case('E03','Private school','E03_contribution_schedule.csv','A pension schedule has a date of birth column, which must not become a payment date in 1990; the staff may be added',dict(kind='parties',partyKind='employees',moves=[],parties=[['Agness Mwale',''],['Brian Kunda','']],asks=['payroll']),G)

# ═══ F. Year-end statements ═══════════════════════════════════════════════════════════════════════════════════════════
G = 'F. Year-end statements'
B = lambda y, eq, ap, st, cp: [['Equipment',D(y,12,31),eq,'ASSET'],['Stock',D(y,12,31),st,'ASSET'],['Trade payables',D(y,12,31),ap,'LIABILITY'],['Capital',D(y,12,31),cp,'EQUITY']]
xlsx('F01_balance_sheet_with_notes.xlsx', {'SOFP': [['Mulenga Milling Ltd'],['Statement of financial position as at 31 December'],['','Note','2024','2023'],['ASSETS'],['Equipment',3,(90000,'#,##0'),(80000,'#,##0')],['Stock',4,(22000,'#,##0'),(18000,'#,##0')],['Total assets','',112000,98000],['LIABILITIES'],['Trade payables',5,12000,9000],['EQUITY'],['Capital',6,100000,89000],['Total equity and liabilities','',112000,98000]]})
case('F01','Milling company','F01_balance_sheet_with_notes.xlsx','Newest year first and a Note column whose numbers are not money',dict(kind='balances',balances=B(2024,90000,12000,22000,100000)+B(2023,80000,9000,18000,89000),alarms=False),G)

tb = [('1000','Cash at bank',15000,0,'ASSET'),('1200','Motor vehicle',60000,0,'ASSET'),('2000','Accounts payable',0,8000,'LIABILITY'),('3000','Capital',0,50000,'EQUITY'),('4000','Sales',0,45000,'INCOME'),('5000','Rent',12000,0,'EXPENSE'),('5100','Salaries',16000,0,'EXPENSE')]
xlsx('F02_trial_balance.xlsx', {'TB': [['Trial balance as at 31 December 2025'],['Code','Account','Debit','Credit']]+[[a,b,c or '',d or ''] for a,b,c,d,t in tb]+[['','Total',103000,103000]]})
case('F02','Bookkeeper','F02_trial_balance.xlsx','Debit and credit columns; the date is only in the title',dict(kind='balances',balances=[[b,D(2025,12,31),c or d,t] for a,b,c,d,t in tb],alarms=False),G)

mo = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']; ends = [31,29,31,30,31,30,31,31,30,31,30,31]
sa = [10000+i*500 for i in range(12)]; re_ = [2000]*12; wa = [3000+i*100 for i in range(12)]
xlsx('F03_monthly_pl_with_total.xlsx', {'P&L 2024': [['Profit and loss 2024'],['']+mo+['Total'],['Income'],['Sales']+sa+[sum(sa)],['Expenses'],['Rent']+re_+[sum(re_)],['Wages']+wa+[sum(wa)],['Net profit']+[sa[i]-re_[i]-wa[i] for i in range(12)]+[sum(sa)-sum(re_)-sum(wa)]]})
case('F03','Lodge','F03_monthly_pl_with_total.xlsx','Twelve months plus a Total column that would double the year',dict(kind='period_totals',periods=[[n,D(2024,i+1,ends[i]),v[i],t] for n,v,t in (('Sales',sa,'INCOME'),('Rent',re_,'EXPENSE'),('Wages',wa,'EXPENSE')) for i in range(12)],alarms=False),G)

xlsx('F04_pl_bracketed_expenses.xlsx', {'Income statement': [['Income statement for the year ended 31 December 2024'],['','2024'],['Revenue',(200000,'#,##0')],['Cost of sales','(80,000)'],['Gross profit',120000],['Salaries','(50,000)'],['Fuel','(20,000)'],['Net profit',50000]]})
case('F04','Logistics company','F04_pl_bracketed_expenses.xlsx','Expenses written in brackets: a cost of 80,000, not minus 80,000',dict(kind='period_totals',periods=[['Revenue',D(2024,12,31),200000,'INCOME'],['Cost of sales',D(2024,12,31),80000,'EXPENSE'],['Salaries',D(2024,12,31),50000,'EXPENSE'],['Fuel',D(2024,12,31),20000,'EXPENSE']],alarms=False),G)

xlsx('F05_trading_account_stock.xlsx', {'Trading account': [['Trading, profit and loss account for year ended 31 December 2024'],['','2024'],['Sales',90000],['Opening stock',8000],['Purchases',50000],['Closing stock','(10,000)'],['Cost of goods sold',48000],['Gross profit',42000],['Rent',12000],['Net profit',30000]]})
case('F05','Shop with school-style accounts','F05_trading_account_stock.xlsx','Opening stock + purchases - closing stock; "opening" and "closing" here are not wallet balances',dict(kind='period_totals',periods=[['Sales',D(2024,12,31),90000,'INCOME'],['Opening stock',D(2024,12,31),8000,'EXPENSE'],['Purchases',D(2024,12,31),50000,'EXPENSE'],['Closing stock',D(2024,12,31),-10000,'EXPENSE'],['Rent',D(2024,12,31),12000,'EXPENSE']],alarms=False),G)

xlsx('F06_in_thousands.xlsx', {'SOFP': [['Statement of financial position 2024'],["All figures in K'000"],['',"2024"],['ASSETS'],['Buildings',1500],['EQUITY'],['Capital',1500]]})
case('F06','Medium-size company','F06_in_thousands.xlsx',"Figures in K'000: 1,500 means K1,500,000",dict(kind='balances',balances=[['Buildings',D(2024,12,31),1500000,'ASSET'],['Capital',D(2024,12,31),1500000,'EQUITY']],asks=['thousands']),G)

xlsx('F07_budget_vs_actual.xlsx', {'Budget 2025': [['Budget vs actual 2025'],['Account','Budget','Actual','Variance'],['Income'],['Fees',500000,460000,-40000],['Expenses'],['Salaries',300000,310000,10000]]})
case('F07','Private school','F07_budget_vs_actual.xlsx','Only Actual happened; Budget and Variance must not be recorded',dict(kind='period_totals',periods=[['Fees',D(2025,12,31),460000,'INCOME'],['Salaries',D(2025,12,31),310000,'EXPENSE']]),G)

xlsx('F08_full_accounts_workbook.xlsx', {'Cover':[['KITWE ENGINEERING LTD'],['Annual accounts 2024']],'P&L':[['Profit and loss 2024'],['','2024'],['Sales',70000],['Wages',30000],['Net profit',40000]],'Balance sheet':[['Balance sheet at 31 December 2024'],['','2024'],['ASSETS'],['Machinery',40000],['EQUITY'],['Retained earnings',40000]],'Notes':[['1. The accounts are prepared under the historical cost basis.'],['2. Depreciation is charged at 20% per year.']]})
case('F08','Engineering firm','F08_full_accounts_workbook.xlsx','Cover, P&L, balance sheet and notes in one workbook',dict(kinds={'P&L':'period_totals','Balance sheet':'balances','Cover':'ignore','Notes':'ignore'},periods=[['Sales',D(2024,12,31),70000,'INCOME'],['Wages',D(2024,12,31),30000,'EXPENSE']],balances=[['Machinery',D(2024,12,31),40000,'ASSET'],['Retained earnings',D(2024,12,31),40000,'EQUITY']],alarms=False),G)

xlsx('F09_march_year_end.xlsx', {'IS': [['Income statement for the year ended 31 March'],['','2025','2024'],['Sales',80000,60000],['Rent',10000,9000]]})
case('F09','Company with a March year end','F09_march_year_end.xlsx','The year ends 31 March, not 31 December',dict(kind='period_totals',periods=[['Sales',D(2025,3,31),80000,'INCOME'],['Sales',D(2024,3,31),60000,'INCOME'],['Rent',D(2025,3,31),10000,'EXPENSE'],['Rent',D(2024,3,31),9000,'EXPENSE']]),G)

xlsx('F10_monthly_summary_rows.xlsx', {'Summary': [['Business summary 2025'],['Month','Sales','Expenses','Profit'],['Jan 2025',9000,4000,5000],['Feb 2025',8500,4200,4300]]})
case('F10','Boutique','F10_monthly_summary_rows.xlsx','One line per month; Profit is worked out, not a third figure',dict(kind='period_totals',periods=[['Sales',D(2025,1,31),9000,'INCOME'],['Sales',D(2025,2,28),8500,'INCOME'],['Expenses',D(2025,1,31),4000,'EXPENSE'],['Expenses',D(2025,2,28),4200,'EXPENSE']]),G)

pdf('F11_accounts_pdf.pdf', ['<b>MANSA AGRO LIMITED</b>','<b>Statement of financial position as at 31 December 2025</b>',dict(rows=[['','2025','2024'],['ASSETS','',''],['Tractor','150,000','180,000'],['Stock','30,000','25,000'],['Total assets','180,000','205,000'],['LIABILITIES','',''],['Bank loan','60,000','90,000'],['EQUITY','',''],['Capital','120,000','115,000']],right=[1,2],widths=[220,90,90])], grid=False)
case('F11','Agro-dealer','F11_accounts_pdf.pdf','Accountant\'s balance sheet as a digital PDF',dict(kind='balances',balances=[['Tractor',D(2025,12,31),150000,'ASSET'],['Stock',D(2025,12,31),30000,'ASSET'],['Bank loan',D(2025,12,31),60000,'LIABILITY'],['Capital',D(2025,12,31),120000,'EQUITY'],['Tractor',D(2024,12,31),180000,'ASSET'],['Stock',D(2024,12,31),25000,'ASSET'],['Bank loan',D(2024,12,31),90000,'LIABILITY'],['Capital',D(2024,12,31),115000,'EQUITY']],alarms=False),G)

# ═══ G. Journals and exports from other software ══════════════════════════════════════════════════════════════════════
G = 'G. Software exports'
xlsx('G01_quickbooks_style_journal.xlsx', {'Journal': [['Chisomo Clinic'],['Journal'],['January 2025'],[],['Date','Transaction Type','Num','Name','Memo/Description','Account','Debit','Credit'],['03/01/2025','Expense','101','ZESCO','Power','Electricity',500,''],['','','','','Power','Bank account','',500],['','','','','','',500,500],['09/01/2025','Invoice','102','Mr Lungu','Consultation','Accounts Receivable',750,''],['','','','','Consultation','Fees income','',750],['','','','','','',750,750],['TOTAL','','','','','',1250,1250]]})
case('G01','Clinic leaving QuickBooks','G01_quickbooks_style_journal.xlsx','Entry number only on the first line, a sum line under each entry',dict(kind='journals',journals=[[D(2025,1,3),2,500],[D(2025,1,9),2,750]]),G)

xlsx('G02_general_ledger_by_account.xlsx', {'General ledger': [['General Ledger 2025'],['Date','Num','Name','Memo','Split','Amount','Balance'],['Bank account'],['','','','Beginning Balance','','',1000],['05/02/2025','11','Client A','Payment','Sales',400,1400],['07/02/2025','12','Total','Fuel','Fuel',-150,1250],['Total for Bank account','','','','',250,''],['Sales'],['05/02/2025','11','Client A','Payment','Bank account',400,400],['Total for Sales','','','','',400,'']]})
case('G02','Company leaving QuickBooks','G02_general_ledger_by_account.xlsx','A ledger lists each payment once per account, so reading it as a cash book doubles everything: must ask',dict(asks=['ledgerbyaccount']),G)

xlsx('G03_journal_no_numbers.xlsx', {'Journal entries': [['Date','Account','Debit','Credit','Narration'],[D(2025,6,30),'Depreciation',2000,'','Half-year'],[D(2025,6,30),'Accumulated depreciation','',2000,'Half-year'],[D(2025,7,31),'Insurance',600,'','Prepaid released'],[D(2025,7,31),'Prepayments','',600,'Prepaid released']]})
case('G03','Bookkeeper','G03_journal_no_numbers.xlsx','Journals without entry numbers: lines group until debits equal credits',dict(kind='journals',journals=[[D(2025,6,30),2,2000],[D(2025,7,31),2,600]]),G)

# ═══ H. Word documents ════════════════════════════════════════════════════════════════════════════════════════════════
G = 'H. Word documents'
docx('H01_church_report.docx', [('Lilanda Fellowship - Treasurer\'s report'),'Income and expenditure for the month of August 2025',[['Date','Details','Income','Expenditure'],['03/08/2025','Offering','K1,450.00',''],['10/08/2025','Offering','K1,320.00',''],['12/08/2025','Sound system repair','','K600.00'],['31/08/2025','Water bill','','K180.00'],['','Total','K2,770.00','K780.00']],'Prepared by the treasurer.'])
case('H01','Church treasurer','H01_church_report.docx','A Word report with one table between paragraphs',dict(kind='money_movements',moves=[[D(2025,8,3),1450,'in'],[D(2025,8,10),1320,'in'],[D(2025,8,12),600,'out'],[D(2025,8,31),180,'out']],alarms=False),G)

docx('H02_ngo_income_expenditure.docx', [('Hope Orphan Care'),'Statement of income and expenditure for the year ended 31 December 2024',[['','2024'],['Income',''],['Donor grants','250,000'],['Fundraising income','18,000'],['Expenditure',''],['Food','90,000'],['Staff salaries','120,000'],['Surplus for the year','58,000']]])
case('H02','NGO','H02_ngo_income_expenditure.docx','A yearly statement in Word where the title is a paragraph above the table',dict(kind='period_totals',periods=[['Donor grants',D(2024,12,31),250000,'INCOME'],['Fundraising income',D(2024,12,31),18000,'INCOME'],['Food',D(2024,12,31),90000,'EXPENSE'],['Staff salaries',D(2024,12,31),120000,'EXPENSE']],alarms=False),G)

docx('H03_typed_list_no_table.docx', [('Expenses September 2025'),'01/09/2025 - Transport - K150','02/09/2025 - Lunch - K85.50','05/09/2025 - Printing - K40'])
case('H03','Cooperative secretary','H03_typed_list_no_table.docx','Expenses typed as lines of text with dashes, no table',dict(kind='money_movements',moves=[[D(2025,9,1),150,'out'],[D(2025,9,2),85.5,'out'],[D(2025,9,5),40,'out']]),G)

docx('H04_cv_not_financial.docx', [('Curriculum Vitae'),'Name: Test Person','I have 10 years of experience in retail and customer service.','Education: Grade 12 certificate, 2009'])
case('H04','Wrong file','H04_cv_not_financial.docx','Not a financial document: must say so and import nothing',dict(refuse=True),G)

# ═══ I. Savings groups, schools, loans ════════════════════════════════════════════════════════════════════════════════
G = 'I. Groups, schools, loans'
xlsx('I01_savings_group.xlsx', {'Chilimba 2025': [['TWIKATANE SAVINGS GROUP 2025'],['Member','Jan','Feb','Mar'],['Esther M',200,200,200],['Loveness K',200,'',200],['Total',400,200,400]]})
case('I01','Savings group (chilimba)','I01_savings_group.xlsx','Members down, months across: these are people, not income accounts, so it must ask',dict(asks=['type:','matrix']),G)

xlsx('I02_school_fees.xlsx', {'Fees Term 1': [['TERM 1 2025 SCHOOL FEES'],['Pupil name','Grade','Fees due','Amount paid','Balance'],['Chanda B','4',2500,2500,0],['Mary T','7',2800,1500,1300]]})
case('I02','Community school','I02_school_fees.xlsx','Fee register without dates: what was paid, and what is owed, must be asked about',dict(kind='parties',parties=[['Chanda B',''],['Mary T','']],asks=['owed']),G)

xlsx('I03_loan_schedule.xlsx', {'Loan': [['Loan repayment schedule - K20,000'],['Date','Instalment','Principal','Interest','Balance'],[D(2027,1,31),1900,1500,400,18500],[D(2027,2,28),1870,1500,370,17000]]})
case('I03','Borrower','I03_loan_schedule.xlsx','Future instalments have not happened: nothing may be recorded without asking',dict(moves=[],asks=['future']),G)

# ═══ J. Damaged, hostile and very large files ═════════════════════════════════════════════════════════════════════════
G = 'J. Damaged, odd, very large'
xlsx('J01_empty.xlsx', {'Sheet1': []}); case('J01','Anyone','J01_empty.xlsx','Empty workbook',dict(refuse=True),G)
xlsx('J02_headers_only.xlsx', {'Template': [['Date','Description','Money in','Money out']]}); case('J02','Anyone','J02_headers_only.xlsx','A blank template with headings only',dict(refuse=True),G)
text('J03_not_really_excel.xlsx', '%%%% this is not a workbook'); case('J03','Anyone','J03_not_really_excel.xlsx','A broken file renamed to .xlsx',dict(refuse=True),G)
text('J04_html_bank_export.xls', '<html><body><table><tr><th>Date</th><th>Description</th><th>Debit</th><th>Credit</th></tr><tr><td>05/02/2025</td><td>Deposit</td><td></td><td>1,500.00</td></tr><tr><td>06/02/2025</td><td>Charge</td><td>12.50</td><td></td></tr></table></body></html>')
case('J04','Bank customer','J04_html_bank_export.xls','Some banks export a web page named .xls',dict(kind='money_movements',moves=[[D(2025,2,5),1500,'in'],[D(2025,2,6),12.5,'out']]),G)
xlsx('J05_excel_errors.xlsx', {'Book 2025': [['Date','Details','Money in','Money out'],[D(2025,1,2),'Sales',300,''],[D(2025,1,3),'Sales','#REF!',''],[D(2025,1,4),'Fuel','','#N/A'],[D(2025,1,5),'Bread','',25]]})
case('J05','Bakery','J05_excel_errors.xlsx','Two amounts show #REF! and #N/A: those rows must be pointed out, not dropped',dict(kind='money_movements',moves=[[D(2025,1,2),300,'in'],[D(2025,1,5),25,'out']],asks=['unread']),G)
xlsx('J06_script_and_formula_text.xlsx', {'Book 2025': [['Date','Details','Money out'],[D(2025,1,2),'<script>alert(1)</script>',50],[D(2025,1,3),"'=HYPERLINK(\"http://x\")",60],[D(2025,1,4),'Fuel ⛽ 🚗',70]]})
case('J06','Anyone','J06_script_and_formula_text.xlsx','Code-like text and emoji in descriptions are just text',dict(kind='money_movements',moves=[[D(2025,1,2),50,'out'],[D(2025,1,3),60,'out'],[D(2025,1,4),70,'out']],text=['<script>alert(1)</script>']),G)
xlsx('J07_hidden_sheet.xlsx', {'Book': [['Date','Details','Money in'],[D(2025,1,2),'Sales',300]],'old copy': [['Date','Details','Money in'],[D(2025,1,2),'Sales',300],[D(2024,1,2),'Old sales',999]]}, hidden=['old copy'])
case('J07','Shop','J07_hidden_sheet.xlsx','A hidden sheet holds an old copy: it must not be imported without the owner knowing',dict(kinds={'Book':'money_movements'},moves=[[D(2025,1,2),300,'in']],asks=['hidden']),G)
r, m, end = stmt(12000, 5000, 2020, 1, 8)
csv('J08_twelve_thousand_rows.csv', [['Date','Description','Debit','Credit','Balance']]+[[x[0].strftime('%d/%m/%Y'),x[1],x[2] or '',x[3] or '',x[4]] for x in r])
case('J08','Busy supermarket','J08_twelve_thousand_rows.csv','12,000 rows: must stay quick and small enough to send',dict(kind='money_movements',moves=m,alarms=False,maxMs=4000,maxMb=4.5),G)
xlsx('J09_wide_and_offset.xlsx', {'Sheet1': [[],[],[],['','','','Date','','Details','','Money in','Money out'],['','','',D(2025,1,2),'','Sales','',300,''],['','','',D(2025,1,3),'','Fuel','','',80]]})
case('J09','Anyone','J09_wide_and_offset.xlsx','Table starts in the middle of the sheet with empty columns between',dict(kind='money_movements',moves=[[D(2025,1,2),300,'in'],[D(2025,1,3),80,'out']]),G)

# ═══ K. Photos and scans (these need the AI reader) ═══════════════════════════════════════════════════════════════════
G = 'K. Photos and scans'
hb = [['Date','Details','In','Out'],['1/7/25','Sales','450',''],['1/7/25','Transport','','60'],['2/7/25','Sales','380',''],['2/7/25','Airtime','','20'],['3/7/25','Mealie meal','','265']]
hm = [[D(2025,7,1),450,'in'],[D(2025,7,1),60,'out'],[D(2025,7,2),380,'in'],[D(2025,7,2),20,'out'],[D(2025,7,3),265,'out']]
photo('K01_notebook_photo.jpg', hb, [190,300,130,130]); case('K01','Market trader','K01_notebook_photo.jpg','Clear photo of a handwritten notebook page',dict(kind='money_movements',moves=hm),G,needs_ai=True)
photo('K02_notebook_tilted_blurry.jpg', hb, [190,300,130,130], font='note', tilt=6, blur=1.4, quality=35); case('K02','Market trader','K02_notebook_tilted_blurry.jpg','Tilted, slightly blurred, low quality, as sent on WhatsApp',dict(kind='money_movements',moves=hm),G,needs_ai=True)
photo('K03_scanned_statement.pdf', [['Date','Description','Debit','Credit','Balance'],['02/06/2025','Balance b/f','','','1,000.00'],['03/06/2025','Deposit','','700.00','1,700.00'],['04/06/2025','Cheque 0012','250.00','','1,450.00']], [220,320,170,170,190], font='type', size=28, tilt=1.0); case('K03','Pharmacy','K03_scanned_statement.pdf','A PDF that is only a picture (scanned)',dict(kind='money_movements',moves=[[D(2025,6,3),700,'in'],[D(2025,6,4),250,'out']],opening=[[D(2025,6,2),1000]]),G,needs_ai=True)
photo('K04_till_receipt.jpg', [['SUPER SAVER','',''],['12/06/2025 10:41','',''],['Bread x2','','36.00'],['Milk 1L','','28.50'],['Sugar 2kg','','58.00'],['TOTAL','','122.50'],['CASH','','150.00'],['CHANGE','','27.50']], [330,60,170], font='type', size=26); case('K04','Restaurant','K04_till_receipt.jpg','One receipt: a single payment of K122.50, not five',dict(moves=[[D(2025,6,12),122.5,'out']]),G,needs_ai=True)

# ═══ L. Second batch: written after the first fixes, scored before any further change ═════════════════════════════════
G = 'L. Second batch'
rows = [['Date','Details','Amount paid']] ; m = []
for d0, t, a in ((D(2025,1,4),'Fuel - Total Kabulonga',300),(D(2025,1,6),'Total Energies Woodlands',450),(D(2025,1,8),'Grand opening decorations',220),(D(2025,1,9),'CD player repair',80)): rows.append([d0,t,a]); m.append([d0,a,'out'])
xlsx('L01_total_filling_station.xlsx', {'Payments 2025': [*rows, ['','TOTAL',1050]]})
case('L01','Taxi owner','L01_total_filling_station.xlsx','"Total" is also a filling station and "grand opening" is an event: these are real payments',dict(kind='money_movements',moves=m,alarms=False),G)

real = [(D(2025,1,5),'05/01'),(D(2025,1,9),''),(D(2025,1,14),'t'),(D(2025,1,20),'t'),(D(2025,2,3),''),(D(2025,2,17),'t'),(D(2025,3,2),''),(D(2025,3,25),'t')]
rows, m = [['Date','Details','Money in']], []
for i,(d0,_) in enumerate(real): rows.append([D(d0.year,d0.day,d0.month) if d0.day <= 12 else d0.strftime('%d/%m/%Y'),f'Sale {i+1}',100+i]); m.append([d0,100+i,'in'])
xlsx('L02_excel_swapped_dates.xlsx', {'Sales': rows})
case('L02','Boutique','L02_excel_swapped_dates.xlsx','Typed 05/01/2025 on an American-style computer: Excel stored 1 May. Dates from the 13th stayed as text',dict(kind='money_movements',moves=m,asks=['swapped']),G)

csv('L03_statement_over_new_year.csv', [['Statement period: 15 December 2024 to 14 January 2025'],['Date','Description','Debit','Credit','Balance'],['16 Dec','Opening balance','','','1000.00'],['20 Dec','Groceries','200.00','','800.00'],['31 Dec','Salary','','3000.00','3800.00'],['04 Jan','School fees','1500.00','','2300.00']])
case('L03','Consultant','L03_statement_over_new_year.csv','Dates without a year in a statement that crosses New Year',dict(kind='money_movements',opening=[[D(2024,12,16),1000]],moves=[[D(2024,12,20),200,'out'],[D(2024,12,31),3000,'in'],[D(2025,1,4),1500,'out']],alarms=False),G)

xlsx('L04_t_format_balance_sheet.xlsx', {'Balance sheet': [['Balance sheet as at 31 December 2025'],['Assets','K','Liabilities and capital','K'],['Delivery van',45000,'Bank loan',20000],['Stock',15000,'Capital',40000],['Total',60000,'Total',60000]]})
case('L04','Bakery','L04_t_format_balance_sheet.xlsx','Two-sided balance sheet: assets on the left, liabilities on the right',dict(kind='balances',balances=[['Delivery van',D(2025,12,31),45000,'ASSET'],['Stock',D(2025,12,31),15000,'ASSET'],['Bank loan',D(2025,12,31),20000,'LIABILITY'],['Capital',D(2025,12,31),40000,'EQUITY']],alarms=False),G)

xlsx('L05_trial_balance_one_column.xlsx', {'TB': [['Trial balance as at 30 June 2025'],['Account','Balance'],['Motor vehicle','30,000 Dr'],['Loan from bank','12,000 Cr'],['Capital','18,000 Cr']]})
case('L05','Bookkeeper','L05_trial_balance_one_column.xlsx','One balance column with Dr and Cr after each figure',dict(kind='balances',balances=[['Motor vehicle',D(2025,6,30),30000,'ASSET'],['Loan from bank',D(2025,6,30),12000,'LIABILITY'],['Capital',D(2025,6,30),18000,'EQUITY']],alarms=False),G)

wbk = Workbook(); ws = wbk.active; ws.title = 'Sales 2025'
for r0 in (['Date','Item','Qty','Price','Total'],[D(2025,1,2),'Soap',2,15,'=C2*D2'],[D(2025,1,3),'Rice',1,90,'=C3*D3']): ws.append(r0)
wbk.save(path('L06_formulas_without_results.xlsx'))
case('L06','Shop using a phone app export','L06_formulas_without_results.xlsx','Totals are formulas the file never calculated: must be pointed out, not read as empty',dict(moves=[],asks=['unread']),G)

pdf('L07_password.pdf', ['Statement'])
from reportlab.lib import pdfencrypt
SimpleDocTemplate(path('L07_password.pdf'), encrypt=pdfencrypt.StandardEncryption('1234', canPrint=0)).build([Paragraph('Account statement: secret', S['BodyText'])])
case('L07','Bank customer','L07_password.pdf','Bank PDF locked with a password: must say what to do',dict(refuse=True),G)

csv('L08_fee_inside_amount.csv', [['Date','Reference','Details','Amount','Fee','Balance'],['01/05/2025','a1','Received',1000,0,1000],['02/05/2025','a2','Sent to Joe',-105,5,895],['03/05/2025','a3','Sent to Ann',-210,10,685]])
case('L08','Mobile money user','L08_fee_inside_amount.csv','The fee is already inside the amount (the balance proves it), so it must not be charged twice',dict(kind='money_movements',moves=[[D(2025,5,1),1000,'in'],[D(2025,5,2),105,'out'],[D(2025,5,3),210,'out']],alarms=False),G)

docx('L09_two_tables_word.docx', [('Mumbwa Womens Club 2025'),'Money received',[['Date','From','Amount'],['02/02/2025','Subscriptions','K600'],['09/02/2025','Raffle','K350']],'Money spent',[['Date','Paid to','Amount'],['05/02/2025','Hall hire','K400'],['12/02/2025','Drinks','K95.50']]])
case('L09','Womens club','L09_two_tables_word.docx','Word report with money received in one table and money spent in the next; only the heading says which',dict(kind='money_movements',moves=[[D(2025,2,2),600,'in'],[D(2025,2,9),350,'in'],[D(2025,2,5),400,'out'],[D(2025,2,12),95.5,'out']]),G)

xlsx('L10_wide_days_attendance_pay.xlsx', {'Casuals May 2025': [['Casual workers May 2025'],['Name','1','2','3','4','5','Days','Rate','Pay'],['Moses','1','1','','1','1',4,50,200],['Peter','1','','1','1','',3,50,150]]})
case('L10','Building contractor','L10_wide_days_attendance_pay.xlsx','Attendance register: the 1s are days worked, not K1',dict(kind='parties',partyKind='employees',moves=[],parties=[['Moses',''],['Peter','']],asks=['payroll']),G)

xlsx('L11_expenses_by_month_across.xlsx', {'Expenses 2025': [['Household and shop expenses 2025'],['Expense','January','February','March'],['Rent',1500,1500,1500],['ZESCO',300,280,310],['Total',1800,1780,1810]]})
p = [[a,D(2025,i+1,[31,28,31][i]),v,'EXPENSE'] for a,vs in (('Rent',(1500,1500,1500)),('ZESCO',(300,280,310))) for i,v in enumerate(vs)]
case('L11','Shop owner','L11_expenses_by_month_across.xlsx','Expenses down, months across; no word on the page says "profit and loss"',dict(kind='period_totals',periods=p),G)

xlsx('L12_rent_roll.xlsx', {'Tenants': [['Flat','Tenant','Phone','Monthly rent','Paid','Balance'],['A1','Mr Zimba','0977111222',2500,2500,0],['A2','Ms Lungu','0966333444',2500,1000,1500]]})
case('L12','Landlord','L12_rent_roll.xlsx','Rent roll with no dates: tenants to add, arrears to point out',dict(kind='parties',parties=[['Mr Zimba','0977111222'],['Ms Lungu','0966333444']],asks=['owed']),G)

pdf('L13_receipt_book.pdf', ['<b>CHIPATA PHARMACY</b> - Receipts issued, November 2025',dict(rows=[['Receipt No','Date','Received from','For','Amount (ZMW)'],['0451','03/11/2025','Mrs Phiri','Medicine','185.00'],['0452','03/11/2025','Mr Nkhoma','Vitamins','92.50'],['0453','04/11/2025','Clinic','Bulk order','2,400.00'],['','','','TOTAL','2,677.50']],right=[4],widths=[70,75,120,110,90])])
case('L13','Pharmacy','L13_receipt_book.pdf','A list of receipts as a PDF; receipt numbers are not amounts',dict(kind='money_movements',moves=[[D(2025,11,3),185,'in'],[D(2025,11,3),92.5,'in'],[D(2025,11,4),2400,'in']],alarms=False),G)

xlsx('L14_petty_cash_imprest.xlsx', {'Petty cash': [['PETTY CASH BOOK - OCT 2025'],['Received','Date','Voucher','Details','Total paid','Postage','Cleaning','Travel'],[1000,D(2025,10,1),'','Imprest received'],['',D(2025,10,2),'V1','Soap and mop',85,'',85,''],['',D(2025,10,4),'V2','Taxi',60,'','',60],['',D(2025,10,7),'V3','Stamps and bus',45,15,'',30],[1000,'','','Totals',190,15,85,90]]})
case('L14','Office administrator','L14_petty_cash_imprest.xlsx','Textbook petty cash book: money in on the left, a total paid column, then the same money split by type',dict(kind='money_movements',moves=[[D(2025,10,1),1000,'in'],[D(2025,10,2),85,'out'],[D(2025,10,4),60,'out'],[D(2025,10,7),15,'out'],[D(2025,10,7),30,'out']],alarms=False),G)

xlsx('L15_customers_split_names.xlsx', {'Clients': [['Client list'],['First name','Surname','Cell','Email','Town'],['Natasha','Mwape','+260977888999','nm@example.com','Ndola'],['Isaac','Ngoma','0955 444 333','','Lusaka']]})
case('L15','Tailor','L15_customers_split_names.xlsx','First name and surname in separate columns',dict(kind='parties',partyKind='customers',parties=[['Natasha Mwape','0977888999'],['Isaac Ngoma','0955444333']]),G)

xlsx('L16_yes_no_paid.xlsx', {'Orders 2025': [['Orders 2025'],['Date','Customer','Order','Amount','Paid?'],[D(2025,3,1),'Mary','Cake',350,'Yes'],[D(2025,3,2),'John','Cake',500,'No'],[D(2025,3,3),'Esther','Buns',60,'yes']]})
case('L16','Home baker','L16_yes_no_paid.xlsx','A "Paid?" column with Yes and No: unpaid orders are not money received',dict(kind='money_movements',moves=[[D(2025,3,1),350,'in'],[D(2025,3,3),60,'in']]),G,answers=[{'issue':'direction:','pick':'Money in'}])

csv('L17_quoted_commas.csv', [['Date','Narration','Withdrawal','Deposit','Balance'],['02-Jan-25','PAYMENT TO "K&M", KITWE','1,250.00','','8,750.00'],['03-Jan-25','CHEQUE DEPOSIT, REF 77','','4,000.00','12,750.00']])
case('L17','Hardware','L17_quoted_commas.csv','Commas and quotes inside descriptions and amounts',dict(kind='money_movements',moves=[[D(2025,1,2),1250,'out'],[D(2025,1,3),4000,'in']],alarms=False),G)

xlsx('L18_quotation.xlsx', {'Quote': [['QUOTATION'],['Date: 05/11/2025','','Valid 30 days'],['Item','Qty','Unit price','Amount'],['Door frame',4,350,1400],['Labour',1,900,900],['','','Total',2300]]})
case('L18','Carpenter','L18_quotation.xlsx','A quotation is not money received: nothing may be posted to a wallet',dict(moves=[],asks=['kind:','type:','asof','accounts','wallet:']),G)

xlsx('L19_group_loans.xlsx', {'Loans 2025': [['VILLAGE BANKING LOANS 2025'],['Date','Member','Loan given','Loan repaid','Interest'],[D(2025,2,1),'Agnes',500,'',''],[D(2025,3,1),'Agnes','',500,50],[D(2025,3,1),'Ruth',800,'','']]})
case('L19','Village bank','L19_group_loans.xlsx','Loans given go out; repayments and interest come in',dict(kind='money_movements',moves=[[D(2025,2,1),500,'out'],[D(2025,3,1),500,'in'],[D(2025,3,1),50,'in'],[D(2025,3,1),800,'out']]),G)

r2_, m, end = stmt(30, 2200, 2025, 6)
pdf('L20_landscape_two_dates.pdf', ['<b>ZED BANK PLC</b>','Account 5550001112223 Currency ZMW',dict(rows=[['Txn Date','Value Date','Ref No','Description','Money Out','Money In','Running Balance']]+[[x[0].strftime('%d-%b-%Y'),x[0].strftime('%d-%b-%Y'),f'FT{25000+i}',x[1],k(x[2]) if x[2] else '',k(x[3]) if x[3] else '',k(x[4])] for i,x in enumerate(r2_)],right=[4,5,6],widths=[75,75,65,250,80,80,95])], wide=True, footer='Page {p} of 2', grid=False)
case('L20','Clinic','L20_landscape_two_dates.pdf','Landscape PDF with two date columns, reference numbers and dates like 01-Jun-2025',dict(kind='money_movements',moves=m,alarms=False),G)

# ═══ M. Lookalikes of real documents: the layouts that caused trouble in real files, with invented contents ═══════════
G = 'M. Lookalikes of real files'
r2_, m, end = stmt(24, 2200, 2025, 6)
xls('M01_bank_core_statement.xls', {'STATEMENT': [['','','ACCOUNT STATEMENT'],['From : Jun 01, 2025','','To: Jun 30, 2025','','','','Address:','PLOT 1 LUSAKA'],['Account Number:','','5550001112223','','','','Account Class:','451'],['Account Currency:','','ZMW'],['Current Book Balance:','',f'{end:.2f}','','','','Current Available Balance:',f'{end:.2f}'],['Transaction Details'],[],
  ['Branch Code','Branch Name','Txn Date','Value Date','Description','','','Drawer','Reference No',' DR/CR','Debit','Credit','Balance'],['','','','','--- Opening Balance ---','','','','','','0','0','2,200.00'],
  *[['099','EAST PARK BRANCH',x[0].strftime('%b %d, %Y'),x[0].strftime('%b %d, %Y'),x[1],'','',' ',f'099PSDC{i:06d}','D' if x[2] else 'C',f'{x[2] or 0:.2f}',f'{x[3] or 0:.2f}',f'{x[4]:,.2f}'] for i,x in enumerate(r2_)],
  ['','','','','--- Closing Balance ---','','','','','','0','0','1,234.00'],
  [],['Current Book Balance:','',f'{end:.2f}','','','','Current Available Balance:',f'{end:.2f}'],['Book Balance At:   Jun 30, 2025','',f'{end:.2f}','','','','Blocked Amount:','0'],['Date Last Debit','','Jun 17, 2025','','','','Date Last Credit:','Jun 27, 2025'],['Summary'],['','','Number','Amount'],['Total Debit Entries','','8','1931.90'],['Total Credit Entries','','16','2084.55'],['You can also bank with our agents at'],['','Filling station, Great North Road']]})
case('M01','School','M01_bank_core_statement.xls','Bank export with branch codes, blank merged columns, an out-of-date closing line, a balance panel above and below, totals and an agent list',dict(kind='money_movements',opening=[[None,2200]],moves=m,alarms=False),G)

inv = [[f'0{i%9+1}/09/2025','Invoice',str(3190+i),n,a,'Term 3','Baby Class',b,'School'] for i,(n,a,b) in enumerate([('Banda Mary',1400,0),('Zulu Peter',1400,200),('Phiri Joy',1500,1500),('Mwale Tom',1100,0)])]
xlsx('M02_quickbooks_invoice_list.xlsx', {'QuickBooks Import': [['TRANSACTION REPORT EXPORT'],['Sunrise School'],['All Dates'],[],['Date','Transaction type','No.','Customer','Amount','School Term','Class','Open balance','Fee Type'],*inv]})
case('M02','School','M02_quickbooks_invoice_list.xlsx','A list of invoices is not a list of payments: nothing may reach a wallet',dict(moves=[],asks=['status:']),G)

xlsx('M03_aged_receivables.xlsx', {'Class Detail': [['CLASS AGED RECEIVABLES'],['balances as at'],[],['Class','Transaction type','Customer','School Term','Amount','Balance','% paid'],['Baby Class','Invoice','Banda Mary','Term 2',1700,0,'100%'],['Baby Class','','Zulu Peter','Term 2',1500,380,'75%'],['Grade 1','','Phiri Joy','Term 2',1700,1700,'0%']]})
case('M03','School','M03_aged_receivables.xlsx','Who owes fees, by class, with percentages: people to add, not accounts',dict(kind='parties',parties=[['Banda Mary',''],['Zulu Peter',''],['Phiri Joy','']]),G)

xlsx('M04_inventory_register.xlsx', {'Inventory Register': [['','','INVENTORY REGISTER'],['Date','Product SKUs','Description','Product Category','Ref No.','Batch No.','Opening Inventory','Qty Received','Quantity Dispatched','Unit Cost','Total Cost'],[D(2025,3,6),'DR-001','Dresses','Made here','UNI',1,21,0,0,'',''],[D(2025,3,6),'CD-006','Cardigans','Made here','UNI',6,50,50,6,200,'']],
  'Summary': [['Inventory Summary'],['Product Category','Product SKUs','Opening Balance','Quantities Purchased','Quantities Sold','Closing Balance'],['Socks'],['4-5 Years','SK45',5,0,0,5],['6-7 Years','SK67',10,0,0,10],[],['Jerseys'],['4-5 Years','JS45',4,0,0,4]]})
case('M04','Uniform shop','M04_inventory_register.xlsx','Dated stock register: quantities and batch numbers are not kwacha; sizes repeat under each heading',dict(moves=[],products=[['Dresses',None],['Cardigans',None],['Socks 4-5 Years',None],['6-7 Years',None],['Jerseys 4-5 Years',None]]),G)

xlsx('M05_five_year_forecast.xlsx', {'Assumptions': [['KEY ASSUMPTIONS'],['Assumption','Value','Unit'],['Monthly price','K 100','K per month'],['Growth','30%','per quarter']],'P&L Projections': [['P&L PROJECTIONS'],['Line Item','2035','2036','2037'],['Subscriptions','K 168,000','K 385,200','K 548,400'],['Marketing','K 60,000','K 90,000','K 95,000'],['% margin','64%','77%','83%']]})
case('M05','Startup','M05_five_year_forecast.xlsx','A business plan forecast: none of it has happened',dict(moves=[],asks=['future:']),G)

xlsx('M06_payroll_workbook.xlsx', {'MASTER FILE': [[],['EMPLOYEE ID','First Name','Last Name','Full Name','Status','NRC','Monthly Salary','Staff Welfare Allowance','Responsibility Pay','Phone Number','Date of Joining'],['10200022010','Joseph','Zulu','JOSEPH ZULU','A','111111/11/1',3250,1250,2000,'0977000111',D(2019,1,5)],['10300032024','Ruth','Tembo','RUTH TEMBO','A','222222/22/1',2500,200,'','0966000222',D(2021,2,1)]],
  'Bonuses': [['December bonuses'],['EMPLOYEE ID','DATE','EMPLOYEE NAME','PURPOSE','Actual %','PAYROLL CHARGE'],['10200022010',D(2025,12,21),'JOSEPH ZULU','Bonus','100%',900],['10300032024',D(2025,12,21),'RUTH TEMBO','Bonus','93%',850]],
  'O.T. LOG': [['OVERTIME LOG SHEET'],['Employee ID','Date','EMPLOYEE NAME','TIME IN','TIME OUT','BASIC PAY','HOURS WORKED','OT PAY'],['10200022010',D(2025,12,14),'JOSEPH ZULU','8:30 AM','12:00 PM',2500,3.5,63.1]]})
case('M06','School','M06_payroll_workbook.xlsx','Payroll workbook with bonuses and overtime sheets: staff to add once, no money to post twice',dict(moves=[],balances=[],partyKind='employees',parties=[['JOSEPH ZULU','0977000111'],['RUTH TEMBO','0966000222']],asks=['payroll']),G)

save()
