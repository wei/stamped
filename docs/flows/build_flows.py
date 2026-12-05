"""Builds the README's animated flow charts as self-contained SVGs (SMIL only, no JS, so GitHub animates them).

Run: python3 docs/flows/build_flows.py   -> docs/flows/{permit-factory,onboard-city,improve}.svg
Same look as the Ippatsu "How it works" flow: ink follows each path, a dot travels it, bars fill while a step works.
"""
from pathlib import Path
from xml.sax.saxutils import escape

OUT = Path(__file__).parent
BLUE, RED = "#2563eb", "#d91d00"
KIND = {  # fill, stroke, title colour, sub colour
    "code": ("#f1f3f5", "#94a3b8", "#0f172a", "#5d6475"),
    "agent": ("#dbeafe", "#93b4f5", "#0f172a", "#5d6475"),
    "human": ("#fef3c7", "#e5b45a", "#0f172a", "#5d6475"),
    "io": ("#334155", "#334155", "#ffffff", "#dbe4ff"),
    "bad": ("#fef2f2", "#fca5a5", "#991b1b", "#b91c1c"),
    "good": ("#dcfce7", "#4ade80", "#14532d", "#166534"),
}
EPS = 0.01


class Chart:
    def __init__(self, w, h, T, label):
        self.w, self.h, self.T, self.label = w, h, T, label
        self.static, self.nodes, self.flashes, self.top = [], [], [], []
        self.paths, self.tracks = {}, {}
        self.anim = {}  # (id, attr) -> [(t, value)]
        self.n = 0

    # ---------- timeline ----------
    def at(self, el, attr, t, v, instant=True):
        pts = self.anim[(el, attr)]
        if instant and pts[-1][1] != v:
            pts.append((max(t - EPS, pts[-1][0]), pts[-1][1]))
        pts.append((t, v))

    def tween(self, el, attr, t0, t1, a, b):
        self.at(el, attr, t0, a)
        self.anim[(el, attr)].append((t1, b))

    def init(self, el, attr, v):
        self.anim[(el, attr)] = [(0, v)]

    def smil(self, el, attr):
        pts = self.anim[(el, attr)] + [(self.T, self.anim[(el, attr)][0][1])]
        pts.insert(-1, (self.T - EPS, pts[-2][1]))
        out, last = [], -1
        for t, v in pts:
            t = min(max(t, last + 0.0001), self.T) if out else 0
            out.append((t, v)); last = t
        kt = ";".join(f"{t / self.T:.4f}" for t, _ in out[:-1]) + ";1"
        vals = ";".join(str(v) for _, v in out)
        return f'<animate attributeName="{attr}" dur="{self.T}s" repeatCount="indefinite" calcMode="linear" keyTimes="{kt}" values="{vals}"/>'

    def new_id(self):
        self.n += 1
        return f"e{self.n}"

    # ---------- drawing ----------
    def text(self, x, y, s, size=13, weight=400, fill="#5d6475", anchor="middle", layer=None):
        (layer if layer is not None else self.static).append(
            f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}">{escape(s)}</text>')

    def box(self, x, y, w, h, kind, title, sub="", bar=False):
        fill, stroke, tc, sc = KIND[kind]
        i = self.new_id()
        for a, v in (("stroke", stroke), ("stroke-width", 1.5), ("fill", fill), ("stroke-dasharray", "none"), ("stroke-dashoffset", 0)):
            self.init(i, a, v)
        node = {"id": i, "x": x, "y": y, "w": w, "h": h, "kind": kind, "bar": None}
        self.nodes.append(node)
        cx, cy = x + w / 2, y + h / 2
        if sub:
            self.text(cx, cy - 3, title, 15, 700, tc, layer=self.top)
            self.text(cx, cy + 15, sub, 12, 400, sc, layer=self.top)
        elif title:
            self.text(cx, cy + 5, title, 15, 700, tc, layer=self.top)
        if bar:
            b = self.new_id()
            self.init(b, "width", 0)
            node["bar"] = b
        return node

    def path(self, key, d, dashed=False, color=BLUE):
        self.paths[key] = d
        if dashed:
            self.static.append(f'<path d="{d}" fill="none" stroke="#b5bbd1" stroke-width="1.5" stroke-dasharray="4 6"/>')
        else:
            self.static.append(f'<path d="{d}" fill="none" stroke="#d3d7e4" stroke-width="1.5"/>')
        ink, dot = self.new_id(), self.new_id()
        self.init(ink, "stroke-dashoffset", 1)
        self.init(dot, "opacity", 0)
        self.anim[(dot, "motion")] = [(0, 0)]
        self.tracks[key] = (ink, dot, color)

    # ---------- actions ----------
    def travel(self, key, t0, dur):
        ink, dot, _ = self.tracks[key]
        self.at(ink, "stroke-dashoffset", t0, 1)
        self.tween(ink, "stroke-dashoffset", t0, t0 + dur, 1, 0)
        self.at(dot, "opacity", t0, 1)
        self.at(dot, "opacity", t0 + dur, 0)
        self.at(dot, "motion", t0, 0)
        self.tween(dot, "motion", t0, t0 + dur, 0, 1)
        return t0 + dur

    def on(self, node, t, color=BLUE):
        self.at(node["id"], "stroke", t, color)
        self.at(node["id"], "stroke-width", t, 2.5)
        if node["kind"] == "io":
            self.at(node["id"], "fill", t, "#1e3a8a")

    def fill_bar(self, node, t0, dur):
        self.at(node["bar"], "width", t0, 0)
        self.tween(node["bar"], "width", t0, t0 + dur, 0, node["w"] - 12)
        return t0 + dur

    def wait(self, node, t0, dur):
        i = node["id"]
        self.at(i, "stroke", t0, "#b45309")
        self.at(i, "stroke-width", t0, 2.5)
        self.at(i, "stroke-dasharray", t0, "7 5")
        self.tween(i, "stroke-dashoffset", t0, t0 + dur, 0, -12 * int(dur / 0.7))
        self.at(i, "stroke-dasharray", t0 + dur, "none")
        self.at(i, "stroke", t0 + dur, BLUE)
        return t0 + dur

    def puff(self, node, t0):
        cx, cy = node["x"] + node["w"] / 2, node["y"] + 8
        for dx in (-34, 34):
            p = self.new_id()
            self.init(p, "opacity", 0); self.init(p, "cx", cx); self.init(p, "cy", cy); self.init(p, "r", 5)
            self.at(p, "opacity", t0, 1)
            self.tween(p, "cx", t0, t0 + 0.7, cx, cx + dx)
            self.tween(p, "cy", t0, t0 + 0.7, cy, cy - 46)
            self.tween(p, "r", t0, t0 + 0.7, 5, 1.5)
            self.tween(p, "opacity", t0, t0 + 0.7, 1, 0)
            self.static.append(("puff", p))
        return t0 + 0.7

    def flash(self, x, y, s, t0, t1, fill=RED, size=13):
        f = self.new_id()
        self.init(f, "opacity", 0)
        self.at(f, "opacity", t0, 1)
        self.at(f, "opacity", t1, 0)
        self.flashes.append((f, x, y, s, fill, size))

    def reset(self, t):
        for ink, dot, _ in self.tracks.values():
            self.at(ink, "stroke-dashoffset", t, 1)
        for n in self.nodes:
            _, stroke, _, _ = KIND[n["kind"]]
            fill = KIND[n["kind"]][0]
            self.at(n["id"], "stroke", t, stroke)
            self.at(n["id"], "stroke-width", t, 1.5)
            self.at(n["id"], "fill", t, fill)
            if n["bar"]:
                self.at(n["bar"], "width", t, 0)

    # ---------- output ----------
    def svg(self):
        parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" width="{self.w}" height="{self.h}" role="img" aria-label="{escape(self.label)}">',
                 '<style>text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}</style>',
                 f'<rect width="{self.w}" height="{self.h}" fill="#ffffff" rx="8"/>']
        for s in self.static:
            if isinstance(s, tuple):
                p = s[1]
                parts.append(f'<circle fill="{RED}" opacity="0" cx="0" cy="0" r="5">' + "".join(self.smil(p, a) for a in ("opacity", "cx", "cy", "r")) + "</circle>")
            else:
                parts.append(s)
        for key, (ink, dot, color) in self.tracks.items():
            d = self.paths[key]
            parts.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="2.5" stroke-linecap="round" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="1">{self.smil(ink, "stroke-dashoffset")}</path>')
        for n in self.nodes:
            i = n["id"]
            fill, stroke, _, _ = KIND[n["kind"]]
            parts.append(f'<rect x="{n["x"]}" y="{n["y"]}" width="{n["w"]}" height="{n["h"]}" rx="5" fill="{fill}" stroke="{stroke}" stroke-width="1.5">'
                         + "".join(self.smil(i, a) for a in ("stroke", "stroke-width", "fill", "stroke-dasharray", "stroke-dashoffset")) + "</rect>")
            if n["bar"]:
                parts.append(f'<rect x="{n["x"] + 6}" y="{n["y"] + n["h"] - (8 if n["h"] > 40 else 5)}" width="0" height="3" rx="1.5" fill="{BLUE}">{self.smil(n["bar"], "width")}</rect>')
        parts += self.top
        parts += [f'<text x="{x}" y="{y}" font-size="{size}" font-weight="700" fill="{fill}" text-anchor="middle" opacity="0">{escape(s)}{self.smil(f, "opacity")}</text>'
                  for f, x, y, s, fill, size in self.flashes]
        for key, (ink, dot, color) in self.tracks.items():
            pts = self.anim[(dot, "motion")] + [(self.T, 0)]
            kt, kp, last = [], [], -1
            for t, v in pts:
                t = min(max(t, last + 0.0001), self.T) if kt else 0
                kt.append(t / self.T); kp.append(v); last = t
            kt[-1] = 1
            parts.append(f'<circle r="6.5" fill="{color}" opacity="0">{self.smil(dot, "opacity")}'
                         f'<animateMotion dur="{self.T}s" repeatCount="indefinite" calcMode="linear" path="{self.paths[key]}" '
                         f'keyTimes="{";".join(f"{k:.4f}" for k in kt)}" keyPoints="{";".join(f"{p:g}" for p in kp)}"/></circle>')
        parts.append("</svg>")
        return "\n".join(parts)


