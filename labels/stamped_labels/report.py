"""A local HTML page for the pseudo-lint: per permit, every plan set checked against every rule,
next to what the city's letters actually asked. Written to cache/ (gitignored): it shows real
permit numbers and plan text lines, redacted but not reviewed by a person."""
import html
import json

from . import fetch, lint

DOC_URL = lint.DOC_URL


def history(permit, plans, rules, city="seattle"):
    kind = lint.kind_of(permit, fetch.description(permit), city)
    res = {p["doc"]: {x["id"]: x for x in lint.run(rules, p["text"], permit, kind)} for p in plans}
    rows = []
    for r in rules:
        cells = [res[p["doc"]][r["id"]] for p in plans]
        if all(c["status"] == "n/a" for c in cells):
            continue
        asked = sorted({s["cycle"] for s in r["sources"] if s["permit"] == permit})
        rows.append({"id": r["id"], "cells": [{k: v for k, v in c.items() if k != "id"} for c in cells], "asked": asked})
    return {"permit": permit, "kind": kind,
            "plans": [{"doc": p["doc"], "date": p["date"], "label": p["label"], "url": DOC_URL.format(p["doc"])} for p in plans],
            "rows": rows}


def render(histories, rules, unseen=None):
    data = {"histories": histories, "unseen": unseen or [],
            "rules": {r["id"]: {k: r.get(k) for k in ("title", "discipline", "message", "code", "cites", "check",
                                                     "kinds", "code_clause", "sources")} for r in rules}}
    blob = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    return PAGE.replace("/*DATA*/null", blob)


