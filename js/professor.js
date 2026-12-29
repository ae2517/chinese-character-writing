/* 교수 화면 */
(() => {
  const P = { words: [], attempts: [], students: [], stuMap: new Map(), rows: [] };
  const charts = {};
  let started = false;
  let draft = [];

  try { DB.init(); } catch (e) { alert(e.message); }
  if (DB.demo) $("#demoBanner").classList.remove("hidden");

  /* ============ 로그인 ============ */
  DB.profWatch(ok => {
    $("#viewLogin").classList.toggle("hidden", ok);
    $("#viewMain").classList.toggle("hidden", !ok);
    $("#btnLogout").classList.toggle("hidden", !ok);
    if (ok) start();
  });
  $("#formLogin").onsubmit = async e => {
    e.preventDefault();
    $("#pfErr").textContent = "";
    try {
      await DB.profLogin($("#pfEmail").value.trim(), $("#pfPw").value);
      if (DB.demo) location.reload();
    } catch (err) {
      $("#pfErr").textContent = DB.demo ? err.message : "로그인에 실패했어요. 이메일/비밀번호를 확인해 주세요.";
    }
  };
  $("#btnLogout").onclick = async () => { await DB.profLogout(); if (DB.demo) location.reload(); };

  $$("#mainTabs .tab").forEach(b => b.onclick = () => {
    $$("#mainTabs .tab").forEach(x => x.classList.toggle("on", x === b));
    $$(".panel").forEach(p => p.classList.toggle("hidden", p.id !== b.dataset.p));
    if (b.dataset.p === "pStats") renderStats();
  });

  async function start() {
    if (started) return; started = true;
    await loadAll();
  }

  async function loadAll(force) {
    try {
      [P.words, P.students, P.attempts, P.logins] = await Promise.all([DB.listWords(), DB.listStudents(), DB.listAttempts(force), DB.listLogins()]);
    } catch (e) {
      console.error(e);
      Util.toast("데이터를 불러오지 못했어요: " + (e.code || e.message) + " (Firestore 규칙/교수 계정 확인)", "bad");
    }
    const wordById = new Map(P.words.map(w => [w.id, w]));
    P.attempts.forEach(a => { const w = wordById.get(a.wordId); if (w) { a.book = w.book || ""; a.lesson = w.lesson; a.word = w.word; a.pinyin = w.pinyin; a.meaning = w.meaning; } });
    Util.annotateRounds(P.attempts);
    P.stuMap = new Map(P.students.map(s => [s.id, s]));
    renderWordList(); buildDataFilters(); renderData(); buildStatFilters(); renderStudents();
  }

  /* ============ ① 단어 등록 ============ */
  async function translateKo(w) {
    try {
      const r = await fetch("https://api.mymemory.translated.net/get?q=" + encodeURIComponent(w) + "&langpair=zh-CN|ko");
      const j = await r.json();
      const t = j && j.responseData && j.responseData.translatedText;
      if (t && j.responseStatus == 200 && !/MYMEMORY|INVALID|QUERY LENGTH/i.test(t)) return t;
    } catch (e) { /* 다음 방법 */ }
    try {
      const r = await fetch("https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=ko&dt=t&q=" + encodeURIComponent(w));
      const j = await r.json();
      return (j[0] || []).map(x => x[0]).join("");
    } catch (e) { return ""; }
  }

  $("#btnAuto").onclick = async () => {
    const tokens = [...new Set($("#wInput").value.split(/[\n,，、;；\s]+/).map(s => s.trim()).filter(Boolean))];
    if (!tokens.length) { Util.toast("단어를 입력해 주세요.", "warn"); return; }
    $("#btnAuto").disabled = true; $("#autoInfo").textContent = "병음·뜻을 만드는 중…";
    draft = await Promise.all(tokens.map(async w => {
      let py = "";
      try { py = window.pinyinPro ? pinyinPro.pinyin(w, { toneType: "symbol" }).replace(/\s+/g, "") : ""; } catch (e) { /* 수동 입력 */ }
      const chars = [...w].filter(Hanzi.isHan);
      const datas = await Promise.all(chars.map(c => Hanzi.load(c)));
      const missing = chars.filter((c, i) => datas[i] === null);
      const net = datas.some(d => d === undefined);
      const strokes = datas.reduce((s, d) => s + (d ? d.strokes.length : 0), 0);
      return { word: w, pinyin: py, meaning: await translateKo(w), chars: chars.length, missing, net, strokes };
    }));
    $("#btnAuto").disabled = false; $("#autoInfo").textContent = "";
    renderDraft();
  };

  function renderDraft() {
    const t = $("#previewTbl");
    t.innerHTML = `<tr><th>단어</th><th>한어병음</th><th>한국어 뜻</th><th>획 데이터</th><th></th></tr>`;
    draft.forEach((d, i) => {
      const status = !d.chars ? '<span class="pill bad">한자 없음</span>' : d.missing.length ? `<span class="pill bad">데이터 없음: ${Util.esc(d.missing.join(""))}</span>`
        : d.net ? '<span class="pill bad">네트워크 오류</span>' : `<span class="pill ok">✔ ${d.strokes}획</span>`;
      const tr = document.createElement("tr");
      tr.innerHTML = `<td style="font-family:var(--hanzi);font-size:1.3rem">${Util.esc(d.word)}</td>
        <td><input type="text" value="${Util.esc(d.pinyin)}" data-f="pinyin"></td>
        <td><input type="text" value="${Util.esc(d.meaning)}" data-f="meaning"></td><td>${status}</td>
        <td><button class="btn sm danger">삭제</button></td>`;
      $$("input", tr).forEach(inp => inp.oninput = () => { d[inp.dataset.f] = inp.value; });
      $("button", tr).onclick = () => { draft.splice(i, 1); renderDraft(); };
      t.appendChild(tr);
    });
    $("#previewWrap").classList.toggle("hidden", !draft.length);
  }

  $("#btnSaveWords").onclick = async () => {
    const book = $("#wBook").value.trim();
    const lesson = $("#wLesson").value.trim();
    if (!book) { Util.toast("교재명을 입력해 주세요. 예: 신HSK 1", "warn"); $("#wBook").focus(); return; }
    if (!lesson) { Util.toast("과(Lesson)를 입력해 주세요. 예: 3과", "warn"); $("#wLesson").focus(); return; }
    const ok = draft.filter(d => d.chars && !d.missing.length && !d.net);
    const bad = draft.length - ok.length;
    if (!ok.length) { Util.toast("저장할 수 있는 단어가 없어요.", "warn"); return; }
    if (ok.some(d => !d.meaning.trim() || !d.pinyin.trim()) && !confirm("병음이나 뜻이 비어 있는 단어가 있어요. 그래도 저장할까요?")) return;
    const base = P.words.filter(w => (w.book || "") === book && w.lesson === lesson).reduce((m, w) => Math.max(m, w.order || 0), 0);
    const clean = s => s.replace(/[\/\\#?[\]]/g, "-");
    const list = ok.map((d, i) => {
      const old = P.words.find(w => (w.book || "") === book && w.lesson === lesson && w.word === d.word);
      const id = old ? old.id : clean(book) + "__" + clean(lesson) + "__" + d.word;      // 교재__과__단어 (같은 과 이름이 다른 교재에 있어도 구분)
      return { id, book, bookOrder: orderForBook(book), lesson, word: d.word, pinyin: d.pinyin.replace(/\s+/g, ""), meaning: d.meaning.trim(), createdAt: old ? old.createdAt : Date.now(), order: old ? old.order : base + i + 1 };
    });
    try {
      await DB.saveWords(list);
      Util.toast(`${list.length}개 단어 저장 완료` + (bad ? ` (${bad}개 제외)` : ""), "ok");
      draft = []; $("#wInput").value = ""; renderDraft();
      await loadAll();
    } catch (e) { console.error(e); Util.toast("저장 실패: " + (e.code || e.message), "bad"); }
  };

  const bookName = b => b || "교재 미지정";

  /** 교재의 현재 순서값(없으면 맨 뒤에 새로 붙일 값) */
  function orderForBook(book) {
    const own = P.words.filter(w => (w.book || "") === book && typeof w.bookOrder === "number").map(w => w.bookOrder);
    if (own.length) return Math.min(...own);
    const all = P.words.filter(w => typeof w.bookOrder === "number").map(w => w.bookOrder);
    return (all.length ? Math.max(...all) : 0) + 1;
  }

  /** 교재 순서 한 칸 위/아래로 */
  async function moveBook(book, dir) {
    const list = Util.sortBooks(P.words);
    const i = list.indexOf(book), j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    const pos = new Map(list.map((b, k) => [b, k + 1]));             // 1,2,3… 로 다시 매김
    const changed = P.words.filter(w => w.bookOrder !== pos.get(w.book || "")).map(w => ({ ...w, bookOrder: pos.get(w.book || "") }));
    try { await DB.saveWords(changed); await loadAll(); }
    catch (e) { console.error(e); Util.toast("순서 저장 실패: " + (e.code || e.message), "bad"); }
  }

  /** 한 단어 수정 저장. id 는 그대로 두어 학생들의 학습 기록·진행 상황이 끊기지 않게 함 */
  async function saveWordEdit(w, v) {
    v = { word: v.word.trim(), pinyin: v.pinyin.replace(/\s+/g, ""), meaning: v.meaning.trim(), book: v.book.trim(), lesson: v.lesson.trim() };
    if (!v.word || !v.book || !v.lesson) { Util.toast("단어, 교재명, 과는 비울 수 없어요.", "warn"); return false; }
    const chars = [...v.word].filter(Hanzi.isHan);
    if (!chars.length) { Util.toast("한자가 들어 있는 단어를 입력해 주세요.", "warn"); return false; }
    if (v.word !== w.word) {
      const datas = await Promise.all(chars.map(c => Hanzi.load(c)));
      if (datas.some(d => d === undefined)) { Util.toast("획 데이터를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.", "bad"); return false; }
      if (datas.some(d => d === null)) { Util.toast("획 데이터가 없는 글자가 있어요: " + chars.filter((c, i) => datas[i] === null).join(" "), "bad"); return false; }
      const n = P.attempts.filter(a => a.wordId === w.id).length;
      if (n && !confirm(`이 단어로 쌓인 학습 기록 ${n}건이 있어요.\n단어를 '${w.word}' → '${v.word}'(으)로 바꾸면 그 기록들도 새 단어로 표시됩니다.\n(완전히 다른 단어라면 새 단어로 등록하는 편이 좋아요.) 계속할까요?`)) return false;
    }
    if (P.words.some(x => x.id !== w.id && (x.book || "") === v.book && x.lesson === v.lesson && x.word === v.word)) {
      Util.toast("같은 교재·과에 이미 같은 단어가 있어요.", "warn"); return false;
    }
    const moved = (w.book || "") !== v.book || w.lesson !== v.lesson;
    const order = moved ? P.words.filter(x => (x.book || "") === v.book && x.lesson === v.lesson).reduce((m, x) => Math.max(m, x.order || 0), 0) + 1 : w.order;
    const bookOrder = (w.book || "") === v.book ? w.bookOrder : orderForBook(v.book);
    await DB.saveWords([{ ...w, ...v, order, bookOrder, updatedAt: Date.now() }]);
    return true;
  }

  /** 교재명 또는 과 이름을 한 번에 바꾸기(그 묶음의 모든 단어에 적용) */
  async function renameGroup(kind, book, lesson) {
    const label = kind === "book" ? "교재명" : "과 이름";
    const cur = kind === "book" ? book : lesson;
    const next = (prompt(`${label}을(를) 바꿔 주세요.\n(현재: ${cur || "교재 미지정"})`, cur) || "").trim();
    if (!next || next === cur) return;
    const targets = P.words.filter(w => (w.book || "") === book && (kind === "book" || w.lesson === lesson));
    const exists = kind === "book"
      ? P.words.some(w => (w.book || "") === next)
      : P.words.some(w => (w.book || "") === book && w.lesson === next);
    if (exists && !confirm(`'${next}'은(는) 이미 있어요. 합쳐서 같은 묶음으로 만들까요?`)) return;
    // 합치면서 같은 교재·과·단어가 겹치면 막음
    const clash = targets.find(w => P.words.some(x => !targets.includes(x) && (x.book || "") === (kind === "book" ? next : book) && x.lesson === (kind === "book" ? w.lesson : next) && x.word === w.word));
    if (clash) { Util.toast(`'${clash.word}' 단어가 이미 같은 위치에 있어서 합칠 수 없어요.`, "warn"); return; }
    const mergedOrder = kind === "book" && exists ? orderForBook(next) : null;      // 이미 있는 교재로 합치면 그 교재의 순서를 따름
    const list = targets.map(w => kind === "book" ? { ...w, book: next, ...(mergedOrder != null ? { bookOrder: mergedOrder } : {}) } : { ...w, lesson: next });
    try { await DB.saveWords(list); Util.toast(`${list.length}개 단어의 ${label}을(를) 바꿨어요.`, "ok"); await loadAll(); }
    catch (e) { console.error(e); Util.toast("저장 실패: " + (e.code || e.message), "bad"); }
  }

  function renderWordList() {
    const fill = (id, vals) => { const dl = $(id); dl.innerHTML = ""; vals.forEach(v => { const o = document.createElement("option"); o.value = v; dl.appendChild(o); }); };
    fill("#bookList", Util.sortBooks(P.words).filter(Boolean));
    fill("#lessonList", [...new Set(P.words.map(w => w.lesson))].sort(Util.nat));
    const box = $("#wordList"); box.innerHTML = "";
    if (!P.words.length) { box.innerHTML = '<p class="muted">아직 등록된 단어가 없어요.</p>'; return; }
    const bookList = Util.sortBooks(P.words);
    bookList.forEach((b, bi) => {
      const bh = document.createElement("div"); bh.className = "row"; bh.style.marginTop = "18px";
      bh.innerHTML = `<h2 style="margin:0">📖 ${Util.esc(bookName(b))}</h2>
        <button class="btn sm" ${bi === 0 ? "disabled" : ""} title="교재 순서를 위로" aria-label="교재 순서를 위로">▲</button>
        <button class="btn sm" ${bi === bookList.length - 1 ? "disabled" : ""} title="교재 순서를 아래로" aria-label="교재 순서를 아래로">▼</button>
        <button class="btn sm">✏ ${b ? "교재명 수정" : "교재명 지정"}</button>`;
      const [up, down, ren] = $$("button", bh);
      up.onclick = () => moveBook(b, -1); down.onclick = () => moveBook(b, 1);
      ren.onclick = () => renameGroup("book", b, "");
      box.appendChild(bh);
      const inBook = P.words.filter(w => (w.book || "") === b);
      [...new Set(inBook.map(w => w.lesson))].sort(Util.nat).forEach(l => {
        const h = document.createElement("div"); h.className = "row"; h.style.margin = "10px 0 4px";
        h.innerHTML = `<h3 style="margin:0">${Util.esc(l)}</h3><button class="btn sm">✏ 과 이름 수정</button>`;
        $("button", h).onclick = () => renameGroup("lesson", b, l);
        box.appendChild(h);
        const wrap = document.createElement("div"); wrap.className = "tscroll"; wrap.style.maxHeight = "none";
        const t = document.createElement("table"); t.className = "t";
        t.innerHTML = "<tr><th>단어</th><th>병음</th><th>뜻</th><th>학습 시도</th><th></th></tr>";
        inBook.filter(w => w.lesson === l).sort((a, c) => (a.order || 0) - (c.order || 0)).forEach(w => {
          const n = P.attempts.filter(a => a.wordId === w.id).length;
          const tr = document.createElement("tr");
          const show = () => {
            tr.innerHTML = `<td style="font-family:var(--hanzi);font-size:1.2rem">${Util.esc(w.word)}</td><td>${Util.esc(w.pinyin)}</td><td>${Util.esc(w.meaning)}</td><td>${n}</td>
              <td><button class="btn sm">🔊</button> <button class="btn sm">✏ 수정</button> <button class="btn sm danger">삭제</button></td>`;
            const [b1, b2, b3] = $$("button", tr);
            b1.onclick = () => TTS.speak(w.word);
            b2.onclick = edit;
            b3.onclick = async () => {
              if (!confirm(`'${w.word}' 단어를 학생 화면에서 삭제할까요?\n(이미 쌓인 학습 기록은 그대로 남습니다.)`)) return;
              await DB.deleteWord(w.id); await loadAll();
            };
          };
          const edit = () => {
            tr.innerHTML = `<td colspan="5"><div class="editgrid">
              <label>교재명<input data-k="book" type="text" list="bookList" value="${Util.esc(w.book || "")}"></label>
              <label>과<input data-k="lesson" type="text" list="lessonList" value="${Util.esc(w.lesson)}"></label>
              <label>단어<input data-k="word" type="text" value="${Util.esc(w.word)}"></label>
              <label>병음<input data-k="pinyin" type="text" value="${Util.esc(w.pinyin)}"></label>
              <label>뜻<input data-k="meaning" type="text" value="${Util.esc(w.meaning)}"></label>
              </div><div class="row" style="margin-top:8px"><button class="btn primary sm">💾 저장</button><button class="btn sm">취소</button>
              <button class="btn sm" title="단어를 바꾼 경우 병음을 다시 만들어 채웁니다">🔄 병음 다시 만들기</button></div></td>`;
            const v = () => Object.fromEntries($$("input", tr).map(i => [i.dataset.k, i.value]));
            const [sv, cancel, regen] = $$("button", tr);
            sv.onclick = async () => {
              sv.disabled = true;
              try { if (await saveWordEdit(w, v())) { Util.toast("수정했어요.", "ok"); await loadAll(); return; } }
              catch (e) { console.error(e); Util.toast("저장 실패: " + (e.code || e.message), "bad"); }
              sv.disabled = false;
            };
            cancel.onclick = show;
            regen.onclick = () => { try { const py = pinyinPro.pinyin($("[data-k=word]", tr).value.trim(), { toneType: "symbol" }).replace(/\s+/g, ""); $("[data-k=pinyin]", tr).value = py; } catch (e) { Util.toast("병음을 만들지 못했어요.", "warn"); } };
          };
          show();
          t.appendChild(tr);
        });
        wrap.appendChild(t); box.appendChild(wrap);
      });
    });
  }

  /* ============ 필터 공통 ============ */
  function mkSelect(id, label, opts, container, onchange, sel) {
    const d = document.createElement("div");
    d.innerHTML = `<label for="${id}">${label}</label><select id="${id}"></select>`;
    container.appendChild(d);
    const s = $("select", d);
    opts.forEach(([v, t]) => { const o = document.createElement("option"); o.value = v; o.textContent = t; s.appendChild(o); });
    if (sel != null) s.value = sel;
    s.onchange = onchange;
    return s;
  }
  const uniq = (arr) => [...new Set(arr)].sort(Util.nat);

  function readFilters(prefix) {
    const v = id => { const e = $("#" + prefix + id); return e ? e.value : ""; };
    return { book: v("Book"), lesson: v("Lesson"), word: v("Word"), student: v("Student"), mode: v("Mode"), consent: v("Consent"), from: v("From"), to: v("To") };
  }
  function applyFilters(f) {
    return P.attempts.filter(a => {
      if (f.book && (f.book === "__none__" ? a.book : a.book !== f.book)) return false;
      if (f.lesson && a.lesson !== f.lesson) return false;
      if (f.word && a.wordId !== f.word) return false;
      if (f.student && a.studentId !== f.student) return false;
      if (f.mode && a.mode !== f.mode) return false;
      if (f.consent === "yes" && !(P.stuMap.get(a.studentId) || {}).consent) return false;
      if (f.from && a.date < f.from) return false;
      if (f.to && a.date > f.to) return false;
      return true;
    });
  }
  function filterBlock(prefix, container, onchange, withDates, defMode) {
    const prev = readFilters(prefix);
    container.innerHTML = "";
    const bk = a => a.book || "";
    const inAttempts = new Set(P.attempts.map(bk));
    const books = [...Util.sortBooks(P.words).filter(b => inAttempts.has(b)), ...[...inAttempts].filter(b => !P.words.some(w => (w.book || "") === b)).sort(Util.nat)];
    const NONE = "__none__";
    const selBook = mkSelect(prefix + "Book", "교재", [["", "전체"], ...books.map(b => [b === "" ? NONE : b, bookName(b)])], container, () => { refill(); onchange(); }, prev.book);
    const selLesson = mkSelect(prefix + "Lesson", "과", [["", "전체"]], container, () => { refill(); onchange(); }, "");
    const selWord = mkSelect(prefix + "Word", "단어", [["", "전체"]], container, onchange, "");
    // 교재를 고르면 그 교재의 과만, 과까지 고르면 그 과의 단어만 보이게
    function refill(wantLesson) {
      const b = selBook.value;
      const inBook = P.attempts.filter(a => !b || (b === NONE ? !a.book : a.book === b));
      const wanted = wantLesson !== undefined ? wantLesson : selLesson.value;
      const lessonVal = wanted && inBook.some(a => a.lesson === wanted) ? wanted : "";
      const lessons = uniq(inBook.map(a => a.lesson));
      selLesson.innerHTML = ""; [["", "전체"], ...lessons.map(l => [l, l])].forEach(([v, t]) => { const o = document.createElement("option"); o.value = v; o.textContent = t; selLesson.appendChild(o); });
      selLesson.value = lessonVal;
      const inLesson = inBook.filter(a => !selLesson.value || a.lesson === selLesson.value);
      const ws = new Map(); inLesson.forEach(a => ws.set(a.wordId, a.lesson + " · " + a.word));
      const wordVal = selWord.value && ws.has(selWord.value) ? selWord.value : "";
      selWord.innerHTML = ""; [["", "전체"], ...[...ws.entries()].sort((a, c) => Util.nat(a[1], c[1]))].forEach(([v, t]) => { const o = document.createElement("option"); o.value = v; o.textContent = t; selWord.appendChild(o); });
      selWord.value = wordVal;
    }
    refill(prev.lesson);
    if (prev.word && [...selWord.options].some(o => o.value === prev.word)) selWord.value = prev.word;
    mkSelect(prefix + "Student", "학습자", [["", "전체"], ...uniq(P.attempts.map(a => a.studentId)).map(s => [s, s])], container, onchange, prev.student);
    mkSelect(prefix + "Mode", "연습 유형", [["", "전체"], ["blank", "빈칸쓰기"], ["trace", "따라쓰기"]], container, onchange, prev.mode || defMode || "");
    mkSelect(prefix + "Consent", "연구 동의", [["", "전체"], ["yes", "동의자만"]], container, onchange, prev.consent);
    if (withDates) {
      [["From", "시작일"], ["To", "종료일"]].forEach(([k, l]) => {
        const d = document.createElement("div");
        d.innerHTML = `<label for="${prefix}${k}">${l}</label><input id="${prefix}${k}" type="date">`;
        container.appendChild(d); $("input", d).onchange = onchange; $("input", d).value = prev[k.toLowerCase()] || "";
      });
    }
  }

  /* ---- 열 순서·표시 설정 (브라우저에 저장, 엑셀 열 순서에도 적용) ---- */
  const DEFAULT_ORDER = ["학습자ID", "학습날짜", "교재명", "과", "학습단어", "연습유형", "연습횟수(유형별)", "전체연습회차", "획순다시보기횟수", "다음획힌트횟수", "소요시간(초)",
    "획수오류", "획순오류", "획시작위치오류", "자형오류", "획수점수", "획순점수", "획시작위치점수", "자형점수", "최종점수"];
  const allKeys = () => Object.keys(Export.attemptRow({}, {}));
  function loadCols() {
    const keys = allKeys();
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("prof_cols")); } catch (e) { /* 기본값 */ }
    let order = saved && Array.isArray(saved.order) ? saved.order.filter(k => keys.includes(k)) : DEFAULT_ORDER.filter(k => keys.includes(k));
    if (saved && !order.includes("교재명") && keys.includes("교재명")) { const i = order.indexOf("과"); order.splice(i >= 0 ? i : order.length, 0, "교재명"); }   // 새 열은 '과' 앞에
    keys.forEach(k => { if (!order.includes(k)) order.push(k); });                    // 새로 생긴 열은 뒤에 추가
    const hidden = saved && Array.isArray(saved.hidden) ? new Set(saved.hidden) : new Set(keys.filter(k => !DEFAULT_ORDER.includes(k)));
    return { order, hidden };
  }
  const saveCols = c => localStorage.setItem("prof_cols", JSON.stringify({ order: c.order, hidden: [...c.hidden] }));
  const visibleCols = () => { const c = loadCols(); return c.order.filter(k => !c.hidden.has(k)); };

  function renderColList() {
    const c = loadCols(), box = $("#colList");
    box.innerHTML = "";
    c.order.forEach((k, i) => {
      const row = document.createElement("div");
      row.className = "colrow" + (c.hidden.has(k) ? " off" : "");
      row.innerHTML = `<span class="no">${i + 1}</span><label><input type="checkbox" ${c.hidden.has(k) ? "" : "checked"}> ${Util.esc(k)}</label>
        <button class="btn sm" ${i === 0 ? "disabled" : ""} aria-label="위로">▲</button><button class="btn sm" ${i === c.order.length - 1 ? "disabled" : ""} aria-label="아래로">▼</button>`;
      const [up, down] = $$("button", row);
      $("input", row).onchange = e => { if (e.target.checked) c.hidden.delete(k); else c.hidden.add(k); saveCols(c); renderColList(); renderData(); };
      const move = d => { const j = i + d; [c.order[i], c.order[j]] = [c.order[j], c.order[i]]; saveCols(c); renderColList(); renderData(); };
      up.onclick = () => move(-1); down.onclick = () => move(1);
      box.appendChild(row);
    });
  }
  $("#btnCols").onclick = () => { renderColList(); $("#colModal").classList.remove("hidden"); };
  $("#colClose").onclick = () => $("#colModal").classList.add("hidden");
  $("#colModal").onclick = e => { if (e.target.id === "colModal") $("#colModal").classList.add("hidden"); };
  $("#colReset").onclick = () => { localStorage.removeItem("prof_cols"); renderColList(); renderData(); };

  /* ============ ② 학습 데이터 ============ */
  function buildDataFilters() {
    const pw = $("#dSortWord") ? $("#dSortWord").value : "none", pr = $("#dSortRound") ? $("#dSortRound").value : "recent";
    filterBlock("d", $("#dataFilters"), renderData, true, "");
    mkSelect("dSortWord", "정렬 ① 학습단어", [["none", "사용 안 함"], ["asc", "단어 오름차순 (병음 순)"], ["desc", "단어 내림차순"]], $("#dataFilters"), renderData, pw);
    mkSelect("dSortRound", "정렬 ② 연습횟수 (같은 단어 안에서)", [["recent", "최근 시도순"], ["allAsc", "전체 연습회차 오름차순"], ["allDesc", "전체 연습회차 내림차순"], ["typeAsc", "유형별 연습횟수 오름차순 (따라쓰기→빈칸쓰기)"], ["typeDesc", "유형별 연습횟수 내림차순 (빈칸쓰기→따라쓰기)"]], $("#dataFilters"), renderData, pr);
  }

  function renderData() {
    const sw = ($("#dSortWord") || {}).value || "none", sr = ($("#dSortRound") || {}).value || "recent";
    const wordCmp = (x, y) => x.word.localeCompare(y.word, "zh-CN");              // 중국어 병음 순
    const rows = applyFilters(readFilters("d")).sort((x, y) => {
      if (sw !== "none") {
        const c = wordCmp(x, y);
        if (c) return sw === "asc" ? c : -c;
      }
      if (sr === "recent") return y.ts - x.ts;
      const modeIdx = a => (a.mode === "trace" ? 0 : 1);
      let d;
      if (sr === "allAsc") d = x._ov - y._ov;
      else if (sr === "allDesc") d = y._ov - x._ov;
      else if (sr === "typeAsc") d = modeIdx(x) - modeIdx(y) || x._mr - y._mr;      // 따라쓰기 1,2,3… → 빈칸쓰기 1,2,3…
      else d = modeIdx(y) - modeIdx(x) || y._mr - x._mr;                            // 빈칸쓰기 …3,2,1 → 따라쓰기 …3,2,1
      return d || Util.nat(x.studentId, y.studentId) || x.ts - y.ts;
    });
    P.rows = rows;
    const stu = new Set(rows.map(r => r.studentId)), words = new Set(rows.map(r => r.wordId));
    const mean = (f) => { const v = rows.map(f); return v.length ? Util.round1(v.reduce((s, x) => s + x, 0) / v.length) : "-"; };
    $("#dataStat").innerHTML = `<div><span class="muted small">시도 수</span><b>${rows.length}</b></div><div><span class="muted small">학습자</span><b>${stu.size}</b></div>
      <div><span class="muted small">단어</span><b>${words.size}</b></div><div><span class="muted small">평균 최종점수</span><b>${mean(r => r.finalScore)}</b></div>
      <div><span class="muted small">평균 소요시간(초)</span><b>${mean(r => r.durationSec)}</b></div>`;
    const cols = ["필기", ...visibleCols()];
    const t = $("#dataTbl");
    t.innerHTML = "<tr>" + cols.map(c => `<th>${c}</th>`).join("") + "</tr>";
    rows.slice(0, 300).forEach(a => {
      const r = Export.attemptRow(a, P.stuMap.get(a.studentId));
      const tr = document.createElement("tr");
      tr.innerHTML = cols.map(c => c === "필기" ? `<td><button class="btn sm">보기</button></td>` : `<td>${Util.esc(r[c] === "" || r[c] == null ? "-" : r[c])}</td>`).join("");
      $("button", tr).onclick = () => showInk(a);
      t.appendChild(tr);
    });
    $("#dataNote").textContent = rows.length > 300 ? `화면에는 최근 300건만 표시합니다. 엑셀 파일에는 모든 행(${rows.length}건)과 학습자 정보·획별 상세가 들어갑니다.` : "엑셀 파일에는 학습자 정보·회차별 요약·획별 상세·변수 설명 시트가 함께 들어갑니다.";
  }

  $("#btnRefresh").onclick = async () => { await loadAll(true); Util.toast("새로 불러왔어요.", "ok"); };
  async function doExport(list, label) {
    if (!list.length) { Util.toast("내려받을 데이터가 없어요.", "warn"); return; }
    try {
      const strokeDocs = await DB.listStrokes();
      Export.download({ attempts: list, students: P.students, strokeDocs, logins: P.logins, colOrder: loadCols().order }, label);
    } catch (e) { console.error(e); Util.toast("엑셀 생성 실패: " + e.message, "bad"); }
  }
  $("#btnXlsxAll").onclick = () => doExport(P.attempts, "전체");
  $("#btnXlsxFilt").onclick = () => doExport(P.rows, "필터결과");

  /* ---- 필기 이미지 ---- */
  const inkOf = async id => { const docs = await DB.listStrokes(); return (docs.find(x => x.id === id) || {}).ink || null; };
  const attLabel = a => a.studentId + " · " + a.date + " · " + a.word + " · " + (a.mode === "trace" ? "따라쓰기 " : "빈칸쓰기 ") + a._mr + "회차(전체 " + a._ov + "번째) · " + a.finalScore + "점";
  let curInk = null;

  async function drawInk() {
    const out = await Ink.svg(curInk.ink, { color: $("#inkColor").checked, answer: $("#inkAnswer").checked });
    curInk.out = out;
    $("#inkView").innerHTML = out.markup;
  }
  async function showInk(a) {
    try {
      const ink = await inkOf(a.id);
      if (!ink) { Util.toast("이 시도에는 저장된 필기 이미지가 없어요. (이전 버전에서 저장된 기록)", "warn"); return; }
      curInk = { a, ink };
      $("#inkTitle").textContent = attLabel(a);
      $("#inkMeta").textContent = "획순 다시 보기 " + (a.replayCount ?? "-") + "회 · 다음 획 힌트 " + (a.hintCount ?? "-") + "회 · 되돌리기 " + (a.undoCount ?? "-") + "회 · 소요 " + a.durationSec + "초";
      $("#inkModal").classList.remove("hidden");
      await drawInk();
    } catch (e) { console.error(e); Util.toast("필기 이미지를 불러오지 못했어요.", "bad"); }
  }
  $("#inkClose").onclick = () => $("#inkModal").classList.add("hidden");
  $("#inkModal").onclick = e => { if (e.target.id === "inkModal") $("#inkModal").classList.add("hidden"); };
  $("#inkColor").onchange = $("#inkAnswer").onchange = () => curInk && drawInk();
  const fname = a => [a.studentId, a.date, a.word, (a.mode === "trace" ? "trace" : "blank") + a._mr, "all" + a._ov, a.id.slice(-5)].join("_").replace(/[\\/:*?"<>|\s]/g, "");
  const save = (blob, name) => { const u = URL.createObjectURL(blob), el = document.createElement("a"); el.href = u; el.download = name; el.click(); setTimeout(() => URL.revokeObjectURL(u), 2000); };
  $("#inkPng").onclick = async () => {
    if (!curInk) return;
    save(await Ink.toPng(curInk.out.markup, curInk.out.w, curInk.out.h), fname(curInk.a) + ".png");
  };
  $("#btnInkZip").onclick = async () => {
    if (!P.rows.length) { Util.toast("내려받을 시도가 없어요.", "warn"); return; }
    if (typeof JSZip === "undefined") { Util.toast("ZIP 라이브러리를 불러오지 못했어요.", "bad"); return; }
    Util.toast("이미지를 만드는 중… (" + P.rows.length + "건)");
    try {
      const docs = await DB.listStrokes();
      const byId = new Map(docs.map(x => [x.id, x]));
      const zip = new JSZip(); let n = 0;
      for (const a of P.rows) {
        const ink = (byId.get(a.id) || {}).ink;
        if (!ink) continue;
        const o = await Ink.svg(ink, {});
        zip.file(fname(a) + ".png", await Ink.toPng(o.markup, o.w, o.h));
        n++;
      }
      if (!n) { Util.toast("필기 이미지가 저장된 시도가 없어요.", "warn"); return; }
      save(await zip.generateAsync({ type: "blob" }), "간화자필기이미지_" + Util.today().replace(/-/g, "") + ".zip");
    } catch (e) { console.error(e); Util.toast("ZIP 생성 실패: " + e.message, "bad"); }
  };

  /* ============ ③ 회차별 변화 ============ */
  function buildStatFilters() { filterBlock("s", $("#statFilters"), renderStats, false, "blank"); }

  function renderStats() {
    const rows = applyFilters(readFilters("s"));
    const by = new Map();
    rows.forEach(a => { const k = a.mode + ":" + a._mr; if (!by.has(k)) by.set(k, []); by.get(k).push(a); });
    const lab = k => { const [mo, n] = k.split(":"); return (mo === "trace" ? "따라쓰기 " : "빈칸쓰기 ") + n + "회차"; };
    const rounds = [...by.keys()].sort((a, b) => { const [ma, na] = a.split(":"), [mb, nb] = b.split(":"); return (ma === mb ? 0 : ma === "trace" ? -1 : 1) || na - nb; });
    const m = (arr, f) => Util.round1(Util.mean(arr.map(f)));
    const stats = rounds.map(r => { const a = by.get(r); return {
      r, lab: lab(r), n: a.length, time: m(a, x => x.durationSec), c: m(a, x => x.scoreCount), o: m(a, x => x.scoreOrder), s: m(a, x => x.scoreStart), f: m(a, x => x.scoreShape), fin: m(a, x => x.finalScore),
      rp: m(a, x => x.replayCount || 0), hn: m(a, x => x.hintCount || 0), ce: m(a, x => x.countErr), oe: m(a, x => x.orderErr), se: m(a, x => x.startErr), fe: m(a, x => x.formErr) }; });

    const t = $("#statTbl");
    t.innerHTML = "<tr><th>연습유형·회차</th><th>시도 수</th><th>소요시간(초)</th><th>획수 점수</th><th>획순 점수</th><th>시작위치 점수</th><th>자형 점수</th><th>최종 점수</th><th>획수 오류</th><th>획순 오류</th><th>시작위치 오류</th><th>자형 오류</th><th>획순 다시 보기</th><th>다음 획 힌트</th></tr>" +
      stats.map(s => `<tr><td>${s.lab}</td><td>${s.n}</td><td>${s.time}</td><td>${s.c}</td><td>${s.o}</td><td>${s.s}</td><td>${s.f}</td><td><b>${s.fin}</b></td><td>${s.ce}</td><td>${s.oe}</td><td>${s.se}</td><td>${s.fe}</td><td>${s.rp}</td><td>${s.hn}</td></tr>`).join("");
    if (!stats.length) t.innerHTML = '<tr><td class="muted">해당 조건의 데이터가 없어요.</td></tr>';

    const labels = stats.map(s => s.lab);
    // 모두 80점 이상이면 80~100. 80점 아래 값이 있으면 잘리지 않게 그 아래 10점 단위까지 넓힘
    const low = Math.min(80, ...stats.flatMap(s => [s.c, s.o, s.s, s.f, s.fin]));
    const yMin = Math.floor(low / 10) * 10;
    drawChart("chScore", "line", labels, [
      ["획수 점수", stats.map(s => s.c), "#2563eb"], ["획순 점수", stats.map(s => s.o), "#d98a00"],
      ["시작위치 점수", stats.map(s => s.s), "#1f9d55"], ["자형 점수", stats.map(s => s.f), "#8e44ad"], ["최종 점수", stats.map(s => s.fin), "#c0392b"]
    ], `회차별 평균 점수 (${yMin}~100)`, 100, yMin);
    drawChart("chTime", "bar", labels, [["평균 소요시간(초)", stats.map(s => s.time), "#5d6b7c"]], "회차별 평균 소요시간(초)");

    // 학습자별 첫 회차 → 마지막 회차
    const grp = new Map();
    rows.forEach(a => { const k = a.studentId + "|" + a.wordId; if (!grp.has(k)) grp.set(k, []); grp.get(k).push(a); });
    const fmt = (a, b) => `${a} → ${b} (${b - a >= 0 ? "+" : ""}${Util.round1(b - a)})`;
    const pt = $("#perStudentTbl");
    pt.innerHTML = "<tr><th>학습자</th><th>단어</th><th>시도</th><th>최종점수</th><th>획수 점수</th><th>획순 점수</th><th>시작위치 점수</th><th>자형 점수</th><th>소요시간(초)</th></tr>";
    [...grp.values()].sort((a, b) => Util.nat(a[0].studentId, b[0].studentId) || Util.nat(a[0].word, b[0].word)).forEach(arr => {
      arr.sort((a, b) => a._ov - b._ov || a.ts - b.ts);
      const f = arr[0], l = arr[arr.length - 1];
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${Util.esc(f.studentId)}</td><td>${Util.esc(f.word)}</td><td>${arr.length}</td><td>${fmt(f.finalScore, l.finalScore)}</td><td>${fmt(f.scoreCount, l.scoreCount)}</td><td>${fmt(f.scoreOrder, l.scoreOrder)}</td><td>${fmt(f.scoreStart, l.scoreStart)}</td><td>${fmt(f.scoreShape, l.scoreShape)}</td><td>${fmt(f.durationSec, l.durationSec)}</td>`;
      pt.appendChild(tr);
    });
  }

  function drawChart(id, type, labels, sets, title, max, min = 0) {
    if (typeof Chart === "undefined") return;
    if (charts[id]) charts[id].destroy();
    charts[id] = new Chart($("#" + id), {
      type,
      data: { labels, datasets: sets.map(([label, data, color]) => ({ label, data, borderColor: color, backgroundColor: type === "bar" ? color : color + "33", tension: .25, pointRadius: 4, borderWidth: label === "최종 점수" ? 4 : 2 })) },
      options: { responsive: true, maintainAspectRatio: false, plugins: { title: { display: true, text: title }, legend: { position: "bottom" } }, scales: { y: { min, max } } }
    });
  }

  /* ============ ④ 학생 ============ */
  /** 탈퇴 처리: 범위 선택 + 학습자 ID 다시 입력해야 삭제 버튼이 켜짐 */
  function openDelete(s, attemptCount) {
    $("#delWho").innerHTML = `학습자 ID <b>${Util.esc(s.id)}</b> (학습 기록 ${attemptCount}건)`;
    $("#delConfirm").value = ""; $("#delGo").disabled = true;
    $$("input[name=delScope]").forEach(r => { r.checked = r.value === "account"; });
    $("#delModal").classList.remove("hidden");
    $("#delConfirm").oninput = () => { $("#delGo").disabled = $("#delConfirm").value.trim() !== s.id; };
    $("#delCancel").onclick = () => $("#delModal").classList.add("hidden");
    $("#delGo").onclick = async () => {
      const all = $("input[name=delScope]:checked").value === "all";
      $("#delGo").disabled = true;
      try {
        await DB.deleteStudent(s.id, all);
        $("#delModal").classList.add("hidden");
        Util.toast(all ? `'${s.id}' 계정과 모든 학습 기록을 삭제했어요.` : `'${s.id}' 계정을 삭제했어요. (학습 기록은 남아 있어요)`, "ok");
        await loadAll(true);
      } catch (e) {
        console.error(e);
        Util.toast("삭제 실패: " + (e.code || e.message) + " (Firestore 규칙·교수 로그인을 확인하세요)", "bad");
        $("#delGo").disabled = false;
      }
    };
  }

  function renderStudents() {
    const t = $("#stuTbl");
    t.innerHTML = "<tr><th>ID</th><th>국적</th><th>성별</th><th>전공</th><th>학년</th><th>중국어(개월)</th><th>한자(개월)</th><th>친숙도</th><th>연구동의</th><th>가입일</th><th>시도 수</th><th>로그인 횟수</th><th>마지막 접속</th><th></th></tr>";
    P.students.sort((a, b) => Util.nat(a.id, b.id)).forEach(s => {
      const n = P.attempts.filter(a => a.studentId === s.id).length;
      const lg = (P.logins || []).filter(l => l.studentId === s.id).sort((a, b) => a.ts - b.ts);
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${Util.esc(s.id)}</td><td>${Util.esc(s.nationality)}</td><td>${Util.esc(s.gender)}</td><td>${Util.esc(s.major)}</td><td>${Util.esc(s.grade)}</td><td>${s.chineseMonths}</td><td>${s.hanziMonths}</td><td>${s.familiarity}</td><td>${s.consent ? "동의" : "비동의"}</td><td>${Util.esc(s.createdDate)}</td><td>${n}</td><td>${lg.length}</td><td>${lg.length ? Util.esc(lg[lg.length - 1].date + " " + lg[lg.length - 1].time) : "-"}</td><td><button class="btn sm">비밀번호 초기화</button> <button class="btn sm danger">탈퇴 처리</button></td>`;
      const [btnReset, btnDel] = $$("button", tr);
      btnDel.onclick = () => openDelete(s, n);
      btnReset.onclick = async () => {
        const pw = prompt(`'${s.id}' 학생의 새 비밀번호(4자 이상)를 입력하세요.`);
        if (!pw) return;
        if (pw.length < 4) { Util.toast("4자 이상이어야 해요.", "warn"); return; }
        try { await DB.updateStudent(s.id, { passHash: await Util.sha256(s.id + ":" + pw) }); Util.toast("초기화했어요. 학생에게 새 비밀번호를 알려 주세요.", "ok"); }
        catch (e) { Util.toast("실패: " + (e.code || e.message), "bad"); }
      };
      t.appendChild(tr);
    });
  }
})();
