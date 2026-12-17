// 패치노트: /notes (목록), /notes/<slug> (본문)
const WEEK = "일월화수목금토";
const view = $("#view");
let notesCache = null;
let tocObserver = null;

const parseDate = (d) => new Date(d + "T00:00:00");
const longDate = (d) => {
  const t = parseDate(d);
  return `${t.getFullYear()}년 ${t.getMonth() + 1}월 ${t.getDate()}일 ${WEEK[t.getDay()]}요일`;
};
const taskText = (t) => (t.total ? `할 일 ${t.done}/${t.total}` : "");

let routedPath = "";
function route() {
  routedPath = location.pathname;
  tocObserver?.disconnect();
  const m = location.pathname.match(/^\/notes\/(.+?)\/?$/);
  if (m) showPost(decodeURIComponent(m[1]));
  else showList();
}

// ── 목록 ─────────────────────────────────
async function showList() {
  document.title = "패치노트 · AILaw";
  view.className = "notes";
  view.innerHTML = `<div class="n-wrap"><header class="n-head"><h1>패치노트</h1></header>
    <div class="skeleton" style="height:18px;width:50%;margin:24px 0"></div>
    <div class="skeleton" style="height:18px;width:70%"></div></div>`;
  try {
    notesCache = (await getJSON("/api/notes")).notes;
  } catch (e) {
    view.innerHTML = `<div class="n-wrap"><div class="err">패치노트를 불러오지 못했습니다.\n${esc(e.message)}</div></div>`;
    return;
  }
  const notes = notesCache;
  view.innerHTML = `<div class="n-wrap">
    <header class="n-head">
      <h1>패치노트</h1>
      <p>검색 품질 개선과 작업 기록을 날짜순으로 모았습니다.</p>
      ${notes.length ? `<div class="n-tools">
        <input type="search" id="filter" placeholder="제목·요약에서 찾기" autocomplete="off" aria-label="노트 찾기">
        <span class="count" id="count">${notes.length}개</span></div>` : ""}
    </header>
    <div id="entries">${notes.length ? entriesHTML(notes) : emptyHTML()}</div>
  </div>`;
  $("#filter")?.addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    const hit = notes.filter((n) => !q || (n.title + " " + n.excerpt + " " + n.date).toLowerCase().includes(q));
    $("#entries").innerHTML = hit.length ? entriesHTML(hit) : `<p class="muted">“${esc(q)}”와 맞는 노트가 없습니다.</p>`;
    $("#count").textContent = q ? `${hit.length} / ${notes.length}개` : `${notes.length}개`;
  });
}

function entriesHTML(notes) {
  const months = new Map();
  for (const n of notes) {
    const key = n.date.slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(n);
  }
  return [...months.entries()].map(([ym, list]) => {
    const [y, mo] = ym.split("-");
    return `<section class="month"><h2>${y}년 ${+mo}월</h2><ol class="entries">${list.map((n) => {
      const d = parseDate(n.date);
      const meta = [`읽는 데 ${n.read_min}분`, taskText(n.tasks)].filter(Boolean).join(" · ");
      return `<li><a class="entry" href="/notes/${encodeURIComponent(n.slug)}">
        <div class="e-date"><b>${d.getDate()}</b><span>${WEEK[d.getDay()]}</span></div>
        <div class="e-main"><h3>${esc(n.title)}</h3>
          ${n.excerpt ? `<p>${esc(n.excerpt)}</p>` : ""}
          <div class="e-meta">${dotDate(n.date)} · ${meta}</div></div></a></li>`;
    }).join("")}</ol></section>`;
  }).join("");
}

const emptyHTML = () => `<div class="n-empty">
  <b>아직 노트가 없습니다.</b>
  <p>프로젝트의 <code>notes/</code> 폴더에 날짜로 시작하는 마크다운 파일을 추가하면 여기에 바로 올라옵니다.</p>
  <pre>notes/2026-12-17-검색-화면-개편.md
notes/2026-12-18 벡터 검색 실험/README.md   ← 이미지를 같이 둘 때</pre></div>`;