def agents_stack(c, x, top, w=150):
    plan = c.box(x, top, w, 44, "agent", "plan", bar=True)
    build = c.box(x, top + 62, w, 44, "agent", "build", bar=True)
    review = c.box(x, top + 124, w, 44, "agent", "review + fix", bar=True)
    c.static.append(f'<rect x="{x - 14}" y="{top - 26}" width="{w + 28}" height="{top + 124 + 44 - top + 40}" rx="10" fill="none" stroke="#c9cedd" stroke-dasharray="4 6"/>')
    c.text(x + w / 2, top - 10, "AI agents, up to 2 fix rounds", 12)
    cx = x + w / 2
    c.path("pb", f"M{cx} {top + 44}V{top + 62}")
    c.path("br", f"M{cx} {top + 106}V{top + 124}")
    return plan, build, review


def run_agents(c, plan, build, review, t):
    c.on(plan, t); t = c.fill_bar(plan, t, 0.6)
    t = c.travel("pb", t, 0.25); c.on(build, t); t = c.fill_bar(build, t, 0.9)
    t = c.travel("br", t, 0.25); c.on(review, t); t = c.fill_bar(review, t, 0.6)
    return t


def permit_factory():
    c = Chart(1240, 430, 18, "Permit factory inside the app: a permit application and the city rules go to sort by discipline; "
              "eight AI checks and two code checks run in parallel; results merge; code verifies every quote word for word; "
              "a city reviewer reads only weak and missing items, or the permit is approved automatically when all are verified.")
    c.static.append('<rect x="262" y="22" width="520" height="370" rx="10" fill="none" stroke="#c9cedd" stroke-dasharray="4 6"/>')
    c.text(274, 14, "Runs on every application, in parallel", 12, anchor="start")
    c.text(274, 416, "City rules come from the factory workflows (onboard a city, improve)", 12, anchor="start")
    inp = c.box(0, 100, 164, 80, "io", "permit application", "replies + plans")
    rules = c.box(0, 228, 164, 64, "code", "city rules", "per discipline")
    sort = c.box(178, 166, 88, 72, "code", "sort", "by discipline")
    merge = c.box(510, 166, 120, 72, "code", "merge", "mark each item")
    verify = c.box(648, 166, 124, 72, "code", "verify", "exact quotes")
    review = c.box(796, 166, 112, 72, "human", "reviewer", "weak + missing")
    out = c.box(1072, 162, 168, 80, "io", "Permit approved")
    rows = [("Zoning", 1, 1.0), ("Drainage", 1, 0.8), ("Structural", 1, 1.3), ("Energy", 1, 0.75), ("Tree", 1, 0.6),
            ("Addressing", 1, 0.55), ("Geotech", 1, 1.1), ("Other", 1, 0.9), ("Required text", 0, 0.25), ("Sheet changed", 0, 0.25)]
    R = []
    for i, (name, ai, _) in enumerate(rows):
        y = 40 + i * 36
        n = c.box(310, y - 14, 168, 28, "agent" if ai else "code", "", bar=True)
        n["h"] = 28
        c.text(322, y + 5, name, 14, 700, "#0f172a", "start", c.top)
        c.text(322 + len(name) * 8.6 + 6, y + 5, "AI" if ai else "code", 12, 400, "#5d6475", "start", c.top)
        c.path(f"in{i}", f"M270 202C290 202 290 {y} 310 {y}")
        c.path(f"out{i}", f"M478 {y}C494 {y} 494 202 510 202")
        R.append(n)
    c.path("rules", "M164 260C171 260 171 202 178 202")
    c.path("e0", "M164 140C171 140 171 202 178 202")
    c.path("e1", "M266 202H270")
    c.path("e2", "M630 202H648")
    c.path("e3", "M772 202H796")
    c.path("e4", "M908 202H1072")
    c.path("fast", "M710 166V70H1156V162", dashed=True)
    c.text(940, 62, "all verified: approved automatically", 12)

    def application(t, weak):
        c.on(inp, t); t += 0.3
        c.on(rules, t); c.travel("e0", t, 0.45); t = c.travel("rules", t, 0.45)
        c.on(sort, t); t = c.travel("e1", t, 0.25)
        ends = []
        for i, n in enumerate(R):
            s = c.travel(f"in{i}", t, 0.42 + i * 0.025)
            c.on(n, s); s = c.fill_bar(n, s, rows[i][2])
            ends.append(c.travel(f"out{i}", s, 0.4))
        t = max(ends); c.on(merge, t); t = c.travel("e2", t, 0.25)
        c.on(verify, t)
        if weak:
            t = c.puff(verify, t + 0.1)
            c.flash(710, 150, "quote not found: weak", t - 0.6, t + 0.9)
            t = c.travel("e3", t + 0.2, 0.32)
            t = c.wait(review, t, 2.0)
            t = c.travel("e4", t, 0.5)
        else:
            t = c.travel("fast", t + 0.5, 1.1)
        c.on(out, t)
        return t + 1.6

    t = application(0.2, True)
    c.reset(t)
    t = application(t + 0.3, False)
    c.T = round(t + 0.4, 2)
    return c


