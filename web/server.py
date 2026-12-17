"""
AILaw 웹 서버

브라우저 -> 이 서버 -> OpenSearch(https://localhost:9200)
관리자 비밀번호는 서버에만 있고 브라우저로 나가지 않습니다.

실행:
  python web/server.py                      # http://127.0.0.1:8000 (이 PC에서만 접속)
  python web/server.py --host 0.0.0.0       # 같은 네트워크의 다른 PC에서도 접속
  python web/server.py --port 8080

설정 (환경변수, 없으면 프로젝트 루트 .env 의 값 사용):
  OS_HOST      기본 https://localhost:9200
  OS_USER      기본 admin
  OS_PASSWORD  관리자 비밀번호 (.env: OPENSEARCH_ADMIN_PASSWORD)
  OS_INDEX     기본 law_provisions

페이지
  /                 법령 검색
  /notes            패치노트 목록  (notes/*.md)
  /notes/<slug>     패치노트 본문

API
  GET /api/health
  GET /api/search?q=&page=&size=&law=&include_deleted=
  GET /api/law?name=&include_deleted=
  GET /api/notes
  GET /api/notes/<slug>

쿼리는 web/queries/*.json 에 있고 요청마다 다시 읽습니다 (저장 후 새로고침하면 반영).
"""
import argparse
import json
import mimetypes
import os
import pathlib
import re
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

import requests
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
STATIC = HERE / "static"
QUERIES = HERE / "queries"
NOTES = ROOT / "notes"


def load_dotenv(path):
    values = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                values[k.strip()] = v.strip().strip('"').strip("'")
    return values


ENV = load_dotenv(ROOT / ".env")
OS_HOST = (os.environ.get("OS_HOST") or ENV.get("OS_HOST") or "https://localhost:9200").rstrip("/")
OS_USER = os.environ.get("OS_USER") or ENV.get("OS_USER") or "admin"
OS_PASSWORD = os.environ.get("OS_PASSWORD") or ENV.get("OPENSEARCH_ADMIN_PASSWORD")
OS_INDEX = os.environ.get("OS_INDEX") or ENV.get("OS_INDEX") or "law_provisions"

session = requests.Session()
session.auth = (OS_USER, OS_PASSWORD)
session.verify = False  # 로컬 개발용 자체 서명 인증서
session.headers["Content-Type"] = "application/json"


# ── 쿼리 템플릿 ────────────────────────────────────────────────
PLACEHOLDER_RE = re.compile(r"\{\{(\w+)\}\}")


class QueryError(Exception):
    pass


def _fill(node, params, name):
    if isinstance(node, dict):
        # "//" 로 시작하는 키는 주석으로 보고 버린다
        return {k: _fill(v, params, name) for k, v in node.items() if not k.startswith("//")}
    if isinstance(node, list):
        return [_fill(v, params, name) for v in node]
    if isinstance(node, str):
        def lookup(key):
            if key not in params:
                raise QueryError(f"queries/{name}.json: 알 수 없는 자리표시 {{{{{key}}}}} "
                                 f"(사용 가능: {', '.join(sorted(params))})")
            return params[key]
        m = PLACEHOLDER_RE.fullmatch(node)
        if m:  # 값 전체가 자리표시면 숫자/객체/배열도 그대로 넣는다
            return lookup(m.group(1))
        return PLACEHOLDER_RE.sub(lambda m: str(lookup(m.group(1))), node)
    return node


def render_query(name, params):
    """queries/<name>.json 을 요청마다 새로 읽어 자리표시를 채운다 (수정 즉시 반영)."""
    path = QUERIES / f"{name}.json"
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        raise QueryError(f"queries/{name}.json 파일이 없습니다.")
    try:
        template = json.loads(raw)
    except json.JSONDecodeError as e:
        lines = raw.splitlines()
        line = lines[e.lineno - 1] if 0 < e.lineno <= len(lines) else ""
        raise QueryError(f"queries/{name}.json {e.lineno}행 {e.colno}열 JSON 오류: {e.msg}\n  {line.strip()}")
    return _fill(template, params, name)


def common_params(law, include_deleted):
    return {
        "law": law,
        "law_filter": {"term": {"law_name.raw": law}} if law else {"match_all": {}},
        "is_deleted": [True, False] if include_deleted else [False],
    }


def os_search(body, timeout=10):
    return session.post(f"{OS_HOST}/{OS_INDEX}/_search",
                        data=json.dumps(body, ensure_ascii=False).encode("utf-8"), timeout=timeout)


# ── 패치노트 (notes/) ─────────────────────────────────────────
# 지원하는 형태
#   notes/2026-12-16-키워드-검색-데모-배포.md
#   notes/2026-12-16 키워드 검색 데모 배포/README.md   (이미지 등 첨부 파일을 같이 둘 때)
# 제목은 본문 첫 '# 제목' 이 있으면 그것을, 없으면 파일/폴더 이름의 날짜 뒷부분을 쓴다.
NOTE_NAME_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})[\s_\-.]*(.*)$")
COMMENT_RE = re.compile(r"<!--.*?-->", re.S)