// ── 본문 ─────────────────────────────────
async function showPost(slug) {
  view.className = "notes";
  view.innerHTML = `<div class="post-wrap"><article class="post"><a class="back" href="/notes">← 패치노트</a>
    <div class="skeleton" style="height:14px;width:160px;margin-top:28px"></div>
    <div class="skeleton" style="height:34px;width:70%;margin:12px 0 32px"></div>
    ${Array.from({ length: 6 }, () => `<div class="skeleton" style="height:14px;margin:12px 0"></div>`).join("")}</article></div>`;
  let n;
  try {
    n = await getJSON("/api/notes/" + encodeURIComponent(slug));
  } catch (e) {
    view.innerHTML = `<div class="post-wrap"><article class="post"><a class="back" href="/notes">← 패치노트</a>
      <div class="err" style="margin-top:24px">${esc(e.message)}</div></article></div>`;
    return;
  }
  document.title = `${n.title} · 패치노트 · AILaw`;
  const { html, headings } = Markdown.render(n.markdown, { base: n.base });
  const toc = headings.filter((h) => h.level >= 2);
  const meta = [`읽는 데 ${n.read_min}분`, n.tasks.total ? `할 일 ${n.tasks.done}/${n.tasks.total} 완료` : "", `수정 ${n.updated}`]
    .filter(Boolean).join(" · ");
  const navLink = (x, label, cls) => x
    ? `<a class="${cls}" href="/notes/${encodeURIComponent(x.slug)}"><span>${label}</span><b>${esc(x.title)}</b><time>${dotDate(x.date)}</time></a>`
    : `<span class="${cls}"></span>`;

  view.innerHTML = `<div class="post-wrap${toc.length > 1 ? " has-toc" : ""}">
    <article class="post">
      <a class="back" href="/notes">← 패치노트</a>
      <header class="p-head">
        <time datetime="${esc(n.date)}">${longDate(n.date)}</time>
        <h1>${esc(n.title)}</h1>
        <div class="p-meta">${esc(meta)}</div>
      </header>
      <div class="md">${html}</div>
      <nav class="p-nav" aria-label="다른 노트">
        ${navLink(n.older, "이전 노트", "older")}${navLink(n.newer, "다음 노트", "newer")}
      </nav>
    </article>
    ${toc.length > 1 ? `<aside class="toc"><h2>목차</h2><ol>${toc.map((h) =>
      `<li class="l${h.level}"><a href="#${esc(h.id)}">${esc(h.text)}</a></li>`).join("")}</ol></aside>` : ""}
  </div>`;

  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  else window.scrollTo(0, 0);
  watchToc();
}

function watchToc() {
  const links = $$(".toc a");
  if (!links.length) return;
  const byId = new Map(links.map((a) => [decodeURIComponent(a.hash.slice(1)), a]));
  const visible = new Set();
  tocObserver = new IntersectionObserver((entries) => {
    for (const e of entries) e.isIntersecting ? visible.add(e.target.id) : visible.delete(e.target.id);
    const heads = $$(".md h2, .md h3").filter((h) => byId.has(h.id));
    // 화면 위쪽을 지난 마지막 제목을 현재 위치로 본다
    let cur = heads[0];
    for (const h of heads) if (h.getBoundingClientRect().top < 140) cur = h;
    links.forEach((a) => a.classList.toggle("on", byId.get(cur?.id) === a));
  }, { rootMargin: "0px 0px -60% 0px", threshold: [0, 1] });
  $$(".md h2, .md h3").forEach((h) => tocObserver.observe(h));
}

// ── 이동·복사 ─────────────────────────────
document.addEventListener("click", (e) => {
  const copy = e.target.closest("[data-copy]");
  if (copy) {
    const code = copy.parentElement.querySelector("code").textContent;
    navigator.clipboard?.writeText(code).then(() => {
      copy.textContent = "복사됨"; setTimeout(() => (copy.textContent = "복사"), 1200);
    });
    return;
  }
  const a = e.target.closest("a[href]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
  const url = new URL(a.href, location.href);
  if (url.origin === location.origin && /^\/notes(\/|$)/.test(url.pathname) && url.pathname !== location.pathname) {
    e.preventDefault();
    history.pushState(null, "", url.pathname + url.hash);
    route();
  }
});
// 목차(#제목) 이동으로 생긴 기록은 다시 불러오지 않는다
window.addEventListener("popstate", () => { if (location.pathname !== routedPath) route(); });

route();
