// 법령 검색 페이지
// URL 이 곧 화면 상태다: ?q=검색어&page=2&law=법령명&del=1&open=법령명&art=조문ID
const PREVIEW = 3;     // 카드에 처음 보이는 일치 조문 수
const SIZE = 10;       // 페이지당 법령 카드 수
const EXAMPLES = [
  ["상가 계약 갱신 요구", "법령명 + 조문 내용"],
  ["보증금", "여러 법령에 걸친 단어"],
  ["대항력", "조문 제목"],
  ["임차권등기명령", "붙여 쓴 용어"],
  ["임대차 기간", "두 단어 조합"],
];

let state = {};
let last = null;              // 마지막 검색 응답
let searchSeq = 0;
const lawCache = new Map();   // "법령명|del" → 조문 전체
const SUB_RE = /\s*(시행령|시행규칙)$/;

// ── URL ↔ 상태 ─────────────────────────────
function readURL() {
  const p = new URLSearchParams(location.search);
  state = {
    q: (p.get("q") || "").trim(),
    page: Math.max(1, parseInt(p.get("page"), 10) || 1),
    law: p.get("law") || "",
    del: p.get("del") === "1",
    open: p.get("open") || "",
    art: p.get("art") || "",
  };
}
function writeURL(push) {
  const p = new URLSearchParams();
  if (state.q) p.set("q", state.q);
  if (state.page > 1) p.set("page", state.page);
  if (state.law) p.set("law", state.law);
  if (state.del) p.set("del", "1");
  if (state.open) p.set("open", state.open);
  if (state.art) p.set("art", state.art);
  const url = location.pathname + (p.toString() ? "?" + p : "");
  history[push ? "pushState" : "replaceState"](null, "", url);
}
function go(patch, push = true) {
  Object.assign(state, patch);
  writeURL(push);
  route();
}

// ── 화면 전환 ──────────────────────────────
function route() {
  const searching = !!state.q;
  $("#home").hidden = searching;
  $("#results").hidden = !searching;
  $("#topForm").hidden = !searching;
  $("#topQ").value = $("#homeQ").value = state.q;
  document.title = searching ? `${state.q} - 법령 검색 · AILaw` : "법령 검색 · AILaw";
  if (searching) runSearch();
  else { closeReader(false); renderHome(); setTimeout(() => $("#homeQ").focus(), 0); }
}

let homeLoaded = false;
async function renderHome() {
  if (homeLoaded) return;
  homeLoaded = true;
  $("#examples").innerHTML = EXAMPLES.map(([q, hint]) =>
    `<li><a href="?q=${encodeURIComponent(q)}" data-q="${esc(q)}">${esc(q)}<span>${esc(hint)}</span></a></li>`).join("");
  try {
    const { notes } = await getJSON("/api/notes");
    $("#recent").innerHTML = notes.length
      ? notes.slice(0, 4).map((n) => `<li><a href="/notes/${encodeURIComponent(n.slug)}">
          <time>${dotDate(n.date)}</time><b>${esc(n.title)}</b></a></li>`).join("")
      : `<li class="muted" style="padding:9px 0">notes 폴더에 아직 노트가 없습니다.</li>`;
  } catch {
    $("#recent").innerHTML = `<li class="muted" style="padding:9px 0">패치노트를 불러오지 못했습니다.</li>`;
  }
}

// ── 검색 ──────────────────────────────────
async function runSearch() {
  const seq = ++searchSeq;
  $("#summary").innerHTML = `<h1>“${esc(state.q)}”</h1><span class="nums">검색 중…</span>`;
  $("#cards").innerHTML = skeletonCards();
  $("#pager").innerHTML = "";
  let j;
  try {
    j = await getJSON("/api/search?" + new URLSearchParams({
      q: state.q, page: state.page, size: SIZE, law: state.law, include_deleted: state.del ? 1 : 0 }));
  } catch (e) {
    if (seq !== searchSeq) return;
    last = null;
    $("#summary").innerHTML = `<h1>“${esc(state.q)}”</h1>`;
    $("#rail").innerHTML = "";
    $("#cards").innerHTML = `<div class="err">검색하지 못했습니다.\n${esc(e.message)}</div>`;
    $("#debug").hidden = true;
    return;
  }
  if (seq !== searchSeq) return;
  last = j;
  renderSummary(j);
  renderRail(j);
  renderCards(j);
  renderPager(j);
  $("#debugPre").textContent = JSON.stringify(j.request, null, 2);
  $("#debug").hidden = false;
  if (state.open) openReader(state.open, state.art, false);
  else closeReader(false);
}

