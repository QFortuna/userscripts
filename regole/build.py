#!/usr/bin/env python3
"""Draws the grammar-rule schemes (SVG, Google Sans embedded) from regole/rules/*.json.

Each rule file has its own composition: a list of blocks chosen for that rule
(card, cols, table, swap, frame, line, hero...). This script is only the brush:
fonts, word wrap, boxes, arrows. Output:
  quiz/schemi/<id>.svg      the scheme (used by the quiz page)
  quiz/regole/<id>.json     the written description (shown on the quiz page)
  quiz/schemi/index.json, quiz/regole/index.json   lists of ids
Run:  python3 regole/build.py [R0005 R0006 ...]
Needs: pillow, fonttools, brotli.
"""
import base64, glob, html, io, json, os, re, sys
from PIL import ImageFont
from fontTools import subset
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
FONT = {False: os.path.join(HERE, 'font', 'GoogleSans-400.ttf'), True: os.path.join(HERE, 'font', 'GoogleSans-700.ttf')}
FAMILY = 'Google Sans'
W, M = 600, 20
CW = W - 2 * M
COL = {'b': '#cfe0f7', 'p': '#ddd0f2', 'g': '#cdebc3', 'o': '#fbd9b0', 'r': '#f6d3d0', 'w': '#ffffff', 'y': '#fdf1b8'}
INK = {'a': '#1f5fbf', 'o': '#c25a00', 'n': '#1f7a3a', 'r': '#b3261e', 'k': '#222222', 'g': '#555555'}
_pf = {}


def wid(t, size, bold=False):
    k = (size, bold)
    if k not in _pf:
        _pf[k] = ImageFont.truetype(FONT[bold], size)
    return _pf[k].getlength(t) * 1.02


# ---- inline markup: **bold**  {a|blue}  {o|orange}  {n|green}  {r|red}  {g|grey}; {a|**x**} nests bold
TOK = re.compile(r'(\*\*|\{[aonrgk]\|[^}]*\})')


def parse(s):
    """-> list of (text, ink, bold)"""
    out = []
    bold = False
    for part in TOK.split(s):
        if part == '':
            continue
        if part == '**':
            bold = not bold
        elif part[0] == '{' and part[2] == '|':
            ink = part[1]
            inner = part[3:-1]
            b2 = bold
            for q in inner.split('**'):
                if q:
                    out.append((q, ink, b2))
                b2 = not b2
        else:
            out.append((part, None, bold))
    return out


def words(segs):
    """split segments into word atoms keeping style; atom = list of (text,ink,bold) glued together"""
    atoms = []
    cur = []
    for t, ink, b in segs:
        pieces = re.split(r'( )', t)
        for p in pieces:
            if p == ' ':
                if cur:
                    atoms.append(cur)
                    cur = []
            elif p:
                cur.append((p, ink, b))
    if cur:
        atoms.append(cur)
    return atoms


def awidth(atom, size):
    return sum(wid(t, size, b) for t, _, b in atom)


def wrap(s, size, maxw, force_bold=False):
    """-> list of lines, each a list of (text,ink,bold) segments (spaces included)"""
    segs = parse(s)
    if force_bold:
        segs = [(t, i, True) for t, i, _ in segs]
    lines = []
    cur = []
    curw = 0
    sp = wid(' ', size)
    for atom in words(segs):
        aw = awidth(atom, size)
        if cur and curw + sp + aw > maxw:
            lines.append(cur)
            cur, curw = [], 0
        if cur:
            cur = cur + [(' ', None, False)]
            curw += sp
        cur = cur + atom
        curw += aw
    if cur:
        lines.append(cur)
    return lines or [[]]


def lwidth(line, size):
    return sum(wid(t, size, b) for t, _, b in line)