PAGE = r"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Stamped · plan lint</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--ink:#1d2430;--mute:#6b7380;--line:#e3e6ea;--bg:#f7f8fa;--fail:#c8372d;--failbg:#fdecea;--pass:#1f7a4d;--passbg:#e6f4ec;--look:#9a6b00;--lookbg:#fff4d6;--city:#2557a7}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--bg)}
header{padding:20px 28px;background:#fff;border-bottom:1px solid var(--line)}h1{margin:0;font-size:20px}header p{margin:4px 0 0;color:var(--mute)}
nav{display:flex;gap:6px;padding:12px 28px;background:#fff;border-bottom:1px solid var(--line);flex-wrap:wrap}
nav button{border:1px solid var(--line);background:#fff;border-radius:6px;padding:6px 12px;cursor:pointer;font:inherit}
nav button.on{background:var(--ink);color:#fff;border-color:var(--ink)}
main{display:grid;grid-template-columns:minmax(0,1fr) 420px;gap:20px;padding:20px 28px;align-items:start}
.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:16px;min-width:0}
.meta{color:var(--mute);margin-bottom:12px}.meta b{color:var(--ink)}
table{border-collapse:collapse;width:100%}th,td{padding:7px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle}
th{font-weight:600;font-size:12px;color:var(--mute)}th a{color:inherit}
tr.r{cursor:pointer}tr.r:hover{background:#f2f4f7}tr.sel{background:#eaf0fb}
.rule{font-weight:600}.disc{color:var(--mute);font-size:12px}
.chip{display:inline-block;min-width:48px;text-align:center;border-radius:5px;padding:2px 6px;font-size:12px;font-weight:600}
.fail{color:var(--fail);background:var(--failbg)}.pass{color:var(--pass);background:var(--passbg)}.needs_review{color:var(--look);background:var(--lookbg)}.na{color:#aab;background:#f2f3f5}
.asked{display:inline-block;color:var(--city);border:1px solid #c6d5f0;border-radius:5px;padding:1px 6px;font-size:12px;white-space:nowrap}
.legend{display:flex;gap:14px;flex-wrap:wrap;color:var(--mute);font-size:12px;margin-top:12px}
aside h2{font-size:16px;margin:0 0 6px}aside h3{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mute);margin:16px 0 6px}
.msg{background:#f7f8fa;border-left:3px solid var(--ink);padding:8px 10px}
.src{border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-bottom:8px}.src .h{font-size:12px;color:var(--mute);margin-bottom:4px}
.src.here{border-color:#c6d5f0;background:#f6f9fe}
.q{white-space:pre-wrap;max-height:9em;overflow:auto}.code{white-space:pre-wrap;font-size:13px;max-height:14em;overflow:auto;background:#fafafa;border:1px solid var(--line);padding:8px;border-radius:6px}
.ev{font-family:ui-monospace,Menlo,monospace;font-size:12px;background:#fafafa;border:1px solid var(--line);padding:6px;border-radius:6px;word-break:break-word}
a{color:var(--city)}.empty{color:var(--mute)}
.stat{display:flex;gap:24px;margin:4px 0 14px}.stat div{font-size:12px;color:var(--mute)}.stat b{display:block;font-size:22px;color:var(--ink)}
@media(max-width:1000px){main{grid-template-columns:minmax(0,1fr)}}
</style></head><body>
<header><h1>Plan lint · Seattle</h1>
<p>Rules written from past correction letters, checked against the text of each plan set. Every rule links to the comments it came from.</p></header>
<nav id="tabs"></nav>
<main><section class="card" id="view"></section><aside class="card" id="side"><p class="empty">Click a rule to see why it exists.</p></aside></main>
<script>
const D=/*DATA*/null;
const S={pass:"PASS",fail:"FAIL",needs_review:"LOOK","n/a":"–"};
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const chip=s=>`<span class="chip ${s==="n/a"?"na":s}">${S[s]}</span>`;
let tab=0, sel=null;
function tabs(){
  const t=D.histories.map((h,i)=>`<button data-i="${i}" class="${tab===i?"on":""}">${esc(h.permit)}</button>`).join("")
   +(D.unseen.length?`<button data-i="u" class="${tab==="u"?"on":""}">Unseen permits (${D.unseen.length})</button>`:"");
  document.getElementById("tabs").innerHTML=t;
  document.querySelectorAll("#tabs button").forEach(b=>b.onclick=()=>{tab=b.dataset.i==="u"?"u":+b.dataset.i;sel=null;draw()});
}
function history(h){
  const ask=h.rows.filter(r=>r.asked.length).length, caught=h.rows.filter(r=>r.asked.length&&r.cells[0].status==="fail").length;
  const extra=h.rows.filter(r=>!r.asked.length&&r.cells.some(c=>c.status==="fail")).length;
  let o=`<div class="meta"><b>${esc(h.permit)}</b> · ${esc(h.kind)} · ${h.plans.length} plan sets</div>
  <div class="stat"><div><b>${caught}</b>found on first plans, city also asked</div><div><b>${extra}</b>failed, city never asked</div><div><b>${h.rows.filter(r=>r.cells[0].status==="needs_review").length}</b>need a person</div></div>
  <table><tr><th>Rule</th>${h.plans.map(p=>`<th><a href="${p.url}" target="_blank" rel="noopener">${esc(p.label)}</a><br>${esc(p.date)}</th>`).join("")}<th>City letters</th></tr>`;
  for(const r of h.rows){const R=D.rules[r.id];
    o+=`<tr class="r ${sel===r.id?"sel":""}" data-id="${r.id}"><td><div class="rule">${esc(R.title)}</div><div class="disc">${esc(R.discipline)}${R.code?" · "+esc(R.code):""}</div></td>
    ${r.cells.map(c=>`<td title="${esc(c.evidence||c.what||"")}">${chip(c.status)}</td>`).join("")}
    <td>${r.asked.length?`<span class="asked">asked in cycle ${r.asked.join(", ")}</span>`:""}</td></tr>`}
  o+=`</table><div class="legend"><span>${chip("fail")} rule applies, plan text lacks it</span><span>${chip("pass")} found on the plans (hover for the line)</span><span>${chip("needs_review")} needs a person to look at the drawing</span><span>${chip("n/a")} does not apply</span></div>`;
  return o;
}
function unseen(){
  const rows=D.unseen, f=rows.filter(r=>Object.values(r.res).includes("fail"));
  let o=`<div class="meta">First plan set of each permit, linted with rules written from <b>other</b> permits, next to what the city asked in its first letters. ${rows.length} permits, ${f.length} with a failing rule.</div>
  <table><tr><th>Permit</th><th>Kind</th><th>Failing rules</th></tr>`;
  for(const r of rows){const fails=Object.entries(r.res).filter(([,s])=>s==="fail").map(([k])=>k);
    o+=`<tr><td>${esc(r.permit)}</td><td>${esc(r.kind)}</td><td>${fails.length?fails.map(k=>`<div class="r" data-id="${k}" style="cursor:pointer">${chip("fail")} ${esc(D.rules[k].title)} ${r.asked[k]?'<span class="asked">city asked too</span>':""}</div>`).join(""):'<span class="empty">none</span>'}</td></tr>`}
  return o+"</table>";
}
function side(id){
  const R=D.rules[id], h=tab==="u"?null:D.histories[tab];
  const cells=h?h.rows.find(r=>r.id===id)?.cells:null;
  let o=`<h2>${esc(R.title)}</h2><div class="disc">${esc(id)} · ${esc(R.discipline)} · applies to ${esc((R.kinds||[]).join(", "))}</div>
  <h3>Message to the applicant</h3><div class="msg">${esc(R.message)}</div>
  <h3>How it is checked</h3><div>${R.check.kind==="manual"?`A person checks the drawing: ${esc(R.check.what||"")}`:`Plan text must contain one of: <span class="ev">${R.check.any.map(esc).join(" · ")}</span>`}</div>`;
  if(cells){const ev=cells.map((c,i)=>c.evidence?`<div class="h">${esc(h.plans[i].label)}</div><div class="ev">${esc(c.evidence)}</div>`:"").join("");if(ev)o+=`<h3>Found on the plans</h3>${ev}`}
  o+=`<h3>Why: the city asked for this (${R.sources.length})</h3>`+R.sources.map(s=>`<div class="src ${h&&s.permit===h.permit?"here":""}"><div class="h">${esc(s.permit)} · cycle ${s.cycle} · ${esc(s.discipline)} · page ${esc(s.sheet_page??"–")} · ${esc(s.date)} · <a href="${s.url}" target="_blank" rel="noopener">letter</a></div><div class="q">${esc(s.quote)}</div></div>`).join("");
  const c=R.code_clause;
  if(c)o+=`<h3>Code</h3><div><a href="${c.url}" target="_blank" rel="noopener">${esc(c.code)}</a> ${esc(c.title)}${c.subsection?` · subsection ${esc(c.subsection)}`:""}</div>${c.text?`<div class="code">${esc(c.text)}</div>`:""}`;
  else if(R.code)o+=`<h3>Code</h3><div>${esc(R.code)} <span class="empty">(text not in seal's code list)</span></div>`;
  return o;
}
function draw(){
  tabs();
  document.getElementById("view").innerHTML=tab==="u"?unseen():history(D.histories[tab]);
  document.querySelectorAll("#view [data-id]").forEach(e=>e.onclick=()=>{sel=e.dataset.id;draw()});
  document.getElementById("side").innerHTML=sel?side(sel):'<p class="empty">Click a rule to see why it exists.</p>';
}
draw();
</script></body></html>
"""