const skeletonCards = () => Array.from({ length: 3 }, () => `
  <div class="law" aria-hidden="true"><div class="law-h"><div class="skeleton" style="width:60px;height:14px"></div>
  <div class="skeleton" style="width:46%;height:22px;margin-top:8px"></div></div>
  <div style="padding:14px 20px"><div class="skeleton" style="height:14px;width:80%"></div>
  <div class="skeleton" style="height:14px;width:64%;margin-top:10px"></div></div></div>`).join("");

function renderSummary(j) {
  const sec = ((j.took_ms ?? 0) / 1000).toFixed(2);
  $("#summary").innerHTML = `
    <h1>“${esc(j.query)}”</h1>
    <span class="nums">법령 <b>${j.total.toLocaleString()}</b>건 · 일치 조문 <b>${j.article_total.toLocaleString()}</b>건 · <b>${sec}</b>초</span>
    ${state.law ? `<span class="filter">법령 필터: <b>${esc(state.law)}</b>
       <button type="button" class="textlink" data-clear-law>해제</button></span>` : ""}`;
}

/** 법령명 목록을 '본 법령 → 시행령/시행규칙' 순서의 묶음으로 정리한다. */
function familyGroups(names) {
  const groups = new Map();
  for (const n of names) {
    const base = n.replace(SUB_RE, "");
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push(n);
  }
  const rank = (n) => (n.endsWith("시행규칙") ? 2 : n.endsWith("시행령") ? 1 : 0);
  return [...groups.entries()].map(([base, list]) => ({ base, list: list.sort((a, b) => rank(a) - rank(b)) }));
}

function renderRail(j) {
  const facets = j.facets.laws;
  const counts = Object.fromEntries(facets.map((f) => [f.key, f.count]));
  const all = facets.reduce((s, f) => s + f.count, 0);
  const item = (name, label, count, sub) => `<li class="${sub ? "sub" : ""}">
    <button type="button" data-law="${esc(name)}" aria-pressed="${state.law === name}">
      <span class="nm">${esc(label)}</span><span class="n">${count.toLocaleString()}</span></button></li>`;
  let lis = item("", "전체", all, false);
  let opts = `<option value="">전체 법령 (${all})</option>`;
  for (const g of familyGroups(facets.map((f) => f.key))) {
    const hasParent = g.list.includes(g.base);
    for (const n of g.list) {
      const sub = hasParent && n !== g.base;
      lis += item(n, sub ? n.slice(g.base.length).trim() : n, counts[n], sub);
      opts += `<option value="${esc(n)}"${state.law === n ? " selected" : ""}>${sub ? "　└ " : ""}${esc(n)} (${counts[n]})</option>`;
    }
  }
  $("#rail").innerHTML = `
    <h3>법령별 일치 조문</h3>
    <ul>${lis}</ul>
    <select id="lawSelect" aria-label="법령 선택">${opts}</select>
    <h3>옵션</h3>
    <label><input type="checkbox" id="delToggle" ${state.del ? "checked" : ""}> 삭제된 조문 포함</label>`;
}

function articleRow(a) {
  const s = a.source, hl = a.highlight || {};
  const title = hl.article_title?.[0] ?? esc(s.article_title || "");
  const snip = (hl.text?.[0] ?? esc((s.text || "").slice(0, 200))).replace(/\n/g, " ");
  return `<li class="art${s.is_deleted ? " deleted" : ""}">
    <button type="button" data-art="${esc(a.id)}">
      <span class="no">${esc(s.article_no)}</span>
      <span class="t">${title || "(제목 없음)"}${s.is_deleted ? ` <span class="tag del">삭제</span>` : ""}</span>
      <span class="d">${s.effective_date ? "시행 " + dotDate(s.effective_date) : ""}</span>
      <span class="snip">${snip}</span>
    </button></li>`;
}