class Svg:
    def __init__(self):
        self.o = []
        self.chars = {False: set(), True: set()}
        self.y = 20

    def run(self, x, y, line, size, anchor='middle', bold=None, ink=None):
        tot = lwidth(line, size) if bold is None else sum(wid(t, size, bold) for t, _, _ in line)
        x0 = {'middle': x - tot / 2, 'start': x, 'end': x - tot}[anchor]
        sp = ''
        for t, i, b in line:
            bb = b if bold is None else bold
            self.chars[bb].update(t)
            col = INK[i or ink or 'k'] if (i or ink) else INK['k']
            sp += "<tspan font-weight='%d' fill='%s'>%s</tspan>" % (700 if bb else 400, col, html.escape(t))
        self.o.append("<text x='%.1f' y='%.1f' font-size='%d' xml:space='preserve'>%s</text>" % (x0, y, size, sp))

    def rect(self, x, y, w, h, c, rx=18, sw=2.5, dash=False):
        self.o.append("<rect x='%.1f' y='%.1f' width='%.1f' height='%.1f' rx='%d' fill='%s' stroke='#444' stroke-width='%s'%s/>" % (x, y, w, h, rx, COL.get(c, c), sw, " stroke-dasharray='8 6'" if dash else ''))

    def line(self, x1, y1, x2, y2, w=3, arrow=False, col='#222', dash=False):
        self.o.append("<line x1='%.1f' y1='%.1f' x2='%.1f' y2='%.1f' stroke='%s' stroke-width='%s'%s%s/>" % (x1, y1, x2, y2, col, w, " marker-end='url(#h)'" if arrow else '', " stroke-dasharray='8 6'" if dash else ''))

    # ---- blocks (each returns nothing, advances self.y)
    def box_lines(self, y, c, lines_md, size=28, lh=40, x=M, w=CW, pad=14, bold_first=False, rx=18, dash=False):
        wrapped = []
        for i, l in enumerate(lines_md):
            wrapped += wrap(l, size, w - 28, force_bold=(bold_first and i == 0))[:] if True else []
        h = len(wrapped) * lh + 2 * pad
        self.rect(x, y, w, h, c, rx=rx, dash=dash)
        for i, ln in enumerate(wrapped):
            self.run(x + w / 2, y + pad + lh * i + size * 0.95, ln, size)
        return h

    def b_title(self, b):
        for ln in wrap(b['x'], 40, CW, True):
            self.run(M, self.y + 40, ln, 40, 'start', True)
            self.y += 54
        if b.get('sub'):
            for ln in wrap(b['sub'], 26, CW):
                self.run(M, self.y + 26, ln, 26, 'start', False, 'g')
                self.y += 36
        self.y += 14

    def b_h(self, b):
        for ln in wrap(b['x'], 32, CW, True):
            self.run(M, self.y + 30, ln, 32, 'start', True)
            self.y += 44
        self.y += 6

    def b_p(self, b):   # plain paragraph, left aligned
        size = b.get('size', 26)
        for ln in wrap(b['x'], size, CW):
            self.run(M, self.y + size, ln, size, 'start')
            self.y += size + 12
        self.y += 8

    def b_note(self, b):  # centred grey remark
        for ln in wrap(b['x'], 25, CW):
            self.run(W / 2, self.y + 25, ln, 25, 'middle', False, 'g')
            self.y += 35
        self.y += 8

    def b_gap(self, b):
        self.y += b.get('n', 16)

    def b_card(self, b):
        if isinstance(b.get('head'), str):
            b = dict(b, l=[b['head']] + list(b['l']), head=True)
        self.y += self.box_lines(self.y, b.get('c', 'b'), b['l'], b.get('size', 28), bold_first=b.get('head', False), dash=b.get('dash', False))

    def b_arrow(self, b):
        n = b.get('n', 44)
        x = b.get('x', W / 2)
        self.line(x, self.y, x, self.y + n - 2, 4, True)
        if b.get('l'):
            self.run(x + 22, self.y + n / 2 + 9, parse('**%s**' % b['l']), 26, 'start')
        self.y += n

    def b_hero(self, b):  # labelled boxes in a row: {"i":[{"l":"ARTICOLO","c":"b","x":"I","k":"a","w":1}]}
        items = b['i']
        tw = sum(i.get('w', 1) for i in items)
        gap = 14
        avail = CW - gap * (len(items) - 1)
        x = M
        for it in items:
            w = avail * it.get('w', 1) / tw
            self.run(x + w / 2, self.y + 20, parse(it['l']), 21, 'middle', True, 'g')
            x += w + gap
        top = self.y + 30
        x = M
        for it in items:
            w = avail * it.get('w', 1) / tw
            self.rect(x, top, w, 84, it.get('c', 'b'))
            self.run(x + w / 2, top + 58, parse(it['x']), 46, 'middle', True, it.get('k', 'k'))
            x += w + gap
        self.y = top + 84 + 14

    def b_cols(self, b):  # side by side cards: {"c":["r","g"],"h":["SBAGLIATO","GIUSTO"],"l":[[..],[..]]}
        n = len(b['l'])
        gap = 14
        w = (CW - gap * (n - 1)) / n
        size = b.get('size', 26)
        lh = size + 10
        cells = []
        for i in range(n):
            ls = []
            if b.get('h'):
                ls += wrap(b['h'][i], size, w - 24, True)
            for l in b['l'][i]:
                ls += wrap(l, size, w - 24)
            cells.append(ls)
        hh = max(len(c) for c in cells) * lh + 28
        for i, ls in enumerate(cells):
            x = M + i * (w + gap)
            self.rect(x, self.y, w, hh, b['c'][i] if isinstance(b['c'], list) else b['c'])
            for j, ln in enumerate(ls):
                self.run(x + w / 2, self.y + 14 + lh * j + size * 0.95, ln, size)
        self.y += hh

    def b_table(self, b):  # {"head":[..],"rows":[[..]],"c":"b","size":26}
        size = b.get('size', 26)
        cols = len(b['head'])
        lh = size + 10
        # column widths by longest cell word/line
        need = [max(wid(re.sub(r'\*\*|\{[aonrgk]\||\}', '', str(r[i])), size, True) for r in ([b['head']] + b['rows'])) + 28 for i in range(cols)]
        strip = lambda t: re.sub(r'\*\*|\{[aonrgk]\||\}', '', str(t))
        minw = [max(max([wid(w, size, True) for w in strip(r[i]).split()] or [0]) for r in ([b['head']] + b['rows'])) + 26 for i in range(cols)]
        if sum(need) <= CW:
            ws = [n + (CW - sum(need)) / cols for n in need]
        else:
            rest = CW - sum(minw)
            extra = [max(0, n - m) for n, m in zip(need, minw)]
            te = sum(extra) or 1
            ws = [m + rest * e / te for m, e in zip(minw, extra)]
        rows = [b['head']] + b['rows']
        ytop = self.y
        for ri, r in enumerate(rows):
            cells = [wrap(str(r[i]), size, ws[i] - 20, ri == 0) for i in range(cols)]
            h = max(len(c) for c in cells) * lh + 20
            x = M
            for i in range(cols):
                self.rect(x, ytop, ws[i], h, b.get('hc', 'p') if ri == 0 else (b.get('c', 'w') if ri % 2 else 'w'), rx=0, sw=2)
                for j, ln in enumerate(cells[i]):
                    self.run(x + ws[i] / 2, ytop + 10 + lh * j + size * 0.95, ln, size)
                x += ws[i]
            ytop += h
        self.y = ytop

    def b_swap(self, b):  # wrong -> right: {"bad":"per sicuro","good":"di sicuro","note":"..."}; several: "p":[[bad,good],...]
        pairs = b.get('p') or [[b['bad'], b['good']]]
        size = 30
        for bad, good in pairs:
            wb = wid(re.sub(r'\*\*|\{.\||\}', '', bad), size) + 36
            wg = wid(re.sub(r'\*\*|\{.\||\}', '', good), size, True) + 36
            aw = 70
            tot = wb + aw + wg
            if tot > CW:   # too long for one row: stack, bad on top (crossed), good below
                hb = self.box_lines(self.y, 'r', [bad], 28, 38)
                self.line(M + 24, self.y + hb / 2, W - M - 24, self.y + hb / 2, 3, False, '#b3261e')
                self.y += hb
                self.line(W / 2, self.y + 2, W / 2, self.y + 34, 4, True)
                self.y += 36
                self.y += self.box_lines(self.y, 'g', ['**' + good + '**'], 28, 38) + 14
                continue
            x = M + (CW - (wb + aw + wg)) / 2
            h = 66
            self.rect(x, self.y, wb, h, 'r')
            self.run(x + wb / 2, self.y + 43, parse(bad), size, 'middle', False, 'k')
            self.line(x + 12, self.y + h / 2, x + wb - 12, self.y + h / 2, 3, False, '#b3261e')
            self.line(x + wb + 8, self.y + h / 2, x + wb + aw - 8, self.y + h / 2, 4, True)
            self.rect(x + wb + aw, self.y, wg, h, 'g')
            self.run(x + wb + aw + wg / 2, self.y + 43, parse(good), size, 'middle', True)
            self.y += h + 14
        self.y -= 4

    def b_frame(self, b):  # sentence frame with coloured slots: {"s":[["Ho iniziato","b"],["a","o"],["ballare","g"]],"cap":["verbo","a","infinito"]}
        size = b.get('size', 30)
        parts = b['s']
        caps = b.get('cap')
        gap = 10
        # one row if fits, else wrap
        ws = [wid(re.sub(r'\*\*|\{.\||\}', '', p[0]), size, True) + 28 for p in parts]
        rows = [[]]
        cur = 0
        for i, w in enumerate(ws):
            if rows[-1] and cur + gap + w > CW:
                rows.append([])
                cur = 0
            rows[-1].append(i)
            cur += w + (gap if rows[-1][1:] else 0)
        for r in rows:
            tw = sum(ws[i] for i in r) + gap * (len(r) - 1)
            x = M + (CW - tw) / 2
            for i in r:
                self.rect(x, self.y + (22 if caps else 0), ws[i], 58, parts[i][1], rx=14)
                self.run(x + ws[i] / 2, self.y + (22 if caps else 0) + 39, parse(parts[i][0]), size, 'middle', True)
                if caps and caps[i]:
                    self.run(x + ws[i] / 2, self.y + 16, parse(caps[i]), 21, 'middle', True, 'g')
                x += ws[i] + gap
            self.y += 58 + (22 if caps else 0) + 14
        self.y -= 4

    def b_line(self, b):  # timeline: {"pts":[["ieri","ho mangiato"],["ora","mangio"],["domani","mangerò"]],"now":1}
        pts = b['pts']
        n = len(pts)
        y = self.y + 70
        self.line(M + 6, y, W - M - 6, y, 5, True)
        step = (CW - 40) / max(1, n - 1) if n > 1 else 0
        for i, p in enumerate(pts):
            x = M + 20 + i * step if n > 1 else W / 2
            c = '#1f5fbf' if i == b.get('now', -1) else '#444'
            self.o.append("<circle cx='%.1f' cy='%d' r='%d' fill='%s'/>" % (x, y, 11 if i == b.get('now', -1) else 8, c))
            self.run(x, y - 24, parse('**%s**' % p[0]), 26, 'middle')
            for j, ln in enumerate(wrap(p[1], 24, min(CW / n, 220))):
                self.run(x, y + 42 + j * 30, ln, 24, 'middle')
        self.y = y + 42 + 30 * max(len(wrap(p[1], 24, min(CW / n, 220))) for p in pts) + 10

    def b_ladder(self, b):  # numbered steps with an answer: {"s":[["1","question","answer"]]} handled with cards/arrows; kept simple
        for i, (q, a) in enumerate(b['s']):
            self.b_card({'c': 'p', 'l': [q]})
            self.b_arrow({'l': 'SÌ', 'n': 38})
            self.b_card({'c': 'g', 'l': a if isinstance(a, list) else [a]})
            if i < len(b['s']) - 1:
                self.b_arrow({'l': 'NO', 'n': 38})

    def render(self, blocks):
        for b in blocks:
            getattr(self, 'b_' + b['t'])(b)
        self.y += 24
        H = int(self.y)
        style = ''
        for bold in (False, True):
            ch = ''.join(sorted(self.chars[bold] | set('0123456789 .'))) or ' '
            opts = subset.Options()
            opts.flavor = 'woff2'
            opts.layout_features = ['kern', 'liga']
            opts.notdef_outline = True
            f = TTFont(FONT[bold])
            sb = subset.Subsetter(opts)
            sb.populate(text=ch)
            sb.subset(f)
            buf = io.BytesIO()
            f.flavor = 'woff2'
            f.save(buf)
            style += "@font-face{font-family:'%s';font-weight:%d;src:url(data:font/woff2;base64,%s) format('woff2')}" % (FAMILY, 700 if bold else 400, base64.b64encode(buf.getvalue()).decode())
        return ("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 %d %d' width='%d' height='%d' font-family=\"'%s', sans-serif\">"
                "<style>%s</style><defs><marker id='h' markerWidth='8' markerHeight='8' refX='6' refY='4' orient='auto'><path d='M0,0 L8,4 L0,8 z' fill='#222'/></marker></defs>"
                "<rect width='%d' height='%d' fill='white'/>%s</svg>") % (W, H, W, H, FAMILY, style, W, H, ''.join(self.o))


