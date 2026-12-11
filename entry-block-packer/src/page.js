(() => {
  'use strict';
  if (window.__entryLoopOptimizer) return;
  window.__entryLoopOptimizer = true;

  const DOT = 'robokit_rs_set_dotmatrix_row';
  const DOT_SLOTS = 16;            // 도트 매트릭스 값 칸 수 (y 칸 1 + 값 15)
  const MIN_RUN = 2;               // 연속 명령이 2개 이상일 때만 묶음 (1개짜리는 묶으면 오히려 느려짐)

  // 칸에 넣으면 안 되는 블록 (이름에 이 낱말이 있으면 제외). 필요하면 여기에 더 추가.
  const NEVER = /message_cast|^func_|(^|_)(wait|ask|stop|continue|break|repeat|if|else|loop|clone|dialog|function|when)(_|$)|_time$|_sec(ond)?s?($|_)|for_sec|remove_this_clone|^(roboid|robokit)_|hardware/i;


  const clone = x => JSON.parse(JSON.stringify(x));
  const mk = (type, params) => ({
    type, params, statements: [], movable: null, deletable: 1,
    emphasized: false, readOnly: null, copyable: true, assemble: true, extensions: []
  });
  const txt = v => mk('text', [v]);

  // 칸에 넣을 수 있는 블록인지: 엔트리 블록 정의에서 '안에 블록을 담지 않는 평범한 명령 블록'이면 허용
  function isSimple(block) {
    const def = window.Entry && Entry.block && Entry.block[block.type];
    if (!def) return skip(block, '정의 없음(Entry.block에 없음)');
    if (/loop|event|define|without_next|double|boolean|string|field/i.test(String(def.skeleton || ''))) return skip(block, '모양 ' + def.skeleton);
    if (def.statements && def.statements.length) return skip(block, '안에 블록을 담음');
    if ((block.statements || []).some(st => st.length)) return skip(block, '안에 블록을 담음');
    if (NEVER.test(block.type)) return skip(block, '기다림·흐름·장치 블록');
    return true;
  }

  const skippedTypes = new Map();
  function skip(block, why) {
    skippedTypes.set(block.type, why);
    return false;
  }

  // 블록 목록에서 연속된 단순 명령을 도트 매트릭스 블록(칸 16개)으로 묶음.
  // 조건·반복·기다리기처럼 칸에 못 넣는 블록은 그대로 두고, 그 블록이 묶음을 나눔.
  function convert(list, stats) {
    const out = [];
    let run = [];
    const flush = () => {
      if (run.length < MIN_RUN) { out.push(...run); run = []; return; }
      for (let i = 0; i < run.length; i += DOT_SLOTS) {
        const chunk = run.slice(i, i + DOT_SLOTS);
        if (chunk.length < MIN_RUN) { out.push(...chunk); continue; }
        const slots = [...chunk];
        while (slots.length < DOT_SLOTS) slots.push(txt(0));
        out.push(mk(DOT, [...slots, null]));
        stats.count++;
        stats.packed += chunk.length;
      }
      run = [];
    };
    list.forEach(b => {
      (b.statements || []).forEach(st => {
        const converted = convert(st, stats);
        st.length = 0;
        st.push(...converted);
      });
      if (isSimple(b)) run.push(b);
      else { flush(); out.push(b); }
    });
    flush();
    return out;
  }

  function countDot(json) {
    return (JSON.stringify(json).match(new RegExp('"' + DOT + '"', 'g')) || []).length;
  }

  function ready() {
    return window.Entry && Entry.getMainWS && Entry.getMainWS() && Entry.playground &&
      Entry.playground.object && Entry.Code;
  }

  function isRunning() {
    try { return Entry.engine && Entry.engine.isState('run'); } catch (e) { return false; }
  }

  function loadScript(obj, json) {
    obj.script = new Entry.Code(json, obj);
    if (obj === Entry.playground.object) Entry.getMainWS().changeBoardCode(obj.script);
  }

  // 확장이 코드를 통째로 바꾸면 엔트리의 되돌리기/다시 실행 기록이 예전 블록을 가리켜 꼬이므로,
  // 바꾼 직후 그 기록을 비운다. (묶기·풀기 이전 단계로는 Ctrl+Z가 닿지 않게 됨)
  function resetHistory() {
    try {
      const sm = window.Entry && Entry.stateManager;
      if (!sm) return;
      let cleared = false;
      for (const key of ['undoStack_', 'redoStack_']) {
        if (Array.isArray(sm[key])) { sm[key].length = 0; cleared = true; }
      }
      if (!cleared && typeof sm.clear === 'function') sm.clear();
      if (typeof sm.updateView === 'function') sm.updateView();
    } catch (e) {
      console.warn('[Block Packer] 되돌리기 기록을 비우지 못했습니다.', e);
    }
  }

  function allObjects() {
    try { return Entry.container.getAllObjects(); } catch (e) { return [Entry.playground.object]; }
  }

  // 한 오브젝트를 묶음. 묶은 게 없으면 null
  function packObject(obj) {
    const original = clone(obj.script.toJSON());
    const json = clone(original);
    const stats = { count: 0, packed: 0 };
    const before = countDot(original);
    for (let i = 0; i < json.length; i++) json[i] = convert(json[i], stats);
    if (!stats.count) return null;
    try {
      loadScript(obj, json);
      if (countDot(obj.script.toJSON()) < before + stats.count) throw new Error('블록이 유지되지 않음');
    } catch (e) {
      console.error('[Block Packer]', obj.name, e);
      loadScript(obj, original);
      stats.failed = true;
      return stats;
    }
    const known = new Set(dotIds(original));
    addIds(obj.id, dotIds(obj.script.toJSON()).filter(id => !known.has(id)));
    return stats;
  }

  function apply() {
    if (!ready()) return toast('편집기가 아직 준비되지 않았습니다.');
    if (isRunning()) return toast('작품을 정지한 뒤 눌러 주세요.');
    skippedTypes.clear();
    let objects = 0, groups = 0, packed = 0, failed = 0;
    for (const obj of allObjects()) {
      if (!obj || !obj.script) continue;
      const r = packObject(obj);
      if (!r) continue;
      if (r.failed) { failed++; continue; }
      objects++; groups += r.count; packed += r.packed;
    }
    if (skippedTypes.size) console.info('[Block Packer] 묶지 않은 블록 종류:', Object.fromEntries(skippedTypes));
    if (objects) resetHistory();
    if (!objects && !failed) {
      const why = [...skippedTypes].slice(0, 3).map(([t, w]) => t + '(' + w + ')').join(', ');
      return toast('묶을 곳이 없습니다. (연속 일반 블록 2개 이상이 있는 오브젝트가 없음)' + (why ? ' 제외됨: ' + why : ''));
    }
    toast('오브젝트 ' + objects + '개에서 명령 ' + packed + '개를 도트 매트릭스 ' + groups + '개로 묶었습니다.' +
      (failed ? ' (' + failed + '개 오브젝트는 실패해서 그대로 둠)' : ''));
  }

  // 도트 매트릭스 블록 id 수집
  function dotIds(json) {
    const ids = [];
    const walk = list => (list || []).forEach(b => {
      if (!b || typeof b !== 'object') return;
      if (b.type === DOT && b.id) ids.push(b.id);
      (b.statements || []).forEach(walk);
      (b.params || []).forEach(p => p && typeof p === 'object' && walk([p]));
    });
    json.forEach(walk);
    return ids;
  }

  // 묶은 블록 id 기록 (새로고침해도 남도록 localStorage 사용, 실패해도 무시)
  const KEY = 'entryBlockPacker.ids';
  function readIds() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; }
  }
  function writeIds(all) {
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { /* 무시 */ }
  }
  function addIds(objId, ids) {
    const all = readIds();
    all[objId] = [...new Set([...(all[objId] || []), ...ids])];
    writeIds(all);
  }

  // 내가 묶은 도트 매트릭스 블록만 골라 그 안의 명령 블록을 원래 줄로 되돌림
  function unpack(list, ids, stats) {
    const out = [];
    list.forEach(b => {
      (b.statements || []).forEach(st => {
        const inner = unpack(st, ids, stats);
        st.length = 0;
        st.push(...inner);
      });
      if (b.type === DOT && ids.has(b.id)) {
        const cmds = (b.params || []).filter(p => p && p.type !== 'text' && p.type !== 'number');
        if (cmds.length && b.x !== undefined) { cmds[0].x = b.x; cmds[0].y = b.y; }
        out.push(...cmds);
        stats.count++;
        stats.commands += cmds.length;
      } else {
        out.push(b);
      }
    });
    return out;
  }

  function restore() {
    if (!ready()) return;
    if (isRunning()) return toast('작품을 정지한 뒤 눌러 주세요.');
    const all = readIds();
    let objects = 0, groups = 0, commands = 0, failed = 0;
    for (const obj of allObjects()) {
      if (!obj || !obj.script) continue;
      const ids = new Set(all[obj.id] || []);
      if (!ids.size) continue;
      const original = clone(obj.script.toJSON());
      const json = clone(original);
      const stats = { count: 0, commands: 0 };
      for (let i = 0; i < json.length; i++) json[i] = unpack(json[i], ids, stats);
      if (!stats.count) { delete all[obj.id]; continue; }
      try {
        loadScript(obj, json);
      } catch (e) {
        console.error('[Block Packer]', obj.name, e);
        loadScript(obj, original);
        failed++;
        continue;
      }
      delete all[obj.id];
      objects++; groups += stats.count; commands += stats.commands;
    }
    writeIds(all);
    if (objects) resetHistory();
    if (!objects && !failed) return toast('풀 묶음이 없습니다. (묶은 기록이 없거나 이미 바뀜)');
    toast('오브젝트 ' + objects + '개에서 묶음 ' + groups + '개를 풀어 명령 ' + commands + '개를 되돌렸습니다.' +
      (failed ? ' (' + failed + '개 오브젝트는 실패해서 그대로 둠)' : ''));
  }

  // --- UI ---
  let toastEl, toastTimer;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.style.cssText = 'position:fixed;left:12px;bottom:60px;z-index:2147483647;max-width:360px;' +
        'padding:8px 12px;background:#333;color:#fff;border-radius:8px;font:13px sans-serif;display:none';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, 4000);
  }

  // 확장 아이콘 팝업에서 부르는 진입점
  window.__entryBlockPacker = { apply, restore };

})();