function familyLinks(name, allNames) {
  const base = name.replace(SUB_RE, "");
  const rel = allNames.filter((n) => n !== name && n.replace(SUB_RE, "") === base);
  if (!rel.length) return "";
  const parent = rel.filter((n) => n === base), subs = rel.filter((n) => n !== base);
  const btn = (n, label) => `<button type="button" data-open-law="${esc(n)}">${esc(label)}</button>`;
  return `<div class="family">
    ${parent.length ? `<span>상위 법령</span>${parent.map((n) => btn(n, n)).join("")}` : ""}
    ${subs.length ? `<span>하위 법령</span>${subs.map((n) => btn(n, n.startsWith(base) && name === base ? n.slice(base.length).trim() : n)).join("")}` : ""}
  </div>`;
}

function renderCards(j) {
  if (!j.laws.length) {
    $("#cards").innerHTML = `<div class="empty"><b>“${esc(j.query)}”와 일치하는 조문이 없습니다.</b>
      <ul><li>단어를 줄이거나 띄어쓰기를 바꿔 보세요. (예: 계약갱신 → 계약 갱신)</li>
      ${state.law ? `<li>법령 필터를 해제해 보세요.</li>` : ""}
      ${state.del ? "" : `<li>‘삭제된 조문 포함’을 켜 보세요.</li>`}</ul></div>`;
    return;
  }
  const names = j.facets.laws.map((f) => f.key);
  $("#cards").innerHTML = j.laws.map((l, i) => {
    const more = l.articles.length - PREVIEW;
    const hiddenTotal = l.article_total - Math.min(PREVIEW, l.articles.length);
    return `<article class="law" data-law-idx="${i}" data-name="${esc(l.law_name)}">
      <header class="law-h">
        <div class="law-title">
          ${l.law_type ? `<span class="tag law">${esc(l.law_type)}</span>` : ""}
          <h2><button type="button" data-open-law="${esc(l.law_name)}">${esc(l.law_name)}</button></h2>
          <span class="stat">일치 조문 <b>${l.article_total}</b></span>
        </div>
        ${familyLinks(l.law_name, names)}
      </header>
      <ol class="arts">${l.articles.slice(0, PREVIEW).map(articleRow).join("")}</ol>
      <ol class="arts rest" hidden></ol>
      <footer class="law-f">
        ${more > 0 ? `<button type="button" class="textlink" data-more>일치 조문 ${hiddenTotal}개 더 보기</button>` : ""}
        <button type="button" class="textlink open" data-open-law="${esc(l.law_name)}">법령 전문 보기 →</button>
      </footer>
    </article>`;
  }).join("");
  markSelectedCard();
}

function renderPager(j) {
  const pages = Math.ceil(j.total / j.size);
  if (pages <= 1) { $("#pager").innerHTML = ""; return; }
  const cur = j.page, nums = new Set([1, pages, cur - 1, cur, cur + 1].filter((n) => n >= 1 && n <= pages));
  let html = `<button type="button" class="btn" data-page="${cur - 1}" ${cur === 1 ? "disabled" : ""}>이전</button>`;
  let prev = 0;
  for (const n of [...nums].sort((a, b) => a - b)) {
    if (n - prev > 1) html += `<span class="gap">…</span>`;
    html += `<button type="button" class="btn${n === cur ? " on" : ""}" data-page="${n}" ${n === cur ? 'aria-current="page"' : ""}>${n}</button>`;
    prev = n;
  }
  html += `<button type="button" class="btn" data-page="${cur + 1}" ${cur === pages ? "disabled" : ""}>다음</button>`;
  $("#pager").innerHTML = html;
}

// ── 법령 전문 (오른쪽) ─────────────────────
const queryTerms = () => state.q.split(/\s+/).filter((t) => t.length >= 2);

