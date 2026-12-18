import re,html,sys
def tables(path):
    s=open(path,encoding='utf-8',errors='replace').read()
    s=re.sub(r'<script.*?</script>|<style.*?</style>','',s,flags=re.S)
    out=[]
    for t in re.findall(r'<table.*?</table>',s,flags=re.S):
        rows=[]
        for tr in re.findall(r'<tr.*?</tr>',t,flags=re.S):
            cells=[html.unescape(re.sub(r'<[^>]+>',' ',c)).strip() for c in re.findall(r'<t[dh][^>]*>(.*?)</t[dh]>',tr,flags=re.S)]
            cells=[re.sub(r'\s+',' ',c) for c in cells]
            rows.append(cells)
        out.append(rows)
    return out
if __name__=='__main__':
    for i,t in enumerate(tables(sys.argv[1])):
        print('--- table',i,len(t))
        for r in t: print(' | '.join(r))
