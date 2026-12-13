import test from "node:test";
import assert from "node:assert/strict";
import {
  autoExcludeBlocks,
  autoSelectStarts,
  blockId,
  buildRegions,
  continuesCard,
  detectCards,
  hasCards,
  headerBottom,
  labelCards,
  regionRectsFor,
  type DetectedBlock,
  type DetectedCard,
  type DetectedPage,
} from "../lib/pdf-extract";

/** 블록 하나 (top/bottom 만 중요하고 나머지는 기본값) */
const block = (
  top: number,
  bottom: number,
  looksLikeStart: boolean,
  left = 40,
  right = 400
): DetectedBlock => ({ top, bottom, left, right, gapAfter: 0, looksLikeStart });

/**
 * 학원 시험지 1쪽 모양.
 *   왼쪽 단: [머리말(제목·날짜칸)] [1번] [2번]
 *   오른쪽 단: [학원 로고] [3번] [4번]
 * 머리말과 로고에는 문항 번호가 없다.
 */
const samplePage = (): DetectedPage => ({
  page: 1,
  width: 840,
  height: 1188, // A4 비율
  columns: [
    {
      x0: 0,
      x1: 416,
      blocks: [
        block(60, 150, false), // 머리말 (페이지 높이의 13% 지점까지)
        block(300, 600, true), // 1번
        block(640, 900, true), // 2번
      ],
    },
    {
      x0: 424,
      x1: 840,
      blocks: [
        block(60, 140, false, 460, 800), // 학원 로고
        block(300, 560, true, 460, 800), // 3번
        block(600, 880, true, 460, 800), // 4번
      ],
    },
  ],
});

test("머리말·로고 블록은 문항 영역에서 자동으로 빠진다", () => {
  const pages = [samplePage()];
  const excluded = autoExcludeBlocks(pages);

  assert.ok(excluded.has(blockId(1, 0, 0)), "왼쪽 단 머리말이 제외되어야 한다");
  assert.ok(excluded.has(blockId(1, 1, 0)), "오른쪽 단 로고가 제외되어야 한다");
  assert.equal(excluded.size, 2, "문항 블록은 하나도 제외되면 안 된다");
});

test("문항 시작은 번호가 있는 블록으로 잡고, 머리말을 1번으로 잡지 않는다", () => {
  const pages = [samplePage()];
  const excluded = autoExcludeBlocks(pages);
  const starts = autoSelectStarts(pages, 4, excluded);

  assert.equal(starts.size, 4);
  for (const id of [blockId(1, 0, 1), blockId(1, 0, 2), blockId(1, 1, 1), blockId(1, 1, 2)]) {
    assert.ok(starts.has(id), `${id} 가 문항 시작이어야 한다`);
  }
  assert.equal(starts.has(blockId(1, 0, 0)), false, "머리말은 문항 시작이 아니다");
});

test("저장되는 영역에 머리말이 섞이지 않는다", () => {
  const pages = [samplePage()];
  const excluded = autoExcludeBlocks(pages);
  const starts = autoSelectStarts(pages, 4, excluded);
  const rects = regionRectsFor(pages, starts, excluded);

  // 문항 4개 → 4묶음
  assert.deepEqual([...new Set(rects.map((r) => r.group))].sort(), [0, 1, 2, 3]);
  // 머리말이 있던 위쪽(y < 300)을 건드리는 영역이 없어야 한다
  for (const r of rects) {
    assert.ok(r.y >= 290, `영역이 머리말까지 올라갔다 (y=${r.y})`);
  }

  const regions = buildRegions(pages, starts, [1, 2, 3, 4], "paper", "f1", excluded);
  assert.deepEqual(regions.map((r) => r.no), [1, 2, 3, 4]);
});

test("블록을 직접 삭제하면 그 블록은 어느 문항에도 들어가지 않는다", () => {
  const pages = [samplePage()];
  const auto = autoExcludeBlocks(pages);
  // 2번 문항 블록까지 사용자가 삭제한 경우
  const excluded = new Set([...auto, blockId(1, 0, 2)]);
  const starts = autoSelectStarts(pages, 3, excluded);
  const rects = regionRectsFor(pages, starts, excluded);

  assert.equal(starts.has(blockId(1, 0, 2)), false);
  // 남은 문항은 3개, 삭제한 블록 자리(640~900)를 덮는 영역이 없어야 한다
  assert.deepEqual([...new Set(rects.map((r) => r.group))].sort(), [0, 1, 2]);
  for (const r of rects.filter((x) => x.col === 0)) {
    assert.ok(r.y + r.h <= 640, `삭제한 블록까지 영역에 담겼다 (y=${r.y}, h=${r.h})`);
  }
});

