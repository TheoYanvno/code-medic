"""Expands the Hunspell en_US dictionary into a plain word list for the spell checker.
Usage: python3 tools/build_words.py /usr/share/hunspell/en_US.aff /usr/share/hunspell/en_US.dic dict/en_US.txt.gz"""
import gzip, re, sys

aff, dic, out = sys.argv[1:4]
rules = {}  # flag -> (kind, cross, [(strip, add, regex)])
lines = open(aff, encoding='latin-1').read().splitlines()
i = 0
while i < len(lines):
    p = lines[i].split()
    if len(p) >= 4 and p[0] in ('SFX', 'PFX') and p[2] in ('Y', 'N'):
        kind, flag, cross, n = p[0], p[1], p[2] == 'Y', int(p[3])
        entries = []
        for j in range(1, n + 1):
            q = lines[i + j].split()
            strip = '' if q[2] == '0' else q[2]
            add = '' if q[3] == '0' else q[3].split('/')[0]
            cond = q[4] if len(q) > 4 else '.'
            rx = re.compile((cond + '$') if kind == 'SFX' else ('^' + cond))
            entries.append((strip, add, rx))
        rules[flag] = (kind, cross, entries)
        i += n
    i += 1

words = set()
for line in open(dic, encoding='latin-1').read().splitlines()[1:]:
    word, _, flags = line.partition('/')
    word = word.strip()
    if not word or not re.fullmatch(r"[A-Za-z']+", word):
        continue
    words.add(word)
    sfx, pfx = [], []
    for f in flags:
        r = rules.get(f)
        if not r: continue
        (sfx if r[0] == 'SFX' else pfx).append(r)
    made = []
    for kind, cross, entries in sfx:
        for strip, add, rx in entries:
            if rx.search(word) and (not strip or word.endswith(strip)):
                w = (word[:-len(strip)] if strip else word) + add
                words.add(w); made.append((w, cross))
    for kind, cross, entries in pfx:
        for strip, add, rx in entries:
            if rx.search(word) and word.startswith(strip):
                words.add(add + word[len(strip):])
                if cross:
                    for w, c in made:
                        if c: words.add(add + w[len(strip):])

clean = sorted({w for w in words if not w.endswith("'s") and len(w) > 1 or w in ('a', 'I')})
with gzip.open(out, 'wt', encoding='utf-8') as f:
    f.write('\n'.join(clean))
print(len(clean), 'words')