def factory_line(name, label, first, steps, live, retry_first):
    """first: [(kind, title, sub, bar_dur or None, wait)], then the agent stack, guard, gate, live box."""
    c = Chart(1240, 330, 1, label)
    x, nodes = 0, []
    for kind, title, sub, bar, wait in first:
        w = 150 if kind != "io" else 140
        nodes.append((c.box(x, 120, w, 76, kind, title, sub, bar=bool(bar)), bar, wait))
        x += w + 26
    ax = x + 14
    plan, build, review = agents_stack(c, ax, 70)
    guard = c.box(ax + 150 + 44, 120, 120, 76, "code", "guard", "no edits to gate")
    gate = c.box(ax + 150 + 44 + 140, 120, 130, 76, "code", "gate", "hidden permits")
    out = c.box(1240 - 170, 120, 170, 76, "io", live)
    for i in range(len(nodes) - 1):
        a = nodes[i][0]
        c.path(f"f{i}", f"M{a['x'] + a['w']} 158H{nodes[i + 1][0]['x']}")
    last = nodes[-1][0]
    c.path("toplan", f"M{last['x'] + last['w']} 158C{ax - 8} 158 {ax - 14} 92 {ax} 92")
    rx = ax + 150
    c.path("toguard", f"M{rx} 216C{rx + 22} 216 {rx + 22} 158 {guard['x']} 158")
    c.path("togate", f"M{guard['x'] + 120} 158H{gate['x']}")
    c.path("tolive", f"M{gate['x'] + 130} 158H{out['x']}")
    gx = gate["x"] + 65
    c.path("retry", f"M{gx} 196V300H{ax - 22}V92H{ax}")
    c.text((gx + ax) / 2, 318, "fail: retry, a person decides after 3 tries", 12)
    c.text((gate["x"] + 130 + out["x"]) / 2, 150, "pass", 12)
    if name == "improve":
        j = nodes[-1][0]
        c.path("nochange", f"M{j['x'] + j['w'] / 2} 196V262", dashed=True)
        c.text(j["x"] + j["w"] / 2, 280, "nothing missed: no change", 12)
    else:
        p = nodes[-1][0]
        c.path("stop", f"M{p['x'] + p['w'] / 2} 196V262", dashed=True)
        c.text(p["x"] + p["w"] / 2, 280, "sources rejected: stop", 12)

    t = 0.2
    for i, (n, bar, wait) in enumerate(nodes):
        c.on(n, t)
        if bar:
            t = c.fill_bar(n, t, bar)
        if wait:
            t = c.wait(n, t, wait)
        t = c.travel(f"f{i}", t, 0.35) if i < len(nodes) - 1 else c.travel("toplan", t, 0.45)
    tries = 2 if retry_first else 1
    for k in range(tries):
        t0 = t
        t = run_agents(c, plan, build, review, t)
        t = c.travel("toguard", t, 0.35); c.on(guard, t); t += 0.3
        t = c.travel("togate", t, 0.3); c.on(gate, t); t += 0.3
        if k < tries - 1:
            t = c.puff(gate, t)
            c.flash(gx, 108, "fail", t - 0.7, t + 1.2)
            c.flash(ax + 75, 30, "try 1 of 3", t0, t + 1.4, fill="#5d6475")
            t = c.travel("retry", t, 1.2)
            for n in (plan, build, review, guard, gate):
                c.at(n["id"], "stroke", t, KIND[n["kind"]][1]); c.at(n["id"], "stroke-width", t, 1.5)
            t2 = t
        else:
            if retry_first:
                c.flash(ax + 75, 30, "try 2 of 3", t2, t + 2.2, fill="#5d6475")
            c.flash(gx, 108, "pass", t, t + 1.2, fill="#15803d")
            t = c.travel("tolive", t + 0.2, 0.5)
    c.on(out, t)
    c.T = round(t + 2.0, 2)
    return c


