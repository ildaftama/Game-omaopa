"""Read the owner's PESANAN workbook; publish aggregate cake counts only."""
import collections,datetime as dt,hashlib,io,json,posixpath,re,sys,urllib.request,zipfile
from pathlib import Path
import xml.etree.ElementTree as ET
from pcs_order_rules import date_header,resolve_date,outlet,mini,chiffon
from pcs_written_qty import core as written_core, chiffon_cell, chiffon_text, mini_cell, clean, item_lines, count

PRODUCTS=['Ogura Cheese','Ogura Chocolate','Malmil Cheese','Malmil Chocolate','Mini Ogura - Cheese','Mini Ogura - Choco','Mini Ogura - Durian','Cisfon - Keju','Cisfon - Ekstra Keju','Cisfon - Butter','Cisfon Lite - Ekstra Keju','Cisfon Lite - Keju']
NS={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
def read_workbook(data,tab='PESANAN',start=5577):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        shared=[]
        if 'xl/sharedStrings.xml' in z.namelist():
            for _,e in ET.iterparse(z.open('xl/sharedStrings.xml'),events=['end']):
                if e.tag.endswith('}si'):shared.append(''.join(t.text or '' for t in e.findall('.//s:t',NS)));e.clear()
        workbook=ET.fromstring(z.read('xl/workbook.xml'));s=next((s for s in workbook.findall('s:sheets/s:sheet',NS)if s.attrib['name']==tab),None)
        if s is None:raise ValueError('Tab PESANAN tidak ditemukan.')
        rel=s.attrib['{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id']
        target=next(r.attrib['Target']for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))if r.attrib['Id']==rel)
        path=target.lstrip('/')if target.startswith('/')else posixpath.normpath('xl/'+target)
        rows=[]
        for _,e in ET.iterparse(z.open(path),events=['end']):
            if not e.tag.endswith('}row'):continue
            rn=int(e.attrib['r'])
            if rn<start:e.clear();continue
            row={'row':rn}
            for c in e.findall('s:c',NS):
                letters=re.match(r'[A-Z]+',c.attrib['r'])[0];col=0
                for a in letters:col=col*26+ord(a)-64
                col-=1
                # Do not read name or contact columns B/C.
                if col not in [0,3,4,5,6,7,8,9,10,11,13,14]:continue
                v=c.find('s:v',NS);v=v.text if v is not None else None;typ=c.attrib.get('t')
                if typ=='s':v=shared[int(v)]if v is not None else None
                elif typ=='inlineStr':v=''.join(t.text or ''for t in c.findall('.//s:t',NS))
                elif typ=='e':v=None
                elif v is not None:
                    try:v=float(v);v=int(v)if v.is_integer()else v
                    except ValueError:pass
                if v is not None:row[str(col)]={'value':v}
            if len(row)>1:rows.append(row)
            e.clear()
        if not rows:raise ValueError('Sheet tidak memiliki baris pesanan.')
        return rows

