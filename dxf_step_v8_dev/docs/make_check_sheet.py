# 規格票との照合用シート（Excel）を、同梱の規格マスターから作る。
# 使い方:
#   node dump_master.mjs > ../out/master.json
#   python3 -I make_check_sheet.py
# 出力: 規格マスター照合シート.xlsx（このフォルダ）
import json, os, math
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import CellIsRule
from openpyxl.utils import get_column_letter

HERE = os.path.dirname(os.path.abspath(__file__))
M = json.load(open(os.path.join(HERE, '..', 'out', 'master.json'), encoding='utf-8'))
EX = json.load(open(os.path.join(HERE, '..', 'master', 'extracted.json'), encoding='utf-8'))

FONT = 'Yu Gothic'
f_base = Font(name=FONT, size=10)
f_bold = Font(name=FONT, size=10, bold=True)
f_title = Font(name=FONT, size=14, bold=True)
f_head = Font(name=FONT, size=10, bold=True, color='FFFFFF')
fill_head = PatternFill('solid', fgColor='44546A')
fill_in = PatternFill('solid', fgColor='FFFF00')     # 記入する欄
fill_grp = PatternFill('solid', fgColor='D9E1F2')
fill_ok = PatternFill('solid', fgColor='C6EFCE')
fill_ng = PatternFill('solid', fgColor='FFC7CE')
thin = Side(style='thin', color='999999')
border = Border(left=thin, right=thin, top=thin, bottom=thin)
center = Alignment(horizontal='center', vertical='center', wrap_text=True)
left = Alignment(horizontal='left', vertical='center', wrap_text=True)
CHOICES = ['OK', '相違', '未確認']

def find(std, rating, size, facing):
    for m in M:
        if (m['standard'], m['rating'], m['nominalSize'], m['facing']) == (std, rating, size, facing):
            return m
    raise KeyError((std, rating, size, facing))

wb = Workbook()
guide = wb.active
guide.title = '使い方'
SHEETS = []   # (シート名, 確認列の範囲, 優先度, 突き合わせ状況)

def make_sheet(name, title, source, status, note, headers, widths, rows, formats, group_row=None, input_cols=()):
    ws = wb.create_sheet(name)
    ncol = len(headers)
    last = get_column_letter(ncol)
    def info(r, label, text, height):
        ws.cell(r, 1, label).font = f_bold
        ws.cell(r, 1).alignment = left
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=ncol)
        c = ws.cell(r, 2, text); c.font = f_base; c.alignment = left
        per_line = sum(widths[1:]) / 2.2          # 1行に入るおよその文字数（全角換算）
        ws.row_dimensions[r].height = max(height, 15 * math.ceil(len(text) / per_line) + 4)
    ws.merge_cells(f'A1:{last}1')
    ws['A1'] = title; ws['A1'].font = f_title; ws.row_dimensions[1].height = 24
    info(2, '出典', source, 44)
    info(3, '突き合わせ状況', status, 30)
    info(4, '注記', note, 58)
    # 記入欄
    ws.cell(5, 1, '照合した規格票').font = f_bold
    ws.merge_cells(start_row=5, start_column=2, end_row=5, end_column=4)
    ws.cell(5, 5, '確認者').font = f_bold
    ws.merge_cells(start_row=5, start_column=6, end_row=5, end_column=7)
    ws.cell(5, 8, '確認日').font = f_bold
    ws.merge_cells(start_row=5, start_column=9, end_row=5, end_column=10)
    for col in (2, 3, 4, 6, 7, 9, 10):
        ws.cell(5, col).fill = fill_in; ws.cell(5, col).border = border
    ws.cell(5, 9).number_format = 'yyyy-mm-dd'
    for col in (1, 5, 8): ws.cell(5, col).alignment = left
    # 表
    hr = 9 if group_row else 8
    first = hr + 1
    lastrow = hr + len(rows)
    chk = get_column_letter(ncol - 1)
    rng = f'{chk}{first}:{chk}{lastrow}'
    ws.cell(6, 1, '集計').font = f_bold
    for i, ch in enumerate(CHOICES):
        ws.cell(6, 2 + i * 2, ch).font = f_bold
        ws.cell(6, 2 + i * 2).alignment = center
        c = ws.cell(6, 3 + i * 2, f'=COUNTIF({rng},"{ch}")'); c.font = f_base; c.number_format = '0" 件"'; c.alignment = center
    if group_row:
        for (c1, c2, text) in group_row:
            ws.merge_cells(start_row=hr - 1, start_column=c1, end_row=hr - 1, end_column=c2)
            c = ws.cell(hr - 1, c1, text); c.font = f_bold; c.fill = fill_grp; c.alignment = center
            for col in range(c1, c2 + 1): ws.cell(hr - 1, col).border = border
    for i, h in enumerate(headers, 1):
        c = ws.cell(hr, i, h); c.font = f_head; c.fill = fill_head; c.alignment = center; c.border = border
        ws.column_dimensions[get_column_letter(i)].width = widths[i - 1]
    ws.row_dimensions[hr].height = 44
    for r, row in enumerate(rows, first):
        for i, v in enumerate(row, 1):
            c = ws.cell(r, i, v); c.font = f_base; c.border = border
            c.alignment = left if i == ncol else center
            if formats[i - 1]: c.number_format = formats[i - 1]
        ws.cell(r, ncol - 1).fill = fill_in
        ws.cell(r, ncol).fill = fill_in
        for ic in input_cols: ws.cell(r, ic).fill = fill_in   # 規格票の値を記入する欄
    dv = DataValidation(type='list', formula1='"' + ','.join(CHOICES) + '"', allow_blank=False)
    dv.error = 'OK / 相違 / 未確認 のいずれかを選んでください'; dv.errorTitle = '入力値'
    ws.add_data_validation(dv); dv.add(rng)
    ws.conditional_formatting.add(rng, CellIsRule(operator='equal', formula=['"OK"'], fill=fill_ok))
    ws.conditional_formatting.add(rng, CellIsRule(operator='equal', formula=['"相違"'], fill=fill_ng))
    ws.freeze_panes = ws.cell(first, 2)
    ws.page_setup.orientation = 'landscape'; ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1; ws.page_setup.fitToHeight = 1   # 1シート = A4横 1枚
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = f'{hr}:{hr}'
    ws.oddFooter.center.text = f'{name}  &P / &N'
    return ws, rng

