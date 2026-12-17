// 두 페이지(검색, 패치노트)가 같이 쓰는 함수
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 2026-12-16 → 2026.12.16 */
const dotDate = (d) => (d || "").slice(0, 10).replace(/-/g, ".");

async function getJSON(url) {
  const r = await fetch(url);
  let j;
  try { j = await r.json(); } catch { throw new Error(`${r.status} ${r.statusText}`); }
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}

async function checkHealth() {
  const dot = $("#dot"), text = $("#connText"), box = $("#conn");
  if (!dot) return;
  try {
    const j = await getJSON("/api/health");
    dot.className = "dot " + j.status;
    text.textContent = `조문 ${Number(j.docs).toLocaleString()}건`;
    box.title = `OpenSearch ${j.cluster} · 상태 ${j.status} · 인덱스 ${j.index}`;
  } catch (e) {
    dot.className = "dot red";
    text.textContent = "OpenSearch 연결 안 됨";
    box.title = e.message;
  }
}
checkHealth();
