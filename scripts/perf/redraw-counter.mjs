/*
 * Plan 86 / TF-2 — the redraw counter, one home.
 *
 * Extracted verbatim from `scripts/perf/measure-editor.mjs` so every Plan 86
 * scenario counts redraws the same way: a minimal React DevTools global hook
 * (react-refresh wraps it; React calls onCommitFiberRoot after every commit)
 * that counts commits, the per-commit render count and each commit’s time.
 * Counting is off until `window.__pc.start()` and stops at `window.__pc.stop()`.
 * A read reports only a window the counter really opened: the live counts while
 * it runs, the just-closed window after `stop()`, and zero commits for a gesture
 * it was never started for — an earlier window's counts are never carried over.
 *
 * Measuring half: this file changes measuring tools only, never the product,
 * and never an existing test’s assertions.
 */
export const reactCounterSource = String.raw`// (react-refresh wraps it; React calls onCommitFiberRoot after every commit). Counting is OFF until
// window.__pc.start(); when off, the hook does nothing.
// Per commit it walks only the changed part of the fiber tree, the way React DevTools does: a subtree whose
// child pointer is unchanged was bailed out and is skipped. A composite fiber "rendered" when its
// PerformedWork flag (1) is set. selfBaseDuration (dev builds with ProfileMode) gives its own render ms.
// "origin" = a rendered composite whose nearest composite ancestor did not render (the state owner or a
// context consumer that started the re-render); every render below it is attributed to it.
(() => {
  const COMPOSITE = new Set([0, 1, 2, 11, 14, 15]);
  const pc = {
    on: false, t0: 0, commits: 0, commitTimes: [], comps: new Map(), origins: new Map(), mounts: new Map(),
    perCommitRenders: [], walkMs: 0, why: new Map(), closed: null,
    /** Clear the live window's counts (the maps/arrays the walk writes into). */
    reset() { this.commits = 0; this.commitTimes = []; this.comps = new Map(); this.origins = new Map(); this.mounts = new Map(); this.perCommitRenders = []; this.walkMs = 0; this.why = new Map(); },
    /** Freeze the live counts as a plain value, so a later read cannot see them change. */
    capture() {
      return { secs: (performance.now() - this.t0) / 1000, commits: this.commits, comps: this.comps, origins: this.origins,
        mounts: this.mounts, perCommitRenders: this.perCommitRenders, walkMs: this.walkMs, why: this.why };
    },
    start() { this.on = true; this.t0 = performance.now(); this.closed = null; this.reset(); },
    stop() { this.closed = this.capture(); this.on = false; this.reset(); },
    dump(top = 60) {
      // A read reports only a window the counter really opened. While it is running that is the live
      // counts; once stopped it is the window just closed; if it was never started it is zero, and the
      // counts of an earlier window are never carried into a gesture the counter was off for.
      const s = this.on ? this.capture()
        : (this.closed ?? { secs: 0, commits: 0, comps: new Map(), origins: new Map(), mounts: new Map(), perCommitRenders: [], walkMs: 0, why: new Map() });
      const secs = s.secs;
      const comps = [...s.comps.entries()].map(([k, v]) => ({ name: k, renders: v.n, ms: +v.ms.toFixed(1) })).sort((a, b) => b.renders - a.renders);
      const byMs = [...comps].sort((a, b) => b.ms - a.ms);
      const origins = [...s.origins.entries()].map(([k, v]) => ({ name: k, commits: v.c, renders: v.r, ms: +v.ms.toFixed(1) })).sort((a, b) => b.renders - a.renders);
      const mounts = [...s.mounts.entries()].map(([k, v]) => ({ name: k, mounts: v })).sort((a, b) => b.mounts - a.mounts);
      const pcr = [...s.perCommitRenders].sort((a, b) => a - b);
      const q = p => pcr.length ? pcr[Math.min(pcr.length - 1, Math.floor(p * pcr.length))] : 0;
      return {
        secs: +secs.toFixed(1), commits: s.commits, commitsPerSec: +(s.commits / secs).toFixed(2),
        rendersTotal: comps.reduce((sum, c) => sum + c.renders, 0), renderMsTotal: +comps.reduce((sum, c) => sum + c.ms, 0).toFixed(1),
        rendersPerCommit: { p50: q(0.5), p90: q(0.9), max: pcr.length ? pcr[pcr.length - 1] : 0 },
        hookWalkMs: +s.walkMs.toFixed(1),
        why: [...s.why.entries()].map(([k, v]) => ({ name: k, n: v.n, reasons: [...v.r.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12) })).sort((a, b) => b.n - a.n).slice(0, 25),
        topByRenders: comps.slice(0, top), topByMs: byMs.slice(0, top), topOrigins: origins.slice(0, 40), topMounts: mounts.slice(0, 30),
      };
    },
  };
  window.__pc = pc;
  const nameOf = (f) => {
    const t = f.type;
    if (!t) return '?';
    if (typeof t === 'function') return t.displayName || t.name || 'Anonymous';
    if (typeof t === 'object') {
      if (t.displayName) return t.displayName;
      if (t.render) return t.render.displayName || t.render.name || 'ForwardRef';
      if (t.type) return 'Memo(' + (typeof t.type === 'function' ? (t.type.displayName || t.type.name || 'anon') : (t.type.render ? (t.type.render.name || 'FR') : '?')) + ')';
    }
    return String(f.tag);
  };
  const bump = (map, k, ms) => { let v = map.get(k); if (!v) { v = { n: 0, ms: 0 }; map.set(k, v); } v.n += 1; v.ms += ms || 0; };
  const bumpO = (k, renders, ms, newCommit) => { let v = pc.origins.get(k); if (!v) { v = { c: 0, r: 0, ms: 0 }; pc.origins.set(k, v); } if (newCommit) v.c += 1; v.r += renders; v.ms += ms; };

  const summarize = (v) => {
    if (v === null || v === undefined) return String(v);
    if (typeof v !== 'object') return typeof v === 'function' ? 'fn' : typeof v + ':' + String(v).slice(0, 24);
    if (v instanceof Map) return 'Map(' + v.size + ')';
    if (Array.isArray(v)) return 'Array(' + v.length + ')';
    return (v.constructor && v.constructor.name || 'Object') + '{' + Object.keys(v).slice(0, 6).join(',') + '}';
  };
  function why(n, p) {
    const reasons = [];
    let a = n.memoizedState, b = p.memoizedState, i = 0;
    if (n.tag === 1) { if (n.memoizedState !== p.memoizedState) reasons.push('class state'); }
    else {
      while (a && b && i < 200) {
        const q = a.queue;
        if (q && typeof q === 'object' && ('dispatch' in q || 'getSnapshot' in q) && a.memoizedState !== b.memoizedState) {
          if ('getSnapshot' in q) reasons.push('sES#' + i + ' ' + String(q.getSnapshot).replace(/\s+/g, ' ').slice(0, 110) + ' -> ' + summarize(a.memoizedState));
          else reasons.push('state#' + i + ' -> ' + summarize(a.memoizedState));
        }
        a = a.next; b = b.next; i++;
      }
    }
    let c = n.dependencies && n.dependencies.firstContext; const pd = p.dependencies && p.dependencies.firstContext;
    while (c) {
      let pc2 = pd; let prevVal; let found = false;
      while (pc2) { if (pc2.context === c.context) { prevVal = pc2.memoizedValue; found = true; break; } pc2 = pc2.next; }
      if (found && prevVal !== c.memoizedValue) reasons.push('ctx ' + (c.context.displayName || '?') + ' -> ' + summarize(c.memoizedValue));
      c = c.next;
    }
    if (!reasons.length) reasons.push('(props/parent or unknown)');
    return reasons;
  }
  const bumpWhy = (name, reasons) => { let v = pc.why.get(name); if (!v) { v = { n: 0, r: new Map() }; pc.why.set(name, v); } v.n++; for (const r of reasons) v.r.set(r, (v.r.get(r) || 0) + 1); };
  function onCommit(root) {
    const w0 = performance.now();
    let renders = 0;
    const current = root.current; const prevRoot = current.alternate;
    // stack entries: [next, prev|null (null = mount), originName|null]
    const stack = [];
    const pushChildren = (next, prev, origin) => {
      if (prev && next.child === prev.child) return; // bailed-out subtree
      for (let c = next.child; c; c = c.sibling) stack.push([c, prev ? c.alternate : null, origin]);
    };
    if (!prevRoot) { pushChildren(current, null, null); } else pushChildren(current, prevRoot, null);
    const originSeen = new Set();
    while (stack.length) {
      const [n, p, origin] = stack.pop();
      let childOrigin = origin;
      if (COMPOSITE.has(n.tag)) {
        const name = nameOf(n);
        if (!p) { // mount
          let v = pc.mounts.get(name) || 0; pc.mounts.set(name, v + 1);
          childOrigin = null;
          // whole subtree is a mount
          for (let c = n.child; c; c = c.sibling) stack.push([c, null, null]);
          continue;
        }
        const rendered = (n.flags & 1) === 1;
        if (rendered) {
          const ms = n.selfBaseDuration || 0;
          bump(pc.comps, name, ms); renders += 1;
          if (!origin) { try { bumpWhy(name, why(n, p)); } catch (e) { bumpWhy(name, ['why-error ' + e]); } }
          const o = origin || name;
          bumpO(o, 1, ms, !originSeen.has(o)); originSeen.add(o);
          childOrigin = o;
        } else childOrigin = null;
      }
      if (!p) { for (let c = n.child; c; c = c.sibling) stack.push([c, null, childOrigin]); }
      else pushChildren(n, p, childOrigin);
    }
    pc.commits += 1; pc.commitTimes.push(+(performance.now() - pc.t0).toFixed(1)); pc.perCommitRenders.push(renders);
    pc.walkMs += performance.now() - w0;
  }
  const existing = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (existing) { console.warn('[pc] hook already present'); return; }
  let nextId = 1;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map(), supportsFiber: true, isDisabled: false,
    inject(r) { const id = nextId++; this.renderers.set(id, r); return id; },
    onScheduleFiberRoot() { },
    onCommitFiberRoot(id, root) { if (pc.on) { try { onCommit(root); } catch (e) { pc.err = String(e); } } },
    onCommitFiberUnmount() { }, onPostCommitFiberRoot() { }, checkDCE() { },
  };
})();`;

/**
 * Install the counter before any page script runs (Playwright
 * `page.addInitScript`). It publishes `window.__pc`, the shared redraw counter.
 */
export async function installRedrawCounter(page) {
  await page.addInitScript({ content: reactCounterSource });
}

/** Start counting redraws on the page (`window.__pc.start()`). */
export async function startRedraws(page) {
  await page.evaluate(() => window.__pc.start());
}

/** Stop counting and read the commit/redraw summary the counter kept. */
export async function stopRedraws(page) {
  return page.evaluate(() => {
    window.__pc.stop();
    return window.__pc.dump(0);
  });
}