NOTE_COMMON = '規格票と見比べ、合っていれば「確認」を OK に、違っていれば 相違 にして「相違の内容・メモ」に規格票の値を書く。'

# ---- JIS
JIS_STATUS = {
    '5K': ('低', '別資料（wermac.org の JIS 5K 表・座寸法表）と全サイズ一致。V8.4 までの同梱値とも一致。'),
    '10K': ('高', '座径 g・座高さ f だけ別資料（wermac.org）と一致。wermac.org の JIS 10K 表とは 17 か所で不一致（同表の誤記とみられる。注記の箇所を先に確認）。閉止フランジ厚さは未登録。'),
    '16K': ('低', '別資料（wermac.org の JIS 16K 表・座寸法表）と全サイズ一致（V8.6 で確認）。'),
    '20K': ('低', '別資料（wermac.org の JIS 20K 表・座寸法表）と全サイズ一致（V8.8 で確認）。'),
}
JIS_BLIND_NOTE = {
    '5K': '閉止フランジ厚さは wermac.org の JIS 5K 表の T1 列（Thickness min of blind flange）。',
    '16K': '閉止フランジ厚さは wermac.org の JIS 16K 表の T1 列（Thickness min of blind flange）。',
    '10K': '閉止フランジ厚さは未登録（黄色の欄に規格票の値を記入）。参考: 不採用とした wermac.org の表では 10A〜500A が t と同じ、550A=34、600A=36。'
           ' wermac.org の表との不一致（本表/wermac）: 25A 外径 125/110、40A・50A 厚さ 16/18、125A 外径 250/230、175A 外径 305/300・中心円径 265/270・穴数 12/8、225A 穴径 23/25、'
           '300A 中心円径 400/410・穴数 16/12、400A 外径 560/520・中心円径 510/515、450A 外径 620/570、500A 外径 675/575、550A 中心円径 680/675・穴数 20/24、600A 外径 795/735。',
    '20K': '閉止フランジ厚さは wermac.org の JIS 20K 表の T1 列（Thickness min of blind flange）。600A だけフランジ厚さ t（54）と異なる（56）ので、規格票で確認すること。',
}
for K in ['5K', '10K', '16K', '20K']:
    sizes = [m['nominalSize'] for m in M if m['standard'] == 'JIS' and m['rating'] == K and m['facing'] == 'RF']
    rows = []
    for s in sizes:
        rf = find('JIS', K, s, 'RF'); ff = find('JIS', K, s, 'FF')
        for k in ('pipeOD', 'od', 'pcd', 'boltCount', 'boltHoleDia', 'boltSize', 'thickness', 'blindThickness'):
            assert rf[k] == ff[k], (K, s, k)
        rows.append([s, rf['pipeOD'], rf['od'], rf['thickness'], rf['rfHeight'], rf['rfDia'], rf['pcd'], rf['boltCount'], rf['boltHoleDia'], rf['boltSize'], rf['blindThickness'], '未確認', None])
    registered = all(r[10] is not None for r in rows)
    assert registered or all(r[10] is None for r in rows), K
    prio, status = JIS_STATUS[K]
    name = f'JIS {K}'
    ws, rng = make_sheet(name, f'JIS B 2220:2012 鋼製管フランジ  呼び圧力 {K}  基準寸法（単位 mm）',
        find('JIS', K, sizes[0], 'RF')['sourceRef'].split('／照合')[0], status,
        '全面座 (FF) と大平面座 (RF) で共通の行。FF では f・g を使わない。厚さ t は座高さ f を含む（3D では RF の円盤部を t−f で作る）。' + JIS_BLIND_NOTE[K] + NOTE_COMMON,
        ['呼び径', '鋼管の外径', '外径 D', '厚さ t', '座高さ f', '座径 g', '中心円径 C', 'ボルト穴 数', 'ボルト穴 径 h', 'ボルトのねじ', '閉止フランジ 厚さ' if registered else '閉止フランジ 厚さ（記入）', '確認', '相違の内容・メモ'],
        [9, 10, 9, 9, 9, 9, 11, 9, 9, 12, 12, 10, 34], rows,
        [None, '0.0', None, None, None, None, None, None, None, None, None, None, None],
        input_cols=() if registered else (11,))
    SHEETS.append((name, rng, prio, status))