test("번호를 못 찾은 단은 건드리지 않는다 (잘못 지우지 않는다)", () => {
  const pages: DetectedPage[] = [
    {
      page: 1,
      width: 840,
      height: 1188,
      columns: [
        { x0: 0, x1: 416, blocks: [block(60, 150, false), block(300, 600, false)] },
      ],
    },
  ];
  assert.equal(autoExcludeBlocks(pages).size, 0);
});

test("머리말은 1쪽에만 있다 — 2쪽부터는 아무 블록도 빼지 않는다", () => {
  const second: DetectedPage = {
    page: 2,
    width: 840,
    height: 1188,
    columns: [
      {
        x0: 0,
        x1: 416,
        blocks: [
          // 2쪽 맨 위는 앞 문항이 넘어온 부분이라 번호가 없다 → 지우면 안 된다
          block(60, 240, false),
          block(300, 620, true),
        ],
      },
    ],
  };
  const pages = [samplePage(), second];
  const excluded = autoExcludeBlocks(pages);

  assert.equal(excluded.size, 2, "1쪽 머리말 2개만 빠져야 한다");
  for (const id of [...excluded]) {
    assert.ok(id.startsWith("1:"), `1쪽 블록만 제외되어야 한다 (${id})`);
  }
  assert.equal(excluded.has(blockId(2, 0, 0)), false);

  // 2쪽 위쪽 블록은 시작을 끄면 앞 문항에 그대로 이어 붙는다
  const starts = autoSelectStarts(pages, 5, excluded);
  starts.delete(blockId(2, 0, 0));
  const rects = regionRectsFor(pages, starts, excluded);
  const carried = rects.find((r) => r.page === 2 && r.y < 300);
  assert.ok(carried, "2쪽 위쪽 내용이 영역에 담겨야 한다");
});

/* ============================== 카드형 시험지 ============================== */

/** 문항이 상자 하나에 하나씩 들어 있는 시험지 (2×2 카드) */
const cardPage = (page: number): DetectedPage => ({
  page,
  width: 596,
  height: 842,
  // 카드 좌표는 실제 시험지에서 측정한 값 (머리말 아래 2×2 배치)
  cards: [
    { x: 33, y: 107, w: 256, h: 322 },
    { x: 305, y: 107, w: 256, h: 322 },
    { x: 33, y: 468, w: 255, h: 323 },
    { x: 305, y: 468, w: 255, h: 323 },
  ],
  columns: [
    {
      x0: 0,
      x1: 596,
      blocks: [
        block(107, 429, true, 33, 289),
        block(107, 429, true, 305, 561),
        block(468, 791, true, 33, 288),
        block(468, 791, true, 305, 560),
      ],
    },
  ],
});

test("카드형 시험지는 상자 하나가 문항 하나가 된다", () => {
  const pages = [cardPage(1), cardPage(2)];
  assert.equal(hasCards(pages), true);

  // 머리말을 따로 지울 필요가 없다 (카드 안쪽만 담기므로)
  const excluded = autoExcludeBlocks(pages);
  assert.equal(excluded.size, 0);

  // 모든 카드가 문항 시작
  const starts = autoSelectStarts(pages, 8, excluded);
  assert.equal(starts.size, 8);

  const rects = regionRectsFor(pages, starts, excluded);
  assert.equal(rects.length, 8, "카드 8개 → 영역 8개");
  // 읽는 순서: 위 줄 왼쪽 → 오른쪽 → 아래 줄
  assert.deepEqual(
    rects.slice(0, 4).map((r) => [r.x, r.y]),
    [
      [29, 103],
      [301, 103],
      [29, 464],
      [301, 464],
    ]
  );
  // 카드마다 제 크기를 그대로 쓴다 (단 폭으로 뭉뚱그리지 않는다)
  assert.ok(rects.every((r) => r.w < 300), "카드 폭이 페이지 폭으로 늘어나면 안 된다");
});

