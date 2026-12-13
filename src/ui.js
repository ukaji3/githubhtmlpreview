/*
 * GitHub HTML Preview : UI helpers (GHHPUi)
 *
 * Stateless DOM logic for matching GitHub's blob "File view" segmented control
 * (Preview | Code | Blame) and swapping the code area for the preview iframe.
 * Kept free of chrome.* / GHHP.acquire and side-effect-free at load time so it
 * can be unit-verified in a real DOM (headless Chrome) against GitHub's actual
 * SegmentedControl markup. All mutations are idempotent (written only when the
 * current value differs) to coexist with GitHub's React re-renders.
 *
 * Selected-state attribute: Primer marks the selected segment with
 * `aria-pressed` (primer/react#8196; it was `aria-current` before), and GitHub's
 * CSS draws the white knob and the semibold label from it. stateAttrOf() reads
 * which attribute GitHub's own buttons carry and every write mirrors it, so the
 * Preview segment is styled by GitHub's selectors under either markup.
 *
 * Depends on GHHPUtil.segItemSelection (src/lib/util.js).
 */
(function () {
  'use strict';

  const U = globalThis.GHHPUtil;
  const SEG_SEL = 'ul[aria-label="File view"]';
  const PREVIEW_TAB_ATTR = 'data-ghhp-preview-tab';
  const BOUND_ATTR = 'data-ghhp-bound';
  const HOST_ID = 'ghhp-preview-host';
  const FRAME_ID = 'ghhp-preview-frame';
  // Candidate selected-state attributes, current Primer first.
  const STATE_ATTRS = ['aria-pressed', 'aria-current'];
  const DEFAULT_STATE_ATTR = STATE_ATTRS[0];

  function setAttr(el, n, v) { if (el && el.getAttribute(n) !== v) el.setAttribute(n, v); }
  function rmAttr(el, n) { if (el && el.hasAttribute(n)) el.removeAttribute(n); }
  function setVar(el, n, v) { if (el && el.style.getPropertyValue(n) !== v) el.style.setProperty(n, v); }
  function setDisplay(el, v) { if (el && el.style.display !== v) el.style.display = v; }

  function segControl() { return document.querySelector(SEG_SEL); }

  // Which attribute GitHub's own segment buttons use for the selected state.
  // Only GitHub's buttons are inspected (never our injected Preview item), and
  // aria-pressed wins when both are present. Falls back to the current Primer
  // attribute when the control has no recognisable buttons.
  function stateAttrOf(ul) {
    if (!ul || !ul.querySelectorAll) return DEFAULT_STATE_ATTR;
    const btns = Array.from(ul.querySelectorAll(':scope > li:not([' + PREVIEW_TAB_ATTR + ']) button'));
    for (const attr of STATE_ATTRS) {
      if (btns.some((b) => b.hasAttribute(attr))) return attr;
    }
    return DEFAULT_STATE_ATTR;
  }

  function isSelectedButton(btn) {
    return !!btn && STATE_ATTRS.some((attr) => btn.getAttribute(attr) === 'true');
  }

  // The element that holds GitHub's code view (hidden while the preview shows).
  // GitHub renamed its CSS-module classes (e.g. "CodeBlob-module__codeBlobWrapper__RS6In"
  // became "codeBlobWrapper__v-bhvc"), so match the local class name inside the
  // hashed class instead of the module prefix; the substring also matches the
  // earlier names. The code wrapper comes first because it holds only the code;
  // the enclosing content section is the next choice; the last resort is the
  // nearest such container (or <section>) around the rendered code lines.
  const CODE_AREA_SELECTORS = ['[class*="codeBlobWrapper"]', '[class*="blobContentSection"]'];
  function codeArea() {
    for (const sel of CODE_AREA_SELECTORS) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    const lines = document.querySelector('.react-code-file-contents');
    return lines ? lines.closest(CODE_AREA_SELECTORS.concat('section').join(', ')) : null;
  }

  // stateAttr: the selected-state attribute to write (see stateAttrOf). When
  // omitted it is inferred from the item's control; pass it explicitly for an
  // item that is not attached to the control yet.
  function setItemSelected(li, on, stateAttr) {
    const st = U.segItemSelection(on);
    const btn = li.querySelector('button');
    const attr = stateAttr || stateAttrOf(li.parentElement);
    if (st.dataSelected) setAttr(li, 'data-selected', ''); else rmAttr(li, 'data-selected');
    setAttr(btn, attr, st.ariaState);
    setVar(btn, '--separator-color', st.separator);
  }

  function markSelected(previewOn) {
    const ul = segControl();
    if (!ul) return;
    const attr = stateAttrOf(ul);
    const items = Array.from(ul.querySelectorAll(':scope > li'));
    const prev = items.find((li) => li.hasAttribute(PREVIEW_TAB_ATTR));
    const gh = items.filter((li) => !li.hasAttribute(PREVIEW_TAB_ATTR));
    if (!prev) return;
    if (previewOn) {
      setItemSelected(prev, true, attr);
      gh.forEach((li) => setItemSelected(li, false, attr));
    } else {
      setItemSelected(prev, false, attr);
      // Restore the correct GitHub tab: check if one is already marked selected,
      // otherwise infer from the URL (/blame/ vs /blob/).
      const alreadySelected = gh.find((li) => li.hasAttribute('data-selected')
        || isSelectedButton(li.querySelector('button')));
      if (alreadySelected) {
        setItemSelected(alreadySelected, true, attr);
      } else {
        const isBlame = /\/blame\//.test(location.pathname);
        const target = isBlame
          ? gh.find((li) => {
              const t = li.textContent.trim().toLowerCase();
              return t === 'blame' || t.includes('blame');
            }) || gh[gh.length - 1]
          : gh[0];
        if (target) setItemSelected(target, true, attr);
      }
    }
  }

  function bindGithubItems(ul, onLeave) {
    ul.querySelectorAll(':scope > li:not([' + PREVIEW_TAB_ATTR + ']) button').forEach((b) => {
      if (b.hasAttribute(BOUND_ATTR)) return;
      b.setAttribute(BOUND_ATTR, '');
      b.addEventListener('click', () => { if (onLeave) onLeave(); }, true); // Code/Blame leave preview
    });
  }

  // Clone an existing segment for pixel-exact Primer styling, relabel "Preview",
  // and insert it first -> matches Markdown's "Preview | Code | Blame".
  function injectPreviewTab(ul, handlers) {
    if (ul.querySelector('[' + PREVIEW_TAB_ATTR + ']')) return true; // already present
    const items = Array.from(ul.querySelectorAll(':scope > li'));
    if (!items.length) return false;

    const attr = stateAttrOf(ul);
    const li = items[0].cloneNode(true);
    li.setAttribute(PREVIEW_TAB_ATTR, '');
    // The clone copies GitHub-specific attributes of the source segment (Code):
    // drop its telemetry hooks (e.g. data-telemetry-action="code_view.blob.select_code")
    // so a Preview click is never reported as a Code selection.
    [li].concat(Array.from(li.querySelectorAll('*'))).forEach((el) => {
      Array.from(el.attributes)
        .filter((a) => /^data-telemetry/i.test(a.name))
        .forEach((a) => el.removeAttribute(a.name));
    });
    const btn = li.querySelector('button');
    // Keep only the selected-state attribute GitHub currently uses.
    STATE_ATTRS.filter((a) => a !== attr).forEach((a) => rmAttr(btn, a));
    setItemSelected(li, false, attr);
    const txt = li.querySelector('.segmentedControl-text, [data-text]') || li.querySelector('div, span');
    if (txt) { txt.textContent = 'Preview'; txt.setAttribute('data-text', 'Preview'); }
    if (btn) {
      btn.removeAttribute('id');
      btn.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        if (handlers && handlers.onPreview) handlers.onPreview();
      });
    }
    ul.insertBefore(li, ul.firstChild);
    bindGithubItems(ul, handlers && handlers.onLeave);
    return true;
  }

  function ensureHost() {
    let host = document.getElementById(HOST_ID);
    if (host) return host;
    const code = codeArea();
    if (!code || !code.parentElement) return null;
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'width:100%;display:none;';
    code.parentElement.insertBefore(host, code.nextSibling);
    return host;
  }

  // Blame-specific elements (age legend, marginals) outside codeArea().
  function blameExtras() {
    return document.querySelectorAll(
      '[class*="BlameAgeLegend-module"], [class*="BlameHeader"], [class*="blame-hunk"], '
      + '.react-blame-toggle-header, [class*="BlameMarginals"], [class*="blame-commit-title"]'
    );
  }

  function showPreviewArea() {
    const code = codeArea();
    setDisplay(code, 'none');
    blameExtras().forEach((el) => { el.dataset.ghhpHidden = '1'; setDisplay(el, 'none'); });
    const host = ensureHost();
    if (host) {
      // Match the code area's margin-top so preview clears the sticky header.
      if (code && !host.dataset.ghhpMargin) {
        const mt = getComputedStyle(code).marginTop;
        if (mt && mt !== '0px') { host.style.marginTop = mt; host.dataset.ghhpMargin = mt; }
      }
      setDisplay(host, '');
    }
  }

  function hidePreviewArea() {
    const host = document.getElementById(HOST_ID);
    if (host) setDisplay(host, 'none');
    setDisplay(codeArea(), '');
    blameExtras().forEach((el) => { delete el.dataset.ghhpHidden; setDisplay(el, ''); });
  }

  globalThis.GHHPUi = {
    SEG_SEL: SEG_SEL, PREVIEW_TAB_ATTR: PREVIEW_TAB_ATTR, HOST_ID: HOST_ID, FRAME_ID: FRAME_ID,
    STATE_ATTRS: STATE_ATTRS,
    segControl: segControl, codeArea: codeArea, stateAttrOf: stateAttrOf, setItemSelected: setItemSelected,
    markSelected: markSelected, bindGithubItems: bindGithubItems, injectPreviewTab: injectPreviewTab,
    ensureHost: ensureHost, showPreviewArea: showPreviewArea, hidePreviewArea: hidePreviewArea
  };
})();
