(() => {
  'use strict';

  const STORAGE_KEYS = {
    scheme: 'color-scheme',
    tttScore: 'drydraft_pg_ttt_score_v1',
    pixelGrid: 'drydraft_pg_pixel_v1',
    snakeBest: 'drydraft_pg_snake_best_v1',
  };

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch {}
  }

  function safeRemove(key) {
    try { localStorage.removeItem(key); } catch {}
  }

  // ---------------------------------------------------------------------------
  // 1. Two-state theme toggle (follows Modern Web Guidance dark-mode-toggle)
  // ---------------------------------------------------------------------------
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const themeToggle = document.getElementById('theme-toggle');
  const themeChangeListeners = [];

  function notifyThemeChange() {
    for (const fn of themeChangeListeners) fn();
  }

  function getSystemScheme() {
    return darkQuery.matches ? 'dark' : 'light';
  }

  function getRenderedScheme() {
    if (schemeMeta.content === 'light' || schemeMeta.content === 'dark') return schemeMeta.content;
    const stored = safeGet(STORAGE_KEYS.scheme);
    if (stored === 'light' || stored === 'dark') return stored;
    return getSystemScheme();
  }

  function getThemeColors() {
    const mode = getRenderedScheme() === 'dark' ? 'dark' : 'light';
    const styles = getComputedStyle(document.documentElement);
    const read = (token, fallback) => styles.getPropertyValue(`--${token}-${mode}`).trim() || fallback;
    return {
      isDark: mode === 'dark',
      bg: read('bg', mode === 'dark' ? '#0d1117' : '#ffffff'),
      cell: read('cell', mode === 'dark' ? '#1f2630' : '#ebedf0'),
      accent: read('accent', mode === 'dark' ? '#50e3c4' : '#00a78e'),
      coral: read('coral', mode === 'dark' ? '#e28a6b' : '#d46242'),
    };
  }

  function applySchemeMeta(value) {
    schemeMeta.content = value === 'light' || value === 'dark' ? value : 'light dark';
    notifyThemeChange();
  }

  themeToggle.addEventListener('click', () => {
    const target = getRenderedScheme() === 'dark' ? 'light' : 'dark';
    if (target === getSystemScheme()) {
      safeRemove(STORAGE_KEYS.scheme);
      applySchemeMeta('light dark');
    } else {
      safeSet(STORAGE_KEYS.scheme, target);
      applySchemeMeta(target);
    }
  });

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEYS.scheme) {
      applySchemeMeta(e.newValue);
    }
  });

  darkQuery.addEventListener('change', notifyThemeChange);

  // ---------------------------------------------------------------------------
  // 2. Accessible Tabs (with keyboard fallback + beforematch + URL hash sync)
  // ---------------------------------------------------------------------------
  const tablist = document.querySelector('[role="tablist"]');
  const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
  const panels = new Map(
    tabs.map((tab) => [tab, document.getElementById(`panel-${tab.dataset.game}`)])
  );
  const GAME_TITLES = {
    ttt: '井字棋 · drydraft Playground',
    pixel: '像素画板 · drydraft Playground',
    snake: '贡献贪吃蛇 · drydraft Playground',
  };
  let activeGame = 'ttt';
  let pauseSnakeIfRunning = () => {};

  function selectTab(targetTab, { moveFocus = false, updateHash = true } = {}) {
    if (!targetTab) return;
    if (activeGame === 'snake' && targetTab.dataset.game !== 'snake') {
      pauseSnakeIfRunning();
    }
    activeGame = targetTab.dataset.game;

    for (const tab of tabs) {
      const isSelected = tab === targetTab;
      tab.setAttribute('aria-selected', String(isSelected));
      tab.toggleAttribute('focusgroupstart', isSelected);
      tab.tabIndex = isSelected ? 0 : -1;

      const panel = panels.get(tab);
      if (isSelected) {
        panel.removeAttribute('hidden');
      } else {
        panel.hidden = 'until-found';
      }
    }

    document.title = GAME_TITLES[activeGame] || 'drydraft · Playground';
    targetTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    if (updateHash) {
      const nextHash = `#${activeGame}`;
      if (location.hash !== nextHash) {
        try { history.replaceState(null, '', nextHash); } catch {}
      }
    }
    if (moveFocus) {
      targetTab.focus();
    }
  }

  for (const tab of tabs) {
    tab.addEventListener('click', () => selectTab(tab));
    const panel = panels.get(tab);
    panel.addEventListener('beforematch', () => selectTab(tab, { updateHash: false }));
  }

  tablist.addEventListener('keydown', (e) => {
    const currentIndex = tabs.indexOf(document.activeElement);
    if (currentIndex === -1) return;
    let nextIndex = null;
    if (e.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex !== null) {
      e.preventDefault();
      selectTab(tabs[nextIndex], { moveFocus: true });
    }
  });

  function syncFromHash() {
    const hash = location.hash.replace('#', '');
    const matched = tabs.find((t) => t.dataset.game === hash);
    if (matched) selectTab(matched, { updateHash: false });
  }
  window.addEventListener('hashchange', syncFromHash);

  // ---------------------------------------------------------------------------
  // 3. Game 1: Tic-Tac-Toe (Minimax + 3 difficulties + scoreboard)
  // ---------------------------------------------------------------------------
  const TTT_LINES = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8],
    [0, 4, 8], [2, 4, 6],
  ];
  const TTT_COORDS = [
    [50, 50], [150, 50], [250, 50],
    [50, 150], [150, 150], [250, 150],
    [50, 250], [150, 250], [250, 250],
  ];

  const tttCells = Array.from(document.querySelectorAll('.ttt-cell'));
  const tttStatus = document.getElementById('ttt-status');
  const tttWinSvg = document.getElementById('ttt-win-line');
  const tttWinLine = tttWinSvg.querySelector('line');
  const tttStarterBtn = document.getElementById('ttt-starter');
  const tttDiffBtns = Array.from(document.querySelectorAll('[data-ttt-diff]'));
  const tttScoreEls = {
    win: document.getElementById('ttt-score-win'),
    draw: document.getElementById('ttt-score-draw'),
    loss: document.getElementById('ttt-score-loss'),
  };

  let tttBoard = Array(9).fill('');
  let tttDiff = 'normal';
  let tttBotFirst = false;
  let tttBusy = false;
  let tttOver = false;
  let tttBotTimer = null;
  let tttScore = { win: 0, draw: 0, loss: 0 };

  try {
    const raw = JSON.parse(safeGet(STORAGE_KEYS.tttScore) || 'null');
    if (raw && typeof raw.win === 'number') tttScore = raw;
  } catch {}

  function renderTttScores() {
    tttScoreEls.win.textContent = String(tttScore.win);
    tttScoreEls.draw.textContent = String(tttScore.draw);
    tttScoreEls.loss.textContent = String(tttScore.loss);
  }

  function createMarkSvg(symbol) {
    if (symbol === 'X') {
      return '<svg class="ttt-mark" viewBox="0 0 48 48" fill="none" stroke="var(--accent)" stroke-width="5.5" stroke-linecap="round" aria-hidden="true"><path d="M12 12L36 36M36 12L12 36"/></svg>';
    }
    return '<svg class="ttt-mark" viewBox="0 0 48 48" fill="none" stroke="var(--coral)" stroke-width="5.5" aria-hidden="true"><circle cx="24" cy="24" r="13"/></svg>';
  }

  function checkWinner(board) {
    for (const line of TTT_LINES) {
      const [a, b, c] = line;
      if (board[a] && board[a] === board[b] && board[a] === board[c]) {
        return { winner: board[a], line };
      }
    }
    if (board.every(Boolean)) return { winner: 'draw', line: null };
    return null;
  }

  function minimax(board, isBotTurn, depth) {
    const result = checkWinner(board);
    if (result) {
      if (result.winner === 'O') return 10 - depth;
      if (result.winner === 'X') return depth - 10;
      return 0;
    }
    if (isBotTurn) {
      let best = -Infinity;
      for (let i = 0; i < 9; i++) {
        if (!board[i]) {
          board[i] = 'O';
          best = Math.max(best, minimax(board, false, depth + 1));
          board[i] = '';
        }
      }
      return best;
    }
    let best = Infinity;
    for (let i = 0; i < 9; i++) {
      if (!board[i]) {
        board[i] = 'X';
        best = Math.min(best, minimax(board, true, depth + 1));
        board[i] = '';
      }
    }
    return best;
  }

  function findWinningMove(board, mark) {
    for (const [a, b, c] of TTT_LINES) {
      const vals = [board[a], board[b], board[c]];
      if (vals.filter((v) => v === mark).length === 2 && vals.includes('')) {
        return [a, b, c][vals.indexOf('')];
      }
    }
    return -1;
  }

  function chooseBotMove() {
    const empty = [];
    for (let i = 0; i < 9; i++) if (!tttBoard[i]) empty.push(i);
    if (!empty.length) return -1;

    if (tttDiff === 'easy') {
      if (Math.random() < 0.35) {
        const win = findWinningMove(tttBoard, 'O');
        if (win !== -1) return win;
      }
      return empty[Math.floor(Math.random() * empty.length)];
    }

    if (tttDiff === 'normal') {
      const win = findWinningMove(tttBoard, 'O');
      if (win !== -1) return win;
      const block = findWinningMove(tttBoard, 'X');
      if (block !== -1 && Math.random() < 0.78) return block;
      if (!tttBoard[4] && Math.random() < 0.6) return 4;
      return empty[Math.floor(Math.random() * empty.length)];
    }

    // Unbeatable: Minimax with random tie-break among best moves
    if (empty.length === 9) {
      const openings = [0, 2, 4, 6, 8];
      return openings[Math.floor(Math.random() * openings.length)];
    }
    let bestScore = -Infinity;
    let bestMoves = [];
    for (const idx of empty) {
      tttBoard[idx] = 'O';
      const score = minimax(tttBoard, false, 0);
      tttBoard[idx] = '';
      if (score > bestScore) {
        bestScore = score;
        bestMoves = [idx];
      } else if (score === bestScore) {
        bestMoves.push(idx);
      }
    }
    return bestMoves[Math.floor(Math.random() * bestMoves.length)];
  }

  function renderTttBoard(winLine = null, winner = null) {
    tttCells.forEach((cell, idx) => {
      const mark = tttBoard[idx];
      const isWinCell = Boolean(winLine && winLine.includes(idx));
      cell.classList.toggle('is-win', isWinCell);
      cell.classList.toggle('mark-o', mark === 'O');
      cell.disabled = Boolean(mark) || tttOver || tttBusy;
      cell.innerHTML = mark ? createMarkSvg(mark) : '';
      cell.setAttribute('aria-label', `第 ${idx + 1} 格，${mark ? (mark === 'X' ? '你的 X' : '电脑的 O') : '空'}`);
    });

    if (winLine) {
      const [startX, startY] = TTT_COORDS[winLine[0]];
      const [endX, endY] = TTT_COORDS[winLine[2]];
      tttWinLine.setAttribute('x1', String(startX));
      tttWinLine.setAttribute('y1', String(startY));
      tttWinLine.setAttribute('x2', String(endX));
      tttWinLine.setAttribute('y2', String(endY));
      tttWinLine.setAttribute('stroke', winner === 'O' ? 'var(--coral)' : 'var(--accent)');
      tttWinSvg.classList.add('show');
    } else {
      tttWinSvg.classList.remove('show');
    }
  }

  function finishTtt(result) {
    tttOver = true;
    tttBusy = false;
    if (result.winner === 'X') {
      tttScore.win += 1;
      tttStatus.textContent = '你赢了！点“再来一局”继续。';
    } else if (result.winner === 'O') {
      tttScore.loss += 1;
      tttStatus.textContent = '电脑获胜，再来一局？';
    } else {
      tttScore.draw += 1;
      tttStatus.textContent = '势均力敌，平局。';
    }
    safeSet(STORAGE_KEYS.tttScore, JSON.stringify(tttScore));
    renderTttScores();
    renderTttBoard(result.line, result.winner);
  }

  function scheduleBotTurn() {
    tttBusy = true;
    tttStatus.textContent = '电脑思考中…';
    renderTttBoard();
    const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 40 : 170;
    tttBotTimer = setTimeout(() => {
      const move = chooseBotMove();
      if (move !== -1) tttBoard[move] = 'O';
      tttBusy = false;
      const result = checkWinner(tttBoard);
      if (result) {
        finishTtt(result);
      } else {
        tttStatus.textContent = '轮到你了（执 X）';
        renderTttBoard();
      }
    }, delay);
  }

  function resetTttRound() {
    clearTimeout(tttBotTimer);
    tttBoard = Array(9).fill('');
    tttOver = false;
    tttBusy = false;
    renderTttBoard();
    if (tttBotFirst) {
      scheduleBotTurn();
    } else {
      tttStatus.textContent = '你执 X，点任意空格直接落子';
    }
  }

  tttCells.forEach((cell) => {
    cell.addEventListener('click', () => {
      const idx = Number(cell.dataset.index);
      if (tttOver || tttBusy || tttBoard[idx]) return;
      tttBoard[idx] = 'X';
      const result = checkWinner(tttBoard);
      if (result) {
        finishTtt(result);
        return;
      }
      scheduleBotTurn();
    });
  });

  tttDiffBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      tttDiff = btn.dataset.tttDiff;
      tttDiffBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      resetTttRound();
    });
  });

  tttStarterBtn.addEventListener('click', () => {
    tttBotFirst = !tttBotFirst;
    tttStarterBtn.setAttribute('aria-pressed', String(tttBotFirst));
    tttStarterBtn.textContent = tttBotFirst ? '电脑先手' : '我先手';
    resetTttRound();
  });

  document.getElementById('ttt-restart').addEventListener('click', resetTttRound);
  document.getElementById('ttt-reset-score').addEventListener('click', () => {
    tttScore = { win: 0, draw: 0, loss: 0 };
    safeSet(STORAGE_KEYS.tttScore, JSON.stringify(tttScore));
    renderTttScores();
    tttStatus.textContent = '战绩已清空。';
  });

  renderTttScores();
  resetTttRound();

  // ---------------------------------------------------------------------------
  // 4. Game 2: 16x10 Pixel Canvas (drag paint, undo, presets, PNG export)
  // ---------------------------------------------------------------------------
  const PX_COLS = 16;
  const PX_ROWS = 10;
  const PALETTE = [
    { name: '薄荷绿', hex: '#50e3c4' },
    { name: '深青', hex: '#0d9488' },
    { name: '晴空蓝', hex: '#38bdf8' },
    { name: '珊瑚橙', hex: '#e28a6b' },
    { name: '琥珀黄', hex: '#f59e0b' },
    { name: '紫罗兰', hex: '#a78bfa' },
    { name: '石墨灰', hex: '#64748b' },
    { name: '霜白', hex: '#f8fafc' },
  ];

  // 0 = empty, 1..8 = PALETTE[idx-1]
  const PIXEL_PRESETS = [
    {
      name: '纸飞机',
      rows: [
        '...........11111',
        '.........111111.',
        '.......1112111..',
        '.....11112211...',
        '......11221.....',
        '........111.....',
        '....1..1.1......',
        '..1...1.........',
        '.1..............',
        '................',
      ],
    },
    {
      name: '代码符号 </>',
      rows: [
        '................',
        '........3.......',
        '...1...3...4....',
        '..1...3.....4...',
        '.1...3.......4..',
        '..1..3......4...',
        '...1.3.....4....',
        '....3...........',
        '................',
        '................',
      ],
    },
    {
      name: '像素小猫',
      rows: [
        '................',
        '....7......7....',
        '....77....77....',
        '....77777777....',
        '...7717777177...',
        '...7777447777...',
        '....77777777....',
        '.....777777.....',
        '.....7....7.....',
        '................',
      ],
    },
  ];

  function parsePreset(rows) {
    const out = new Array(PX_COLS * PX_ROWS).fill(0);
    rows.forEach((line, r) => {
      for (let c = 0; c < PX_COLS; c++) {
        const ch = line[c];
        out[r * PX_COLS + c] = ch >= '1' && ch <= '8' ? Number(ch) : 0;
      }
    });
    return out;
  }

  const pxGridEl = document.getElementById('pixel-grid');
  const pxSwatchWrap = document.getElementById('pixel-swatches');
  const pxEraserBtn = document.getElementById('pixel-eraser');
  const pxStatus = document.getElementById('pixel-status');

  let pxPresetIdx = 0;
  let pxSelectedColor = 1; // 1..8, or 0 for eraser
  let pxHistory = [];
  let pxData = parsePreset(PIXEL_PRESETS[0].rows);

  try {
    const savedPx = JSON.parse(safeGet(STORAGE_KEYS.pixelGrid) || 'null');
    if (Array.isArray(savedPx) && savedPx.length === PX_COLS * PX_ROWS) {
      pxData = savedPx.map((n) => (Number.isInteger(n) && n >= 0 && n <= PALETTE.length ? n : 0));
    }
  } catch {}

  const pxSwatchBtns = PALETTE.map((color, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch';
    btn.style.setProperty('--swatch-color', color.hex);
    btn.setAttribute('aria-label', `画笔颜色：${color.name}`);
    btn.setAttribute('aria-pressed', String(idx === 0));
    btn.addEventListener('click', () => {
      pxSelectedColor = idx + 1;
      syncPaletteUi();
      pxStatus.textContent = `当前画笔：${color.name}`;
    });
    pxSwatchWrap.appendChild(btn);
    return btn;
  });

  function syncPaletteUi() {
    pxSwatchBtns.forEach((btn, idx) => {
      btn.setAttribute('aria-pressed', String(pxSelectedColor === idx + 1));
    });
    pxEraserBtn.setAttribute('aria-pressed', String(pxSelectedColor === 0));
  }

  pxEraserBtn.addEventListener('click', () => {
    pxSelectedColor = 0;
    syncPaletteUi();
    pxStatus.textContent = '当前工具：橡皮擦';
  });

  const pxCells = [];
  for (let i = 0; i < PX_COLS * PX_ROWS; i++) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'px-cell';
    const r = Math.floor(i / PX_COLS) + 1;
    const c = (i % PX_COLS) + 1;
    cell.setAttribute('aria-label', `第 ${r} 行第 ${c} 列像素`);
    cell.dataset.idx = String(i);
    pxGridEl.appendChild(cell);
    pxCells.push(cell);
  }

  function renderPixelCell(idx) {
    const val = pxData[idx];
    pxCells[idx].style.backgroundColor = val ? PALETTE[val - 1].hex : '';
  }

  function renderAllPixels() {
    for (let i = 0; i < pxData.length; i++) renderPixelCell(i);
  }

  function pushPixelHistory() {
    pxHistory.push(pxData.slice());
    if (pxHistory.length > 40) pxHistory.shift();
  }

  function savePixels() {
    safeSet(STORAGE_KEYS.pixelGrid, JSON.stringify(pxData));
  }

  let painting = false;
  let paintValue = 1;
  let strokeDirty = false;

  function cellIndexFromPoint(clientX, clientY) {
    const rect = pxGridEl.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return -1;
    const col = Math.min(PX_COLS - 1, Math.floor((x / rect.width) * PX_COLS));
    const row = Math.min(PX_ROWS - 1, Math.floor((y / rect.height) * PX_ROWS));
    return row * PX_COLS + col;
  }

  function applyPaintAt(idx) {
    if (idx < 0 || idx >= pxData.length || pxData[idx] === paintValue) return;
    if (!strokeDirty) {
      pushPixelHistory();
      strokeDirty = true;
    }
    pxData[idx] = paintValue;
    renderPixelCell(idx);
  }

  pxGridEl.addEventListener('contextmenu', (e) => e.preventDefault());

  pxGridEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    painting = true;
    strokeDirty = false;
    paintValue = e.button === 2 ? 0 : pxSelectedColor;
    pxGridEl.setPointerCapture(e.pointerId);
    applyPaintAt(cellIndexFromPoint(e.clientX, e.clientY));
  });

  pxGridEl.addEventListener('pointermove', (e) => {
    if (!painting) return;
    applyPaintAt(cellIndexFromPoint(e.clientX, e.clientY));
  });

  function endStroke() {
    if (!painting) return;
    painting = false;
    if (strokeDirty) {
      savePixels();
      strokeDirty = false;
    }
  }
  pxGridEl.addEventListener('pointerup', endStroke);
  pxGridEl.addEventListener('pointercancel', endStroke);

  // Keyboard support for pixel buttons
  pxGridEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const idx = Number(e.target.dataset?.idx);
    if (!Number.isInteger(idx)) return;
    e.preventDefault();
    pushPixelHistory();
    pxData[idx] = pxData[idx] === pxSelectedColor ? 0 : pxSelectedColor;
    renderPixelCell(idx);
    savePixels();
  });

  document.getElementById('pixel-undo').addEventListener('click', () => {
    if (!pxHistory.length) {
      pxStatus.textContent = '没有可撤销的步骤。';
      return;
    }
    pxData = pxHistory.pop();
    renderAllPixels();
    savePixels();
    pxStatus.textContent = '已撤销上一步。';
  });

  document.getElementById('pixel-preset').addEventListener('click', () => {
    pushPixelHistory();
    pxPresetIdx = (pxPresetIdx + 1) % PIXEL_PRESETS.length;
    const preset = PIXEL_PRESETS[pxPresetIdx];
    pxData = parsePreset(preset.rows);
    renderAllPixels();
    savePixels();
    pxStatus.textContent = `已载入预设：${preset.name}`;
  });

  document.getElementById('pixel-clear').addEventListener('click', () => {
    if (pxData.every((v) => v === 0)) return;
    pushPixelHistory();
    pxData.fill(0);
    renderAllPixels();
    savePixels();
    pxStatus.textContent = '画布已清空。';
  });

  document.getElementById('pixel-export').addEventListener('click', () => {
    const scale = 40;
    const pad = 24;
    const gap = 4;
    const canvas = document.createElement('canvas');
    canvas.width = PX_COLS * scale + pad * 2;
    canvas.height = PX_ROWS * scale + pad * 2;
    const ctx = canvas.getContext('2d');
    const theme = getThemeColors();
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const emptyFill = theme.cell;
    for (let r = 0; r < PX_ROWS; r++) {
      for (let c = 0; c < PX_COLS; c++) {
        const val = pxData[r * PX_COLS + c];
        ctx.fillStyle = val ? PALETTE[val - 1].hex : emptyFill;
        const x = pad + c * scale + gap / 2;
        const y = pad + r * scale + gap / 2;
        const s = scale - gap;
        ctx.beginPath();
        ctx.roundRect(x, y, s, s, 6);
        ctx.fill();
      }
    }

    const link = document.createElement('a');
    link.download = 'drydraft-pixel.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
    pxStatus.textContent = '已导出 drydraft-pixel.png。';
  });

  renderAllPixels();

  // ---------------------------------------------------------------------------
  // 5. Game 3: Contribution Snake (HiDPI canvas, input queue, swipe + D-pad)
  // ---------------------------------------------------------------------------
  const SN_COLS = 20;
  const SN_ROWS = 14;
  const SN_SPEEDS = { slow: 150, normal: 110, fast: 76 };

  const snakeCanvas = document.getElementById('snake-canvas');
  const snakeCtx = snakeCanvas.getContext('2d');
  const snakeStage = document.getElementById('snake-stage');
  const snakeStatus = document.getElementById('snake-status');
  const snakeScoreEl = document.getElementById('snake-score');
  const snakeBestEl = document.getElementById('snake-best');
  const snakeToggleBtn = document.getElementById('snake-toggle');
  const snakeSpeedBtns = Array.from(document.querySelectorAll('[data-snake-speed]'));

  let snake = [];
  let snakeDir = { x: 1, y: 0 };
  let dirQueue = [];
  let food = { x: 14, y: 7 };
  let snakeScore = 0;
  let snakeBest = Number(safeGet(STORAGE_KEYS.snakeBest) || 0) || 0;
  let snakeSpeed = 'normal';
  let snakeState = 'idle'; // idle | running | paused | over
  let snakeTimer = null;

  snakeBestEl.textContent = String(snakeBest);

  function spawnFood() {
    const occupied = new Set(snake.map((p) => `${p.x},${p.y}`));
    const candidates = [];
    for (let y = 0; y < SN_ROWS; y++) {
      for (let x = 0; x < SN_COLS; x++) {
        if (!occupied.has(`${x},${y}`)) candidates.push({ x, y });
      }
    }
    if (!candidates.length) return null;
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  function resetSnake(autoStart = false) {
    clearInterval(snakeTimer);
    snakeTimer = null;
    snake = [
      { x: 6, y: 7 },
      { x: 5, y: 7 },
      { x: 4, y: 7 },
    ];
    snakeDir = { x: 1, y: 0 };
    dirQueue = [];
    snakeScore = 0;
    food = spawnFood();
    snakeScoreEl.textContent = '0';
    snakeState = 'idle';
    snakeToggleBtn.textContent = '开始';
    snakeStatus.textContent = '方向键 / WASD 或在棋盘滑动开始';
    drawSnake();
    if (autoStart) startSnake();
  }

  function startSnake() {
    if (snakeState === 'over') {
      resetSnake(true);
      return;
    }
    if (snakeState === 'running') return;
    snakeState = 'running';
    snakeToggleBtn.textContent = '暂停';
    snakeStatus.textContent = '进行中，按空格暂停';
    clearInterval(snakeTimer);
    snakeTimer = setInterval(stepSnake, SN_SPEEDS[snakeSpeed]);
  }

  function pauseSnake() {
    if (snakeState !== 'running') return;
    clearInterval(snakeTimer);
    snakeTimer = null;
    snakeState = 'paused';
    snakeToggleBtn.textContent = '继续';
    snakeStatus.textContent = '已暂停，按空格或点“继续”恢复';
    drawSnake();
  }

  pauseSnakeIfRunning = pauseSnake;

  function queueDirection(dx, dy) {
    const ref = dirQueue.length ? dirQueue[dirQueue.length - 1] : snakeDir;
    if (ref.x === -dx && ref.y === -dy) return;
    if (ref.x === dx && ref.y === dy) return;
    if (dirQueue.length < 2) dirQueue.push({ x: dx, y: dy });
    if (snakeState === 'idle' || snakeState === 'paused') startSnake();
  }

  function stepSnake() {
    if (dirQueue.length) snakeDir = dirQueue.shift();
    const head = { x: snake[0].x + snakeDir.x, y: snake[0].y + snakeDir.y };

    const hitWall = head.x < 0 || head.x >= SN_COLS || head.y < 0 || head.y >= SN_ROWS;
    const willEat = food && head.x === food.x && head.y === food.y;
    const bodyCheck = willEat ? snake : snake.slice(0, -1);
    const hitSelf = bodyCheck.some((seg) => seg.x === head.x && seg.y === head.y);

    if (hitWall || hitSelf) {
      clearInterval(snakeTimer);
      snakeTimer = null;
      snakeState = 'over';
      snakeToggleBtn.textContent = '再来一局';
      snakeStatus.textContent = `结束！本局得分 ${snakeScore}，按 R 或点“再来一局”重开`;
      drawSnake();
      return;
    }

    snake.unshift(head);
    if (willEat) {
      snakeScore += 1;
      snakeScoreEl.textContent = String(snakeScore);
      if (snakeScore > snakeBest) {
        snakeBest = snakeScore;
        snakeBestEl.textContent = String(snakeBest);
        safeSet(STORAGE_KEYS.snakeBest, String(snakeBest));
      }
      food = spawnFood();
      if (!food) {
        clearInterval(snakeTimer);
        snakeTimer = null;
        snakeState = 'over';
        snakeToggleBtn.textContent = '再来一局';
        snakeStatus.textContent = `通关！满格贡献 ${snakeScore} 分`;
      }
    } else {
      snake.pop();
    }
    drawSnake();
  }

  function drawSnake() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const logicalW = 520;
    const logicalH = 364;
    if (snakeCanvas.width !== logicalW * dpr || snakeCanvas.height !== logicalH * dpr) {
      snakeCanvas.width = logicalW * dpr;
      snakeCanvas.height = logicalH * dpr;
    }
    snakeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { isDark, bg, cell: cellColor, accent, coral } = getThemeColors();

    const cell = 24;
    const gap = 2;
    const offsetX = (logicalW - SN_COLS * cell) / 2;
    const offsetY = (logicalH - SN_ROWS * cell) / 2;

    snakeCtx.fillStyle = bg;
    snakeCtx.fillRect(0, 0, logicalW, logicalH);

    // Draw GitHub-style background grid
    snakeCtx.fillStyle = cellColor;
    for (let y = 0; y < SN_ROWS; y++) {
      for (let x = 0; x < SN_COLS; x++) {
        snakeCtx.beginPath();
        snakeCtx.roundRect(
          offsetX + x * cell + gap,
          offsetY + y * cell + gap,
          cell - gap * 2,
          cell - gap * 2,
          4
        );
        snakeCtx.fill();
      }
    }

    // Draw coral target commit node
    if (food) {
      snakeCtx.fillStyle = coral;
      snakeCtx.beginPath();
      snakeCtx.roundRect(
        offsetX + food.x * cell + gap + 1,
        offsetY + food.y * cell + gap + 1,
        cell - gap * 2 - 2,
        cell - gap * 2 - 2,
        5
      );
      snakeCtx.fill();
    }

    // Draw snake segments with mint-teal gradient intensity
    const bodyTones = isDark
      ? ['#50e3c4', '#2ec9ab', '#1f9e89', '#17786a']
      : ['#00a78e', '#1ab89e', '#4ccbb5', '#7ddbcb'];

    for (let i = snake.length - 1; i >= 0; i--) {
      const seg = snake[i];
      const toneIdx = i === 0 ? 0 : Math.min(bodyTones.length - 1, Math.floor((i / Math.max(snake.length, 4)) * bodyTones.length) + 1);
      snakeCtx.fillStyle = i === 0 ? accent : bodyTones[toneIdx];
      snakeCtx.beginPath();
      snakeCtx.roundRect(
        offsetX + seg.x * cell + gap,
        offsetY + seg.y * cell + gap,
        cell - gap * 2,
        cell - gap * 2,
        i === 0 ? 6 : 4.5
      );
      snakeCtx.fill();
    }

    // Subtle eyes on head
    const head = snake[0];
    if (head) {
      const cx = offsetX + head.x * cell + cell / 2;
      const cy = offsetY + head.y * cell + cell / 2;
      snakeCtx.fillStyle = isDark ? '#071916' : '#ffffff';
      const ex = snakeDir.x * 3.5;
      const ey = snakeDir.y * 3.5;
      const px = -snakeDir.y * 3.5;
      const py = snakeDir.x * 3.5;
      snakeCtx.beginPath();
      snakeCtx.arc(cx + ex + px, cy + ey + py, 1.8, 0, Math.PI * 2);
      snakeCtx.arc(cx + ex - px, cy + ey - py, 1.8, 0, Math.PI * 2);
      snakeCtx.fill();
    }
  }

  snakeToggleBtn.addEventListener('click', () => {
    if (snakeState === 'running') pauseSnake();
    else startSnake();
  });

  document.getElementById('snake-restart').addEventListener('click', () => resetSnake(true));

  snakeSpeedBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      snakeSpeed = btn.dataset.snakeSpeed;
      snakeSpeedBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      if (snakeState === 'running') {
        clearInterval(snakeTimer);
        snakeTimer = setInterval(stepSnake, SN_SPEEDS[snakeSpeed]);
      }
    });
  });

  const DIR_MAP = {
    up: [0, -1],
    down: [0, 1],
    left: [-1, 0],
    right: [1, 0],
  };

  document.querySelectorAll('.dpad-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [dx, dy] = DIR_MAP[btn.dataset.dir];
      queueDirection(dx, dy);
    });
  });

  window.addEventListener('keydown', (e) => {
    if (activeGame !== 'snake') return;
    if (document.activeElement && document.activeElement.closest('[role="tablist"]')) return;

    const key = e.key.toLowerCase();
    if (key === 'arrowup' || key === 'w') {
      e.preventDefault();
      queueDirection(0, -1);
    } else if (key === 'arrowdown' || key === 's') {
      e.preventDefault();
      queueDirection(0, 1);
    } else if (key === 'arrowleft' || key === 'a') {
      e.preventDefault();
      queueDirection(-1, 0);
    } else if (key === 'arrowright' || key === 'd') {
      e.preventDefault();
      queueDirection(1, 0);
    } else if (key === ' ') {
      e.preventDefault();
      if (snakeState === 'running') pauseSnake();
      else startSnake();
    } else if (key === 'r') {
      e.preventDefault();
      resetSnake(true);
    }
  });

  // Swipe gestures on Snake stage
  let swipeStart = null;
  snakeStage.addEventListener('pointerdown', (e) => {
    swipeStart = { x: e.clientX, y: e.clientY };
  });
  snakeStage.addEventListener('pointerup', (e) => {
    if (!swipeStart) return;
    const dx = e.clientX - swipeStart.x;
    const dy = e.clientY - swipeStart.y;
    swipeStart = null;
    if (Math.hypot(dx, dy) < 18) return;
    if (Math.abs(dx) > Math.abs(dy)) queueDirection(dx > 0 ? 1 : -1, 0);
    else queueDirection(0, dy > 0 ? 1 : -1);
  });

  themeChangeListeners.push(drawSnake);
  resetSnake(false);
  syncFromHash();
})();