def _note_files():
    if not NOTES.is_dir():
        return []
    found = []
    for p in NOTES.iterdir():
        if p.is_file() and p.suffix.lower() == ".md":
            stem, md = p.stem, p
        elif p.is_dir():
            md = next((c for c in p.iterdir() if c.is_file() and c.name.lower() in ("readme.md", "index.md")), None)
            if md is None:
                continue
            stem = p.name
        else:
            continue
        m = NOTE_NAME_RE.match(stem)
        if m:
            found.append((stem, m.group(1), m.group(2), md))
    return found


def _excerpt(body, limit=160):
    """목록 첫 화면용 요약: 첫 일반 문단 (없으면 첫 목록)."""
    blocks = [b.strip() for b in re.split(r"\n\s*\n", re.sub(r"```.*?```", "", body, flags=re.S))]
    blocks = [b for b in blocks if b and not b.startswith(("#", "|", ">", "---", "<"))]
    is_list = lambda b: re.match(r"[-*+]\s|\d+\.\s", b)
    pick = next((b for b in blocks if not is_list(b)), None) or next(iter(blocks), "")
    b = re.sub(r"^\s*([-*+]\s+(\[[ xX]\]\s+)?|\d+\.\s+)", "", pick, flags=re.M)
    b = re.sub(r"\*\*|`|~~|!?\[([^\]]*)\]\([^)]*\)", lambda m: m.group(1) or "", b)
    b = re.sub(r"\s+", " ", b).strip()
    return b[:limit] + ("…" if len(b) > limit else "")


def read_note(stem, date, name_title, md_path):
    text = md_path.read_text(encoding="utf-8")
    body = COMMENT_RE.sub("", text).lstrip("﻿")
    title = name_title.replace("-", " ").replace("_", " ").strip()
    m = re.search(r"^#\s+(.+?)\s*#*\s*$", body, re.M)
    if m and not body[:m.start()].strip():  # 맨 앞의 '# 제목' 만 제목으로 쓴다
        title = m.group(1).strip()
        body = body[m.end():].lstrip("\n")
    tasks = re.findall(r"^\s*[-*]\s+\[([ xX])\]", body, re.M)
    chars = len(re.sub(r"\s", "", body))
    return {
        "slug": stem,
        "date": date,
        "title": title or date,
        "excerpt": _excerpt(body),
        "updated": time.strftime("%Y-%m-%d %H:%M", time.localtime(md_path.stat().st_mtime)),
        "read_min": max(1, round(chars / 500)),
        "tasks": {"done": sum(1 for t in tasks if t.lower() == "x"), "total": len(tasks)},
        # 이미지 등 상대 경로를 풀 때 쓰는 기준 경로 (/notes-files/...)
        "base": "/notes-files/" + (stem + "/" if md_path.parent != NOTES else ""),
        "_body": body,
    }


def list_notes():
    notes = [read_note(*f) for f in _note_files()]
    notes.sort(key=lambda n: (n["date"], n["updated"]), reverse=True)
    return notes