test("카드형에서 문항이 아닌 상자는 지울 수 있다", () => {
  const pages = [cardPage(1)];
  const excluded = new Set([blockId(1, 0, 1)]); // 두 번째 카드 삭제
  const starts = autoSelectStarts(pages, 3, excluded);
  const rects = regionRectsFor(pages, starts, excluded);

  assert.equal(rects.length, 3);
  // 지운 카드 자리는 건너뛰고 번호가 이어진다
  const regions = buildRegions(pages, starts, [1, 2, 3], "paper", "f1", excluded);
  assert.deepEqual(regions.map((r) => r.no), [1, 2, 3]);
  assert.deepEqual(
    regions.map((r) => r.rects[0].x),
    [29, 29, 301]
  );
});

/* ---------- 해설이 두 쪽에 걸친 문항 (공통수학 심화 해설지 14번) ----------
   해설지는 한 쪽에 상자가 1~2개이고, 14번 해설이 길어 다음 쪽에 같은 번호의 상자가
   "풀이(계속)" 과 함께 한 번 더 나온다. 글자 좌표는 실제 PDF 글자 레이어에서 읽은 값. */
const solutionCard: DetectedCard = { x: 37, y: 101, w: 530, h: 712 };
const solutionPage = (page: number, cards: DetectedCard[]): DetectedPage => ({
  page,
  width: 596,
  height: 842,
  cards,
  columns: [
    {
      x0: 0,
      x1: 596,
      blocks: cards.map((c) => block(c.y, c.y + c.h, true, c.x, c.x + c.w)),
    },
  ],
});
/** 13·14·14(계속)·15 번 상자가 한 쪽씩 */
const twoPageSolution = () => [
  solutionPage(11, [{ ...solutionCard, label: "13" }]),
  solutionPage(12, [{ ...solutionCard, label: "14" }]),
  solutionPage(13, [{ ...solutionCard, label: "14", continued: true }]),
  solutionPage(14, [{ ...solutionCard, label: "15" }]),
];

test("상자 왼쪽 위 번호와 '계속' 표시를 글자 레이어에서 읽는다 (본문 속 숫자는 번호로 보지 않는다)", () => {
  const [top, bottom] = labelCards(
    [
      { x: 37, y: 101, w: 530, h: 330 },
      { x: 37, y: 462, w: 530, h: 330 },
    ],
    [
      { str: "공통수학 II · 도형의 이동 심화 해설", x: 42, y: 41 }, // 머리말 (상자 밖)
      { str: "8", x: 62, y: 128 }, // 위 상자 번호 배지
      { str: "정답", x: 294, y: 139 },
      { str: "3", x: 96, y: 173 }, // 위 상자 본문 속 숫자
      { str: "9", x: 62, y: 488 }, // 아래 상자 번호 배지
      { str: "풀이(계속)", x: 294, y: 562 },
      { str: "7 / 14", x: 537, y: 818 }, // 바닥글 쪽번호 (상자 밖)
    ]
  );
  assert.deepEqual([top.label, top.continued], ["8", undefined]);
  assert.deepEqual([bottom.label, bottom.continued], ["9", true]);
});

test("같은 번호가 이어지면 앞 문항, 번호가 다르면 '계속'이 있어도 새 문항, 번호가 없으면 '계속'으로 판단", () => {
  assert.equal(continuesCard({ ...solutionCard, label: "14" }, { ...solutionCard, label: "14" }), true);
  assert.equal(
    continuesCard({ ...solutionCard, label: "14" }, { ...solutionCard, label: "15", continued: true }),
    false
  );
  assert.equal(continuesCard(solutionCard, { ...solutionCard, continued: true }), true);
  assert.equal(continuesCard(solutionCard, solutionCard), false);
  assert.equal(continuesCard(undefined, { ...solutionCard, label: "1" }), false);
});

test("해설이 두 쪽에 걸친 문항은 두 상자가 한 문항이 되고, 뒤 번호가 밀리지 않는다", () => {
  const pages = twoPageSolution();
  const starts = autoSelectStarts(pages, 3, new Set());
  assert.equal(starts.size, 3, "상자 4개 · 문항 3개");
  assert.equal(starts.has(blockId(13, 0, 0)), false, "14 (계속) 상자는 새 문항이 아니다");

  const regions = buildRegions(pages, starts, [13, 14, 15], "solution", "f1");
  assert.deepEqual(
    regions.map((r) => [r.no, r.rects.map((x) => x.page)]),
    [
      [13, [11]],
      [14, [12, 13]],
      [15, [14]],
    ]
  );
});

