import { deckKeys } from "./deck-keys";
import { openExternalLink } from "./external-links";
import { DECK_SIZE } from "~/shared/constants";

/**
 * `.incremental`: each child of the marked box arrives on its own click, a list
 * giving each of its items a click rather than one for the whole list. On a
 * slide heading the box is the whole slide, whose title stays put. Notes and any
 * child already `.fragment`, `.incremental` or `.nonincremental` are left alone.
 * `incrementalFragmentCount` in slide-cursor.ts applies the same rule to the
 * source for the cursor follow; tests/unit/lib/slides-incremental.test.ts holds
 * the two to agreement. The deck runs this function's own source text, so it
 * must stay self-contained: no imports and no named inner functions (a bundler
 * may wrap those in a helper the deck does not have).
 */
export function markIncremental(root: Element): void {
  root.querySelectorAll(".incremental").forEach((box) => {
    const kids = Array.from(box.children);
    if (box.tagName === "SECTION" && kids[0] && /^H[1-6]$/.test(kids[0].tagName)) kids.shift();
    for (const el of kids) {
      if (el.matches("aside.notes, .fragment, .incremental, .nonincremental, br, script, style")) continue;
      const items = /^(UL|OL)$/.test(el.tagName) ? Array.from(el.children) : [el];
      for (const it of items) it.classList.add("fragment");
    }
  });
}

/**
 * The in-iframe runtime for the slides deck: reveal init, the cursor-driven
 * goto sync, in-place rerender (destroy + reinitialize), the overview wheel
 * scroll, the entrance-animation replay and the modifier-chord forwarding. Split
 * out of slides-build.ts (which now only assembles the HTML shell) so each half
 * stays readable. Returns the <script> body as a string; the three interpolated
 * values are the only deck-specific config, besides the standalone page's key
 * list, which comes from the one deck-key table (`deck-keys.ts`).
 */
