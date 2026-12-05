import json,re,sys
import os
S=os.path.dirname(os.path.abspath(__file__))+'/'
keys=json.load(open(S+'keys.json'))
for lang in sys.argv[1:]:
    tr={}
    for line in open(S+lang+'.txt',encoding='utf-8'):
        line=line.rstrip('\n')
        if not line.strip(): continue
        i,_,t=line.partition('|')
        tr[int(i)]=t.replace('\\n','\n')
    miss=[i for i in range(len(keys)) if i not in tr]
    bad=[]
    for i,k in tr.items():
        if sorted(re.findall(r'\{\d\}',k))!=sorted(re.findall(r'\{\d\}',keys[i])): bad.append((i,'placeholders'))
        if k.startswith(' ')!=keys[i].startswith(' ') or k.endswith('\n')!=keys[i].endswith('\n'): bad.append((i,'edges'))
    print(lang,'missing',miss,'bad',bad)
    with open(os.path.join(S, '../../src/shared/locales', lang + '.ts'), 'w', encoding='utf-8') as f:
        f.write('// Wygenerowane: klucz = tekst polski.\nconst d: Record<string, string> = ')
        f.write(json.dumps({keys[i]:tr[i] for i in sorted(tr)},ensure_ascii=False,indent=2))
        f.write('\nexport default d\n')
