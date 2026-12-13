/*
 * GitHub HTML Preview : viewer (SANDBOXED extension page)
 * Declared under manifest "sandbox.pages", so it runs with the relaxed sandbox
 * CSP (inline + eval + whitelisted CDNs) and an OPAQUE origin. This is the only
 * MV3-legal context that can execute arbitrary fetched HTML/JS, including the
 * page's own scripts and CDN libraries (KaTeX, fonts).
 *
 * It receives the self-contained HTML from the host, writes it into its own
 * document, and reports the rendered content height to the parent so the parent
 * can size the iframe to its content. That keeps a SINGLE (page) scrollbar,
 * matching GitHub's Markdown preview (no inner iframe scrollbar / no double bar).
 */
(function () {
  'use strict';

  function log(msg) {
    try { parent.postMessage({ type: 'GHHP_VIEWER_LOG', msg: String(msg) }, '*'); } catch (e) { /* noop */ }
  }

  // Height of the rendered content, independent of the iframe's own height.
  //
  // scrollHeight is floored at the viewport (= the iframe height), so using it
  // alone lets the iframe grow but never shrink: a short document stayed at the
  // 480px initial iframe height, and content that collapsed later kept its old
  // height. It is used only when the content overflows the viewport, where it
  // is exact. Otherwise the content is measured directly: the root box (holds
  // in-flow content and floats) plus any descendant reaching below it
  // (absolutely positioned boxes). Fixed boxes follow the viewport and the
  // subtree of a box that clips overflow cannot add height, so both are
  // skipped. Layouts sized from the viewport (height:100%, 100vh) still track
  // the iframe height; content.js clamps that growth.
  function lowestDescendantBottom(body, scrollY) {
    var lowest = 0;
    var walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT, {
      acceptNode: function (el) {
        var cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.position === 'fixed') return NodeFilter.FILTER_REJECT;
        var r = el.getBoundingClientRect();
        if (r.width || r.height) lowest = Math.max(lowest, r.bottom + scrollY);
        // a clipping box bounds everything inside it
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    while (walker.nextNode()) { /* acceptNode records each box */ }
    return lowest;
  }

  function measuredHeight() {
    var de = document.documentElement, b = document.body;
    if (!de) return 0;
    var se = document.scrollingElement || de;
    var viewport = se.clientHeight;
    var scroll = Math.max(se.scrollHeight, de.scrollHeight, b ? b.scrollHeight : 0);
    if (scroll > viewport) return scroll; // overflows the iframe: scrollHeight is exact
    var scrollY = window.pageYOffset || 0;
    var root = Math.ceil(Math.max(de.offsetHeight, de.getBoundingClientRect().bottom + scrollY));
    if (root >= viewport) return Math.max(root, scroll); // fills the iframe exactly
    // shorter than the iframe: only boxes outside the root's flow can reach lower
    return b ? Math.max(root, Math.ceil(lowestDescendantBottom(b, scrollY))) : root;
  }

  function postHeight() {
    try { parent.postMessage({ type: 'GHHP_VIEWER_HEIGHT', height: measuredHeight() }, '*'); } catch (e) { /* noop */ }
  }

  var hTimer = null;
  function postHeightDebounced() {
    if (hTimer) return;
    hTimer = setTimeout(function () { hTimer = null; postHeight(); }, 80);
  }

  // After rendering, report the content height now and again as async assets
  // (CDN scripts, web fonts, KaTeX, images) change layout.
  function setupHeightReporting() {
    postHeight();
    [50, 200, 600, 1200, 2500].forEach(function (t) { setTimeout(postHeight, t); });
    try { window.addEventListener('load', postHeight); } catch (e) { /* noop */ }
    try {
      if (window.ResizeObserver) {
        var ro = new ResizeObserver(postHeightDebounced);
        if (document.documentElement) ro.observe(document.documentElement);
        if (document.body) ro.observe(document.body);
      }
    } catch (e) { /* noop */ }
  }

  window.addEventListener('message', function (e) {
    if (!e.data || e.data.type !== 'GHHP_RENDER') return;
    try {
      document.open();
      document.write(e.data.html);
      document.close();
      log('rendered (' + (e.data.html ? e.data.html.length : 0) + ' bytes)');
      setupHeightReporting();
    } catch (err) {
      log('render error: ' + err.message);
    }
  });

  // Announce readiness so the parent knows it can post the payload.
  parent.postMessage({ type: 'GHHP_VIEWER_READY' }, '*');
})();
