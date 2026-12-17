# AILaw 검색 쿼리 파일

서버(`server.py`)가 **요청마다 이 폴더의 파일을 새로 읽습니다.**
파일을 저장하고 브라우저를 새로고침하면 바로 반영됩니다. 서버 재시작은 필요 없습니다.

| 파일 | 언제 쓰이나 |
|---|---|
| `search.json` | 키워드 검색 (모든 검색어) |
| `law.json` | 오른쪽 법령 전문 패널 (법령 하나의 조문 전체) |

## 작업 순서

1. 검색 결과 하단 **"보낸 쿼리 보기"** 에서 실제로 보낸 쿼리를 복사
2. Dashboards(http://localhost:5601) → Dev Tools 에 붙여 `GET law_provisions/_search` 로 실험
3. 결과가 좋으면 해당 파일에 반영하고, 값 부분만 자리표시로 바꿔 저장 → 새로고침

## 자리표시

값 전체가 `"{{이름}}"` 이면 숫자·배열·객체도 그대로 들어갑니다.
문자열 안에 섞어 쓰면(`"제{{q}}"`) 문자열로 들어갑니다.

| 자리표시 | 들어가는 값 | 쓸 수 있는 파일 |
|---|---|---|
| `{{q}}` | 검색어 문자열 | search |
| `{{from}}`, `{{size}}` | 페이지 시작 위치, 페이지당 법령 수 (숫자) | search |
| `{{is_deleted}}` | `[false]`, "삭제된 조문 포함" 체크 시 `[true, false]` | 전부 |
| `{{law}}` | 선택한 법령명 (없으면 `""`) | 전부 |
| `{{law_filter}}` | 법령 선택 시 `{"term": {"law_name.raw": ...}}`, 아니면 `{"match_all": {}}` | 전부 |

## 주석

`"//"` 로 시작하는 키는 OpenSearch로 보내기 전에 지워집니다. 메모용으로 쓰세요.

```json
{ "//": "이 줄은 전송되지 않음", "multi_match": { ... } }
```

## 화면이 기대하는 구조 (search.json)

이 부분을 바꾸면 카드 화면이 깨질 수 있습니다.

- `collapse.field` + `collapse.inner_hits` : 법령별 카드와 카드 안 조문 목록 (inner_hits 이름은 자유)
- `inner_hits._source` 에 `law_name, law_type, article_no, article_title, effective_date, is_deleted, text`
- `highlight.fields.text` / `article_title` : 카드의 강조 요약 (없으면 원문 앞부분 표시)
- `aggs.laws` (terms) : 상단 법령 칩 — 없으면 칩이 안 나옴
- `aggs.selected.law_count` (cardinality) : 결과 법령 수 — 없으면 대략값으로 대체

## 오류가 나면

JSON 문법 오류나 OpenSearch 오류는 검색 페이지에 **파일 이름과 행/열**로 표시됩니다.
서버는 죽지 않으니 파일을 고치고 다시 새로고침하면 됩니다.