def val(r,col):return r.get(str(col),{}).get('value')
def fingerprint(r):
    # A changed receipt must not inherit an old manual exception by row number.
    values=[val(r,c)for c in [3,10,11,13]]
    return hashlib.sha256(json.dumps(values,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
def integer(v):
    if isinstance(v,(int,float))and not isinstance(v,bool)and v>=0 and v==int(v):return int(v)
    if isinstance(v,str)and re.fullmatch(r'\s*\d+\s*(?:pcs?)?\s*',v,re.I):return int(re.search(r'\d+',v)[0])
    return None

def text_core(text,family,flavor):
    found=[];mentioned=False
    for line in text.lower().splitlines():
        if family not in line or 'mini' in line:continue
        if re.match(r'\s*[*_ -]*(topping|harga|catatan|note|keterangan|total)\b',line):continue
        # Base flavor follows the cake family. A chocolate topping on a cheese
        # cake is not a chocolate cake; never match flavor anywhere in the line.
        base=re.search(r'\b'+family+r'\s+(cheese|chesee|ches|keju|cis|choco(?:late)?|coklat|cokelat|cho)\b',line)
        if not base:return None
        base_flavor='cheese'if base[1]in ['cheese','chesee','ches','keju','cis']else'choco'
        wanted='cheese'if 'cheese'in flavor else'choco'
        if base_flavor!=wanted:continue
        if re.search(r'\b(free|gratis)\b',line):continue
        mentioned=True
        # Explicit quantity only, never price / average price.
        clean=re.sub(r'^\s*(?:\d+[.)]\s*|[-*•_]+\s*)','',line)
        patterns=[r'^\s*(\d{1,3})\s*(?:pcs?\s+)?'+family,r'\b'+family+r'.*?\(\s*(\d{1,3})\s*(?:pcs?)?\s*\)',r'\b'+family+r'.*?[:=]\s*(\d{1,3})\s*pcs?\b',r'\b'+family+r'.*?\b(\d{1,3})\s*pcs?\b']
        candidates=[]
        for p in patterns:
            m=re.search(p,clean)
            if m:candidates.append(int(m[1]))
        if candidates and len(set(candidates))==1:found.append(candidates[0])
        else:return None
    return sum(found)if found else None if mentioned else 0

def text_chiffon(text):
    result=[0]*5;found=False
    for line in text.lower().splitlines():
        if not re.search(r'chiff?on|cis[fs]on',line)or'mini'in line:continue
        if re.match(r'\s*[*_ -]*(total|harga|catatan|note|keterangan)\b',line):continue
        found=True;lite='lite'in line;extra=bool(re.search(r'\b(extra|ekstra|double)\b',line))
        kind=3 if lite and extra else 4 if lite and re.search(r'keju|cheese',line)else 1 if extra else 2 if 'butter'in line else 0 if re.search(r'keju|cheese',line)else None
        head=re.split(r'@|[�×]|\s[xX]\s|\brp\b|[=:]',line)[0]
        # Parenthesized, leading, or trailing written PCS; no monetary division.
        numbers=re.findall(r'(?<![\d.,])(\d{1,3})(?![\d.,])',head)
        q=int(numbers[0])if len(numbers)==1 else None
        if kind is None or q is None:
            for i in ([3,4]if lite else[0,1,2]):result[i]=None
        elif result[kind]is not None:result[kind]+=q
    return result if found else None

def quantities(r):
    q=[val(r,c)for c in range(4,10)];q=[None if isinstance(v,str)and not v.strip()else v for v in q];text=str(val(r,3)or'');result=[]
    normalized=clean(text)
    # Repair an unambiguous wrong quantity column using the written cake family.
    if q[4]is None and q[5]is not None and 'mini'in normalized and 'chiffon'not in normalized:
        if isinstance(q[5],(int,float))or re.search(r'mix|durian|full\s+(?:cheese|choco)',clean(q[5])):q[4],q[5]=q[5],None
    elif q[5]is None and isinstance(q[4],str)and re.search(r'chiffon|classic|lite|butter',clean(q[4]))and 'mini'not in normalized:q[4],q[5]=None,q[4]
    for i in range(4):
        n=integer(q[i]);family='ogura'if i<2 else'malmil'
        result.append(n if n is not None else written_core(text,family)[i%2])
    for offset,family in [(0,'ogura'),(2,'malmil')]:
        supplied=[integer(q[offset+j])for j in range(2)];items=list(item_lines(text,family));written=[count(line,family)for line in items if 'mini'not in line]
        if any(v is not None for v in supplied)and written and all(v is not None for v in written)and sum(written)==sum(v or 0 for v in supplied):
            for j in range(2):
                if supplied[j]is None and result[offset+j]is None:result[offset+j]=0
    explicit_mini=mini_cell(q[4],text)
    m=mini(q[4],text)
    if not m and 'mini' in text.lower():
        lines='\n'.join(l for l in text.splitlines()if 'mini' in l.lower())
        explicit=re.search(r'(\d+)\s*(box|boks|pack|pac|pcs?)\b',lines,re.I)
        if explicit:m=mini(explicit[0],lines)
    if explicit_mini is None and isinstance(q[4],str)and len(re.findall(r'\d+',q[4]))>1:m=None
    result.extend(explicit_mini if explicit_mini is not None else [m['composition'].get(k,0)for k in ['cheese','choco','durian']]if m and m.get('composition')and sum(m['composition'].values())==m['quantity']else[None]*3 if m or q[4]or 'mini'in text.lower()else[0]*3)
    column_chiffon=chiffon_cell(q[5])
    c=chiffon(q[5])
    if column_chiffon is not None:result.extend(column_chiffon)
    elif c and c.get('complete'):result.extend(c['products'].get(k,0)for k in PRODUCTS[7:])
    else:
        written=chiffon_text(text,integer(q[5]))
        result.extend(written if written is not None else[None]*5 if c else[0]*5)
    return result

# Owner 2026-12-01: mulai Desember 2026 web (POS CS) menjadi alat input; sheet PESANAN dipakai untuk
# mencocokkan dan ditampilkan di web. Rincian per pesanan sejak tanggal ini dikumpulkan TERPISAH
# (tidak masuk pcs-orders.json yang bisa terbit publik) dan dikirim ke Firestore privat oleh cs-sheet-sync.mjs.
SHEET_FROM='2026-12-01'
SHEET_ORDERS=[]
def sheet_item(r,date,channel,oid,q,text,status):
    if date<SHEET_FROM:return
    tot=integer(val(r,11))
    SHEET_ORDERS.append({'k':fingerprint(r)[:16],'date':date,'outlet':'pabrik' if channel=='factory' else (oid or ''),'channel':channel,'qty':q,'text':text.strip()[:400],'total':tot,'status':status.strip()[:60]})
def aggregate(rows,reviews=None):
    reviews=reviews or {};groups=[];current=None;SHEET_ORDERS.clear()
    for r in rows:
        header=date_header(r)
        if header:groups.append(header);current=header
        if str(val(r,3)or'').strip()and current:current['orders'].append(r)
    dates=set();blocked=set();days={};factory={};previous=None;excluded=0;unresolved=0
    for i,g in enumerate(groups):
        following=next((x['raw']for x in groups[i+1:i+4]if x['raw']),None)
        date,method,_=resolve_date(g,previous,following)
        if not date:unresolved+=len(g['orders']);continue
        previous=date;date=date.isoformat();dates.add(date)
        for r in g['orders']:
            review=reviews.get(fingerprint(r),{});text=str(val(r,3)or'');status=str(val(r,13)or'')
            non_sale=review.get('nonSale')or(bool(re.search(r'adjust.{0,25}admin|admin.{0,25}adjust|kue.{0,15}adjust|kue\s+kompensasi|adjust\s+pabrik|dibayar\s+marketing',text+' '+status,re.I))and integer(val(r,11))is None and not re.search(r'\b(lunas|dp)\b',status,re.I))
            if non_sale or review.get('excludeFromOutlet'):excluded+=1;continue
            channel,oid,_=outlet(val(r,10))
            if channel=='unallocated' and not val(r,10):
                pickup=re.search(r'(?im)^\s*[*_ ]*outlet\s+pengambilan\s*:\s*([^\n]+)',text)
                if pickup:channel,oid,_=outlet(pickup[1])
            if review.get('outletId'):channel='outlet';oid=review['outletId']
            # Pesanan untuk pabrik (owner 2026-11-10): tidak masuk outlet mana pun, tapi tetap
            # harus diproduksi -> direkap terpisah di factoryDays (jumlah kue per tanggal saja).
            if channel!='outlet' and not review.get('outletId') and re.search(r'(?i)\b(?:untuk|ambil|diambil|pengambilan|kirim|dikirim|antar)\s+(?:di\s+|ke\s+)?pabrik\b',text):channel='factory'
            if channel=='factory':
                f=factory.setdefault(date,{'date':date,'qty':[0]*12,'knownQty':[0]*12,'orders':0,'unresolved':0});f['orders']+=1
                fq=quantities(r)
                if re.search(r'\b(refund|batal|cancel)\b',status,re.I)and not review.get('refundReconciled'):fq=[None]*12
                if any(v is None for v in fq):f['unresolved']+=1
                sheet_item(r,date,channel,oid,fq,text,status)
                for p,v in enumerate(fq):
                    if v is None:f['qty'][p]=None
                    elif f['qty'][p]is not None:f['qty'][p]+=v
                    if v is not None:f['knownQty'][p]+=v
            if channel in ['factory','external']:excluded+=1;continue
            if channel!='outlet':
                if channel!='external':sheet_item(r,date,channel,oid,quantities(r),text,status)
                blocked.add(date);unresolved+=1;continue
            key=(date,oid);d=days.setdefault(key,{'date':date,'id':oid,'qty':[0]*12,'knownQty':[0]*12,'frequency':[0]*12,'orders':0,'unresolved':0});d['orders']+=1
            q=quantities(r)
            if re.search(r'\b(refund|batal|cancel)\b',status,re.I)and not review.get('refundReconciled'):q=[None]*12
            if any(v is None for v in q):d['unresolved']+=1
            sheet_item(r,date,channel,oid,q,text,status)
            for p,v in enumerate(q):
                if v is None:d['qty'][p]=None
                elif d['qty'][p]is not None:d['qty'][p]+=v
                if v is not None:d['knownQty'][p]+=v
                if v is not None and v>0:d['frequency'][p]+=1
    if unresolved>max(100,len(rows)//5):raise ValueError('Struktur atau tanggal pesanan berubah; hasil lama dipertahankan.')
    return {'schemaVersion':1,'updatedAt':dt.datetime.now(dt.timezone.utc).isoformat(),'products':PRODUCTS,'coveredDates':sorted(dates),'blockedDates':sorted(blocked),'days':sorted(days.values(),key=lambda r:(r['date'],r['id'])),'factoryDays':sorted(factory.values(),key=lambda r:r['date']),'excludedRecords':excluded,'unresolvedRecords':unresolved}

def fetch_source(config):
    s=next(s for s in config['sources']if s['key']=='orders');m=re.fullmatch(r'https://docs\.google\.com/spreadsheets/d/([A-Za-z0-9_-]+)(?:/.*)?',s['url'])
    if not m or s.get('tab')!='PESANAN':raise ValueError('Sumber pesanan harus Google Sheets dengan tab PESANAN.')
    request=urllib.request.Request('https://docs.google.com/spreadsheets/d/'+m[1]+'/export?format=xlsx',headers={'User-Agent':'OmaOpa-PCS/1.0'})
    with urllib.request.urlopen(request,timeout=90)as response:data=response.read(45*1024*1024+1)
    if len(data)>45*1024*1024 or not data.startswith(b'PK'):raise ValueError('Sheet belum dapat dibaca.')
    return read_workbook(data,s['tab'],int(s.get('startRow',5577)))

def main():
    config_path=Path('.pcs-temp/data-sources.json')
    if not config_path.exists():config_path=Path('forecast/data-sources.json')
    config=json.loads(config_path.read_text(encoding='utf-8'))
    reviews=json.loads(Path('integration/pcs-order-reviews.json').read_text())
    rows=read_workbook(Path(sys.argv[1]).read_bytes())if len(sys.argv)>1 else fetch_source(config)
    result=aggregate(rows,reviews)
    if len(result['coveredDates'])<30:raise ValueError('Tanggal pesanan belum lengkap; data lama dipertahankan.')
    Path('forecast/pcs-orders.json').write_text(json.dumps(result,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
    Path('.pcs-temp').mkdir(exist_ok=True)
    Path('.pcs-temp/sheet-orders.json').write_text(json.dumps(SHEET_ORDERS,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
    print('Rekap pesanan selesai. Hanya jumlah kue per outlet dan tanggal yang disimpan.')
if __name__=='__main__':
    try:main()
    except Exception:
        print('Rekap pesanan gagal diperbarui. Data lama dipertahankan; detail pelanggan tidak dicetak.',file=sys.stderr);sys.exit(1)
