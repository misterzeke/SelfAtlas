/* SelfAtlas · 网页版前端（无框架、无外部依赖） */
(() => {
  'use strict';

  const DRAFT_KEY = 'self-atlas-draft-v1';
  const state = { overview: null, cache: new Map(), focusComposer: false, searchTimer: null };

  // ── 小工具 ────────────────────────────────────────────────────────────

  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const esc = (s) => String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function fmtDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }

  function fmtDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
  }

  function weekdayOf(dateStr) {
    const d = new Date(dateStr + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('zh-CN', { weekday: 'long' });
  }

  let toastTimer = null;
  function toast(msg, isError = false) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.toggle('error', !!isError);
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  async function fetchJSON(url, opts) {
    let res;
    try {
      res = await fetch(url, opts);
    } catch (e) {
      throw new Error('连不上本地服务——确认终端里 python scripts/serve_web.py 还开着');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* ignore */ }
    if (!res.ok) throw new Error((data && data.error) || `请求失败（${res.status}）`);
    return data;
  }

  function routeForPath(p) {
    const dm = /^diary\/(\d{4}-\d{2}-\d{2})\.md$/.exec(p);
    if (dm) return `#/diary/${dm[1]}`;
    return '#/doc/' + encodeURI(p);
  }

  function allModulePaths() {
    const set = new Set();
    const ov = state.overview;
    if (!ov) return set;
    for (const g of ov.groups) for (const m of g.modules) if (m.exists !== false) set.add(m.path);
    return set;
  }

  // ── 维度色谱：每个分组一个颜色 ────────────────────────────────────────

  const GROUP_COLORS = [
    { key: '基础认知', color: 'var(--blue)', on: 'var(--on-blue)' },
    { key: '成长工具', color: 'var(--mint)', on: 'var(--on-mint)' },
    { key: '人格维度', color: 'var(--coral)', on: 'var(--on-coral)' },
    { key: '正在探索', color: 'var(--pink)', on: 'var(--on-pink)' },
  ];

  function colorForGroup(name) {
    const hit = GROUP_COLORS.find((g) => String(name || '').includes(g.key));
    return hit ? hit.color : 'var(--ink)';
  }

  function onColorForGroup(name) {
    const hit = GROUP_COLORS.find((g) => String(name || '').includes(g.key));
    return hit ? hit.on : 'var(--card)';
  }

  function groupInfoForPath(path) {
    const ov = state.overview;
    if (ov) {
      for (const g of ov.groups) {
        if (g.modules.some((m) => m.path === path)) {
          return { group: g.name, color: colorForGroup(g.name) };
        }
      }
    }
    return { group: '档案', color: 'var(--ink)' };
  }

  function colorForPath(path) { return groupInfoForPath(path).color; }

  // ── Markdown 渲染（够用就好的离线渲染器）─────────────────────────────

  function inline(text, basePath) {
    let t = esc(text);
    const codes = [];
    t = t.replace(/`([^`]+)`/g, (m, c) => {
      codes.push(c);
      return `\u0001${codes.length - 1}\u0001`;
    });
    t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt) => `<span class="link-muted">${alt || '图片'}</span>`);
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => {
      if (/^https?:\/\//i.test(href)) {
        return `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      }
      if (href.startsWith('#')) return `<a href="${href}">${label}</a>`;
      const resolved = resolveRel(basePath, href);
      const rawPath = resolvePath(basePath, href);
      if (rawPath && rawPath.startsWith('imports/')) {
        return `<a href="/api/raw?path=${encodeURIComponent(rawPath)}" target="_blank" rel="noopener">${label}</a>`;
      }
      if (!resolved) return `<span class="link-muted">${label}</span>`;
      return `<a href="${routeForPath(resolved)}">${label}</a>`;
    });
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    t = t.replace(/\u0001(\d+)\u0001/g, (m, i) => `<code>${codes[+i]}</code>`);
    return t;
  }

  function resolvePath(basePath, target) {
    let t = String(target || '').split('#')[0].split('?')[0];
    if (!t) return null;
    try { t = decodeURIComponent(t); } catch (e) { /* keep */ }
    t = t.replace(/\\/g, '/');
    const stack = basePath && basePath.includes('/') ? basePath.split('/').slice(0, -1) : [];
    const segs = t.startsWith('/') ? [] : stack.slice();
    for (const seg of t.replace(/^\//, '').split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') segs.pop();
      else segs.push(seg);
    }
    return segs.join('/') || null;
  }

  function resolveRel(basePath, target) {
    const t = String(target || '');
    if (!t.toLowerCase().split('#')[0].split('?')[0].endsWith('.md')) return null;
    const out = resolvePath(basePath, target);
    if (!out) return null;
    const ok = out === 'SKILL.md' || out === 'README.md' || out === 'correction-log.md'
      || out.startsWith('modules/') || out.startsWith('diary/');
    return ok ? out : null;
  }

  function splitRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim());
  }

  function isTableSep(line) {
    return !!line && line.includes('|') && line.includes('-') && /^[\s|:\-]+$/.test(line) && /-{2,}/.test(line);
  }

  function startsBlock(lines, i) {
    const t = (lines[i] || '').trim();
    if (!t) return true;
    if (/^(#{1,6}\s|>|@@CODE\d+@@$)/.test(t)) return true;
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) return true;
    if (/^([-*+]|\d+\.)\s+/.test(t)) return true;
    if (t.includes('|') && isTableSep(lines[i + 1])) return true;
    return false;
  }

  function parseList(lines, i, basePath, ctx) {
    const first = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    const baseIndent = first[1].length;
    const ordered = /\d+\./.test(first[2]);
    let html = ordered ? '<ol>' : '<ul>';
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) break;
      const m = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      if (!m) break;
      const indent = m[1].length;
      if (indent < baseIndent) break;
      if (indent > baseIndent) {
        const sub = parseList(lines, i, basePath, ctx);
        html = html.replace(/<\/li>$/, '') + sub.html + '</li>';
        i = sub.next;
        continue;
      }
      let content = m[3];
      let task = null;
      const tm = content.match(/^\[([ xX])\]\s*(.*)$/);
      if (tm) { task = tm[1].toLowerCase() === 'x'; content = tm[2]; }
      i++;
      while (i < lines.length && lines[i].trim()
        && !/^(\s*)([-*+]|\d+\.)\s+/.test(lines[i])
        && !startsBlock(lines, i)) {
        content += ' ' + lines[i].trim();
        i++;
      }
      const prefix = task === null ? '' : `<input type="checkbox" disabled ${task ? 'checked' : ''}> `;
      html += `<li${task !== null ? ' class="task"' : ''}>${prefix}${inline(content, basePath)}</li>`;
    }
    html += ordered ? '</ol>' : '</ul>';
    return { html, next: i };
  }

  function plainHeading(raw) {
    return String(raw || '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*`~]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function mdToHtml(src, basePath, ctx) {
    if (!ctx) ctx = { codes: [] };
    src = String(src || '').replace(/\r\n?/g, '\n');
    src = src.replace(/<!--[\s\S]*?-->/g, '');
    src = src.replace(/```([\w-]*)\n([\s\S]*?)```/g, (m, lang, code) => {
      ctx.codes.push({ lang, code });
      return `\n@@CODE${ctx.codes.length - 1}@@\n`;
    });
    const lines = src.split('\n');
    let i = 0;
    let out = '';

    while (i < lines.length) {
      const line = lines[i];
      const t = line.trim();
      if (!t) { i++; continue; }

      const cm = t.match(/^@@CODE(\d+)@@$/);
      if (cm) {
        const c = ctx.codes[+cm[1]] || { lang: '', code: '' };
        if (c.lang === 'mermaid') {
          out += '<div class="mermaid-card"><span>模块关系图</span><a href="#/map">打开认知地图 →</a></div>';
        } else {
          out += `<pre class="code"><code>${esc(c.code)}</code></pre>`;
        }
        i++;
        continue;
      }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { out += '<hr>'; i++; continue; }

      const hm = t.match(/^(#{1,6})\s+(.*)$/);
      if (hm) {
        const lvl = hm[1].length;
        let id = '';
        if (lvl === 2 || lvl === 3) {
          if (!ctx.headings) ctx.headings = [];
          id = `sec-${ctx.headings.length + 1}`;
          ctx.headings.push({ level: lvl, id, text: plainHeading(hm[2]) });
        }
        out += `<h${lvl}${id ? ` id="${id}"` : ''}>${inline(hm[2], basePath)}</h${lvl}>`;
        i++;
        continue;
      }

      if (t.startsWith('>')) {
        const buf = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          buf.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        out += `<blockquote>${mdToHtml(buf.join('\n'), basePath, ctx)}</blockquote>`;
        continue;
      }

      if (t.includes('|') && isTableSep(lines[i + 1])) {
        const header = splitRow(line);
        const aligns = splitRow(lines[i + 1]).map((c) => /^:-+:$/.test(c) ? 'center' : /-+:$/.test(c) ? 'right' : 'left');
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].trim().includes('|')) {
          rows.push(splitRow(lines[i]));
          i++;
        }
        out += '<div class="table-wrap"><table><thead><tr>'
          + header.map((c, k) => `<th style="text-align:${aligns[k] || 'left'}">${inline(c, basePath)}</th>`).join('')
          + '</tr></thead><tbody>'
          + rows.map((r) => '<tr>' + r.map((c, k) => `<td style="text-align:${aligns[k] || 'left'}">${inline(c, basePath)}</td>`).join('') + '</tr>').join('')
          + '</tbody></table></div>';
        continue;
      }

      if (/^(\s*)([-*+]|\d+\.)\s+/.test(line)) {
        const r = parseList(lines, i, basePath, ctx);
        out += r.html;
        i = r.next;
        continue;
      }

      const para = [t];
      i++;
      while (i < lines.length && !startsBlock(lines, i)) {
        para.push(lines[i].trim());
        i++;
      }
      out += `<p>${para.map((p) => inline(p, basePath)).join('<br>')}</p>`;
    }
    return out;
  }

  // ── 路由 ──────────────────────────────────────────────────────────────

  function parseHash() {
    const raw = location.hash.replace(/^#/, '') || '/';
    const qi = raw.indexOf('?');
    let pathPart = qi >= 0 ? raw.slice(0, qi) : raw;
    const query = qi >= 0 ? new URLSearchParams(raw.slice(qi + 1)) : new URLSearchParams();
    try { pathPart = decodeURIComponent(pathPart); } catch (e) { /* keep */ }
    const segs = pathPart.split('/').filter(Boolean);
    if (!segs.length) return { name: 'home' };
    if (segs[0] === 'map') return { name: 'map' };
    if (segs[0] === 'diary') {
      return segs[1] ? { name: 'diaryDetail', date: segs[1] } : { name: 'diary' };
    }
    if (segs[0] === 'doc') return { name: 'doc', path: segs.slice(1).join('/') };
    if (segs[0] === 'search') return { name: 'search', q: query.get('q') || '' };
    return { name: 'home' };
  }

  function go(hash) { location.hash = hash; }

  function focusComposer() {
    if (parseHash().name !== 'home') {
      state.focusComposer = true;
      go('#/');
    } else {
      const ta = $('#rec-text');
      if (ta) ta.focus();
    }
  }

  // ── 侧栏导航 / 目录抽屉 ───────────────────────────────────────────────

  function renderChrome() {
    const ov = state.overview;
    if (!ov) return;
    const badge = $('#nav-pending');
    if (badge) {
      const n = (ov.pending && ov.pending.total) || 0;
      badge.hidden = !n;
      badge.textContent = n;
    }

    const sideEl = $('#side-modules');
    if (sideEl) {
      sideEl.innerHTML = ov.groups.map((g) => {
        const mods = g.modules.filter((m) => m.exists !== false && m.path.startsWith('modules/'));
        if (!mods.length) return '';
        const gc = colorForGroup(g.name);
        return `<div class="side-group">
          <div class="side-group-name"><span class="side-group-dot" style="background:${gc}"></span>${esc(g.name)}</div>
          ${mods.map((m) => `<a class="side-link" href="${routeForPath(m.path)}" data-path="${esc(m.path)}" style="--tc:${gc};--tct:${onColorForGroup(g.name)}">${esc(m.title)}</a>`).join('')}
        </div>`;
      }).join('');
    }

    const el = $('#toc-list');
    if (el) {
      const parts = ov.groups.map((g) => {
        const mods = g.modules.filter((m) => m.exists !== false && m.path.startsWith('modules/'));
        if (!mods.length) return '';
        const gc = colorForGroup(g.name);
        return `<div class="toc-group">
          <div class="toc-group-name"><span class="toc-dot" style="background:${gc}"></span>${esc(g.name)}</div>
          ${mods.map((m) => `<a class="toc-item" href="${routeForPath(m.path)}" data-path="${esc(m.path)}" style="--tc:${gc}">${esc(m.title)}</a>`).join('')}
        </div>`;
      });
      parts.unshift(`<div class="toc-group">
        <div class="toc-group-name">浏览</div>
        <a class="toc-item" href="#/map">认知地图</a>
        <a class="toc-item" href="#/diary">日记</a>
      </div>`);
      el.innerHTML = parts.join('');
    }

    const last = ov.stats.lastUpdated ? `最近更新 ${fmtDate(ov.stats.lastUpdated)}` : '还没有记录';
    const footHtml = `本地档案 · ${esc(ov.root)}<br>${ov.stats.days} 天日记 · ${last}`;
    const foot = $('#side-foot');
    if (foot) foot.innerHTML = footHtml;
    const dFoot = $('#drawer-foot');
    if (dFoot) dFoot.innerHTML = footHtml;
    updateNav(parseHash());
  }

  function updateNav(route) {
    $$('.nav a').forEach((a) => {
      const key = a.dataset.nav;
      const active = (key === 'home' && route.name === 'home')
        || (key === 'map' && route.name === 'map')
        || (key === 'diary' && (route.name === 'diary' || route.name === 'diaryDetail'));
      a.classList.toggle('active', active);
    });
    $$('.side-link').forEach((a) => {
      a.classList.toggle('active', route.name === 'doc' && a.dataset.path === route.path);
    });
    $$('.toc-item').forEach((a) => {
      a.classList.toggle('active', route.name === 'doc' && a.dataset.path === route.path);
    });
  }

  function openToc() {
    const drawer = $('#toc-drawer');
    const backdrop = $('#toc-backdrop');
    if (!drawer) return;
    backdrop.hidden = false;
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => backdrop.classList.add('show'));
    document.body.classList.add('drawer-open');
  }

  function closeToc() {
    const drawer = $('#toc-drawer');
    const backdrop = $('#toc-backdrop');
    if (!drawer || !drawer.classList.contains('open')) return;
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    backdrop.classList.remove('show');
    document.body.classList.remove('drawer-open');
    setTimeout(() => { if (!drawer.classList.contains('open')) backdrop.hidden = true; }, 240);
  }

  // ── 文件读取缓存 ──────────────────────────────────────────────────────

  async function getFile(path) {
    if (state.cache.has(path)) return state.cache.get(path);
    const f = await fetchJSON('/api/file?path=' + encodeURIComponent(path));
    state.cache.set(path, f);
    return f;
  }

  // ── 首页 ──────────────────────────────────────────────────────────────

  function readDraft() {
    try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch (e) { return null; }
  }

  function composerHtml() {
    const draft = readDraft() || {};
    const v = (k, d = '') => esc(draft[k] ?? d);
    return `<form id="record-form" autocomplete="off">
      <div class="composer-head">
        <span class="composer-title">记一笔</span>
        <span class="composer-hint">你的原话会完整存入日记，一个标点不改</span>
      </div>
      <textarea id="rec-text" rows="5" placeholder="说说今天的事、一段回忆、一个冒出来的念头……">${v('text')}</textarea>
      <div class="meta-row">
        <label><span>日期</span><input type="date" id="rec-date" value="${v('date', todayStr())}"></label>
        <label><span>地点</span><input type="text" id="rec-place" placeholder="待填" value="${v('place')}"></label>
        <label><span>天气</span><input type="text" id="rec-weather" placeholder="待填" value="${v('weather')}"></label>
        <label><span>情绪</span><input type="text" id="rec-mood" placeholder="几个词" value="${v('mood')}"></label>
      </div>
      <div class="composer-foot">
        <span class="kbd-hint">Ctrl / ⌘ + Enter 保存</span>
        <button type="submit" class="btn btn-primary" id="rec-submit">记好了</button>
      </div>
    </form>`;
  }

  function bindComposer() {
    const form = $('#record-form');
    if (!form) return;
    const text = $('#rec-text');
    const place = $('#rec-place');
    const weather = $('#rec-weather');
    const mood = $('#rec-mood');
    const date = $('#rec-date');
    const btn = $('#rec-submit');

    const saveDraft = () => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({
          text: text.value, place: place.value, weather: weather.value, mood: mood.value, date: date.value,
        }));
      } catch (e) { /* 忽略存储失败 */ }
    };
    [text, place, weather, mood, date].forEach((el) => el.addEventListener('input', saveDraft));

    text.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        form.requestSubmit();
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = text.value.trim();
      if (!t) { text.focus(); toast('先写点什么再记哈'); return; }
      btn.disabled = true;
      const oldLabel = btn.textContent;
      btn.textContent = '正在记…';
      try {
        const res = await fetchJSON('/api/diary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ date: date.value || todayStr(), place: place.value, weather: weather.value, mood: mood.value, text: t }),
        });
        try { localStorage.removeItem(DRAFT_KEY); } catch (err) { /* ignore */ }
        state.cache.clear();
        toast(`记好了 · 已写入 diary/${res.date}.md`);
        await render();
      } catch (err) {
        toast('没记上：' + err.message, true);
        btn.disabled = false;
        btn.textContent = oldLabel;
      }
    });

    if (state.focusComposer) {
      state.focusComposer = false;
      setTimeout(() => text.focus(), 50);
    }
  }

  function moduleGroupsHtml(groups) {
    return groups.map((g) => {
      const mods = g.modules.filter((m) => m.exists !== false && m.path !== 'diary/README.md');
      if (!mods.length) return '';
      const gc = colorForGroup(g.name);
      const gct = onColorForGroup(g.name);
      return `<div class="group-block">
        <div class="group-head">
          <span class="group-pill" style="--gc:${gc};--gct:${gct}">${esc(g.name)}</span>
          <span class="group-line"></span>
          <span class="group-count">${mods.length} 个</span>
        </div>
        <div class="module-grid">
          ${mods.map((m) => `<a class="module-card" href="${routeForPath(m.path)}" style="--gc:${gc}">
            <div class="module-card-top"><span class="module-title">${esc(m.title)}</span><span class="module-dot"></span></div>
            <p class="module-desc">${esc(m.desc || (m.when || ''))}</p>
            <div class="module-meta">${m.words ? `${m.words} 字` : '空模板'}${m.updatedAt ? ` · ${fmtDate(m.updatedAt)}` : ''}</div>
          </a>`).join('')}
        </div>
      </div>`;
    }).join('');
  }

  function recentDiaryHtml(diaries) {
    if (!diaries.length) {
      return `<p class="empty-note">还没有日记。上面记下第一笔，这里就会长出来。</p>`;
    }
    return diaries.slice(0, 4).map((d) => `<a class="recent-item" href="${routeForPath(d.path)}">
      <span class="recent-date">${d.date}</span>
      <span class="recent-title">${esc(d.title)}</span>
    </a>`).join('');
  }

  function pendingInstruction() {
    return '用 SelfAtlas 整理待整理的原话（diary 里还没挂 📎 已整理 的）';
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise((resolve, reject) => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); resolve(); } catch (e) { reject(e); }
      ta.remove();
    });
  }

  function bindCopyPending(btn) {
    if (!btn) return;
    btn.addEventListener('click', async () => {
      try {
        await copyText(pendingInstruction());
        toast('已复制 · 去 Claude Code / WorkBuddy 里粘贴发送');
      } catch (e) {
        toast('复制失败，手动说一句「接着上次的」也行', true);
      }
    });
  }

  function pendingBannerHtml(ov) {
    const n = (ov.pending && ov.pending.total) || 0;
    if (!n) return '';
    return `<section class="card pending-banner">
      <div class="pending-copy">
        <strong>有 ${n} 条新记的原话还没整理</strong>
        <p>回到 Claude 对话或 WorkBuddy，说一句「接着上次的」（或粘贴整理指令），我会自动分析并分发到对应模块。</p>
      </div>
      <button type="button" class="btn btn-primary" data-copy-pending>复制整理指令</button>
    </section>`;
  }

  function renderHome(view) {
    const ov = state.overview;
    const h = new Date().getHours();
    const greet = h < 5 ? '夜深了' : h < 11 ? '早上好' : h < 13 ? '中午好' : h < 18 ? '下午好' : h < 23 ? '晚上好' : '夜深了';
    const dateLine = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
    const days = ov.stats.days;
    const dims = ov.groups
      .filter((g) => g.modules.some((m) => m.exists !== false && m.path.startsWith('modules/')))
      .map((g) => {
        const gc = colorForGroup(g.name);
        const count = g.modules.filter((m) => m.exists !== false && m.path.startsWith('modules/')).length;
        return `<span class="dim-pill" style="--gc:${gc};--gct:${onColorForGroup(g.name)}">${esc(g.name)} <b>${count}</b></span>`;
      }).join('');

    view.innerHTML = `
      <section class="hero">
        <div class="eyebrow">SelfAtlas · ${esc(dateLine)}</div>
        <h1>${greet}。</h1>
        <p class="hero-sub">${days
          ? `这是你的自我认知档案。已经记了 <strong>${days}</strong> 天，共 ${ov.stats.words.toLocaleString()} 字。`
          : '这是你的自我认知档案，现在还空着。不用填表——说一件今天的事、一段回忆、一个念头就好。'}</p>
        <div class="dim-pills">${dims}</div>
      </section>

      ${pendingBannerHtml(ov)}

      <section class="card composer-card">${composerHtml()}</section>

      <section class="home-grid">
        <div class="panel">
          <div class="panel-head"><h2>最近日记</h2><a class="more" href="#/diary">全部日记 →</a></div>
          ${recentDiaryHtml(ov.diary)}
        </div>
        <div class="panel tip-panel">
          <h2>怎么用</h2>
          <ul class="tip-list">
            <li><span class="tip-num">1</span><span>在这里记一笔：原话直接写进 <strong>diary/YYYY-MM-DD.md</strong></span></li>
            <li><span class="tip-num">2</span><span>想分析：回到 Claude Code / WorkBuddy 说「接着上次的」——启动检查会自动整理待整理的原话</span></li>
            <li><span class="tip-num">3</span><span>想看：点开「认知地图」里的模块，或去「日记」回看原话</span></li>
          </ul>
          <p class="tip-foot">所有数据只存在你本机的 Markdown 文件里。</p>
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2>档案模块</h2>
          <span class="muted">慢慢长出来的 · 点开查看</span>
        </div>
        ${moduleGroupsHtml(ov.groups)}
      </section>
    `;
    bindComposer();
    bindCopyPending($('[data-copy-pending]'));
  }

  // ── 日记 ──────────────────────────────────────────────────────────────

  function diaryCardHtml(d) {
    const chips = [];
    if (d.pending > 0) chips.push(`<span class="chip chip-pending">待整理 ×${d.pending}</span>`);
    if (d.place && d.place !== '待填') chips.push(`<span class="chip"><i>地点</i>${esc(d.place)}</span>`);
    if (d.weather && d.weather !== '待填') chips.push(`<span class="chip"><i>天气</i>${esc(d.weather)}</span>`);
    if (d.mood && d.mood !== '待填') chips.push(`<span class="chip"><i>情绪</i>${esc(d.mood)}</span>`);
    return `<article class="diary-card" data-date="${esc(d.date)}" id="diary-${esc(d.date)}">
      <button type="button" class="diary-head" aria-expanded="false">
        <div class="diary-top">
          <span class="diary-date">${esc(d.date)}<span>${esc(weekdayOf(d.date))}</span></span>
          <span class="diary-title">${esc(d.title)}</span>
        </div>
        ${chips.length ? `<div class="diary-snap">${chips.join('')}</div>` : ''}
        <p class="diary-excerpt">${esc(d.excerpt || '（还没有原话）')}</p>
        <span class="chev">展开 ▾</span>
      </button>
      <div class="diary-body" hidden></div>
    </article>`;
  }

  function diaryBodySource(content) {
    let s = content.replace(/\r\n?/g, '\n');
    s = s.replace(/^#\s+.*\n?/, '');
    s = s.replace(/^- \*\*(日期|地点|天气|情绪)\*\*[：:].*\n/gm, '');
    s = s.replace(/^\s*---\s*$/m, '');
    return s.trim();
  }

  async function toggleDiaryCard(card, open) {
    const date = card.dataset.date;
    const head = $('.diary-head', card);
    const body = $('.diary-body', card);
    const isOpen = card.classList.contains('open');
    if (isOpen && !open) {
      card.classList.remove('open');
      head.setAttribute('aria-expanded', 'false');
      body.hidden = true;
      $('.chev', head).textContent = '展开 ▾';
      return;
    }
    card.classList.add('open');
    head.setAttribute('aria-expanded', 'true');
    body.hidden = false;
    $('.chev', head).textContent = '收起 ▴';
    if (body.dataset.loaded) return;
    body.innerHTML = '<div class="loading">正在打开…</div>';
    try {
      const f = await getFile(`diary/${date}.md`);
      body.innerHTML = `<div class="doc doc-embedded">${mdToHtml(diaryBodySource(f.content), f.path)}</div>`;
      body.dataset.loaded = '1';
    } catch (err) {
      body.innerHTML = `<p class="empty-note">打不开：${esc(err.message)}</p>`;
    }
  }

  function renderDiary(view, expandDate) {
    const ov = state.overview;
    const items = ov.diary;
    const pendingTotal = (ov.pending && ov.pending.total) || 0;
    view.innerHTML = `
      <header class="page-head">
        <div>
          <div class="eyebrow">DIARY · 原话库</div>
          <h1>日记</h1>
          <p class="page-sub">以时间为单位的原话库 · 共 ${items.length} 天${pendingTotal ? ` · 待整理 ${pendingTotal} 条` : ''}</p>
        </div>
        <button type="button" class="btn btn-primary" id="new-btn">＋ 记一笔</button>
      </header>
      ${pendingBannerHtml(ov)}
      ${items.length
        ? `<div class="diary-list">${items.map(diaryCardHtml).join('')}</div>`
        : `<div class="panel empty-note" style="padding:28px 24px">还没有日记。点「＋ 记一笔」写下第一段原话吧。</div>`}
    `;
    $('#new-btn').addEventListener('click', focusComposer);
    bindCopyPending($('[data-copy-pending]'));
    $$('.diary-card').forEach((card) => {
      $('.diary-head', card).addEventListener('click', () => toggleDiaryCard(card));
    });
    if (expandDate) {
      const card = document.getElementById('diary-' + expandDate);
      if (card) {
        toggleDiaryCard(card, true);
        setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
      }
    }
  }

  // ── 文档视图 ──────────────────────────────────────────────────────────

  async function renderDoc(view, path) {
    view.innerHTML = '<div class="loading">正在打开档案…</div>';
    const f = await getFile(path);
    const body = f.content.replace(/^#\s+.*\n?/, '');
    const info = groupInfoForPath(path);
    const ctx = { codes: [], headings: [] };
    const html = mdToHtml(body, f.path, ctx);
    const tocItems = ctx.headings
      .map((h) => `<a class="toc-link${h.level === 3 ? ' sub' : ''}" href="javascript:void(0)" data-sec="${h.id}" title="${esc(h.text)}">${esc(h.text)}</a>`)
      .join('');
    const tocDesktop = tocItems
      ? `<aside class="doc-toc" aria-label="本页目录"><div class="doc-toc-title">本页目录</div><nav>${tocItems}</nav></aside>`
      : '';
    const tocMobile = tocItems
      ? `<details class="doc-toc-mobile"><summary>本页目录 · ${ctx.headings.length} 节</summary><nav>${tocItems}</nav></details>`
      : '';

    view.innerHTML = `
      <div class="doc-page" style="--gc:${info.color}">
        <header class="page-head doc-head">
          <div>
            <div class="crumbs">
              <a href="#/map">认知地图</a><span>/</span>
              <span class="crumb-cat"><i class="crumb-dot"></i>${esc(info.group)}</span>
            </div>
            <h1>${esc(f.title)}</h1>
            <div class="doc-meta"><code>${esc(f.path)}</code><span>${f.words} 字</span><span>更新于 ${fmtDateTime(f.updatedAt)}</span></div>
          </div>
        </header>
        ${tocMobile}
        <div class="doc-layout${tocItems ? '' : ' no-toc'}">
          <div class="doc-main">
            <article class="card doc">${html}</article>
            <footer class="doc-foot">
              <button type="button" class="btn btn-ghost" id="doc-record-btn">＋ 记一笔</button>
              <a class="btn btn-ghost" href="#/diary">看日记</a>
            </footer>
          </div>
          ${tocDesktop}
        </div>
      </div>
    `;
    const btn = $('#doc-record-btn');
    if (btn) btn.addEventListener('click', focusComposer);

    if (tocItems) {
      const links = $$('.doc-toc .toc-link, .doc-toc-mobile .toc-link');
      links.forEach((a) => {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          const target = document.getElementById(a.dataset.sec);
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          const det = a.closest('details');
          if (det) det.open = false;
        });
      });
      const heads = $$('.doc h2[id], .doc h3[id]');
      const setActive = () => {
        if (!document.body.contains(links[0])) return;
        let current = heads.length ? heads[0].id : '';
        const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 8;
        if (atBottom && heads.length) {
          current = heads[heads.length - 1].id;
        } else {
          for (const h of heads) {
            if (h.getBoundingClientRect().top <= 150) current = h.id;
            else break;
          }
        }
        links.forEach((a) => a.classList.toggle('active', a.dataset.sec === current));
      };
      state.onDocScroll = setActive;
      setActive();
    }
  }

  // ── 认知地图 ──────────────────────────────────────────────────────────

  const MAP_NODES = [
    { id: 'A', path: 'modules/核心自我认知.md', label: '核心自我认知', lines: ['核心', '自我认知'], x: 540, y: 345, r: 54, core: true },
    { id: 'B', path: 'modules/原生家庭线索.md', label: '原生家庭线索', lines: ['原生家庭', '线索'], x: 248, y: 142, r: 40 },
    { id: 'C', path: 'modules/内部矛盾清单.md', label: '内部矛盾清单', lines: ['内部矛盾', '清单'], x: 186, y: 345, r: 40 },
    { id: 'D', path: 'modules/路口指示牌.md', label: '路口指示牌', lines: ['路口', '指示牌'], x: 866, y: 338, r: 40 },
    { id: 'E', path: 'modules/成长日志.md', label: '成长日志', lines: ['成长日志'], x: 540, y: 604, r: 42 },
    { id: 'F', path: 'modules/核心价值观.md', label: '核心价值观', lines: ['核心', '价值观'], x: 168, y: 542, r: 38 },
    { id: 'G', path: 'modules/爱好地图.md', label: '爱好地图', lines: ['爱好地图'], x: 338, y: 640, r: 36 },
    { id: 'H', path: 'modules/人生时间线.md', label: '人生时间线', lines: ['人生', '时间线'], x: 556, y: 78, r: 38 },
    { id: 'N', path: 'modules/人物档案.md', label: '人物档案', lines: ['人物档案'], x: 846, y: 112, r: 38 },
    { id: 'I', path: 'modules/核心问题清单.md', label: '核心问题清单', lines: ['核心问题', '清单'], x: 1020, y: 222, r: 38 },
    { id: 'J', path: 'modules/说话习惯.md', label: '说话习惯', lines: ['说话习惯'], x: 372, y: 216, r: 38 },
    { id: 'K', path: 'modules/自我诊断协议.md', label: '自我诊断协议', lines: ['自我诊断', '协议'], x: 968, y: 528, r: 40 },
    { id: 'L', path: 'modules/情绪感知层.md', label: '情绪感知层', lines: ['情绪', '感知层'], x: 1012, y: 410, r: 32, aux: true },
    { id: 'M', path: 'modules/session-state.md', label: 'session-state', lines: ['session', 'state'], x: 762, y: 628, r: 30, aux: true, small: true },
  ];

  const MAP_EDGES = [
    ['A', 'B', '根源追溯'], ['A', 'C', '具体表现'], ['A', 'D', '行动工具'], ['B', 'C', ''],
    ['C', 'E', '日常积累'], ['D', 'E', ''], ['F', 'G', '反映 / 补充'], ['F', 'C', '驱动或冲突'],
    ['H', 'A', '填充'], ['H', 'B', '关键关系'], ['H', 'N', '重要关系'], ['B', 'N', '家人'],
    ['N', 'A', '在关系里的反应模式'], ['I', 'A', '回答后更新'], ['I', 'F', ''], ['I', 'H', ''],
    ['J', 'A', '外在表现'], ['K', 'A', '通用诊断入口'], ['K', 'D', '异常场景转向'], ['K', 'E', '记录输出'],
    ['L', 'A', '调节回应策略'], ['M', 'E', '跨会话恢复'],
  ];

  function edgePath(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const sign = ((a.id.charCodeAt(0) + b.id.charCodeAt(0)) % 2) ? 1 : -1;
    const curve = 16 * sign;
    const cx = (a.x + b.x) / 2 + (-dy / len) * curve;
    const cy = (a.y + b.y) / 2 + (dx / len) * curve;
    return `M ${a.x} ${a.y} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x} ${b.y}`;
  }

  function renderMap(view) {
    const ov = state.overview;
    const existing = new Set();
    for (const g of ov.groups) for (const m of g.modules) if (m.exists !== false) existing.add(m.path);

    const nodes = MAP_NODES.filter((n) => existing.has(n.path));
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const edges = MAP_EDGES.filter(([a, b]) => nodeById.has(a) && nodeById.has(b));

    const edgesSvg = edges.map(([a, b, label]) => {
      const na = nodeById.get(a);
      const nb = nodeById.get(b);
      const aux = na.aux || nb.aux;
      return `<path class="edge${aux ? ' aux' : ''}" d="${edgePath(na, nb)}"><title>${esc(na.label)} → ${esc(nb.label)}${label ? '：' + esc(label) : ''}</title></path>`;
    }).join('');

    const nodesSvg = nodes.map((n) => {
      const lineH = n.lines.length > 1 ? 16 : 0;
      const gc = n.core ? 'var(--yellow)' : colorForPath(n.path);
      const texts = n.lines.map((ln, k) => {
        const y = (k - (n.lines.length - 1) / 2) * lineH + 4.5;
        return `<text x="0" y="${y}" text-anchor="middle"${n.small ? ' style="font-size:10.5px"' : ''}>${esc(ln)}</text>`;
      }).join('');
      return `<g class="map-node${n.core ? ' core' : ''}${n.aux ? ' aux' : ''}" data-path="${esc(n.path)}" transform="translate(${n.x},${n.y})" tabindex="0" role="link" aria-label="${esc(n.label)}" style="--node-c:${gc}">
        <circle r="${n.r}"></circle>${texts}<title>${esc(n.label)} · 点开查看</title>
      </g>`;
    }).join('');

    const legendGroups = ov.groups
      .filter((g) => g.modules.some((m) => m.exists !== false && m.path.startsWith('modules/')))
      .map((g) => `<span><i class="legend-dot" style="background:${colorForGroup(g.name)}"></i>${esc(g.name)}</span>`)
      .join('');

    view.innerHTML = `
      <header class="page-head">
        <div>
          <div class="eyebrow">MAP · 认知地图</div>
          <h1>认知地图</h1>
          <p class="page-sub">它们不是散装笔记，是一张网。点一个节点，打开对应档案。</p>
        </div>
        <button type="button" class="btn btn-primary" id="map-new-btn">＋ 记一笔</button>
      </header>
      <section class="card map-card">
        <div class="map-scroll">
          <svg viewBox="0 0 1100 700" role="img" aria-label="自我认知档案模块关系图">
            ${edgesSvg}
            ${nodesSvg}
          </svg>
        </div>
        <div class="map-legend">
          <span><i class="legend-dot" style="background:var(--core-bg);box-shadow:0 0 0 2px var(--core-ring)"></i>核心</span>
          ${legendGroups}
          <span class="legend-sep">实线 主要关联 · 虚线 辅助</span>
        </div>
      </section>
      <section class="section">
        <div class="section-head"><h2>全部模块</h2><span class="muted">点开查看</span></div>
        ${moduleGroupsHtml(ov.groups)}
      </section>
    `;
    $('#map-new-btn').addEventListener('click', focusComposer);
    $$('.map-node').forEach((g) => {
      const open = () => go(routeForPath(g.dataset.path));
      g.addEventListener('click', open);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    });
  }

  // ── 搜索 ──────────────────────────────────────────────────────────────

  function hl(text, q) {
    if (!q) return esc(text);
    const re = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
    return String(text).split(re).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
  }

  async function renderSearch(view, q) {
    view.innerHTML = `
      <header class="page-head"><div>
        <div class="eyebrow">SEARCH</div>
        <h1>搜索</h1>
        <p class="page-sub">在日记和所有模块里找一句话、一个人、一件事。</p>
      </div></header>
      <div class="search-bar">
        <span class="search-ico" aria-hidden="true">⌕</span>
        <input id="search-page-input" type="search" placeholder="输入关键词…" autocomplete="off" aria-label="搜索档案">
      </div>
      <div id="search-results"></div>
    `;
    const input = $('#search-page-input');
    const resultsEl = $('#search-results');
    input.value = q || '';

    const draw = async (term) => {
      const qq = String(term || '').trim();
      if (!qq) {
        resultsEl.innerHTML = `<p class="empty-note">比如：想确认自己在什么时候提过某个人、某件事。</p>`;
        return;
      }
      resultsEl.innerHTML = `<p class="loading">正在找「${esc(qq)}」…</p>`;
      try {
        const data = await fetchJSON('/api/search?q=' + encodeURIComponent(qq));
        const results = data.results || [];
        resultsEl.innerHTML = `<p class="search-count">「${esc(qq)}」找到 ${results.length} 份档案</p>` + (results.length
          ? `<div class="search-results">${results.map((r) => `<a class="search-hit" href="${routeForPath(r.path)}">
              <span class="search-hit-title">${esc(r.title)}</span><span class="search-hit-path">${esc(r.path)}</span>
              ${r.hits.map((h) => `<p class="search-hit-line">${hl(h.text, qq)}</p>`).join('')}
            </a>`).join('')}</div>`
          : `<div class="panel empty-note" style="padding:24px">没有找到。换个词试试？</div>`);
      } catch (e) {
        resultsEl.innerHTML = `<p class="empty-note">搜不了：${esc(e.message)}</p>`;
      }
    };

    draw(q || '');
    clearTimeout(state.searchTimer);
    input.addEventListener('input', () => {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => {
        const qq = input.value.trim();
        const target = qq ? '#/search?q=' + encodeURIComponent(qq) : '#/search';
        if (location.hash !== target) history.replaceState(null, '', target);
        draw(qq);
      }, 220);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); clearTimeout(state.searchTimer); draw(input.value); }
    });
    if (!q) setTimeout(() => input.focus(), 30);
  }

  // ── 错误状态 ──────────────────────────────────────────────────────────

  function errorState(msg) {
    return `<div class="error-card">
      <h2>出了点问题</h2>
      <p>${esc(msg)}</p>
      <p>如果是本地服务没开：在 skill 目录运行 <code>python scripts/serve_web.py --open</code>，再刷新这一页。</p>
    </div>`;
  }

  // ── 主渲染 ────────────────────────────────────────────────────────────

  async function render() {
    const route = parseHash();
    const view = $('#view');
    state.onDocScroll = null;
    closeToc();
    updateNav(route);
    try {
      state.overview = await fetchJSON('/api/overview');
    } catch (e) {
      view.innerHTML = errorState(e.message);
      return;
    }
    renderChrome();
    try {
      if (route.name === 'home') renderHome(view);
      else if (route.name === 'map') renderMap(view);
      else if (route.name === 'diary') renderDiary(view);
      else if (route.name === 'diaryDetail') renderDiary(view, route.date);
      else if (route.name === 'doc') await renderDoc(view, route.path);
      else if (route.name === 'search') await renderSearch(view, route.q);
    } catch (e) {
      view.innerHTML = errorState(e.message);
    }
    window.scrollTo(0, 0);
  }

  function openSearch() {
    if (parseHash().name === 'search') {
      const i = $('#search-page-input');
      if (i) i.focus();
    } else {
      go('#/search');
    }
  }

  // ── 导入文件（PDF / Markdown / TXT / DOCX）────────────────────────────

  function openImport() {
    const wrap = $('#import-modal');
    if (!wrap) return;
    wrap.hidden = false;
    requestAnimationFrame(() => wrap.classList.add('show'));
    document.body.classList.add('drawer-open');
    renderImportPick();
  }

  function closeImport() {
    const wrap = $('#import-modal');
    if (!wrap) return;
    clearTimeout(state.wechatPoll);
    wrap.classList.remove('show');
    document.body.classList.remove('drawer-open');
    setTimeout(() => {
      if (!wrap.classList.contains('show')) {
        wrap.hidden = true;
        wrap.innerHTML = '';
      }
    }, 220);
  }

  function renderImportPick(err) {
    const wrap = $('#import-modal');
    if (!wrap) return;
    wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div class="modal-head">
        <span class="modal-title" id="import-title">导入文件</span>
        <button type="button" class="icon-btn" data-import-close aria-label="关闭">✕</button>
      </div>
      ${err ? `<p class="import-error">${esc(err)}</p>` : ''}
      <label class="dropzone" id="import-drop">
        <input type="file" id="import-file" accept=".pdf,.md,.markdown,.txt,.docx" hidden>
        <span class="drop-ico">↥</span>
        <span class="drop-title">点击选择，或把文件拖到这里</span>
        <span class="drop-sub">支持 PDF · Markdown(.md) · TXT · DOCX · 单文件 ≤ 20MB</span>
      </label>
      <p class="import-hint">原件会存进 <code>imports/</code>，文字提取出来先给你过目，再记进日记（待整理）。</p>
    </div>`;
    $('[data-import-close]', wrap).addEventListener('click', closeImport);
    const input = $('#import-file');
    input.addEventListener('change', () => {
      if (input.files && input.files[0]) handleImportFile(input.files[0]);
    });
    const zone = $('#import-drop');
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('drag');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleImportFile(e.dataTransfer.files[0]);
      }
    });
  }

  async function handleImportFile(file) {
    const wrap = $('#import-modal');
    const card = $('.modal-card', wrap);
    if (card) card.insertAdjacentHTML('beforeend', `<div class="import-loading">正在读取「${esc(file.name)}」…</div>`);
    try {
      const res = await fetchJSON('/api/import?name=' + encodeURIComponent(file.name), { method: 'POST', body: file });
      renderImportEdit(res);
    } catch (e) {
      renderImportPick(e.message);
    }
  }

  function renderImportEdit(res) {
    const wrap = $('#import-modal');
    const kind = String(res.kind || '').replace('.', '').toUpperCase() || 'FILE';
    wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div class="modal-head">
        <span class="modal-title" id="import-title">导入文件</span>
        <button type="button" class="icon-btn" data-import-close aria-label="关闭">✕</button>
      </div>
      <div class="import-fileinfo">
        <span class="file-chip">${esc(kind)}</span>
        <span class="file-name">${esc(res.name)}</span>
        <span class="file-meta">${res.chars || 0} 字${res.truncated ? '（已截断）' : ''}</span>
      </div>
      <div class="import-saved">原件已保存 → <code>${esc(res.savedAs)}</code></div>
      ${res.note ? `<p class="import-note">${esc(res.note)}</p>` : ''}
      <label class="import-label" for="imp-text">提取到的文字（可修改 / 可补写）</label>
      <textarea id="imp-text" class="import-text" rows="9" placeholder="没提取到文字的话，可以在这里写一句说明；或者点「只保存原件」。">${esc(res.text || '')}</textarea>
      <div class="import-meta">
        <label><span>日期</span><input type="date" id="imp-date" value="${todayStr()}"></label>
        <label><span>地点</span><input type="text" id="imp-place" placeholder="待填"></label>
        <label><span>天气</span><input type="text" id="imp-weather" placeholder="待填"></label>
        <label><span>情绪</span><input type="text" id="imp-mood" placeholder="几个词"></label>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-ghost" id="imp-only">只保存原件</button>
        <span class="modal-spacer"></span>
        <button type="button" class="btn btn-ghost" id="imp-again">重新选择</button>
        <button type="button" class="btn btn-primary" id="imp-save">记进日记</button>
      </div>
    </div>`;
    $('[data-import-close]', wrap).addEventListener('click', closeImport);
    $('#imp-again').addEventListener('click', () => renderImportPick());
    $('#imp-only').addEventListener('click', () => {
      closeImport();
      toast(`原件已保存到 ${res.savedAs}`);
    });
    $('#imp-save').addEventListener('click', async () => {
      const ta = $('#imp-text');
      const text = ta.value.trim();
      if (!text) {
        toast('没有文字可记——写一句说明，或点「只保存原件」', true);
        ta.focus();
        return;
      }
      const btn = $('#imp-save');
      btn.disabled = true;
      btn.textContent = '正在记…';
      try {
        const r = await fetchJSON('/api/diary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: $('#imp-date').value || todayStr(),
            place: $('#imp-place').value,
            weather: $('#imp-weather').value,
            mood: $('#imp-mood').value,
            text,
            source: res.savedAs,
            title: (res.title || '').slice(0, 40) || undefined,
          }),
        });
        state.cache.clear();
        closeImport();
        toast(`已导入并记进日记 · ${r.path}`);
        await render();
      } catch (e) {
        toast('没记上：' + e.message, true);
        btn.disabled = false;
        btn.textContent = '记进日记';
      }
    });
  }

  // ── 配色风格：多巴胺 / 莫兰迪 ─────────────────────────────────────────

  const THEME_KEY = 'self-atlas-theme';

  function currentTheme() {
    try { return localStorage.getItem(THEME_KEY) === 'morandi' ? 'morandi' : 'dopamine'; } catch (e) { return 'dopamine'; }
  }

  function applyTheme(theme) {
    if (theme === 'morandi') document.documentElement.setAttribute('data-theme', 'morandi');
    else document.documentElement.removeAttribute('data-theme');
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* ignore */ }
    $$('[data-theme-set]').forEach((b) => b.classList.toggle('active', b.dataset.themeSet === theme));
    const mb = $('#theme-toggle-btn');
    if (mb) mb.textContent = theme === 'morandi' ? '◐ 莫兰迪' : '◐ 多巴胺';
  }

  // ── 导入微信聊天（引导）──────────────────────────────────────────────

  function openWechatImport() {
    const wrap = $('#import-modal');
    if (!wrap) return;
    wrap.hidden = false;
    requestAnimationFrame(() => wrap.classList.add('show'));
    document.body.classList.add('drawer-open');
    wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div class="modal-head">
        <span class="modal-title" id="import-title">导入微信聊天</span>
        <button type="button" class="icon-btn" data-import-close aria-label="关闭">✕</button>
      </div>
      <p class="loading">正在检查本机环境…</p>
    </div>`;
    const closeBtn = $('[data-import-close]', wrap);
    if (closeBtn) closeBtn.addEventListener('click', closeImport);
    fetchJSON('/api/wechat/status')
      .then((st) => renderWechatGuide(st))
      .catch((e) => {
        wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true">
          <div class="modal-head"><span class="modal-title">导入微信聊天</span><button type="button" class="icon-btn" data-import-close>✕</button></div>
          <p class="import-error">检查失败：${esc(e.message)}</p></div>`;
        $('[data-import-close]', wrap).addEventListener('click', closeImport);
      });
  }

  function wxStepHtml(ok, title, desc, cmd) {
    return `<div class="wx-step ${ok ? 'is-ok' : 'is-todo'}">
      <span class="wx-ico" aria-hidden="true">${ok ? '✓' : '○'}</span>
      <div class="wx-body">
        <div class="wx-title">${title}</div>
        ${desc ? `<div class="wx-desc">${desc}</div>` : ''}
        ${cmd ? `<div class="cmd-line"><code>${esc(cmd)}</code><button type="button" class="btn-mini" data-copy-cmd="${esc(cmd)}">复制</button></div>` : ''}
      </div>
    </div>`;
  }

  function renderWechatGuide(st) {
    const wrap = $('#import-modal');
    if (!wrap) return;
    const baseOk = st.node.ok && st.python.ok;
    const baseDesc = `Node ${st.node.ok ? 'v' + esc(st.node.version) : '未找到（需 ' + esc(st.node.need) + '）'} · Python v${esc(st.python.version)}（需 ${esc(st.python.need)}）`;
    const wfDesc = st.weflow.ok
      ? `已安装 · v${esc(st.weflow.version)}`
      : '本地微信聊天提取工具（开源，只读自己的微信数据）。装好后再跑下一步。';
    const voiceDesc = st.voice.ready
      ? `检测到语音组件（faster-whisper：${st.voice.faster_whisper ? '有' : '无'} · pilk：${st.voice.pilk ? '有' : '无'} · ffmpeg：${st.voice.ffmpeg ? '有' : '无'}${st.voice.sensevoice ? ' · SenseVoice：有' : ''}）。首次转写可能需下载模型。`
      : '未检测到完整语音组件 —— 可以先只导文字记录；想转语音再配。';
    const steps = [
      wxStepHtml(baseOk, '基础环境（Node / Python）', baseDesc, ''),
      wxStepHtml(st.weflow.ok, 'weflow-cli 命令行工具', wfDesc, st.weflow.ok ? '' : 'npm i -g weflow-cli'),
      wxStepHtml(st.venv.ok, '本地 Python 环境', st.venv.ok ? '已建好（~/.weflow-cli/venv）' : '只装读库依赖，不读微信数据', st.venv.ok ? '' : 'weflow-cli setup --yes --non-interactive'),
      wxStepHtml(
        st.initialized.ok,
        '初始化密钥',
        st.initialized.ok
          ? '已初始化，可以读本机微信库了'
          : '需要你本人操作：<strong>先退出微信 → 再重新登录</strong>（登录那一瞬抓密钥，最多等 2 分钟）。要在你自己的终端里跑。',
        st.initialized.ok ? '' : 'weflow-cli init'
      ),
      wxStepHtml(st.voice.ready, '语音转文字（可选）', voiceDesc, st.voice.ready ? '' : 'weflow-cli setup --yes --non-interactive --with-voice'),
    ].join('');

    wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div class="modal-head">
        <span class="modal-title" id="import-title">导入微信聊天</span>
        <button type="button" class="icon-btn" data-import-close aria-label="关闭">✕</button>
      </div>
      <p class="wx-intro">要导入本机微信聊天记录，需要几个本地工具。全程只在本机处理，不上传聊天数据。逐项检查：</p>
      <div class="wx-steps">${steps}</div>
      ${st.core_ready
        ? `<div class="wx-ready">
            <strong>核心环境已就绪 ✓</strong>
            <span>选一个会话，把聊天记录（文字 + 图片 + 语音转写）导出并存进档案。</span>
            <div class="wx-actions">
              <button type="button" class="btn btn-primary" id="wx-start-btn">选择会话开始导入 →</button>
              <button type="button" class="btn btn-ghost" id="wx-manual-btn">手动导入文件</button>
            </div>
          </div>`
        : `<div class="wx-actions">
            <button type="button" class="btn btn-primary" id="wx-claude-btn">让 Claude 带我配置</button>
            <button type="button" class="btn btn-ghost" id="wx-manual-btn">手动导入已导出的文件</button>
          </div>
          <p class="wx-foot">点「让 Claude 带我配置」会复制一段指令；贴到 Claude Code 对话里，它会照 skill 里的手册一步步带你装（每步装之前会先问你）。</p>`}
      <div class="wx-actions">
        <button type="button" class="btn btn-ghost" id="wx-refresh-btn">重新检查</button>
      </div>
    </div>`;

    $('[data-import-close]', wrap).addEventListener('click', closeImport);
    $$('[data-copy-cmd]', wrap).forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await copyText(b.dataset.copyCmd);
          toast('已复制命令 · 去终端粘贴运行');
        } catch (e) {
          toast('复制失败', true);
        }
      });
    });
    const claudeBtn = $('#wx-claude-btn', wrap);
    if (claudeBtn) {
      claudeBtn.addEventListener('click', async () => {
        const prompt = '帮我配置 SelfAtlas 的「导入微信聊天」：先读 references/wechat-import-setup.md，按里面的步骤先只读检查本机环境，再一步一步带我安装/初始化（装之前先问我）。';
        try {
          await copyText(prompt);
          toast('已复制 · 贴到 Claude Code 对话里发送');
        } catch (e) {
          toast('复制失败', true);
        }
      });
    }
    const manualBtn = $('#wx-manual-btn', wrap);
    if (manualBtn) {
      manualBtn.addEventListener('click', () => {
        closeImport();
        setTimeout(openImport, 240);
      });
    }
    const refreshBtn = $('#wx-refresh-btn', wrap);
    if (refreshBtn) refreshBtn.addEventListener('click', openWechatImport);
    const startBtn = $('#wx-start-btn', wrap);
    if (startBtn) startBtn.addEventListener('click', openWechatSessions);
  }

  // ── 微信聊天：选会话 → 导出 → 转写 → 写入档案 ───────────────────────────

  function bindImportClose(wrap) {
    const b = $('[data-import-close]', wrap);
    if (b) b.addEventListener('click', closeImport);
  }

  async function openWechatSessions() {
    const wrap = $('#import-modal');
    if (!wrap) return;
    clearTimeout(state.wechatPoll);
    wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div class="modal-head"><span class="modal-title" id="import-title">选择会话</span><button type="button" class="icon-btn" data-import-close aria-label="关闭">✕</button></div>
      <p class="loading">正在读取本机会话列表…</p>
    </div>`;
    bindImportClose(wrap);
    try {
      const data = await fetchJSON('/api/wechat/sessions');
      if (!data.ok) {
        renderWechatMsgPanel('读取会话失败', data.error || '未知错误', true);
        return;
      }
      renderWechatSessionList(data.sessions || []);
    } catch (e) {
      renderWechatMsgPanel('读取会话失败', e.message, true);
    }
  }

  function renderWechatMsgPanel(title, msg, isErr) {
    const wrap = $('#import-modal');
    wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true">
      <div class="modal-head"><span class="modal-title">${esc(title)}</span><button type="button" class="icon-btn" data-import-close aria-label="关闭">✕</button></div>
      <p class="${isErr ? 'import-error' : 'empty-note'}">${esc(msg)}</p>
      <div class="wx-actions"><button type="button" class="btn btn-ghost" id="wx-back-guide">← 返回</button></div>
    </div>`;
    bindImportClose(wrap);
    $('#wx-back-guide').addEventListener('click', openWechatImport);
  }

  function renderWechatSessionList(sessions) {
    const wrap = $('#import-modal');
    const rows = sessions.map((s, i) => `<button type="button" class="wx-session" data-idx="${i}">
        <span class="wx-session-name">${esc(s.name || s.username)}</span>
        <span class="wx-session-meta">${esc(s.summary || '')}</span>
      </button>`).join('');
    wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div class="modal-head"><span class="modal-title" id="import-title">选择会话</span><button type="button" class="icon-btn" data-import-close aria-label="关闭">✕</button></div>
      <div class="wx-session-tools">
        <input type="search" id="wx-session-search" placeholder="搜索会话名…" autocomplete="off">
        <button type="button" class="btn btn-ghost" id="wx-back-guide">← 返回</button>
      </div>
      <div class="wx-session-list" id="wx-session-list">${rows || '<p class="empty-note">没有读到会话</p>'}</div>
    </div>`;
    bindImportClose(wrap);
    const listEl = $('#wx-session-list');
    listEl.addEventListener('click', (e) => {
      const b = e.target.closest('.wx-session');
      if (!b) return;
      const s = sessions[Number(b.dataset.idx)];
      if (s) renderWechatConfirm(s);
    });
    const search = $('#wx-session-search');
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      $$('.wx-session', listEl).forEach((b) => {
        const s = sessions[Number(b.dataset.idx)];
        b.hidden = !!q && !(String(s.name || '').toLowerCase().includes(q) || String(s.username || '').toLowerCase().includes(q));
      });
    });
    $('#wx-back-guide').addEventListener('click', openWechatImport);
    setTimeout(() => search.focus(), 30);
  }

  function renderWechatConfirm(s) {
    const wrap = $('#import-modal');
    wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div class="modal-head"><span class="modal-title" id="import-title">导入「${esc(s.name || s.username)}」</span><button type="button" class="icon-btn" data-import-close aria-label="关闭">✕</button></div>
      <div class="wx-confirm">
        <p>会导出这个会话的聊天记录（文字 + 图片 / 文件 / 语音原音频）到 <code>imports/chats/</code>，并写一条待整理日记。</p>
        <p class="wx-confirm-warn">大聊天（几千条 + 语音）可能要几分钟，期间别关这个页面。</p>
        <label class="wx-check"><input type="checkbox" id="wx-transcribe" checked> 语音转成文字（本机识别 · 未校对）</label>
      </div>
      <div class="wx-actions">
        <button type="button" class="btn btn-primary" id="wx-go-btn">开始导出并导入</button>
        <button type="button" class="btn btn-ghost" id="wx-back-list">← 换一个会话</button>
      </div>
    </div>`;
    bindImportClose(wrap);
    $('#wx-go-btn').addEventListener('click', () => startWechatImport(s, $('#wx-transcribe').checked));
    $('#wx-back-list').addEventListener('click', openWechatSessions);
  }

  async function startWechatImport(s, transcribe) {
    clearTimeout(state.wechatPoll);
    renderWechatProgress(s, '正在提交任务…');
    try {
      const res = await fetchJSON('/api/wechat/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: s.username, name: s.name || s.username, transcribe: !!transcribe }),
      });
      pollWechatJob(res.job, s);
    } catch (e) {
      renderWechatJobError(s, e.message);
    }
  }

  function renderWechatProgress(s, stage, done, total) {
    const wrap = $('#import-modal');
    const pct = total ? Math.round((done || 0) * 100 / total) : 0;
    wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div class="modal-head"><span class="modal-title" id="import-title">正在导入「${esc(s.name || s.username)}」</span></div>
      <div class="wx-progress">
        <span class="wx-spinner" aria-hidden="true"></span>
        <div class="wx-progress-text" id="wx-progress-text">${esc(stage || '处理中…')}</div>
        <div class="wx-progress-bar" id="wx-progress-bar" ${total ? '' : 'hidden'}><i style="width:${pct}%"></i></div>
      </div>
      <p class="wx-foot">导出 + 转写都在本机完成，期间别关这个页面。</p>
    </div>`;
  }

  async function pollWechatJob(jobId, s) {
    try {
      const r = await fetchJSON('/api/wechat/job?id=' + encodeURIComponent(jobId));
      const job = r.job || {};
      if (job.status === 'done') { await renderWechatDone(job.result || {}, s); return; }
      if (job.status === 'error') { renderWechatJobError(s, job.error || '导入失败'); return; }
      const t = $('#wx-progress-text');
      if (t) t.textContent = job.stage || '处理中…';
      if (job.total) {
        const bar = $('#wx-progress-bar');
        if (bar) {
          bar.hidden = false;
          const i = $('i', bar);
          if (i) i.style.width = Math.round((job.done || 0) * 100 / job.total) + '%';
        }
      }
      state.wechatPoll = setTimeout(() => pollWechatJob(jobId, s), 900);
    } catch (e) {
      renderWechatJobError(s, e.message);
    }
  }

  async function renderWechatDone(result, s) {
    const wrap = $('#import-modal');
    try { await render(); } catch (e) { /* 刷新失败不影响展示 */ }
    const voicesTxt = result.voices
      ? ` · ${result.voices} 条语音${result.transcribed ? `（已转写 ${result.transcribed} 条）` : ''}`
      : '';
    wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div class="modal-head"><span class="modal-title" id="import-title">导入完成 ✓</span><button type="button" class="icon-btn" data-import-close aria-label="关闭">✕</button></div>
      <div class="wx-done">
        <strong>${esc(result.name || '')}</strong>
        <div class="wx-done-stats">${result.messages || 0} 条消息${voicesTxt}</div>
        <div class="wx-done-path">已存到 <code>${esc(result.dir || '')}/</code></div>
        ${result.voiceNote ? `<p class="import-note">${esc(result.voiceNote)}</p>` : ''}
        <p class="wx-foot">已写进 ${esc(result.diaryDate || '')} 的日记并标为待整理 —— 回 Claude 说「整理待整理的原话」即可分析分发。</p>
      </div>
      <div class="wx-actions">
        <a class="btn btn-primary" href="#/diary/${esc(result.diaryDate || '')}" id="wx-open-diary">打开日记</a>
        <button type="button" class="btn btn-ghost" id="wx-again-btn">再导一个</button>
      </div>
    </div>`;
    bindImportClose(wrap);
    $('#wx-open-diary').addEventListener('click', closeImport);
    $('#wx-again-btn').addEventListener('click', openWechatSessions);
  }

  function renderWechatJobError(s, msg) {
    const wrap = $('#import-modal');
    wrap.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div class="modal-head"><span class="modal-title" id="import-title">导入没有完成</span><button type="button" class="icon-btn" data-import-close aria-label="关闭">✕</button></div>
      <p class="import-error">${esc(msg || '未知错误')}</p>
      <div class="wx-actions">
        <button type="button" class="btn btn-primary" id="wx-retry-btn">重试</button>
        <button type="button" class="btn btn-ghost" id="wx-back-list">← 换一个会话</button>
      </div>
    </div>`;
    bindImportClose(wrap);
    $('#wx-retry-btn').addEventListener('click', () => renderWechatConfirm(s));
    $('#wx-back-list').addEventListener('click', openWechatSessions);
  }

  function bindStatic() {
    $('#new-entry-btn').addEventListener('click', focusComposer);
    const wxBtn = $('#wechat-import-btn');
    if (wxBtn) wxBtn.addEventListener('click', openWechatImport);
    $$('[data-theme-set]').forEach((b) => b.addEventListener('click', () => applyTheme(b.dataset.themeSet)));
    const themeBtn = $('#theme-toggle-btn');
    if (themeBtn) themeBtn.addEventListener('click', () => applyTheme(currentTheme() === 'morandi' ? 'dopamine' : 'morandi'));
    applyTheme(currentTheme());
    const importBtn = $('#import-btn');
    if (importBtn) importBtn.addEventListener('click', openImport);
    const modal = $('#import-modal');
    if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) closeImport(); });
    $('#search-btn').addEventListener('click', openSearch);
    $('#toc-btn').addEventListener('click', openToc);
    $('#toc-close').addEventListener('click', closeToc);
    $('#toc-backdrop').addEventListener('click', closeToc);
    $('#toc-drawer').addEventListener('click', (e) => {
      if (e.target.closest('a')) closeToc();
    });
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openSearch();
      }
      if (e.key === 'Escape') { closeToc(); closeImport(); }
    });
    window.addEventListener('scroll', () => {
      if (state.onDocScroll) requestAnimationFrame(() => { if (state.onDocScroll) state.onDocScroll(); });
    }, { passive: true });
    window.addEventListener('hashchange', render);
  }

  document.addEventListener('DOMContentLoaded', async () => {
    bindStatic();
    await render();
  });
})();