def main():
    only = set(sys.argv[1:])
    files = sorted(glob.glob(os.path.join(HERE, 'rules', '[RP]*.json')))
    os.makedirs(os.path.join(ROOT, 'quiz', 'schemi'), exist_ok=True)
    os.makedirs(os.path.join(ROOT, 'quiz', 'regole'), exist_ok=True)
    ids_s, ids_r = set(), set()
    for p in files:
        d = json.load(open(p, encoding='utf-8'))
        rid = d['id']
        if not only or rid in only:
            if d.get('svg'):
                open(os.path.join(ROOT, 'quiz', 'schemi', rid + '.svg'), 'w', encoding='utf-8').write(Svg().render(d['svg']))
            desc = {k: d[k] for k in ('id', 'titolo', 'livello', 'idea', 'descrizione') if k in d}
            json.dump(desc, open(os.path.join(ROOT, 'quiz', 'regole', rid + '.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    # indexes from what exists on disk
    for kind, ext, ids in (('schemi', '.svg', ids_s), ('regole', '.json', ids_r)):
        dd = os.path.join(ROOT, 'quiz', kind)
        for fn in os.listdir(dd):
            if re.match(r'^[RP]\d+' + re.escape(ext) + '$', fn):
                ids.add(fn[:-len(ext)])
    json.dump(sorted(ids_s), open(os.path.join(ROOT, 'quiz', 'schemi', 'index.json'), 'w'))
    json.dump(sorted(ids_r), open(os.path.join(ROOT, 'quiz', 'regole', 'index.json'), 'w'))
    print('ok', len(files), 'rule files;', len(ids_s), 'svg;', len(ids_r), 'descriptions')


if __name__ == '__main__':
    main()