export function deckRuntimeScript(opts: {
  slideNumber: string;
  navigationMode: string;
  separateFragments: boolean;
}): string {
  const { slideNumber, navigationMode, separateFragments } = opts;
  // `<` escaped so no label can close the script element it is written into.
  const pageKeys = JSON.stringify(deckKeys("page")).replace(/</g, "\\u003c");
  return `// scrollActivationWidth:null stops reveal v5 auto-switching to scroll view in a
// narrow pane (the split), which in a sandboxed iframe hits sessionStorage and
// blanks the deck.
// width/height fix a 16:9 widescreen slide that reveal scales as a unit, so the
// preview letterboxes instead of reflowing to the pane shape.
// Reveal's own controls, progress bar, overview (O) and navigation keys stay on.
// Its help overlay (?) is off (help:false): it lists only reveal's defaults,
// several of which gmist rebinds below. ? opens gmist's own list instead: the
// app's Help panel when embedded, the key overlay (toggleKeyHelp) standalone.
// .incremental (markIncremental) runs as a plugin after the markdown one, so the
// classes are in place before reveal counts fragments or lays out print pages.
var markIncremental = ${markIncremental.toString()};
function MistIncremental(){ return { id: 'mist-incremental', init: function(deck){ markIncremental(deck.getRevealElement()); } }; }
var revealPlugins=[RevealMarkdown,RevealNotes,MistIncremental];
// Cursor-driven sync: the editor posts {type:"mist-goto", h} as the cursor
// moves and after each rebuild. Buffer the target so a message that arrives
// before reveal is ready (e.g. right after the iframe reloads) still lands,
// which is what keeps an edit from snapping the deck back to slide 1.
var pendingGoto = null, pendingFrag = -1, revealReady = false;
// The deck and waiter overlay are set up by the early script above (hidden while
// embedded). showDeck() lifts the waiter and reveals the deck once it has
// rendered and jumped to the right slide, so the cover slide never flashes.
var deckEl = document.querySelector('.reveal');
var loadingEl = document.getElementById('mist-loading');
var deckShown = false;
// Replay the entrance animations (.flare, standalone .cascade) on the current
// slide. The deck is hidden behind the waiter while it loads and jumps to the
// cursor's slide, and again during every in-place rebuild, so a flare's intro
// plays unseen and the deck appears with it already filled (the "flares don't
// animate" report). Re-run them once the deck is actually visible / on a slide
// change: toggling animation off, forcing a reflow, then back restarts the
// CSS-defined animation from the start.
function replayEntrance(){
  try {
    var slide = Reveal.getCurrentSlide && Reveal.getCurrentSlide();
    if (!slide) return;
    var els = slide.querySelectorAll('.flare, .cascade-2, .cascade-3, .cascade-4, .cascade-5');
    for (var i = 0; i < els.length; i++) {
      els[i].style.animation = 'none';
      void els[i].offsetWidth; // force reflow so the restart takes
      els[i].style.animation = '';
    }
  } catch (e) {}
}
function showDeck(){
  if (deckShown || !revealReady) return;
  deckShown = true;
  if (deckEl) deckEl.style.visibility = '';
  if (loadingEl) loadingEl.style.display = 'none';
  requestAnimationFrame(replayEntrance);
}
// The editor sends a flat slide index (its split is flat). With 2D nesting a
// flat index is not reveal's horizontal index, so map it through the slide
// element to reveal's (h,v). f is the reveal fragment to reveal up to (the
// editor's cursor fragment), or <0 for none, so the deck follows the cursor down
// to the fragment being edited.
function gotoFlat(n, f){
  var slides = Reveal.getSlides();
  if (!slides.length) return;
  if (n < 0) n = 0; else if (n >= slides.length) n = slides.length - 1;
  var idx = Reveal.getIndices(slides[n]);
  var cur = Reveal.getIndices();
  // Only navigate when the slide actually changes, and then with no transition
  // (the cursor-driven follow should snap, not animate). Re-navigating the same
  // slide would reset its fragments and flash.
  if (cur.h !== idx.h || cur.v !== idx.v) {
    document.body.classList.add('no-anim');
    Reveal.slide(idx.h, idx.v);
    requestAnimationFrame(function(){ requestAnimationFrame(function(){ document.body.classList.remove('no-anim'); }); });
  }
  // Drive fragments explicitly. Reveal.slide's fragment argument only lands on a
  // slide change, so moving the cursor between fragments of the SAME slide needs
  // this. navigateFragment(index) jumps straight to a fragment index (reveal v5);
  // fall back to stepping with next/prevFragment. Both act on the current slide.
  var target = (typeof f === 'number') ? f : -1;
  if (typeof Reveal.navigateFragment === 'function') {
    Reveal.navigateFragment(target);
  } else {
    var fi = Reveal.getIndices().f; if (typeof fi !== 'number') fi = -1;
    var guard = 0;
    while (fi < target && guard++ < 500 && Reveal.nextFragment()) fi++;
    while (fi > target && guard++ < 500 && Reveal.prevFragment()) fi--;
  }
}
function applyGoto(){ if (revealReady && pendingGoto != null) gotoFlat(pendingGoto, pendingFrag); }
// Mermaid is best-effort and must never block reveal. Skip the import entirely
// unless the deck actually has a mermaid block, which saves loading and running
// a large module on a deck that has none. Reused by init and in-place rerender.
async function runMermaid(){
  if (!document.querySelector("code.language-mermaid")) return 0;
  var mt = performance.now ? performance.now() : 0;
  try {
    const m = await import("https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs");
    m.default.initialize({ startOnLoad: false, theme: "neutral" });
    document.querySelectorAll("code.language-mermaid").forEach(function (c) {
      const d = document.createElement("div");
      d.className = "mermaid";
      d.textContent = c.textContent || "";
      (c.closest("pre") || c).replaceWith(d);
    });
    await m.default.run({ querySelector: ".mermaid" });
    Reveal.layout();
  } catch (e) { /* slides render fine without mermaid */ }
  return Math.round((performance.now ? performance.now() : 0) - mt);
}
// Shared reveal config and handlers, used by both the initial boot and the
// in-place rebuild so both produce an identical deck.
// center:false matches Quarto (reveal's own default is true). With centring on,
// every slide's content block is vertically centred, which drags a
// bottom-pinned .shot-cap caption up to the middle; off, slides top-align.
// keyboard:{27:null} unbinds Esc so it no longer toggles overview: in fullscreen
// the browser swallows Esc (it exits fullscreen), so leaving Esc on overview made
// it work in one place and not the other. Overview is now O only (reveal default).
// Embedded in the editing-preview iframe (vs the standalone /slides present
// page). In the sandboxed preview there is no navigable deck URL, so reveal's S
// speaker view can only open a blank popup; disable S there. On the standalone
// page S is left to reveal so the proper speaker view (separate window) works.
var EMBEDDED = window.parent !== window;
var KEYBOARD = EMBEDDED ? {27:null, 83:null} : {27:null};
// pdfMaxPagesPerSlide:1 caps the print/PDF layout to one page per slide, so an
// overstuffed slide is clipped at the slide height (like the HTML preview, which
// clips with section{overflow:hidden}) instead of reveal spilling the overflow
// onto extra printed pages.
var REVEAL_CONFIG = {plugins:revealPlugins,hash:false,controls:true,progress:true,slideNumber:${slideNumber},keyboard:KEYBOARD,help:false,overview:true,center:false,navigationMode:'${navigationMode}',pdfSeparateFragments:${separateFragments},pdfMaxPagesPerSlide:1,scrollActivationWidth:null,width:${DECK_SIZE.width},height:${DECK_SIZE.height}};
function relayout(){ try { Reveal.layout(); } catch (e) {} }
// Re-run layout across a few frames. In a sandboxed iframe reveal can init
// before the pane has its real size, leaving the deck unscaled; these catch it.
function relayoutBurst(){ relayout(); requestAnimationFrame(relayout); setTimeout(relayout, 120); setTimeout(relayout, 400); }
// Report the current slide to the parent as a flat index (matching the editor's
// flat split) so the URL ?slide= round-trips through 2D nesting.
function currentFlat(){ return Reveal.getSlides().indexOf(Reveal.getCurrentSlide()); }
var slideChangedHandler = function(){ try { parent.postMessage({ type: 'mist-slide', h: currentFlat() }, '*'); } catch (e) {} replayEntrance(); };
// A click on the embedded deck reports the slide on screen even when it does not
// change slide, so the editor beside it can bring that slide back into view.
// Bubble phase, so a control's own click has already moved the deck.
if (EMBEDDED) document.addEventListener('click', function(){ try { parent.postMessage({ type: 'mist-deck-click', h: currentFlat() }, '*'); } catch (e) {} });
// A link to another site opens in a new tab rather than replacing the deck (the
// app's own rule, external-links.ts); the embedded iframe allows the popup.
document.addEventListener('click', ${openExternalLink.toString()});

// In-place rebuild: swap the .slides markup, then DESTROY and re-initialise
// reveal, so the deck is rebuilt by the EXACT same path as a fresh load. Running
// only the markdown plugin (md.init) re-processed the sections wrongly and
// inflated the slide count, which shifted every index; a full re-init produces
// the same slide list the reload path does. The CDN scripts stay loaded, so it
// is still far cheaper than reloading the iframe.
var rerendering = false;
// The latest render that arrived before reveal was ready (or while a rebuild was
// in flight). Buffer it instead of dropping it, so content posted in the gap
// after a reload (deploy / stale-tab reconnect) is not lost, which showed as a
// blank preview that needed several reloads. Drained when ready / on finish.
var pendingRender = null;
function drainRender(){
  if (pendingRender) { var pr = pendingRender; pendingRender = null; rerender(pr.html, pr.target); }
}
async function rerender(html, target){
  if (!revealReady || rerendering) { pendingRender = { html: html, target: target }; return; }
  var slidesEl = document.querySelector(".slides");
  if (!slidesEl) return;
  rerendering = true;
  // Where the deck shows now, captured before the rebuild. For a content edit
  // (slide count unchanged) we return to exactly this slide.
  var before = Reveal.getSlides().length;
  var shown = Reveal.getSlides().indexOf(Reveal.getCurrentSlide());
  // Hide the deck while it re-initialises: destroy + initialize resets reveal to
  // slide 0 and paints it before we jump back, which flashes the cover slide.
  // Revealing only after the jump means the rebuild lands silently on the right
  // slide. Width/height are preserved (visibility, not display), so layout holds.
  if (deckEl) deckEl.style.visibility = 'hidden';
  revealReady = false;
  // try/finally so a throw in destroy/initialize/goto can never leave the deck
  // hidden (which showed as no preview at all). The deck is always revealed.
  try {
    try { Reveal.off('slidechanged', slideChangedHandler); } catch (e) {}
    try { await Reveal.destroy(); } catch (e) {}
    slidesEl.innerHTML = html;
    await Reveal.initialize(REVEAL_CONFIG);
    if (Reveal.sync) Reveal.sync();
    Reveal.on('slidechanged', slideChangedHandler);
    relayoutBurst();
    var after = Reveal.getSlides().length;
    // Content edit: keep the shown slide. Structural edit (count changed): the
    // shown index has shifted, so use the parent's cursor-derived target.
    var dest = (after === before && shown >= 0)
      ? shown
      : (typeof target === "number" && target >= 0 ? target : shown);
    if (dest >= 0) { pendingGoto = dest; gotoFlat(dest); }
    Reveal.layout();
  } catch (e) {
    // best-effort: leave whatever rendered rather than wedging the deck
  } finally {
    revealReady = true;
    if (deckEl) deckEl.style.visibility = '';
    requestAnimationFrame(replayEntrance); // animate flares now the deck is visible
    rerendering = false;
  }
  await runMermaid();
  drainRender(); // apply a render that arrived during this rebuild
}
window.addEventListener("message", function(e){
  if (!e.data) return;
  if (e.data.type === "mist-goto" && typeof e.data.h === "number") {
    pendingGoto = e.data.h; pendingFrag = (typeof e.data.f === "number") ? e.data.f : -1; applyGoto(); showDeck();
  } else if (e.data.type === "mist-render" && typeof e.data.sections === "string") {
    rerender(e.data.sections, typeof e.data.goto === "number" ? e.data.goto : null);
  } else if (e.data.type === "mist-nav" && revealReady) {
    // The speaker window's Back and Next: the same step as the arrow keys.
    if (e.data.dir === "next") Reveal.next(); else if (e.data.dir === "prev") Reveal.prev();
  }
});
// The runtime's own keys, in capture so they pre-empt reveal's. Every key listed
// to the user is in the deck-key table (deck-keys.ts): add a key there when you
// add one here. The mod+alt layout chords are forwarded to the parent, because
// this sandboxed iframe has its own window and its key events never reach the
// app otherwise.
window.addEventListener("keydown", function(e){
  // ? (or F1, reveal's other help key) lists the keys. Embedded, the app's Help
  // panel does it, at its Shortcuts tab; standalone, this page's own overlay.
  // Not from a text field, such as reveal's jump-to-slide box (G).
  var t = e.target;
  var typing = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
  if ((e.key === "?" || e.key === "F1") && !e.ctrlKey && !e.metaKey && !e.altKey && !typing) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (EMBEDDED) parent.postMessage({ type: "mist-help" }, "*"); else toggleKeyHelp();
    return;
  }
  if (keyHelp && e.key === "Escape") {
    e.preventDefault();
    e.stopImmediatePropagation();
    toggleKeyHelp(false);
    return;
  }
  // Enter in the overview opens the selected slide. Reveal 5 has no Enter
  // binding there (only a click does it), and binding 13 in its keyboard config
  // would swallow Enter on every slide, so it is handled here, overview only.
  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && Reveal.isOverview && Reveal.isOverview()) {
    e.preventDefault();
    e.stopImmediatePropagation();
    Reveal.toggleOverview(false);
    return;
  }
  // In the embedded preview, plain F enters the app's single Present mode (or,
  // once in it, toggles full screen) instead of reveal's own iframe fullscreen,
  // so there is one present path. The standalone /slides page keeps reveal's F.
  if ((e.key === "f" || e.key === "F") && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && window.parent !== window) {
    e.preventDefault();
    e.stopImmediatePropagation();
    parent.postMessage({ type: "mist-present" }, "*");
    return;
  }
  // Plain D in the embedded deck opens the outline (the slide list), as
  // Ctrl/Cmd+Alt+D does: it is sent as that chord, so it takes the same chord
  // path. Reveal binds nothing to D. The standalone page has no outline.
  if ((e.key === "d" || e.key === "D") && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && EMBEDDED && !typing) {
    e.preventDefault();
    e.stopImmediatePropagation();
    parent.postMessage({ type: "mist-key", chord: "d" }, "*");
    return;
  }
  // Esc in the embedded deck: reveal's own Esc is off (KEYBOARD), so it closes
  // the overview if open, and otherwise tells the app, which ends Present.
  if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && window.parent !== window) {
    if (Reveal.isOverview && Reveal.isOverview()) { Reveal.toggleOverview(false); return; }
    parent.postMessage({ type: "mist-escape" }, "*");
    return;
  }
  // Ctrl/Cmd+P inside the embedded deck: the browser crashes printing the live
  // sandboxed reveal iframe, so block it and ask the app to open the print-pdf
  // page (which lays the deck out one slide per page and prints cleanly).
  if ((e.key === "p" || e.key === "P") && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && window.parent !== window) {
    e.preventDefault();
    e.stopImmediatePropagation();
    parent.postMessage({ type: "mist-print" }, "*");
    return;
  }
  var alt = e.altKey || (e.getModifierState && e.getModifierState("AltGraph"));
  if (!(e.ctrlKey || e.metaKey) || !alt) return;
  var c = e.code, chord = null;
  if (c.indexOf("Key") === 0) chord = c.slice(3).toLowerCase();
  else if (c.indexOf("Digit") === 0) chord = c.slice(5);
  else if (c.indexOf("Numpad") === 0 && /\\d$/.test(c)) chord = c.slice(-1);
  else if (c === "BracketLeft") chord = "[";
  else if (c === "BracketRight") chord = "]";
  else if (c === "Minus") chord = "-";
  else if (c === "Equal") chord = "=";
  else if (c === "Slash") chord = "/";
  if (chord) {
    // Stop reveal's own keydown (S notes, F fullscreen, O overview) from also
    // firing on the same chord; we are in capture, so this pre-empts it.
    e.preventDefault();
    e.stopImmediatePropagation();
    parent.postMessage({ type: "mist-key", chord: chord }, "*");
  }
}, true);
// In overview, let the mouse wheel scroll through slides. Reveal navigates the
// overview grid by arrow keys only and the pane has no scrollbar, so a plain
// wheel does nothing. Accumulate scroll distance and step one slide per notch's
// worth (~100px), so a fast scroll flies through many slides rather than crawling
// one-per-throttle-tick. deltaMode 1 (lines) / 2 (pages) report small numbers, so
// scale them up to the pixel threshold.
var wheelAccum = 0;
window.addEventListener("wheel", function(e){
  if (!(Reveal.isOverview && Reveal.isOverview())) return;
  e.preventDefault();
  var d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
  wheelAccum += d;
  while (wheelAccum >= 100) { Reveal.next(); wheelAccum -= 100; }
  while (wheelAccum <= -100) { Reveal.prev(); wheelAccum += 100; }
}, { passive: false });
// The standalone page's key list, opened by ? or F1 and the Keys button, and
// closed by either again, Esc or a click outside it. Its rows are the deck-key
// table's "page" rows (deck-keys.ts), written in by deckRuntimeScript. Embedded,
// the app's Help panel lists the keys instead, so this never opens there.
var PAGE_KEYS = ${pageKeys};
var keyHelp = null;
function toggleKeyHelp(show){
  if (typeof show !== 'boolean') show = !keyHelp;
  if (!show) { if (keyHelp) { keyHelp.remove(); keyHelp = null; } return; }
  if (keyHelp || EMBEDDED) return;
  var wrap = document.createElement('div');
  wrap.id = 'mist-key-help';
  wrap.style.cssText = 'position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.45);font:15px/1.4 system-ui,sans-serif';
  wrap.addEventListener('click', function(e){ if (e.target === wrap) toggleKeyHelp(false); });
  var card = document.createElement('div');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Keyboard shortcuts');
  card.style.cssText = 'width:100%;max-width:600px;max-height:86vh;overflow:auto;box-sizing:border-box;padding:14px 20px;border-radius:8px;background:#fff;color:#1a1a1a;box-shadow:0 12px 40px rgba(0,0,0,.35)';
  var head = document.createElement('div');
  head.textContent = 'Keyboard shortcuts';
  head.style.cssText = 'margin-bottom:6px;font-weight:600';
  card.appendChild(head);
  PAGE_KEYS.forEach(function(k){
    var row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:16px;padding:7px 0;border-top:1px solid #e5e5e5';
    var label = document.createElement('span');
    label.textContent = k.label;
    var keys = document.createElement('span');
    keys.style.cssText = 'display:flex;flex-shrink:0;align-items:center;gap:4px';
    k.keys.forEach(function(name){
      var el;
      if (name === 'or') {
        el = document.createElement('span');
        el.style.cssText = 'font-size:12px;color:#666';
      } else {
        el = document.createElement('kbd');
        el.style.cssText = 'padding:1px 6px;border:1px solid #ccc;border-radius:4px;background:#f4f4f4;font:13px/1.4 ui-monospace,monospace';
      }
      el.textContent = name;
      keys.appendChild(el);
    });
    row.appendChild(label);
    row.appendChild(keys);
    card.appendChild(row);
  });
  wrap.appendChild(card);
  document.body.appendChild(wrap);
  keyHelp = wrap;
}
/**
 * The standalone page's own controls, so a deck shown full-screen offers the
 * same slide grid, notes and full screen wherever it is shown, and the key list.
 *
 * This page is where a share link lands and where Print opens, and it had no
 * controls at all: the person you send a deck to is exactly the person who does
 * not know that S opens the speaker notes, O the slide grid and ? the keys. In the editor's
 * iframe the app draws its own bar (PresentControls) and this one stays out of
 * the way; in print there is no UI at all.
 *
 * Notes goes to reveal's real speaker view here (a second window with notes and
 * a timer), which only works on a standalone page, so this page gets the better
 * one rather than a copy of the in-app card.
 *
 * It hides itself in fullscreen, which is the actually-presenting state: chrome
 * is for finding your way around, not for the projector.
 */
function mountDeckControls(){
  if (EMBEDDED || /[?&]print-pdf/.test(window.location.search)) return;
  var bar = document.createElement('div');
  bar.id = 'mist-deck-controls';
  bar.style.cssText = 'position:fixed;top:12px;right:12px;z-index:60;display:flex;gap:4px;opacity:.35;transition:opacity .15s';
  bar.addEventListener('mouseenter', function(){ bar.style.opacity = '1'; });
  bar.addEventListener('mouseleave', function(){ bar.style.opacity = '.35'; });
  var mk = function(label, title, onClick){
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.style.cssText = 'cursor:pointer;border:0;border-radius:4px;padding:4px 8px;font:600 11px/1.2 system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;background:rgba(0,0,0,.45);color:rgba(255,255,255,.75)';
    b.addEventListener('mouseenter', function(){ b.style.color = '#fff'; });
    b.addEventListener('mouseleave', function(){ b.style.color = 'rgba(255,255,255,.75)'; });
    b.addEventListener('click', function(e){ e.preventDefault(); onClick(); });
    bar.appendChild(b);
  };
  mk('Slides', 'Slide grid (O)', function(){ try { Reveal.toggleOverview(); } catch (e) {} });
  mk('Notes', 'Speaker notes in a second window (S)', function(){
    try {
      var p = Reveal.getPlugin && Reveal.getPlugin('notes');
      if (p && typeof p.open === 'function') p.open();
    } catch (e) {}
  });
  mk('Full screen', 'Full screen (F)', function(){
    try { document.documentElement.requestFullscreen(); } catch (e) {}
  });
  mk('Keys', 'Keyboard shortcuts (?)', function(){ toggleKeyHelp(); });
  document.body.appendChild(bar);
  var sync = function(){ bar.style.display = document.fullscreenElement ? 'none' : 'flex'; };
  document.addEventListener('fullscreenchange', sync);
  sync();
}
Reveal.initialize(REVEAL_CONFIG).then(async function(){
  // Rebuild slide backgrounds: the markdown plugin sets data-background-image
  // (from the <!-- .slide: --> comment) during init, after reveal first built
  // its background layer, so without a sync the backgrounds come up blank.
  if (Reveal.sync) Reveal.sync();
  revealReady = true; applyGoto();
  // Reveal only once we are on the right slide, so the cover slide never flashes.
  // If the goto already arrived, reveal now. Otherwise ASK the parent for the
  // slide to open on (a pull, reliable because our listener is attached) and
  // reveal when it answers (handled in the message listener). A long safety
  // timeout reveals regardless, so a missing answer can never leave a rendered
  // deck hidden behind the white overlay.
  if (pendingGoto != null) {
    showDeck();
  } else {
    try { parent.postMessage({ type: "mist-need-goto" }, "*"); } catch (e) {}
    setTimeout(showDeck, 1500);
  }
  Reveal.on('slidechanged', slideChangedHandler);
  relayoutBurst();
  // ResizeObserver / resize live on body+window (not cleared by Reveal.destroy),
  // so attach them once here, not on every in-place rebuild.
  if (window.ResizeObserver) new ResizeObserver(relayout).observe(document.body);
  window.addEventListener("resize", relayout);
  mountDeckControls();
  await runMermaid();
  drainRender(); // apply any render that arrived before reveal finished booting
  markPrintReady();
});
// The server-side PDF (slides.$id.pdf) waits for html[data-mist-ready] before
// printing, so it never captures a deck mid-layout: reveal's print pages built,
// mermaid drawn, fonts and images loaded. Print view only.
async function markPrintReady(){
  if (!/[?&]print-pdf/.test(window.location.search)) return;
  for (var i = 0; i < 100 && !document.querySelector('.reveal .pdf-page'); i++) {
    await new Promise(function(r){ setTimeout(r, 50); });
  }
  try { await document.fonts.ready; } catch (e) {}
  await Promise.all(Array.prototype.map.call(document.images, function(img){
    return img.complete ? null : new Promise(function(r){ img.addEventListener('load', r); img.addEventListener('error', r); });
  }));
  await new Promise(requestAnimationFrame);
  document.documentElement.setAttribute('data-mist-ready', document.querySelector('.reveal .pdf-page') ? '1' : 'no-pages');
}`;
}