/** 이미 이스케이프된 HTML 의 태그 바깥에서만 검색어를 <mark> 한다. */
function markTerms(html, terms) {
  if (!terms.length) return html;
  const re = new RegExp(`(<[^>]+>)|(${terms.map((t) => reEsc(esc(t))).join("|")})`, "g");
  return html.replace(re, (m, tag) => tag || `<mark>${m}</mark>`);
}

/** 조문 본문: 항(①)·호(1.)·목(가.)을 들여쓰고 개정 이력은 흐리게 */
function formatArticle(text, terms) {
  return (text || "").split("\n").filter((l) => l.trim()).map((line) => {
    const t = line.trim();
    const cls = /^[①-⑳㉑-㉟]/.test(t) ? "hang" : /^\d+(의\d+)?\.\s/.test(t) ? "ho" : /^[가-하]\.\s/.test(t) ? "mok" : "";
    let html = esc(t).replace(/(&lt;(?:개정|신설|삭제|전문개정|타법개정).*?&gt;|\[(?:본조신설|전문개정|제목개정|본조삭제|종전|시행일)[^\]]*\])/g,
      '<span class="rev">$1</span>');
    return `<p${cls ? ` class="${cls}"` : ""}>${markTerms(html, terms)}</p>`;
  }).join("");
}

let readerView = "all";
let readerName = "";

function hitIdsFor(name) {
  const l = last?.laws.find((x) => x.law_name === name);
  return new Set(l ? l.articles.map((a) => a.id) : []);
}

async function openReader(name, focusId, updateURL = true) {
  if (updateURL) { state.open = name; state.art = focusId || ""; writeURL(false); }
  const reader = $("#reader"), body = $("#rBody");
  $("#grid").classList.add("open");
  reader.hidden = false;
  $("#scrim").hidden = false;
  markSelectedCard();

  const key = name + "|" + (state.del ? 1 : 0);
  if (readerName !== key || !lawCache.has(key)) {
    readerName = key;
    $("#rTitle").textContent = name;
    $("#rType").innerHTML = "";
    $("#rStat").textContent = "";
    $("#rJump").innerHTML = "";
    body.innerHTML = `<div class="loading">${Array.from({ length: 8 }, (_, i) =>
      `<div class="skeleton" style="width:${[40, 92, 86, 70, 38, 95, 80, 60][i]}%"></div>`).join("")}</div>`;
    let data = lawCache.get(key);
    if (!data) {
      try {
        data = await getJSON("/api/law?" + new URLSearchParams({ name, include_deleted: state.del ? 1 : 0 }));
        lawCache.set(key, data);
      } catch (e) {
        if (readerName === key) body.innerHTML = `<div style="padding:20px"><div class="err">${esc(e.message)}</div></div>`;
        return;
      }
    }
    if (readerName !== key) return;  // 그 사이 다른 법령을 열었다
    renderReader(name, data);
  } else {
    applyHits(name);
  }
  if (focusId) focusArticle(focusId);
  else body.scrollTop = 0;
}

function renderReader(name, data) {
  const hits = hitIdsFor(name), terms = queryTerms();
  const arts = data.articles;
  const type = arts[0]?.source.law_type;
  $("#rType").innerHTML = type ? `<span class="tag law">${esc(type)}</span>` : "";
  $("#rStat").textContent = `조문 ${arts.length}개 · 일치 ${hits.size}개`;
  $("#rJump").innerHTML = `<option value="">조문으로 이동…</option>` + arts.map((a) =>
    `<option value="${esc(a.id)}">${esc(a.source.article_no)} ${esc(a.source.article_title || "")}</option>`).join("");
  $("#rBody").innerHTML = arts.length ? arts.map((a) => {
    const s = a.source;
    return `<section class="ra${hits.has(a.id) ? " hit" : ""}${s.is_deleted ? " deleted" : ""}" data-id="${esc(a.id)}">
      <h3><span class="no">${esc(s.article_no)}</span>${s.article_title ? `<span>${markTerms(esc(s.article_title), terms)}</span>` : ""}
        ${s.is_deleted ? `<span class="tag del">삭제</span>` : ""}
        <span class="d">${s.effective_date ? "시행 " + dotDate(s.effective_date) : ""}</span></h3>
      <div class="tx">${formatArticle(s.text, terms)}</div></section>`;
  }).join("") : `<p class="muted" style="padding:20px">조문이 없습니다.</p>`;
  setView(hits.size ? readerView : "all");
}

