# AILaw — OpenSearch 법령 검색

로컬 Docker의 OpenSearch(`law_provisions` 인덱스)를 조회하는 검색 화면과 패치노트 블로그.

```
web/
  server.py          파이썬 서버 (OpenSearch 연결, API, 정적 파일)
  queries/           OpenSearch 쿼리 템플릿 (요청마다 다시 읽음, 수정 즉시 반영)
  static/            화면 (index.html 검색, notes.html 패치노트, assets/)
notes/               패치노트 마크다운 (날짜로 시작하는 파일 = 글 한 편)
.env                 OPENSEARCH_ADMIN_PASSWORD=...  (git 제외)
```

## 실행

```bash
pip install requests
python web/server.py                    # http://127.0.0.1:8000 (이 PC에서만)
python web/server.py --host 0.0.0.0     # 같은 네트워크의 다른 PC에서도 접속
```

접속 정보는 환경변수(`OS_HOST`, `OS_USER`, `OS_PASSWORD`, `OS_INDEX`) 또는 루트 `.env` 에서 읽습니다.

| 주소 | 내용 |
|---|---|
| `/` | 법령 검색. 결과는 법령별 카드, 카드 안에 일치 조문. 조문을 누르면 오른쪽에 법령 전문 |
| `/notes` | 패치노트 목록 (월별) |
| `/notes/<파일이름>` | 패치노트 본문 (목차, 이전/다음 글) |

검색 화면 상태는 모두 URL에 남습니다 (`?q=보증금&law=…&open=…&art=…`). 주소를 그대로 공유하면 같은 화면이 열립니다.
단축키: `/` 검색창, `Esc` 법령 전문 닫기.

## 패치노트 쓰기

`notes/` 에 **날짜로 시작하는** 마크다운 파일을 추가하면 새로고침만으로 게시됩니다. 서버 재시작은 필요 없습니다.

```
notes/2026-12-17-검색-화면-개편.md
notes/2026-12-18 벡터 검색 실험/README.md      ← 이미지 등 첨부 파일을 같이 둘 때
```

- 제목: 파일 맨 앞의 `# 제목` 을 쓰고, 없으면 파일/폴더 이름의 날짜 뒷부분을 씁니다.
- 본문의 `##`, `###` 제목이 오른쪽 목차가 됩니다.
- `- [ ] 할 일` / `- [x] 끝난 일` 은 목록에 "할 일 1/3" 으로 표시됩니다.
- 폴더형 노트에서는 `![그림](chart.png)` 처럼 같은 폴더의 파일을 상대 경로로 넣을 수 있습니다.

## 쿼리 고치기

`web/queries/README.md` 참고. 검색 결과 하단 **보낸 쿼리 보기** 에서 실제로 보낸 쿼리를 복사해
Dashboards(http://localhost:5601) Dev Tools에서 실험한 뒤 `web/queries/search.json` 에 반영합니다.