# ── HTTP ─────────────────────────────────────────────────────
PAGE_ROUTES = {"/": "/index.html", "/notes": "/notes.html", "/notes/": "/notes.html"}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(STATIC), **kw)

    def log_message(self, fmt, *args):
        print("[%s] %s" % (self.log_date_time_string(), fmt % args))

    def end_headers(self):
        # 개발 중에는 수정한 파일이 바로 보이도록 캐시하지 않는다
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        url = urlparse(self.path)
        path = url.path
        params = parse_qs(url.query)
        if path == "/api/health":
            return self.api_health()
        if path == "/api/search":
            return self.api_search(params)
        if path == "/api/law":
            return self.api_law(params)
        if path == "/api/notes":
            return self.api_notes()
        if path.startswith("/api/notes/"):
            return self.api_note(unquote(path[len("/api/notes/"):]))
        if path.startswith("/notes-files/"):
            return self.notes_file(unquote(path[len("/notes-files/"):]))
        if path in PAGE_ROUTES:
            self.path = PAGE_ROUTES[path]
        elif path.startswith("/notes/"):
            self.path = "/notes.html"
        return super().do_GET()

    # ── OpenSearch ──
    def api_health(self):
        try:
            r = session.get(f"{OS_HOST}/_cluster/health", timeout=5)
            r.raise_for_status()
            c = session.get(f"{OS_HOST}/{OS_INDEX}/_count", timeout=5).json()
            h = r.json()
            self.send_json(200, {"ok": True, "cluster": h.get("cluster_name"), "status": h.get("status"),
                                 "index": OS_INDEX, "docs": c.get("count")})
        except Exception as e:
            self.send_json(502, {"ok": False, "error": str(e)})

    def api_search(self, params):
        get = lambda k, d="": (params.get(k) or [d])[0]
        q = get("q").strip()[:200]
        law = get("law").strip()
        include_deleted = get("include_deleted") in ("1", "true")
        try:
            size = max(1, min(int(get("size", "10")), 50))
            page = max(1, int(get("page", "1")))
        except ValueError:
            return self.send_json(400, {"error": "size/page는 숫자여야 합니다."})
        if not q:
            return self.send_json(400, {"error": "검색어를 입력하세요."})

        qp = {**common_params(law, include_deleted), "q": q, "from": (page - 1) * size, "size": size}
        try:
            body = render_query("search", qp)
        except QueryError as e:
            return self.send_json(500, {"error": str(e)})
        t0 = time.perf_counter()
        try:
            r = os_search(body)
        except requests.RequestException as e:
            return self.send_json(502, {"error": f"OpenSearch 연결 실패: {e}"})
        elapsed = round((time.perf_counter() - t0) * 1000)
        if r.status_code != 200:
            return self.send_json(r.status_code, {"error": f"OpenSearch 오류 (queries/search.json)\n{r.text[:1500]}",
                                                  "request": body})

        res = r.json()
        group_field = (body.get("collapse") or {}).get("field")
        laws = []
        for h in res["hits"]["hits"]:
            inner_all = h.get("inner_hits") or {}
            if not group_field or not inner_all:
                return self.send_json(500, {"error": "queries/search.json 에 collapse.field 와 collapse.inner_hits 가 "
                                                     "있어야 법령 카드로 묶을 수 있습니다.", "request": body})
            inner = next(iter(inner_all.values()))["hits"]
            articles = [{"id": a["_id"], "score": a.get("_score"), "source": a["_source"],
                         "highlight": a.get("highlight", {})} for a in inner["hits"]]
            first = articles[0]["source"] if articles else {}
            laws.append({
                "law_name": h["fields"][group_field][0],
                "law_type": first.get("law_type"),
                "score": h.get("_score"),
                "article_total": inner["total"]["value"],
                "articles": articles,
            })
        aggs = res.get("aggregations", {})
        law_count = aggs.get("selected", {}).get("law_count", {}).get("value")
        if law_count is None:
            law_count = (page - 1) * size + len(laws)
        self.send_json(200, {
            "query": q, "page": page, "size": size, "law": law,
            "total": law_count,                               # 법령 수 (카드 수)
            "article_total": res["hits"]["total"]["value"],  # 일치한 조문 수
            "took_ms": res.get("took"), "roundtrip_ms": elapsed,
            "facets": {"laws": [{"key": b["key"], "count": b["doc_count"]}
                                for b in aggs.get("laws", {}).get("buckets", [])]},
            "laws": laws,
            "request": body,  # 실제로 보낸 OpenSearch 쿼리 (화면 하단 '쿼리 보기')
        })

    def api_law(self, params):
        """법령 하나의 조문 전체를 조문 순서대로 돌려준다 (법령 전문 패널)."""
        name = (params.get("name") or [""])[0].strip()
        include_deleted = (params.get("include_deleted") or ["0"])[0] in ("1", "true")
        if not name:
            return self.send_json(400, {"error": "name 파라미터가 필요합니다."})
        try:
            body = render_query("law", common_params(name, include_deleted))
        except QueryError as e:
            return self.send_json(500, {"error": str(e)})
        try:
            r = os_search(body)
        except requests.RequestException as e:
            return self.send_json(502, {"error": f"OpenSearch 연결 실패: {e}"})
        if r.status_code != 200:
            return self.send_json(r.status_code, {"error": r.text[:1000]})
        res = r.json()
        self.send_json(200, {"law_name": name, "took_ms": res.get("took"),
                             "articles": [{"id": h["_id"], "source": h["_source"]} for h in res["hits"]["hits"]]})

    # ── 패치노트 ──
    def api_notes(self):
        notes = list_notes()
        self.send_json(200, {"notes": [{k: v for k, v in n.items() if not k.startswith("_")} for n in notes]})

    def api_note(self, slug):
        notes = list_notes()
        for i, n in enumerate(notes):
            if n["slug"] == slug:
                newer = notes[i - 1] if i > 0 else None
                older = notes[i + 1] if i + 1 < len(notes) else None
                pick = lambda x: x and {"slug": x["slug"], "title": x["title"], "date": x["date"]}
                out = {k: v for k, v in n.items() if not k.startswith("_")}
                return self.send_json(200, {**out, "markdown": n["_body"], "newer": pick(newer), "older": pick(older)})
        self.send_json(404, {"error": f"'{slug}' 노트를 찾을 수 없습니다."})

    def notes_file(self, rel):
        """노트 폴더 안의 첨부 파일(이미지 등). notes/ 밖으로 나가는 경로는 막는다."""
        target = (NOTES / rel).resolve()
        if NOTES.resolve() not in target.parents or not target.is_file():
            return self.send_error(404)
        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(target.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    args = ap.parse_args()
    if not OS_PASSWORD:
        raise SystemExit("비밀번호가 없습니다. OS_PASSWORD 환경변수 또는 프로젝트 루트 .env 의 "
                         "OPENSEARCH_ADMIN_PASSWORD 를 확인하세요.")
    print(f"OpenSearch: {OS_HOST}  index: {OS_INDEX}")
    print(f"검색:     http://{args.host}:{args.port}/")
    print(f"패치노트: http://{args.host}:{args.port}/notes   (notes/ 폴더)")
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