/** 같은 법령을 다른 검색 결과로 다시 열 때 일치 표시만 갱신 */
function applyHits(name) {
  const data = lawCache.get(readerName);
  if (data) renderReader(name, data);
}

function setView(v) {
  readerView = v;
  $$(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  $$(".ra").forEach((s) => { s.hidden = v === "hit" && !s.classList.contains("hit"); });
}

function focusArticle(id) {
  const el = $(`.ra[data-id="${CSS.escape(id)}"]`);
  if (!el) return;
  if (el.hidden) setView("all");
  const body = $("#rBody");
  body.scrollTop = el.offsetTop - 4;
  el.classList.remove("focus");
  void el.offsetWidth;
  el.classList.add("focus");
}

function closeReader(updateURL = true) {
  $("#reader").hidden = true;
  $("#scrim").hidden = true;
  $("#grid").classList.remove("open");
  if (updateURL) { state.open = ""; state.art = ""; writeURL(false); }
  markSelectedCard();
}

function markSelectedCard() {
  const open = $("#reader").hidden ? "" : state.open;
  $$(".law").forEach((c) => c.classList.toggle("sel", !!open && c.dataset.name === open));
}

// ── 이벤트 ────────────────────────────────
function submitQuery(e) {
  e.preventDefault();
  const q = new FormData(e.target).get("q").trim();
  if (!q) return;
  go({ q, page: 1, law: "", open: "", art: "" });
}
$("#homeForm").addEventListener("submit", submitQuery);
$("#topForm").addEventListener("submit", submitQuery);

document.addEventListener("click", (e) => {
  const t = e.target.closest("button, a[data-q]");
  if (!t) return;
  if (t.matches("a[data-q]")) { e.preventDefault(); return go({ q: t.dataset.q, page: 1, law: "", open: "", art: "" }); }
  if (t.dataset.law !== undefined) return go({ law: t.dataset.law, page: 1, open: "", art: "" });
  if (t.hasAttribute("data-clear-law")) return go({ law: "", page: 1 });
  if (t.dataset.page) return go({ page: +t.dataset.page, open: "", art: "" }), window.scrollTo(0, 0);
  if (t.dataset.openLaw) return openReader(t.dataset.openLaw, "");
  if (t.dataset.art) return openReader(t.closest(".law").dataset.name, t.dataset.art);
  if (t.dataset.view) return setView(t.dataset.view);
  if (t.hasAttribute("data-more")) {
    const card = t.closest(".law"), rest = $(".rest", card);
    if (!rest.innerHTML) rest.innerHTML = last.laws[+card.dataset.lawIdx].articles.slice(PREVIEW).map(articleRow).join("");
    rest.hidden = !rest.hidden;
    if (rest.hidden) t.textContent = t.dataset.label;
    else { t.dataset.label = t.textContent; t.textContent = "접기"; }
    return;
  }
  if (t.id === "rClose") return closeReader();
  if (t.id === "copyQuery") {
    navigator.clipboard?.writeText($("#debugPre").textContent).then(() => {
      t.textContent = "복사됨"; setTimeout(() => (t.textContent = "복사"), 1200);
    });
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "delToggle") { lawCache.clear(); readerName = ""; go({ del: e.target.checked, page: 1 }); }
  if (e.target.id === "lawSelect") go({ law: e.target.value, page: 1, open: "", art: "" });
  if (e.target.id === "rJump" && e.target.value) { focusArticle(e.target.value); e.target.value = ""; }
});
$("#scrim").addEventListener("click", () => closeReader());
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === "/" && !typing) {
    e.preventDefault();
    const input = state.q ? $("#topQ") : $("#homeQ");
    input.focus(); input.select();
  } else if (e.key === "Escape" && !$("#reader").hidden) {
    closeReader();
  }
});
window.addEventListener("popstate", () => { readURL(); route(); });

readURL();
route();
