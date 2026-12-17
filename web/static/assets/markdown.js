// 작은 마크다운 렌더러 (외부 라이브러리 없음)
// 지원: 제목, 문단, 목록(중첩·번호·체크박스), 인용, 코드 블록, 표, 구분선,
//       **굵게**, *기울임*, ~~취소선~~, `코드`, [링크](주소), ![이미지](주소), 주소 자동 링크
const Markdown = (() => {
  const escText = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const escAttr = (s) => escText(s).replace(/"/g, "&quot;");

  const RE = {
    fence: /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/,
    heading: /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/,
    hr: /^\s{0,3}([-*_])(\s*\1){2,}\s*$/,
    quote: /^\s{0,3}>\s?/,
    list: /^(\s*)([-*+]|\d{1,9}[.)])\s+/,
    tableSep: /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/,
  };

  function safeUrl(url, base) {
    url = url.trim().replace(/&amp;/g, "&").replace(/&quot;/g, '"');
    if (/^(javascript|data|vbscript):/i.test(url)) return "#";
    if (/^([a-z]+:|\/|#)/i.test(url)) return url;
    return (base || "") + url.replace(/^\.\//, "");
  }

  // ── 인라인 ──
  function inline(src, opts) {
    const codes = [];
    let s = src.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_, __, code) => {
      codes.push(`<code>${escText(code.trim())}</code>`);
      return `\u0000${codes.length - 1}\u0000`;
    });
    s = escText(s);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (_, alt, url) =>
      `<img src="${escAttr(safeUrl(url, opts.base))}" alt="${alt}" loading="lazy">`);
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, url) => {
      const href = safeUrl(url, /^[a-z]+:|^\/|^#/i.test(url) ? "" : opts.base);
      const ext = /^https?:/i.test(href) ? ` target="_blank" rel="noopener"` : "";
      return `<a href="${escAttr(href)}"${ext}>${text}</a>`;
    });
    // 태그 바깥, <a> 바깥의 맨 주소만 링크로
    let inA = 0;
    s = s.replace(/(<\/?a\b[^>]*>)|(<[^>]+>)|(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, (m, a, tag, url) => {
      if (a) { inA += a[1] === "/" ? -1 : 1; return m; }
      if (tag || inA) return m;
      return `<a href="${url}" target="_blank" rel="noopener">${url}</a>`;
    });
    s = s
      .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
      .replace(/__(?=\S)([\s\S]*?\S)__/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*(?=\S)([^*]*?\S)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>")
      .replace(/(?: {2,}|\\)\n/g, "<br>")
      .replace(/\n/g, " ");
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[+i]);
  }

  // ── 코드 블록 (JSON 은 간단히 색을 입힌다) ──
  function codeBlock(lang, code) {
    let html = escText(code);
    const t = code.trim();
    if (/^json/i.test(lang) || (/^(markdown|md)?$/i.test(lang) && /^[{\["]/.test(t))) {
      html = html.replace(/("(?:\\.|[^"\\])*")(\s*:)?|\b(-?\d+(?:\.\d+)?)\b|\b(true|false|null)\b/g, (m, str, colon, num, lit) =>
        str ? `<span class="${colon ? "k" : "s"}">${str}</span>${colon || ""}`
            : num ? `<span class="n">${num}</span>` : `<span class="l">${lit}</span>`);
    }
    const label = lang || (/^[{\[]/.test(t) ? "json" : "");
    return `<figure class="code">${label ? `<figcaption>${escText(label)}</figcaption>` : ""}` +
      `<button type="button" class="copy" data-copy>복사</button><pre><code>${html}</code></pre></figure>`;
  }

  function splitRow(line) {
    let l = line.trim();
    if (l.startsWith("|")) l = l.slice(1);
    if (l.endsWith("|") && !l.endsWith("\\|")) l = l.slice(0, -1);
    return l.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
  }

  const indentOf = (l) => l.match(/^\s*/)[0].replace(/\t/g, "    ").length;
  const isBlank = (l) => !l.trim();

  // ── 블록 ──
  function blocks(lines, ctx) {
    let out = "";
    let i = 0;
    const startsBlock = (l, next) => RE.fence.test(l) || RE.heading.test(l) || RE.hr.test(l) ||
      RE.quote.test(l) || RE.list.test(l) || (l.includes("|") && next !== undefined && RE.tableSep.test(next));

    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) { i++; continue; }

      let m;
      if ((m = line.match(RE.fence))) {
        const fence = m[1], lang = m[2], body = [];
        const ind = indentOf(line);
        i++;
        while (i < lines.length && !new RegExp(`^\\s{0,3}${fence[0]}{${fence.length},}\\s*$`).test(lines[i])) {
          body.push(lines[i].replace(new RegExp(`^ {0,${ind}}`), ""));
          i++;
        }
        i++;
        out += codeBlock(lang, body.join("\n"));
        continue;
      }
      if ((m = line.match(RE.heading))) {
        const level = m[1].length, html = inline(m[2], ctx);
        const text = html.replace(/<[^>]+>/g, "");
        let id = text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-") || "section";
        while (ctx.ids.has(id)) id += "-";
        ctx.ids.add(id);
        if (level <= 3) ctx.headings.push({ level, id, text });
        out += `<h${level} id="${escAttr(id)}">${html}<a class="anchor" href="#${escAttr(id)}" aria-label="이 제목 링크">#</a></h${level}>`;
        i++;
        continue;
      }
      if (RE.hr.test(line)) { out += "<hr>"; i++; continue; }
      if (RE.quote.test(line)) {
        const body = [];
        while (i < lines.length && !isBlank(lines[i]) && (RE.quote.test(lines[i]) || body.length)) {
          if (!RE.quote.test(lines[i]) && startsBlock(lines[i], lines[i + 1])) break;
          body.push(lines[i].replace(RE.quote, ""));
          i++;
        }
        out += `<blockquote>${blocks(body, ctx)}</blockquote>`;
        continue;
      }
      if (line.includes("|") && i + 1 < lines.length && RE.tableSep.test(lines[i + 1])) {
        const head = splitRow(line);
        const align = splitRow(lines[i + 1]).map((c) => c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "");
        i += 2;
        const rows = [];
        while (i < lines.length && !isBlank(lines[i]) && lines[i].includes("|")) rows.push(splitRow(lines[i++]));
        const cell = (tag, c, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ""}>${inline(c, ctx)}</${tag}>`;
        out += `<div class="table"><table><thead><tr>${head.map((c, k) => cell("th", c, k)).join("")}</tr></thead>` +
          `<tbody>${rows.map((r) => `<tr>${head.map((_, k) => cell("td", r[k] ?? "", k)).join("")}</tr>`).join("")}</tbody></table></div>`;
        continue;
      }
      if (RE.list.test(line)) {
        const res = list(lines, i, ctx);
        out += res.html;
        i = res.next;
        continue;
      }
      // 문단
      const para = [];
      while (i < lines.length && !isBlank(lines[i]) && !(para.length && startsBlock(lines[i], lines[i + 1]))) {
        para.push(lines[i].replace(/^\s+/, ""));
        i++;
      }
      out += `<p>${inline(para.join("\n"), ctx)}</p>`;
    }
    return out;
  }

  function list(lines, start, ctx) {
    const first = lines[start].match(RE.list);
    const baseIndent = indentOf(lines[start]);
    const ordered = /\d/.test(first[2]);
    const items = [];
    let i = start, loose = false, cur = null;

    while (i < lines.length) {
      const line = lines[i];
      const m = line.match(RE.list);
      if (m && indentOf(line) <= baseIndent + 1 && /\d/.test(m[2]) === ordered) {
        cur = { width: m[0].length, lines: [line.slice(m[0].length)], num: parseInt(m[2], 10) };
        items.push(cur);
        i++;
        continue;
      }
      if (isBlank(line)) {
        // 빈 줄 뒤에 들여쓴 줄이나 같은 목록 항목이 이어지면 목록 계속
        let j = i;
        while (j < lines.length && isBlank(lines[j])) j++;
        if (j >= lines.length) break;
        const nm = lines[j].match(RE.list);
        const cont = indentOf(lines[j]) > baseIndent + 1 || (nm && indentOf(lines[j]) <= baseIndent + 1 && /\d/.test(nm[2]) === ordered);
        if (!cont) break;
        loose = true;
        for (; i < j; i++) cur.lines.push("");
        continue;
      }
      if (indentOf(line) > baseIndent) { cur.lines.push(line.replace(new RegExp(`^ {0,${cur.width}}`), "")); i++; continue; }
      // 들여쓰지 않은 줄: 문단의 이어지는 줄이면 붙이고 아니면 목록 끝
      const prev = cur.lines[cur.lines.length - 1];
      if (!isBlank(prev) && !RE.list.test(line) && !RE.heading.test(line) && !RE.fence.test(line) && !RE.quote.test(line) && !RE.hr.test(line)) {
        cur.lines.push(line); i++; continue;
      }
      break;
    }

    const lis = items.map((it) => {
      let body = it.lines;
      let task = "";
      const tm = body[0].match(/^\[([ xX])\]\s+/);
      if (tm) {
        const done = tm[1] !== " ";
        task = `<input type="checkbox" disabled${done ? " checked" : ""}> `;
        body = [body[0].slice(tm[0].length), ...body.slice(1)];
      }
      let html = blocks(body, ctx);
      if (!loose) html = html.replace(/^<p>([\s\S]*?)<\/p>/, "$1");
      const cls = tm ? ` class="task${tm[1] !== " " ? " done" : ""}"` : "";
      return `<li${cls}>${task}${html}</li>`;
    }).join("");
    const tag = ordered ? "ol" : "ul";
    const startAttr = ordered && items[0].num !== 1 ? ` start="${items[0].num}"` : "";
    const hasTask = /class="task/.test(lis) ? ` class="tasks"` : "";
    return { html: `<${tag}${startAttr}${hasTask}>${lis}</${tag}>`, next: i };
  }

  function render(src, { base = "" } = {}) {
    const ctx = { base, ids: new Set(), headings: [] };
    const lines = src.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "").split("\n");
    return { html: blocks(lines, ctx), headings: ctx.headings };
  }

  return { render, inline: (s) => inline(s, { base: "" }) };
})();