test("글자 레이어가 없는 PDF도 상자를 '이어 붙이기'로 바꾸면 앞 문항에 붙는다", () => {
  // 번호를 못 읽은 상자 4개 → 자동으로는 4문항
  const pages = twoPageSolution().map((p) => ({
    ...p,
    cards: p.cards!.map(({ x, y, w, h }) => ({ x, y, w, h })),
  }));
  const starts = autoSelectStarts(pages, 3, new Set());
  assert.equal(starts.size, 4);
  // 문항 위치 확인 화면에서 13쪽 상자를 눌러 앞 문항에 이어 붙인 경우
  starts.delete(blockId(13, 0, 0));
  const regions = buildRegions(pages, starts, [13, 14, 15], "solution", "f1");
  assert.deepEqual(
    regions.map((r) => [r.no, r.rects.length]),
    [
      [13, 1],
      [14, 2],
      [15, 1],
    ]
  );
});

test("첫 상자는 이어 붙일 앞 문항이 없으므로 언제나 첫 문항이다", () => {
  const pages = [solutionPage(1, [{ ...solutionCard, continued: true }])];
  const starts = autoSelectStarts(pages, 1, new Set());
  assert.deepEqual([...starts], [blockId(1, 0, 0)]);
  const regions = buildRegions(pages, new Set(), [1], "solution", "f1");
  assert.deepEqual(regions.map((r) => r.no), [1]);
});

/* ---------- 카드형 시험지 픽셀 인식 (합성 이미지) ----------
   A4 1배율(596×842) 흰 바탕에 남색 머리말 띠, 연회색 테두리의 문항 상자 2개를 그린다. */
const PW = 596;
const PH = 842;
const blankPage = () => new Uint8ClampedArray(PW * PH * 4).fill(255);
const dot = (img: Uint8ClampedArray, x: number, y: number, v: number) => {
  const i = (y * PW + x) * 4;
  img[i] = img[i + 1] = img[i + 2] = v;
};
const hline = (img: Uint8ClampedArray, x0: number, x1: number, y: number, v: number) => {
  for (let x = x0; x <= x1; x++) dot(img, x, y, v);
};
const vline = (img: Uint8ClampedArray, x: number, y0: number, y1: number, v: number) => {
  for (let y = y0; y <= y1; y++) dot(img, x, y, v);
};
const box = (img: Uint8ClampedArray, x: number, y: number, w: number, h: number, v: number) => {
  hline(img, x, x + w, y, v);
  hline(img, x, x + w, y + h, v);
  vline(img, x, y, y + h, v);
  vline(img, x + w, y, y + h, v);
};
/** 머리말 띠 + 문항 상자 2개 (유성고 수학Ⅱ 문제지 5쪽 모양) */
const cardSheet = () => {
  const img = blankPage();
  for (let y = 0; y < 62; y++) hline(img, 0, PW - 1, y, 40); // 남색 머리말 띠
  box(img, 34, 108, 255, 681, 235); // 15번 상자 (연회색 테두리)
  box(img, 306, 108, 255, 681, 235); // 16번 상자
  return img;
};

test("머리말은 맨 위 띠까지만 — 아래에서 나란한 상자 윗선을 머리말로 보지 않는다", () => {
  const img = cardSheet();
  // 15번 (가)(나) 상자와 16번 <보기> 상자의 윗선이 같은 높이 → 합치면 가로 60% 넘게 찬다
  box(img, 51, 234, 220, 60, 60);
  box(img, 323, 234, 220, 60, 60);
  assert.equal(headerBottom(img, PW, PH), 61 + 4);

  const cards = detectCards(img, PW, PH);
  assert.deepEqual(
    cards.map((c) => [c.x, c.y, c.w, c.h]),
    [
      [34, 108, 255, 681],
      [306, 108, 255, 681],
    ],
    "문항 상자 위쪽이 잘리지 않아야 한다"
  );
});

test("문항 상자 안의 <보기> 상자는 문항으로 세지 않는다", () => {
  const img = cardSheet();
  box(img, 51, 316, 220, 117, 60); // 9번 <보기> 상자 — 세로선이 길어 카드 후보가 된다
  const cards = detectCards(img, PW, PH);
  assert.equal(cards.length, 2, "보기 상자 때문에 문항이 하나 늘면 뒤 번호가 밀린다");
  assert.deepEqual(cards.map((c) => [c.x, c.y]), [
    [34, 108],
    [306, 108],
  ]);
});