# ---- JPI
JPI_STATUS = ('高', 'JPI の資料は出典1社（日本語版と英語版の一致）のみ。ASME の inch 表とは穴数が全サイズ一致、中心円径・厚さ・座径の差 0.2mm 以下。')
for cl in ['150', '300']:
    recs = [m for m in M if m['standard'] == 'JPI' and m['rating'] == cl + '#']
    rows = []
    for a, b in zip(recs[0::2], recs[1::2]):
        assert a['nominalSize'].endswith('A') and b['nominalSize'].endswith('B')
        for k in ('pipeOD', 'od', 'pcd', 'boltCount', 'boltHoleDia', 'boltSize', 'thickness', 'rfDia', 'rfHeight', 'blindThickness'):
            assert a[k] == b[k], (cl, a['nominalSize'], k)
        rows.append([a['nominalSize'], b['nominalSize'], a['pipeOD'], a['od'], a['thickness'], a['rfDia'], a['pcd'], a['boltCount'], a['boltHoleDia'], a['boltSize'], a['blindThickness'], '未確認', None])
    name = f'JPI {cl}'
    ws, rng = make_sheet(name, f'JPI-7S-15-2011 石油工業用フランジ  クラス{cl}（平面座 RF）（単位 mm）',
        recs[0]['sourceRef'].split('／照合')[0], JPI_STATUS[1],
        '厚さ Q は「遊合形以外」の列で、平面座の高さを含まない（3D では Q の上に座 2mm を足す）。座の高さは出典の図に 2mm と 1.6mm の両方があり、座寸法の図に合わせて 2mm とした。A 呼称・B 呼称のどちらでも同じ寸法で登録。閉止フランジ（ブラインド形）の厚さは Q と同じ値で登録（表の見出しが「遊合形以外」で、図のブラインド形の厚さも Q）。' + NOTE_COMMON,
        ['呼び径 A', '呼び径 B', 'ハブ先の径 H', '外径 O', '厚さ Q', '平面座の径 R', '中心円径 C', 'ボルト穴 数 N', 'ボルト穴 径 d', 'ボルト（メートルねじ）', '閉止フランジ 厚さ', '確認', '相違の内容・メモ'],
        [9, 9, 10, 9, 9, 11, 11, 9, 9, 13, 12, 10, 34], rows,
        [None, None, '0.0', None, '0.0', '0.0', '0.0', None, None, None, '0.0', None, None])
    SHEETS.append((name, rng, JPI_STATUS[0], JPI_STATUS[1]))