def onboard():
    return factory_line(
        "onboard-city",
        "Onboard a city: download public permits and seal a hidden test set; a person checks the sources; AI agents plan, build, "
        "review and fix the city's rules; a guard blocks edits to the gate; the gate scores held-out permits; a failed try retries, "
        "and the city goes live on a pass.",
        [("io", "new city", "public permits", None, 0),
         ("code", "seal", "lock a test set", 1.0, 0),
         ("human", "person", "checks sources", None, 1.6)],
        None, "City goes live", True)


def improve():
    return factory_line(
        "improve",
        "Improve: a new quarter of city letters is scored on the live app; what it missed opens a job; AI agents plan, build, "
        "review and fix the change; a guard blocks edits to the gate; the gate scores held-out permits; the change goes live on a pass.",
        [("io", "new letters", "one quarter", None, 0),
         ("code", "score", "the live app", 1.0, 0),
         ("code", "open a job", "for each miss", 0.5, 0)],
        None, "Change goes live", False)


def impact():
    c = Chart(1240, 408, 10, "Impact of Stamped: before Stamped, applicants wait 30 to 45 days per cycle and city staff "
              "re-read full packets on repeat letters; with Stamped, browser pre-checks and parallel review catch weak "
              "replies early so reviewers read only what needs attention or clean packets auto-approve; the software "
              "factory automates city onboarding and rule updates behind a held-out gate.")

    # Section 1: Before Stamped
    c.static.append('<rect x="8" y="10" width="1224" height="106" rx="10" fill="#fffafa" stroke="#f5c2c7" stroke-dasharray="4 6"/>')
    c.text(24, 30, "Before Stamped: multi-month wait and full manual re-reads", 12, 700, "#991b1b", anchor="start")
    b1 = c.box(24, 44, 156, 58, "io", "Applicant files", "replies + plans")
    b2 = c.box(212, 44, 156, 58, "bad", "30-45 day wait", "in city queue")
    b3 = c.box(400, 44, 176, 58, "human", "City reads all", "every discipline")
    b4 = c.box(608, 44, 188, 58, "bad", "Repeat letter", "missed sheet or gap")
    b5 = c.box(828, 44, 176, 58, "bad", "+30-45 days", "full packet re-read")
    b6 = c.box(1036, 44, 180, 58, "io", "Approved", "after extra cycles")
    before = [b1, b2, b3, b4, b5, b6]
    for i in range(len(before) - 1):
        u, v = before[i], before[i + 1]
        c.path(f"b{i}", f"M{u['x'] + u['w']} 73H{v['x']}", color=RED)

    # Section 2: With Stamped (App)
    c.static.append('<rect x="8" y="130" width="1224" height="132" rx="10" fill="#f8fbff" stroke="#bfdbfe" stroke-dasharray="4 6"/>')
    c.text(24, 150, "With Stamped: gaps caught before filing, reviewers read only weak items", 12, 700, "#1e3a8a", anchor="start")
    a1 = c.box(24, 184, 182, 62, "code", "Browser pre-check", "gaps caught early")
    a2 = c.box(246, 184, 206, 62, "agent", "Parallel review", "8 AI + 2 code checks", bar=True)
    a3 = c.box(492, 184, 186, 62, "code", "Quote check", "flags weak replies")
    a4 = c.box(718, 184, 208, 62, "human", "City reviewer", "weak + missing only")
    a5 = c.box(966, 184, 250, 62, "good", "Approved faster", "avoids 30-45 day cycles")
    for i, (u, v) in enumerate(((a1, a2), (a2, a3), (a3, a4), (a4, a5))):
        c.path(f"a{i}", f"M{u['x'] + u['w']} 215H{v['x']}")
    c.path("afast", "M585 184V160H1091V184", dashed=True, color="#16a34a")
    c.text(838, 152, "clean packet: auto-approved", 12, 600, "#166534")

    # Section 3: Software factory (master)
    c.static.append('<rect x="8" y="276" width="1224" height="118" rx="10" fill="#f8fafc" stroke="#cbd5e1" stroke-dasharray="4 6"/>')
    c.text(24, 296, "Software factory (master): automated city onboarding and rule updates", 12, 700, "#0f172a", anchor="start")
    f1 = c.box(24, 314, 198, 62, "io", "New city or rule", "records or proposal")
    f2 = c.box(262, 314, 212, 62, "agent", "Factory agents", "plan, build, review, fix", bar=True)
    f3 = c.box(514, 314, 214, 62, "code", "Guard + gate", "scored on held-out permits", bar=True)
    f4 = c.box(768, 314, 196, 62, "human", "Person decides", "sources or 3 fails only")
    f5 = c.box(1004, 314, 212, 62, "good", "Live on app", "receipt + ledger logged")
    factory_nodes = [f1, f2, f3, f4, f5]
    for i in range(len(factory_nodes) - 1):
        u, v = factory_nodes[i], factory_nodes[i + 1]
        c.path(f"c{i}", f"M{u['x'] + u['w']} 345H{v['x']}")

    # Animate Before (slow, red) in parallel with Stamped App + Factory (fast)
    tb = 0.2
    c.on(b1, tb, RED)
    for i, node in enumerate(before[1:]):
        tb = c.travel(f"b{i}", tb, 0.9 if i in (0, 3) else 0.55)
        c.on(node, tb, RED)
        if i in (0, 3):
            tb += 0.7

    ta = 0.2
    c.on(a1, ta); ta = c.travel("a0", ta + 0.25, 0.35)
    c.on(a2, ta); ta = c.fill_bar(a2, ta, 0.75)
    ta = c.travel("a1", ta, 0.3); c.on(a3, ta)
    c.travel("afast", ta + 0.2, 0.95)
    ta = c.travel("a2", ta + 0.2, 0.35); ta = c.wait(a4, ta, 0.8)
    ta = c.travel("a3", ta, 0.35); c.on(a5, ta, "#16a34a")

    tf = 0.2
    c.on(f1, tf); tf = c.travel("c0", tf + 0.25, 0.35)
    c.on(f2, tf); tf = c.fill_bar(f2, tf, 0.8)
    tf = c.travel("c1", tf, 0.3); c.on(f3, tf); tf = c.fill_bar(f3, tf, 0.65)
    tf = c.travel("c2", tf, 0.3); c.on(f4, tf)
    tf = c.travel("c3", tf + 0.4, 0.35); c.on(f5, tf, "#16a34a")

    c.T = round(max(tb, ta, tf) + 1.4, 2)
    return c


def main():
    for name, chart in (("impact", impact()), ("permit-factory", permit_factory()), ("onboard-city", onboard()), ("improve", improve())):
        (OUT / f"{name}.svg").write_text(chart.svg())
        print(OUT / f"{name}.svg", f"{chart.T}s")


if __name__ == "__main__":
    main()
