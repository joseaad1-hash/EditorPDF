/* EditorPDF — todo se procesa en el navegador con pdf.js (ver), pdf-lib (crear) y JSZip (zip). */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const grid = $("grid");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "lib/pdf.worker.min.js";
  const { PDFDocument, StandardFonts, rgb, degrees } = PDFLib;

  const ICON_L = '<svg class="i" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3.5 6.5A5 5 0 1 1 3 9.5"/><path d="M3 3v3.5h3.5"/></svg>';
  const ICON_R = '<svg class="i" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12.5 6.5A5 5 0 1 0 13 9.5"/><path d="M13 3v3.5H9.5"/></svg>';
  const ICON_PREV = '<svg class="i" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg>';
  const ICON_NEXT = '<svg class="i" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M6 3.5 10.5 8 6 12.5"/></svg>';
  const ICON_DEL = '<svg class="i" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9"/></svg>';
  const ICON_CHECK = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M3.5 8.5l3 3 6-7"/></svg>';
  const SRC_COLORS = ["--s1", "--s2", "--s3", "--s4", "--s5"];
  const PAGE_SIZES = { letter: [612, 792], a4: [595.28, 841.89], legal: [612, 963.78] };
  const WM_COLORS = { gray: [0.45, 0.47, 0.5], red: [0.75, 0.12, 0.1], blue: [0.14, 0.27, 0.72] };
  const SIG_KEY = "editorpdf-firma";

  // ---------- Estado ----------
  let sources = [];      // PDFs abiertos: {id, name, bytes, pdf, rots, kind, color}
  let pages = [];        // orden actual: {src, idx, orig, extra, stamps, sel, ...}
  let docName = "";
  let isSample = false;
  let history = [];
  let viewIndex = -1;
  let loadToken = 0;
  let dragged = null;
  let srcSeq = 0, sigSeq = 0;
  const sigs = new Map(); // firmas: id -> {img, bytes, w, h}
  const elToPage = new WeakMap();
  const settings = {
    num: { on: false, format: "pag", pos: "bc", size: 10, start: 1, skipFirst: false },
    wm: { on: false, text: "CONFIDENCIAL", color: "gray", opacity: 0.22 },
  };
  let fontReg = null, fontBold = null; // solo para medir texto

  const norm = (d) => ((d % 360) + 360) % 360;
  const eff = (p) => norm(p.orig + p.extra);
  const say = (t) => { $("msg").textContent = t || ""; };
  const baseName = () => (docName || "documento").replace(/\.(pdf|jpe?g|png|webp|gif|heic|bmp)$/i, "");
  const isPdf = (f) => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name);
  const isImg = (f) => /^image\//i.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(f.name);
  const selected = () => pages.filter((p) => p.sel);
  const selectedPositions = () => pages.map((p, i) => (p.sel ? i : -1)).filter((i) => i >= 0);

  function measure(text, size, bold) {
    const f = bold ? fontBold : fontReg;
    if (!f) return text.length * size * 0.55;
    try { return f.widthOfTextAtSize(text, size); } catch (e) { return text.length * size * 0.55; }
  }
  // Las fuentes estándar del PDF solo admiten caracteres latinos (español incluido)
  const cleanText = (t) => t.replace(/[^\x20-\x7E\xA0-\xFF]/g, "").trim();

  // ---------- Fuentes y documentos ----------
  async function readSource(bytes, name, kind) {
    const pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
    const rots = [];
    for (let i = 1; i <= pdf.numPages; i++) rots.push(norm((await pdf.getPage(i)).rotate || 0));
    const id = ++srcSeq;
    return { id, bytes, name, pdf, rots, kind: kind || "pdf", color: kind === "blank" ? "--s0" : SRC_COLORS[(id - 1) % SRC_COLORS.length] };
  }
  function newPage(src, idx) {
    return { src, idx, orig: src.rots[idx], extra: 0, stamps: [], sel: false, task: null, el: null, rendered: false };
  }
  function clonePage(p) {
    const c = newPage(p.src, p.idx);
    c.extra = p.extra; c.stamps = p.stamps.slice();
    return c;
  }
  const fileBytes = async (f) => new Uint8Array(await f.arrayBuffer());

  function resetDoc(newSources, newPages, name, sample) {
    closeViewer();
    sources.forEach((s) => { if (!newSources.includes(s)) s.pdf.destroy(); });
    pages.forEach((p) => p.el && p.el.remove());
    sources = newSources; pages = newPages;
    docName = name; isSample = sample; history = [];
    syncGrid();
  }

  // Convierte imágenes en un PDF (una página por imagen)
  async function imagesToPdf(files, size) {
    const doc = await PDFDocument.create();
    const failed = [];
    for (const f of files) {
      let bmp;
      try { bmp = await createImageBitmap(f); } catch (e) { failed.push(f.name); continue; }
      const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      const keepAlpha = /png|gif/i.test(f.type) || /\.(png|gif)$/i.test(f.name);
      if (!keepAlpha) { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); }
      ctx.drawImage(bmp, 0, 0, w, h);
      if (bmp.close) bmp.close();
      const blob = await new Promise((r) => c.toBlob(r, keepAlpha ? "image/png" : "image/jpeg", 0.9));
      const buf = await fileBytes(blob);
      const img = keepAlpha ? await doc.embedPng(buf) : await doc.embedJpg(buf);
      let pw, ph, m;
      if (size === "fit") { pw = w * 0.75; ph = h * 0.75; m = 0; }
      else { [pw, ph] = PAGE_SIZES[size] || PAGE_SIZES.letter; if (w > h) [pw, ph] = [ph, pw]; m = 18; }
      const page = doc.addPage([pw, ph]);
      const s = Math.min((pw - 2 * m) / w, (ph - 2 * m) / h);
      page.drawImage(img, { x: (pw - w * s) / 2, y: (ph - h * s) / 2, width: w * s, height: h * s });
    }
    return { bytes: doc.getPageCount() ? await doc.save() : null, failed };
  }

  // Abre o agrega una lista de archivos (PDF e imágenes, en el orden recibido)
  async function importFiles(list, mode) {
    const files = [...list];
    if (!files.length) return;
    const pdfs = files.filter(isPdf), imgs = files.filter((f) => !isPdf(f) && isImg(f));
    const usable = files.filter((f) => isPdf(f) || isImg(f));
    if (!usable.length) { say("Solo se pueden abrir archivos PDF o imágenes (JPG, PNG, WebP)."); return; }
    if (mode === "add" && !pages.length) mode = "open";
    if (mode === "add" && pdfs.length === 1 && !imgs.length) { openPicker(await fileBytes(pdfs[0]), pdfs[0].name); return; }

    let where = "end", size = "letter";
    if (imgs.length || mode === "add") {
      const r = await askImport(imgs.length, pdfs.length, mode === "add");
      if (!r) return;
      where = r.where; size = r.size;
    }
    say("Preparando " + (usable.length === 1 ? usable[0].name : usable.length + " archivos") + "…");
    const newSrc = [], failed = [];
    let batch = [];
    const flush = async () => {
      if (!batch.length) return;
      const res = await imagesToPdf(batch, size);
      failed.push(...res.failed);
      const ok = batch.filter((f) => !res.failed.includes(f.name));
      if (res.bytes) newSrc.push(await readSource(res.bytes, ok.length === 1 ? ok[0].name : "Imágenes (" + ok.length + ")", "image"));
      batch = [];
    };
    for (const f of usable) {
      if (isPdf(f)) {
        await flush();
        try { newSrc.push(await readSource(await fileBytes(f), f.name)); } catch (e) { failed.push(f.name); }
      } else batch.push(f);
    }
    await flush();
    const fresh = newSrc.flatMap((s) => s.rots.map((_, i) => newPage(s, i)));
    const failMsg = failed.length ? "No se pudo abrir: " + failed.join(", ") + ". Usa PDF sin contraseña, JPG, PNG o WebP." : "";
    if (!fresh.length) { say(failMsg); return; }
    if (mode === "open") {
      const first = usable.find((f) => !failed.includes(f.name));
      const name = isPdf(first) ? first.name : first.name.replace(/\.[^.]+$/, "") + ".pdf";
      resetDoc(newSrc, fresh, name, false);
      say(failMsg);
    } else {
      insertPages(fresh, newSrc, where);
      if (failMsg) say(failMsg);
    }
  }

  function insertAt(where) {
    if (where === "start") return 0;
    if (where === "after") { const s = selectedPositions(); if (s.length) return Math.max(...s) + 1; }
    return pages.length;
  }
  function insertPages(fresh, newSrc, where) {
    newSrc.forEach((s) => { if (!sources.includes(s)) sources.push(s); });
    pushHistory();
    pages.splice(insertAt(where), 0, ...fresh);
    isSample = false;
    syncGrid();
    flash(fresh);
    say(fresh.length === 1 ? "Se agregó 1 página." : "Se agregaron " + fresh.length + " páginas.");
  }
  function flash(list) {
    list.forEach((p) => p.el && p.el.classList.add("fresh"));
    setTimeout(() => list.forEach((p) => p.el && p.el.classList.remove("fresh")), 2400);
    if (list[0] && list[0].el) list[0].el.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // Opciones de "dónde colocar"
  function fillWhere(select) {
    const s = selectedPositions();
    select.innerHTML = "";
    const opts = [["end", "al final"], ["start", "al principio"]];
    if (s.length) opts.push(["after", "después de la página " + (Math.max(...s) + 1)]);
    opts.forEach(([v, t]) => { const o = document.createElement("option"); o.value = v; o.textContent = t; select.appendChild(o); });
    if (s.length) select.value = "after";
  }

  // ---------- Diálogos ----------
  function openDialog(dlg) {
    return new Promise((resolve) => {
      dlg.returnValue = "";
      const done = () => { dlg.removeEventListener("close", done); resolve(dlg.returnValue || "cancel"); };
      dlg.addEventListener("close", done);
      dlg.showModal();
    });
  }
  async function askImport(nImg, nPdf, adding) {
    const parts = [];
    if (nImg) parts.push(nImg === 1 ? "1 imagen" : nImg + " imágenes");
    if (nPdf) parts.push(nPdf === 1 ? "1 PDF" : nPdf + " PDF");
    $("impTitle").textContent = nImg ? (adding ? "Agregar imágenes como páginas" : "Convertir imágenes a PDF") : "Agregar archivos";
    $("impText").textContent = "Vas a " + (adding ? "agregar " : "abrir ") + parts.join(" y ") + (nImg ? ". Cada imagen será una página." : ".");
    $("impSizeRow").hidden = !nImg;
    $("impWhereRow").hidden = !adding;
    fillWhere($("impWhere"));
    const r = await openDialog($("impDlg"));
    if (r !== "ok") return null;
    return { size: $("impSize").value, where: adding ? $("impWhere").value : "end" };
  }

  // ---------- Selector de páginas de otro PDF ----------
  let pick = null;
  async function openPicker(bytes, name) {
    say("Leyendo " + name + "…");
    let src;
    try { src = await readSource(bytes, name); }
    catch (e) { say("No se pudo abrir " + name + ". Comprueba que sea un PDF válido y sin contraseña."); return; }
    say("");
    pick = { src, on: src.rots.map(() => true), cancelled: false };
    $("pickTitle").textContent = "Agregar páginas de " + name;
    $("pickTotal").textContent = src.rots.length;
    fillWhere($("pickWhere"));
    const pg = $("pickGrid");
    pg.textContent = "";
    src.rots.forEach((rot, i) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "pick on";
      b.innerHTML = '<div class="sheet"><canvas></canvas><span class="check">' + ICON_CHECK + '</span></div><span class="num">Pág. ' + (i + 1) + '</span>';
      b.setAttribute("aria-pressed", "true");
      b.onclick = () => { pick.on[i] = !pick.on[i]; b.classList.toggle("on", pick.on[i]); b.setAttribute("aria-pressed", String(pick.on[i])); updatePick(); };
      pg.appendChild(b);
    });
    updatePick();
    const mine = pick;
    const result = openDialog($("pickDlg"));
    (async () => {
      for (let i = 0; i < src.rots.length; i++) {
        if (mine.cancelled) return;
        const res = await drawRaw(src, i, src.rots[i], (b) => Math.min(120 / b.width, 120 / b.height) * 2, {});
        if (res && !mine.cancelled) blit(res, pg.children[i].querySelector("canvas"));
      }
    })();
    const r = await result;
    mine.cancelled = true;
    pick = null;
    pg.textContent = "";
    if (r !== "ok") { src.pdf.destroy(); return; }
    const fresh = mine.on.map((on, i) => (on ? newPage(src, i) : null)).filter(Boolean);
    if (!fresh.length) { src.pdf.destroy(); return; }
    insertPages(fresh, [src], $("pickWhere").value);
  }
  function updatePick() {
    const c = pick.on.filter(Boolean).length;
    $("pickCount").textContent = c;
    $("pickOk").disabled = c === 0;
    $("pickOk").textContent = c === 1 ? "Agregar 1 página" : "Agregar " + c + " páginas";
  }
  const setAllPick = (v) => { if (!pick) return; pick.on = pick.on.map(() => v); [...$("pickGrid").children].forEach((b) => { b.classList.toggle("on", v); b.setAttribute("aria-pressed", String(v)); }); updatePick(); };
  $("pickAll").onclick = () => setAllPick(true);
  $("pickNone").onclick = () => setAllPick(false);

  // ---------- Dibujo de páginas ----------
  async function drawRaw(src, idx, rotation, scaleFn, holder) {
    const pg = await src.pdf.getPage(idx + 1);
    const base = pg.getViewport({ scale: 1, rotation });
    const vp = pg.getViewport({ scale: Math.max(0.05, scaleFn(base)), rotation });
    if (holder.task) { try { holder.task.cancel(); } catch (_) {} }
    const off = document.createElement("canvas");
    off.width = Math.ceil(vp.width); off.height = Math.ceil(vp.height);
    const ctx = off.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, off.width, off.height);
    const task = pg.render({ canvasContext: ctx, viewport: vp });
    holder.task = task;
    try { await task.promise; } catch (e) { if (holder.task === task) holder.task = null; return null; }
    if (holder.task !== task) return null;
    holder.task = null;
    return { canvas: off, ctx, vp };
  }
  async function drawPage(p, pos, total, scaleFn, holder) {
    const res = await drawRaw(p.src, p.idx, eff(p), scaleFn, holder);
    if (res) drawOverlays(res.ctx, p, pos, total, res.vp);
    return res;
  }
  function blit(res, canvas) {
    canvas.width = res.canvas.width; canvas.height = res.canvas.height;
    canvas.getContext("2d").drawImage(res.canvas, 0, 0);
  }

  // Textos que se estampan (marca de agua y número), en coordenadas de la página tal como se ve
  function stampTexts(pos, total, W, H) {
    const out = [];
    const wm = settings.wm;
    if (wm.on && wm.text) {
      const a = Math.atan2(H, W);
      const unit = measure(wm.text, 1, true) || 1;
      const size = Math.max(16, Math.min(200, (Math.hypot(W, H) * 0.62) / unit));
      const tw = unit * size;
      const dx = Math.cos(a), dy = -Math.sin(a);       // dirección del texto (y hacia abajo)
      const ux = Math.sin(a), uy = Math.cos(a);         // hacia "abajo" del texto
      out.push({ text: wm.text, size, bold: true, color: WM_COLORS[wm.color], opacity: wm.opacity, angle: (a * 180) / Math.PI,
        x: W / 2 - dx * tw / 2 + ux * size * 0.35, y: H / 2 - dy * tw / 2 + uy * size * 0.35 });
    }
    const n = settings.num;
    if (n.on && !(n.skipFirst && pos === 0)) {
      const k = n.start + pos - (n.skipFirst ? 1 : 0);
      const t = n.start + total - 1 - (n.skipFirst ? 1 : 0);
      const text = { pag: "Página " + k + " de " + t, nde: k + " de " + t, n: String(k), guion: "- " + k + " -" }[n.format];
      const size = n.size, tw = measure(text, size, false), m = 28;
      let x = (W - tw) / 2, y = H - m;
      if (n.pos === "br") x = W - m - tw;
      if (n.pos === "bl") x = m;
      if (n.pos === "tr") { x = W - m - tw; y = m + size; }
      out.push({ text, size, bold: false, color: [0.25, 0.27, 0.31], opacity: 1, angle: 0, x, y });
    }
    return out;
  }
  const cssColor = (c) => "rgb(" + c.map((v) => Math.round(v * 255)).join(",") + ")";

  function drawOverlays(ctx, p, pos, total, vp) {
    const s = vp.scale, W = vp.width / s, H = vp.height / s;
    const texts = stampTexts(pos, total, W, H);
    const drawText = (t) => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = t.opacity;
      ctx.fillStyle = cssColor(t.color);
      ctx.font = (t.bold ? "bold " : "") + t.size * s + "px Helvetica, Arial, sans-serif";
      ctx.translate(t.x * s, t.y * s);
      ctx.rotate((-t.angle * Math.PI) / 180);
      ctx.fillText(t.text, 0, 0);
      ctx.restore();
    };
    texts.filter((t) => t.bold).forEach(drawText);
    for (const st of p.stamps) {
      const sig = sigs.get(st.sig);
      if (!sig) continue;
      ctx.save();
      ctx.setTransform(...vp.transform);
      ctx.translate(st.x, st.y);
      ctx.rotate((st.theta * Math.PI) / 180);
      ctx.scale(1, -1);
      ctx.drawImage(sig.img, 0, -st.h, st.w, st.h);
      ctx.restore();
    }
    texts.filter((t) => !t.bold).forEach(drawText);
  }

  // ---------- Cuadrícula ----------
  function makeEl(p) {
    const wrap = document.createElement("div");
    wrap.className = "page";
    wrap.draggable = true;
    wrap.innerHTML =
      '<div class="sheet" tabindex="0" role="button">' +
        '<canvas></canvas>' +
        '<button class="check">' + ICON_CHECK + '</button>' +
        '<span class="badge" hidden></span>' +
      '</div>' +
      '<div class="meta"><span class="num"></span><span class="src" hidden><i class="dot"></i><span></span></span></div>' +
      '<div class="tools">' +
        '<button data-a="prev" title="Mover a la izquierda">' + ICON_PREV + '</button>' +
        '<button data-a="next" title="Mover a la derecha">' + ICON_NEXT + '</button>' +
        '<i class="sep"></i>' +
        '<button data-a="rl" title="Rotar a la izquierda">' + ICON_L + '</button>' +
        '<button data-a="rr" title="Rotar a la derecha">' + ICON_R + '</button>' +
        '<i class="sep"></i>' +
        '<button data-a="del" class="danger" title="Eliminar página">' + ICON_DEL + '</button>' +
      '</div>';
    const sheet = wrap.querySelector(".sheet");
    sheet.addEventListener("click", (e) => {
      if (e.target.closest(".check")) return;
      if (e.shiftKey || e.metaKey || e.ctrlKey) { toggleSel(p); return; }
      openViewer(pages.indexOf(p));
    });
    sheet.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openViewer(pages.indexOf(p)); } });
    wrap.querySelector(".check").addEventListener("click", () => toggleSel(p));
    wrap.querySelectorAll(".tools button").forEach((b) => b.addEventListener("click", () => {
      const a = b.dataset.a;
      if (a === "rl") rotate([p], -90);
      else if (a === "rr") rotate([p], 90);
      else if (a === "prev") moveBy(p, -1);
      else if (a === "next") moveBy(p, 1);
      else if (a === "del") removePages([p]);
    }));
    wrap.addEventListener("dragstart", (e) => {
      dragged = p; wrap.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
      try { e.dataTransfer.setData("text/plain", "pagina"); } catch (_) {}
    });
    wrap.addEventListener("dragend", () => { dragged = null; wrap.classList.remove("dragging"); clearDropMarks(); });
    wrap.addEventListener("dragover", (e) => {
      if (!dragged || dragged === p) return;
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      const r = wrap.getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      clearDropMarks();
      wrap.classList.add(after ? "drop-after" : "drop-before");
    });
    wrap.addEventListener("drop", (e) => {
      if (!dragged) return;
      e.preventDefault(); e.stopPropagation();
      const after = wrap.classList.contains("drop-after");
      clearDropMarks();
      if (dragged === p) return;
      pushHistory();
      const moving = dragged;
      pages.splice(pages.indexOf(moving), 1);
      pages.splice(pages.indexOf(p) + (after ? 1 : 0), 0, moving);
      syncGrid();
    });
    p.el = wrap;
    elToPage.set(wrap, p);
    return wrap;
  }
  function clearDropMarks() { grid.querySelectorAll(".drop-before,.drop-after").forEach((el) => el.classList.remove("drop-before", "drop-after")); }

  function syncGrid() {
    const keep = new Set(pages.map((p) => p.el).filter(Boolean));
    [...grid.children].forEach((el) => { if (!keep.has(el)) el.remove(); });
    const multi = new Set(pages.map((p) => p.src)).size > 1;
    pages.forEach((p, i) => {
      if (!p.el) { makeEl(p); observer.observe(p.el); }
      grid.appendChild(p.el);
      p.el.querySelector(".num").textContent = "Pág. " + (i + 1);
      p.el.querySelector(".sheet").setAttribute("aria-label", "Ver página " + (i + 1));
      p.el.querySelector(".check").setAttribute("aria-label", "Seleccionar página " + (i + 1));
      p.el.querySelector('[data-a="prev"]').disabled = i === 0;
      p.el.querySelector('[data-a="next"]').disabled = i === pages.length - 1;
      const src = p.el.querySelector(".src");
      src.hidden = !multi;
      if (multi) {
        src.querySelector(".dot").style.background = "var(" + p.src.color + ")";
        const label = p.src.kind === "blank" ? "En blanco" : p.src.name.replace(/\.pdf$/i, "") + " · p." + (p.idx + 1);
        src.querySelector("span").textContent = label;
        src.title = p.src.kind === "blank" ? "Página en blanco" : p.src.name + ", página " + (p.idx + 1);
      }
      updateBadge(p);
    });
    if (settings.num.on) invalidateAll();
    if (viewIndex >= pages.length) viewIndex = pages.length - 1;
    if (!pages.length) closeViewer();
    else if (viewIndex >= 0) renderViewer();
    updateUI();
  }

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      const p = elToPage.get(en.target);
      if (p && !p.rendered) renderThumb(p);
    });
  }, { rootMargin: "400px" });

  function invalidateAll() {
    pages.forEach((p) => { p.rendered = false; if (p.el) { observer.unobserve(p.el); observer.observe(p.el); } });
  }
  async function renderThumb(p) {
    if (!p.el) return;
    p.rendered = true;
    const size = Math.max(parseInt(getComputedStyle(document.documentElement).getPropertyValue("--thumb")) || 180, p.el.clientWidth || 0);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    updateBadge(p);
    const res = await drawPage(p, pages.indexOf(p), pages.length, (b) => Math.min(size / b.width, size / b.height) * dpr, p);
    if (res && p.el) blit(res, p.el.querySelector("canvas"));
  }
  function updateBadge(p) {
    const badge = p.el.querySelector(".badge");
    badge.hidden = p.extra === 0;
    badge.textContent = (p.extra > 0 ? "+" : "") + p.extra + "°";
  }

  // ---------- Historial ----------
  function pushHistory() {
    history.push(pages.map((p) => ({ p, extra: p.extra, stamps: p.stamps })));
    if (history.length > 80) history.shift();
  }
  function undo() {
    const snap = history.pop();
    if (!snap) return;
    const changed = [];
    pages = snap.map((s) => {
      if (s.p.extra !== s.extra || s.p.stamps !== s.stamps) { s.p.extra = s.extra; s.p.stamps = s.stamps; changed.push(s.p); }
      return s.p;
    });
    changed.forEach((p) => { if (p.el) renderThumb(p); });
    syncGrid();
    say("Cambio deshecho.");
  }

  // ---------- Acciones ----------
  function rotate(list, d) {
    if (!list.length) return;
    pushHistory();
    list.forEach((p) => {
      let x = p.extra + d;
      if (x > 180) x -= 360;
      if (x <= -180) x += 360;
      p.extra = x;
      renderThumb(p);
    });
    if (viewIndex >= 0 && list.includes(pages[viewIndex])) renderViewer();
    updateUI();
  }
  function moveBy(p, d) {
    const i = pages.indexOf(p), j = i + d;
    if (j < 0 || j >= pages.length) return;
    pushHistory();
    pages.splice(i, 1); pages.splice(j, 0, p);
    syncGrid();
    p.el.querySelector('[data-a="' + (d < 0 ? "prev" : "next") + '"]').focus();
  }
  function moveSelected(toStart) {
    const sel = selected();
    if (!sel.length) return;
    pushHistory();
    const rest = pages.filter((p) => !p.sel);
    pages = toStart ? sel.concat(rest) : rest.concat(sel);
    syncGrid();
    sel[0].el.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function removePages(list) {
    if (!list.length) return;
    pushHistory();
    const set = new Set(list);
    pages = pages.filter((p) => !set.has(p));
    list.forEach((p) => (p.sel = false));
    syncGrid();
    say(list.length === 1 ? "Página eliminada. Puedes deshacerlo." : list.length + " páginas eliminadas. Puedes deshacerlo.");
  }
  function duplicate(list) {
    if (!list.length) return;
    pushHistory();
    const fresh = [];
    [...list].sort((a, b) => pages.indexOf(b) - pages.indexOf(a)).forEach((p) => {
      const c = clonePage(p);
      pages.splice(pages.indexOf(p) + 1, 0, c);
      fresh.push(c);
    });
    syncGrid();
    flash(fresh.reverse());
    say(fresh.length === 1 ? "Página duplicada." : fresh.length + " páginas duplicadas.");
  }
  async function insertBlank() {
    const s = selectedPositions();
    const ref = s.length ? pages[Math.max(...s)] : pages[pages.length - 1];
    let W = PAGE_SIZES.letter[0], H = PAGE_SIZES.letter[1];
    if (ref) {
      const vp = (await ref.src.pdf.getPage(ref.idx + 1)).getViewport({ scale: 1, rotation: eff(ref) });
      W = vp.width; H = vp.height;
    }
    const doc = await PDFDocument.create();
    doc.addPage([W, H]);
    const src = await readSource(await doc.save(), "Página en blanco", "blank");
    const p = newPage(src, 0);
    sources.push(src);
    pushHistory();
    pages.splice(s.length ? Math.max(...s) + 1 : pages.length, 0, p);
    syncGrid();
    flash([p]);
    say("Página en blanco agregada.");
  }
  function toggleSel(p) { p.sel = !p.sel; updateUI(); }

  // "1-3, 5, 8-" -> posiciones (0-based)
  function parseRanges(str, max) {
    const out = [];
    const parts = str.split(/[,;\s]+/).filter(Boolean);
    if (!parts.length) return null;
    for (const part of parts) {
      const m = part.match(/^(\d+)?(?:\s*[-–]\s*(\d+)?)?$/);
      if (!m || (!m[1] && !m[2])) return null;
      const isRange = part.includes("-") || part.includes("–");
      const a = m[1] ? +m[1] : 1;
      const b = isRange ? (m[2] ? +m[2] : max) : a;
      if (a < 1 || b < a || a > max) return null;
      const group = [];
      for (let i = a; i <= Math.min(b, max); i++) group.push(i - 1);
      out.push(group);
    }
    return out;
  }
  function rangeLabel(positions) {
    const r = [];
    let start = null, prev = null;
    positions.concat([Infinity]).forEach((n) => {
      if (start === null) { start = prev = n; return; }
      if (n === prev + 1) { prev = n; return; }
      r.push(start === prev ? String(start + 1) : start + 1 + "-" + (prev + 1));
      start = prev = n;
    });
    return r.join(", ");
  }

  function updateUI() {
    const n = pages.length;
    const rotated = pages.filter((p) => p.extra !== 0).length;
    const sel = selected();
    pages.forEach((p) => p.el && p.el.classList.toggle("sel", p.sel));
    $("selCount").textContent = sel.length;
    $("pageCount").textContent = n;
    document.querySelectorAll("[data-sel]").forEach((b) => (b.disabled = sel.length === 0));
    document.querySelectorAll("[data-doc]").forEach((b) => (b.disabled = n === 0));
    $("saveBtn").disabled = n === 0;
    $("undoBtn").disabled = history.length === 0;
    $("numPill").hidden = !settings.num.on;
    $("wmPill").hidden = !settings.wm.on;
    $("empty").hidden = n > 0;
    const used = new Set(pages.filter((p) => p.src.kind !== "blank").map((p) => p.src)).size;
    let info = n + (n === 1 ? " página" : " páginas");
    if (used > 1) info += " de " + used + " archivos";
    if (rotated) info += " · " + rotated + (rotated === 1 ? " rotada" : " rotadas");
    const signed = pages.filter((p) => p.stamps.length).length;
    if (signed) info += " · " + signed + (signed === 1 ? " firmada" : " firmadas");
    $("docInfo").textContent = info;
    $("docName").textContent = docName || "Ningún documento";
    document.title = docName ? docName + " · EditorPDF" : "EditorPDF";
    if (isSample) {
      const t = document.createElement("span"); t.className = "tag"; t.textContent = "Ejemplo";
      $("docName").appendChild(t);
    }
  }

  $("selAll").onclick = () => { pages.forEach((p) => (p.sel = true)); updateUI(); };
  $("selNone").onclick = () => { pages.forEach((p) => (p.sel = false)); updateUI(); };
  $("rangeForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const groups = parseRanges($("rangeInput").value, pages.length);
    if (!groups) { say("Escribe las páginas así: 1-3, 6, 9-12 (hay " + pages.length + ")."); return; }
    const set = new Set(groups.flat());
    pages.forEach((p, i) => (p.sel = set.has(i)));
    say("");
    updateUI();
  });
  $("rotSelL").onclick = () => rotate(selected(), -90);
  $("rotSelR").onclick = () => rotate(selected(), 90);
  $("dupSel").onclick = () => duplicate(selected());
  $("moveFirst").onclick = () => moveSelected(true);
  $("moveLast").onclick = () => moveSelected(false);
  $("delSel").onclick = () => removePages(selected());
  $("blankBtn").onclick = () => insertBlank();
  $("undoBtn").onclick = undo;
  document.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]")) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) {
      e.preventDefault(); if (!placing) undo();
    }
  });

  let zoomTimer;
  $("zoom").addEventListener("input", (e) => {
    document.documentElement.style.setProperty("--thumb", e.target.value + "px");
    clearTimeout(zoomTimer);
    zoomTimer = setTimeout(invalidateAll, 200);
  });

  // ---------- Archivos ----------
  $("openInput").addEventListener("change", (e) => { const f = [...e.target.files]; e.target.value = ""; importFiles(f, "open"); });
  $("addInput").addEventListener("change", (e) => { const f = [...e.target.files]; e.target.value = ""; importFiles(f, "add"); });
  let dragDepth = 0;
  const isFileDrag = (e) => !dragged && [...((e.dataTransfer && e.dataTransfer.types) || [])].includes("Files");
  window.addEventListener("dragenter", (e) => {
    if (!isFileDrag(e)) return;
    dragDepth++;
    $("drop").textContent = pages.length && !isSample ? "Suelta los archivos para agregarlos" : "Suelta los archivos para abrirlos";
    $("drop").hidden = false;
  });
  window.addEventListener("dragleave", (e) => { if (!isFileDrag(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $("drop").hidden = true; });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault(); clearDropMarks();
    if (dragged) return;
    dragDepth = 0; $("drop").hidden = true;
    const files = [...e.dataTransfer.files];
    if (files.length) importFiles(files, pages.length && !isSample ? "add" : "open");
  });

  // ---------- Generar PDF ----------
  async function buildPdf(list) {
    const out = await PDFDocument.create();
    const loaded = new Map();
    const getDoc = async (src) => {
      if (!loaded.has(src.id)) loaded.set(src.id, await PDFDocument.load(src.bytes, { ignoreEncryption: true }));
      return loaded.get(src.id);
    };
    // Copia por archivo de origen; una página repetida se copia en otra ronda
    const copies = new Array(list.length);
    let pending = list.map((_, i) => i);
    while (pending.length) {
      const round = new Map(), rest = [];
      for (const i of pending) {
        const p = list[i];
        if (!round.has(p.src.id)) round.set(p.src.id, { src: p.src, idxs: [], slots: [], seen: new Set() });
        const g = round.get(p.src.id);
        if (g.seen.has(p.idx)) { rest.push(i); continue; }
        g.seen.add(p.idx); g.idxs.push(p.idx); g.slots.push(i);
      }
      for (const g of round.values()) {
        const cps = await out.copyPages(await getDoc(g.src), g.idxs);
        g.slots.forEach((slot, k) => (copies[slot] = cps[k]));
      }
      pending = rest;
    }
    let fr = null, fb = null;
    const embedded = new Map();
    for (let i = 0; i < list.length; i++) {
      const p = list[i], pg = copies[i], rot = eff(p);
      pg.setRotation(degrees(rot));
      out.addPage(pg);
      if (!settings.num.on && !settings.wm.on && !p.stamps.length) continue;
      const vp1 = (await p.src.pdf.getPage(p.idx + 1)).getViewport({ scale: 1, rotation: rot });
      const texts = stampTexts(i, list.length, vp1.width, vp1.height);
      const putText = async (t) => {
        const font = t.bold ? (fb = fb || (await out.embedFont(StandardFonts.HelveticaBold))) : (fr = fr || (await out.embedFont(StandardFonts.Helvetica)));
        const [x, y] = vp1.convertToPdfPoint(t.x, t.y);
        pg.drawText(t.text, { x, y, size: t.size, font, color: rgb(...t.color), opacity: t.opacity, rotate: degrees(rot + t.angle) });
      };
      for (const t of texts.filter((t) => t.bold)) await putText(t);
      for (const st of p.stamps) {
        let img = embedded.get(st.sig);
        if (!img) { img = await out.embedPng(sigs.get(st.sig).bytes); embedded.set(st.sig, img); }
        pg.drawImage(img, { x: st.x, y: st.y, width: st.w, height: st.h, rotate: degrees(st.theta) });
      }
      for (const t of texts.filter((t) => !t.bold)) await putText(t);
    }
    return out.save();
  }

  function saveFile(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function busy(btn, msg, fn) {
    if (btn) btn.disabled = true;
    say(msg);
    try { await fn(); }
    catch (e) { console.error(e); say("Algo salió mal: " + (e && e.message ? e.message : "error desconocido")); }
    finally { updateUI(); }
  }
  const pdfBlob = (bytes) => new Blob([bytes], { type: "application/pdf" });

  $("saveBtn").onclick = () => busy($("saveBtn"), "Generando PDF…", async () => {
    saveFile(pdfBlob(await buildPdf(pages)), baseName() + " editado.pdf");
    say("PDF descargado.");
  });
  $("extractSel").onclick = () => busy($("extractSel"), "Generando PDF…", async () => {
    const pos = selectedPositions();
    saveFile(pdfBlob(await buildPdf(pos.map((i) => pages[i]))), baseName() + " paginas " + rangeLabel(pos).replace(/, /g, "_") + ".pdf");
    say(pos.length === 1 ? "Se extrajo 1 página." : "Se extrajeron " + pos.length + " páginas.");
  });

  // Dividir
  $("splitBtn").onclick = async () => {
    $("splitNote").textContent = "El documento tiene " + pages.length + (pages.length === 1 ? " página." : " páginas.");
    const r = await openDialog($("splitDlg"));
    if (r !== "ok") return;
    let groups;
    if (document.querySelector('input[name="splitMode"]:checked').value === "every") {
      const n = Math.max(1, parseInt($("splitN").value) || 1);
      groups = [];
      for (let i = 0; i < pages.length; i += n) groups.push([...Array(Math.min(n, pages.length - i)).keys()].map((k) => i + k));
    } else {
      groups = parseRanges($("splitRanges").value, pages.length);
      if (!groups) { say("Escribe los rangos así: 1-3, 4-8, 9 (hay " + pages.length + " páginas)."); return; }
    }
    busy($("splitBtn"), "Dividiendo en " + groups.length + " partes…", async () => {
      if (groups.length === 1) {
        saveFile(pdfBlob(await buildPdf(groups[0].map((i) => pages[i]))), baseName() + " paginas " + rangeLabel(groups[0]).replace(/, /g, "_") + ".pdf");
      } else {
        const zip = new JSZip();
        const pad = String(groups.length).length;
        for (let g = 0; g < groups.length; g++) {
          say("Dividiendo… parte " + (g + 1) + " de " + groups.length);
          const bytes = await buildPdf(groups[g].map((i) => pages[i]));
          zip.file(String(g + 1).padStart(pad, "0") + " - " + baseName() + " paginas " + rangeLabel(groups[g]).replace(/, /g, "_") + ".pdf", bytes);
        }
        saveFile(await zip.generateAsync({ type: "blob" }), baseName() + " dividido.zip");
      }
      say("Listo: " + groups.length + (groups.length === 1 ? " archivo." : " archivos en un .zip."));
    });
  };

  // Exportar imágenes
  $("imgBtn").onclick = async () => {
    const hasSel = selected().length > 0;
    $("expScope").querySelector('[value="sel"]').disabled = !hasSel;
    $("expScope").value = hasSel ? "sel" : "all";
    const r = await openDialog($("expDlg"));
    if (r !== "ok") return;
    const pos = $("expScope").value === "sel" ? selectedPositions() : pages.map((_, i) => i);
    const fmt = $("expFormat").value, scale = parseInt($("expDpi").value) / 72;
    const type = fmt === "png" ? "image/png" : "image/jpeg";
    busy($("imgBtn"), "Creando imágenes…", async () => {
      const files = [];
      for (let k = 0; k < pos.length; k++) {
        say("Creando imagen " + (k + 1) + " de " + pos.length + "…");
        const p = pages[pos[k]];
        const res = await drawPage(p, pos[k], pages.length, () => scale, {});
        const blob = await new Promise((r2) => res.canvas.toBlob(r2, type, 0.9));
        files.push({ name: baseName() + " p" + String(pos[k] + 1).padStart(String(pages.length).length, "0") + "." + fmt, blob });
      }
      if (files.length === 1) saveFile(files[0].blob, files[0].name);
      else {
        const zip = new JSZip();
        files.forEach((f) => zip.file(f.name, f.blob));
        saveFile(await zip.generateAsync({ type: "blob" }), baseName() + " imagenes.zip");
      }
      say(files.length === 1 ? "Imagen descargada." : files.length + " imágenes descargadas en un .zip.");
    });
  };

  // Numerar
  $("numBtn").onclick = async () => {
    const n = settings.num;
    $("numFormat").value = n.format; $("numPos").value = n.pos; $("numStart").value = n.start; $("numSize").value = n.size; $("numSkip").checked = n.skipFirst;
    $("numOff").hidden = !n.on;
    const r = await openDialog($("numDlg"));
    if (r === "ok") {
      Object.assign(n, { on: true, format: $("numFormat").value, pos: $("numPos").value,
        start: Math.max(0, parseInt($("numStart").value) || 0), size: Math.min(28, Math.max(6, parseInt($("numSize").value) || 10)), skipFirst: $("numSkip").checked });
      say("Numeración aplicada.");
    } else if (r === "off") { n.on = false; say("Numeración quitada."); }
    else return;
    invalidateAll(); renderViewer(); updateUI();
  };
  // Marca de agua
  $("wmBtn").onclick = async () => {
    const w = settings.wm;
    $("wmText").value = w.text; $("wmColor").value = w.color; $("wmOpacity").value = String(w.opacity);
    $("wmOff").hidden = !w.on;
    const r = await openDialog($("wmDlg"));
    if (r === "ok") {
      const text = cleanText($("wmText").value);
      if (!text) { say("Escribe un texto para la marca de agua."); return; }
      Object.assign(w, { on: true, text, color: $("wmColor").value, opacity: parseFloat($("wmOpacity").value) });
      say("Marca de agua aplicada.");
    } else if (r === "off") { w.on = false; say("Marca de agua quitada."); }
    else return;
    invalidateAll(); renderViewer(); updateUI();
  };

  // ---------- Visor grande ----------
  const vHolder = { task: null };
  let vState = { vp: null };
  function openViewer(i) {
    if (i < 0 || !pages[i]) return;
    viewIndex = i; $("viewer").hidden = false; document.body.style.overflow = "hidden";
    renderViewer(); $("vClose").focus();
  }
  function closeViewer() {
    if (viewIndex < 0) return;
    endPlacing();
    const p = pages[viewIndex];
    viewIndex = -1; $("viewer").hidden = true; document.body.style.overflow = "";
    const s = p && p.el && p.el.querySelector(".sheet"); if (s) s.focus();
  }
  async function renderViewer() {
    if (viewIndex < 0 || !pages[viewIndex]) return;
    const p = pages[viewIndex], i = viewIndex;
    $("vNum").textContent = (i + 1) + " / " + pages.length;
    $("vPrev").disabled = i === 0;
    $("vNext").disabled = i === pages.length - 1;
    $("vUnsign").hidden = !p.stamps.length;
    const st = $("vstage");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = st.clientWidth - 32, H = st.clientHeight - 28;
    const res = await drawPage(p, i, pages.length, (b) => Math.min(W / b.width, H / b.height) * dpr, vHolder);
    if (res && pages[viewIndex] === p) { blit(res, $("vcanvas")); vState.vp = res.vp; }
  }
  const step = (d) => { if (placing) return; const n = viewIndex + d; if (n >= 0 && n < pages.length) { viewIndex = n; renderViewer(); } };
  $("vPrev").onclick = () => step(-1);
  $("vNext").onclick = () => step(1);
  $("vRotL").onclick = () => rotate([pages[viewIndex]], -90);
  $("vRotR").onclick = () => rotate([pages[viewIndex]], 90);
  $("vDup").onclick = () => { const p = pages[viewIndex]; duplicate([p]); };
  $("vClose").onclick = closeViewer;
  $("vSign").onclick = () => startSignature();
  $("vUnsign").onclick = () => {
    const p = pages[viewIndex];
    pushHistory(); p.stamps = [];
    renderViewer(); renderThumb(p); updateUI();
    say("Firmas quitadas de la página " + (viewIndex + 1) + ".");
  };
  $("vstage").addEventListener("click", (e) => { if (e.target === e.currentTarget && !placing) closeViewer(); });
  document.addEventListener("keydown", (e) => {
    if (viewIndex < 0 || document.querySelector("dialog[open]")) return;
    if (placing) { if (e.key === "Escape") endPlacing(); return; }
    if (e.key === "Escape") closeViewer();
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
    else if ((e.key === "r" || e.key === "R") && !e.ctrlKey && !e.metaKey) rotate([pages[viewIndex]], e.shiftKey ? -90 : 90);
  });
  let resizeTimer;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderViewer, 150); });

  // ---------- Firma ----------
  const pad = $("sigPad");
  let padCtx = null, inkColor = "#1b2330", drawing = false, last = null, hasInk = false;
  function padReset() {
    const r = pad.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    pad.width = Math.max(1, Math.round(r.width * dpr)); pad.height = Math.max(1, Math.round(r.height * dpr));
    padCtx = pad.getContext("2d");
    padCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    padCtx.lineCap = "round"; padCtx.lineJoin = "round"; padCtx.lineWidth = 2.6;
    hasInk = false; $("sigOk").disabled = true;
  }
  const padPoint = (e) => { const r = pad.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  pad.addEventListener("pointerdown", (e) => {
    e.preventDefault(); pad.setPointerCapture(e.pointerId);
    drawing = true; last = padPoint(e);
    padCtx.fillStyle = inkColor; padCtx.beginPath(); padCtx.arc(last.x, last.y, 1.3, 0, Math.PI * 2); padCtx.fill();
    hasInk = true; $("sigOk").disabled = false;
  });
  pad.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const pt = padPoint(e);
    padCtx.strokeStyle = inkColor; padCtx.beginPath(); padCtx.moveTo(last.x, last.y); padCtx.lineTo(pt.x, pt.y); padCtx.stroke();
    last = pt;
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach((t) => pad.addEventListener(t, () => (drawing = false)));
  document.querySelectorAll(".ink").forEach((b) => (b.onclick = () => {
    inkColor = b.dataset.ink;
    document.querySelectorAll(".ink").forEach((x) => x.classList.toggle("on", x === b));
  }));
  $("sigClear").onclick = () => { padCtx.clearRect(0, 0, pad.width, pad.height); hasInk = false; $("sigOk").disabled = true; };
  const savedSig = () => { try { return localStorage.getItem(SIG_KEY); } catch (e) { return null; } };
  $("sigUseSaved").onclick = async () => {
    const url = savedSig(); if (!url) return;
    const img = new Image(); img.src = url; await img.decode();
    const r = pad.getBoundingClientRect();
    const s = Math.min((r.width - 20) / img.width, (r.height - 20) / img.height, 1);
    padCtx.clearRect(0, 0, pad.width, pad.height);
    padCtx.drawImage(img, (r.width - img.width * s) / 2, (r.height - img.height * s) / 2, img.width * s, img.height * s);
    hasInk = true; $("sigOk").disabled = false;
  };
  $("sigForget").onclick = () => { try { localStorage.removeItem(SIG_KEY); } catch (e) {} $("sigUseSaved").hidden = true; $("sigForget").hidden = true; };

  function trimmedSignature() {
    const ctx = pad.getContext("2d");
    const { width: w, height: h } = pad;
    const data = ctx.getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return null;
    const m = 6;
    x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
    const c = document.createElement("canvas");
    c.width = x1 - x0 + 1; c.height = y1 - y0 + 1;
    c.getContext("2d").drawImage(pad, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
    return c.toDataURL("image/png");
  }

  async function startSignature() {
    if (viewIndex < 0) return;
    const has = !!savedSig();
    $("sigUseSaved").hidden = !has; $("sigForget").hidden = !has;
    $("sigRemember").checked = false;
    const result = openDialog($("sigDlg"));
    requestAnimationFrame(() => { padReset(); if (has) $("sigUseSaved").click(); });
    if ((await result) !== "ok" || !hasInk) return;
    const url = trimmedSignature();
    if (!url) return;
    if ($("sigRemember").checked) { try { localStorage.setItem(SIG_KEY, url); } catch (e) {} }
    const img = new Image(); img.src = url; await img.decode();
    const bytes = Uint8Array.from(atob(url.split(",")[1]), (c) => c.charCodeAt(0));
    const id = ++sigSeq;
    sigs.set(id, { img, bytes, w: img.width, h: img.height });
    startPlacing(id);
  }

  // Colocar la firma sobre el visor
  let placing = null;
  const box = $("sigBox");
  function startPlacing(id) {
    const sig = sigs.get(id);
    placing = { id };
    $("viewer").classList.add("placing");
    $("sigBoxImg").src = sig.img.src;
    const cr = $("vcanvas").getBoundingClientRect(), sr = $("vstage").getBoundingClientRect();
    const w = Math.min(cr.width * 0.35, 260), h = (w * sig.h) / sig.w;
    Object.assign(box.style, { width: w + "px", height: h + "px",
      left: cr.left - sr.left + cr.width - w - cr.width * 0.08 + "px", top: cr.top - sr.top + cr.height - h - cr.height * 0.12 + "px" });
    box.hidden = false;
  }
  function endPlacing() { placing = null; box.hidden = true; $("viewer").classList.remove("placing"); }
  function clampBox() {
    const cr = $("vcanvas").getBoundingClientRect(), sr = $("vstage").getBoundingClientRect();
    const minL = cr.left - sr.left, minT = cr.top - sr.top;
    let w = box.offsetWidth, h = box.offsetHeight;
    if (w > cr.width) { const k = cr.width / w; w *= k; h *= k; box.style.width = w + "px"; box.style.height = h + "px"; }
    const l = Math.min(Math.max(parseFloat(box.style.left), minL), minL + cr.width - w);
    const t = Math.min(Math.max(parseFloat(box.style.top), minT), minT + cr.height - h);
    box.style.left = l + "px"; box.style.top = t + "px";
  }
  let boxDrag = null;
  box.addEventListener("pointerdown", (e) => {
    e.preventDefault(); box.setPointerCapture(e.pointerId);
    boxDrag = { resize: e.target.id === "sigHandle", x: e.clientX, y: e.clientY, l: parseFloat(box.style.left), t: parseFloat(box.style.top), w: box.offsetWidth, h: box.offsetHeight };
  });
  box.addEventListener("pointermove", (e) => {
    if (!boxDrag) return;
    const dx = e.clientX - boxDrag.x, dy = e.clientY - boxDrag.y;
    if (boxDrag.resize) {
      const w = Math.max(30, boxDrag.w + dx), h = (w * boxDrag.h) / boxDrag.w;
      box.style.width = w + "px"; box.style.height = h + "px";
    } else { box.style.left = boxDrag.l + dx + "px"; box.style.top = boxDrag.t + dy + "px"; }
    clampBox();
  });
  ["pointerup", "pointercancel"].forEach((t) => box.addEventListener(t, () => (boxDrag = null)));
  $("vPlaceCancel").onclick = endPlacing;
  $("vPlaceOk").onclick = () => {
    if (!placing || !vState.vp) return;
    const p = pages[viewIndex], vp = vState.vp, canvas = $("vcanvas");
    const cr = canvas.getBoundingClientRect(), br = box.getBoundingClientRect();
    const f = canvas.width / cr.width;
    const [x, y] = vp.convertToPdfPoint((br.left - cr.left) * f, (br.bottom - cr.top) * f);
    const stamp = { sig: placing.id, x, y, w: (br.width * f) / vp.scale, h: (br.height * f) / vp.scale, theta: eff(p) };
    pushHistory();
    p.stamps = p.stamps.concat([stamp]);
    endPlacing();
    renderViewer(); renderThumb(p); updateUI();
    say("Firma colocada en la página " + (viewIndex + 1) + ".");
  };
  $("signBtn").onclick = () => {
    const s = selectedPositions();
    openViewer(s.length ? s[0] : 0);
    startSignature();
  };

  // ---------- Instalar como app y uso sin conexión ----------
  let installEvt = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("installBtn").hidden = false; });
  $("installBtn").onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("installBtn").hidden = true; };
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }

  // ---------- Documento de ejemplo ----------
  async function makeSample() {
    const doc = await PDFDocument.create();
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const reg = await doc.embedFont(StandardFonts.Helvetica);
    const ink = rgb(0.11, 0.14, 0.19), blue = rgb(0.14, 0.27, 0.72), grey = rgb(0.55, 0.58, 0.63);
    const specs = [
      { title: "Informe trimestral", note: "Esta página está bien orientada.", rot: 0 },
      { title: "Notas finales", note: "Debería ir al final: arrástrala o usa las flechas.", rot: 0 },
      { title: "Anexo A · Tabla de gastos", note: "Escaneada de lado: rótala 90° a la izquierda.", rot: 90 },
      { title: "Anexo B · Firmas", note: "Escaneada al revés: rótala 180° y fírmala.", rot: 180 },
    ];
    specs.forEach((s, k) => {
      const page = doc.addPage([612, 792]);
      page.drawRectangle({ x: 0, y: 742, width: 612, height: 50, color: blue });
      page.drawText("DOCUMENTO DE EJEMPLO", { x: 48, y: 761, size: 12, font: bold, color: rgb(1, 1, 1) });
      page.drawText(s.title, { x: 48, y: 680, size: 26, font: bold, color: ink });
      page.drawText(s.note, { x: 48, y: 650, size: 13, font: reg, color: grey });
      for (let r = 0; r < 14; r++) page.drawRectangle({ x: 48, y: 590 - r * 34, width: 516 - (r % 3) * 70, height: 10, color: rgb(0.86, 0.88, 0.92) });
      page.drawText("Hoja " + (k + 1) + " de " + specs.length, { x: 48, y: 60, size: 10, font: reg, color: grey });
      page.drawText("ARRIBA", { x: 500, y: 710, size: 12, font: bold, color: blue });
      if (s.rot) page.setRotation(degrees(s.rot));
    });
    return new Uint8Array(await doc.save());
  }

  (async () => {
    try {
      const md = await PDFDocument.create();
      fontReg = await md.embedFont(StandardFonts.Helvetica);
      fontBold = await md.embedFont(StandardFonts.HelveticaBold);
    } catch (e) {}
    try {
      const b = await makeSample();
      if (!sources.length) {
        const src = await readSource(b, "ejemplo-informe.pdf");
        if (!sources.length) resetDoc([src], src.rots.map((_, i) => newPage(src, i)), "ejemplo-informe.pdf", true);
      }
    } catch (e) { docName = ""; updateUI(); $("docInfo").textContent = "Abre un PDF para empezar."; }
  })();
})();