# ---- ASME（inch の出典値と、mm 換算の式）
ASME_STATUS = {
    '150': ('低', '別資料（wermac.org の ASME B16.5 Class 150 inch 表）と 外径・厚さ・中心円径・穴数・穴径 が全サイズ一致。'),
    '300': ('高', 'ASME の資料は出典1サイトのみ。JPI クラス300 とは穴数が全サイズ一致、中心円径・厚さ・座径の差 0.2mm 以下。'),
}
for cl in ['150', '300']:
    recs = [m for m in M if m['standard'] == 'ASME' and m['rating'] == cl + '#']
    src = EX['texasflange_in'][cl]
    rows = []
    hr = 9
    for i, m in enumerate(recs):
        r = hr + 1 + i
        nps = m['nominalSize'][:-1]
        s = src[nps.replace('-', ' ')]
        rows.append([m['nominalSize'], s['pipeOD'], s['od'], s['t'], s['R'], s['pcd'], s['n'], s['h'], m['boltSize'],
                     f'=ROUND(B{r}*25.4,1)', f'=ROUND(C{r}*25.4,1)', f'=ROUND(D{r}*25.4,1)', f'=ROUND(E{r}*25.4,1)', f'=ROUND(F{r}*25.4,1)', f'=ROUND(H{r}*25.4,1)', f'=ROUND(D{r}*25.4,1)',
                     '未確認', None])
        assert m['blindThickness'] == m['thickness'], m['id']
    name = f'ASME {cl}'
    ws, rng = make_sheet(name, f'ASME B16.5 Class {cl}（平面座 RF）  出典の inch 値と、ツールに登録した mm 値',
        recs[0]['sourceRef'].split('／照合')[0], ASME_STATUS[cl][1],
        'mm の列は inch の列×25.4 を 0.1mm に丸めた式（ツールの登録値と同じ計算）。ASME の mm 表は外径などを別の丸め方にしているため、外径で最大 2.5mm、穴径で最大 0.6mm 違う。厚さ T は平面座の高さを含まない（3D では T の上に座 1.6mm を足す）。出典に版の記載なし。ボルト径は「穴径 − 1/8 in」（出典の注記）。閉止フランジの厚さは T と同じ値で登録（出典ページの定義で、閉止フランジに当たる厚さの列は T）。' + NOTE_COMMON,
        ['NPS', 'ハブ先の径 H', '外径 O', '厚さ T', 'RF 径 R', '中心円径', 'ボルト穴 数', 'ボルト穴 径', 'ボルト径', '管外径', '外径', '厚さ', 'RF 径', '中心円径', 'ボルト穴 径', '閉止フランジ 厚さ', '確認', '相違の内容・メモ'],
        [9, 9, 8, 8, 8, 9, 8, 8, 9, 9, 8, 8, 8, 9, 8, 10, 10, 30], rows,
        [None, '0.00', '0.00', '0.00', '0.00', '0.00', None, '0.00', None, '0.0', '0.0', '0.0', '0.0', '0.0', '0.0', '0.0', None, None],
        group_row=[(2, 8, '出典の値（inch）'), (10, 16, 'ツールの登録値（mm）＝ inch × 25.4')])
    SHEETS.append((name, rng, ASME_STATUS[cl][0], ASME_STATUS[cl][1]))

# ---- 使い方シート
g = guide
g.column_dimensions['A'].width = 14; g.column_dimensions['B'].width = 10
for col in 'CDE': g.column_dimensions[col].width = 10
g.column_dimensions['F'].width = 90
g['A1'] = 'フランジ規格マスター 照合シート（dxf_step_v8 V8.8 同梱 304 件）'; g['A1'].font = f_title
lines = [
    'このブックは、ツールに同梱した規格マスターの値を、規格票（JIS B 2220 / JPI-7S-15 / ASME B16.5）と見比べて確認するためのものです。',
    '値はすべて公開資料の寸法表から機械的に転記したもので、規格票そのものとの照合はまだ行っていません。',
    '記入するのは黄色のセルだけです: 各シート上部の「照合した規格票（版）・確認者・確認日」と、各行の「確認」「相違の内容・メモ」。',
    '「確認」はリストから OK / 相違 / 未確認 を選びます。相違のときは、規格票の値を「相違の内容・メモ」に書いてください（下の記入例）。',
    '相違が見つかった値は、ツールの「規格マスター」で CSV を書き出し、該当行を直して取り込めば差し替えられます（出典欄に規格票の名称と版を書くこと）。',
    '優先度「高」は、別の資料との突き合わせができていない規格です。先に確認することをおすすめします。',
    '「閉止フランジ 厚さ」の列は、閉止板（ブラインドフランジ）を付けるときに使う厚さです。JIS 10K は未登録なので、規格票の値を黄色の欄に記入し、CSV の blindThickness 列に登録してください。',
]
for i, t in enumerate(lines, 3):
    g.merge_cells(start_row=i, start_column=1, end_row=i, end_column=6)
    c = g.cell(i, 1, t); c.font = f_base; c.alignment = left; g.row_dimensions[i].height = 18 * math.ceil(len(t) / 85)
r0 = 11
g.cell(r0, 1, '記入例').font = f_bold
for i, h in enumerate(['呼び径', '確認', '相違の内容・メモ'], 1):
    c = g.cell(r0 + 1, [1, 2, 3][i - 1], h); c.font = f_head; c.fill = fill_head; c.alignment = center; c.border = border
g.merge_cells(start_row=r0 + 1, start_column=3, end_row=r0 + 1, end_column=6)
for k, (a, b, c_) in enumerate([('100A', 'OK', None), ('125A', '相違', '例: 厚さ t  規格票 22 / 本表 20（JIS B 2220:2012 表○）')]):
    rr = r0 + 2 + k
    g.cell(rr, 1, a); g.cell(rr, 2, b); g.cell(rr, 3, c_)
    g.merge_cells(start_row=rr, start_column=3, end_row=rr, end_column=6)
    for col in (1, 2, 3):
        cc = g.cell(rr, col); cc.font = f_base; cc.border = border; cc.alignment = left if col == 3 else center
    g.cell(rr, 2).fill = fill_ok if b == 'OK' else fill_ng
g.cell(r0 + 4, 1, '※ 記入例の値は書き方の見本で、実際の寸法ではありません。').font = f_base
r1 = r0 + 6
g.cell(r1, 1, '進み具合').font = f_bold
for i, h in enumerate(['シート', '優先度', 'OK', '相違', '未確認', '突き合わせ状況（作成時点）'], 1):
    c = g.cell(r1 + 1, i, h); c.font = f_head; c.fill = fill_head; c.alignment = center; c.border = border
for k, (name, rng, prio, status) in enumerate(SHEETS):
    rr = r1 + 2 + k
    ref = f"'{name}'!" + '$' + rng.replace(':', ':$').replace(rng.split(':')[0][0], rng.split(':')[0][0] + '$', 1)
    # 例: 'JIS 5K'!$K$9:$K$32
    col = ''.join(ch for ch in rng.split(':')[0] if ch.isalpha()); a, b = [''.join(ch for ch in x if ch.isdigit()) for x in rng.split(':')]
    ref = f"'{name}'!${col}${a}:${col}${b}"
    vals = [name, prio] + [f'=COUNTIF({ref},"{ch}")' for ch in CHOICES] + [status]
    for i, v in enumerate(vals, 1):
        c = g.cell(rr, i, v); c.font = Font(name=FONT, size=10, color='008000') if 3 <= i <= 5 else f_base
        c.border = border; c.alignment = left if i == 6 else center
    g.row_dimensions[rr].height = 30
rt = r1 + 2 + len(SHEETS)
g.cell(rt, 1, '合計').font = f_bold; g.cell(rt, 1).border = border; g.cell(rt, 1).alignment = center
g.cell(rt, 2).border = border
for i in (3, 4, 5):
    L = get_column_letter(i)
    c = g.cell(rt, i, f'=SUM({L}{r1 + 2}:{L}{rt - 1})'); c.font = f_bold; c.border = border; c.alignment = center
g.cell(rt, 6, 'JIS は FF・RF 共通で1行、JPI は A・B 呼称共通で1行のため、行数は登録 304 件より少ない').font = f_base
g.cell(rt, 6).border = border; g.cell(rt, 6).alignment = left
g.page_setup.orientation = 'landscape'; g.page_setup.fitToWidth = 1; g.page_setup.fitToHeight = 1
g.sheet_properties.pageSetUpPr.fitToPage = True

out = os.path.join(HERE, '規格マスター照合シート.xlsx')
wb.save(out)
print('saved', out, [(n, r) for n, r, _, _ in SHEETS])
