// ==UserScript==
// @name         B站视频一键采集到 Eagle（纯净零冲突版）
// @namespace    https://local.eagle.bili.collector
// @version      2.2.0
// @description  配合 Eagle「B站视频采集器 v2.1」：彻底移除所有右键与拖拽监听，默认快捷键改为 Alt+Q（可自定义或禁用），支持分P智能选择与本页批量采集，与 Eagle 官方扩展零冲突。
// @author       Local Workflow
// @match        https://www.bilibili.com/*
// @match        https://search.bilibili.com/*
// @match        https://space.bilibili.com/*
// @match        https://t.bilibili.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      127.0.0.1
// @connect      localhost
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  const DEFAULT_SETTINGS = {
    bridgePort: 41599,
    captureShortcut: { ctrl: false, alt: true, shift: false, meta: false, code: "KeyQ", label: "Alt + Q" },
    batchShortcut: { ctrl: false, alt: true, shift: true, meta: false, code: "KeyQ", label: "Alt + Shift + Q" },
    multiPMode: "ask", // "ask" | "current" | "all"
    enableHoverShortcut: true,
    enableHoverButton: true,
    showCornerEntry: true
  };

  function loadSettings() {
    try {
      const saved = GM_getValue("bili_eagle_settings_v22", null);
      if (saved && typeof saved === "object") {
        return Object.assign({}, DEFAULT_SETTINGS, saved);
      }
    } catch (_) {}
    return Object.assign({}, DEFAULT_SETTINGS);
  }

  let settings = loadSettings();

  function saveSettings(next) {
    settings = Object.assign({}, settings, next);
    GM_setValue("bili_eagle_settings_v22", settings);
    applyUiVisibility();
  }

  function getBridgeBase() {
    const port = Number(settings.bridgePort) || 41599;
    return `http://127.0.0.1:${port}`;
  }

  // --- Key Formatting & Matching ---
  const CODE_FRIENDLY = {
    Space: "Space",
    Enter: "Enter",
    Backquote: "`",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    Semicolon: ";",
    Quote: "'",
    Comma: ",",
    Period: ".",
    Slash: "/"
  };

  const MODIFIER_CODES = new Set([
    "ControlLeft", "ControlRight",
    "AltLeft", "AltRight",
    "ShiftLeft", "ShiftRight",
    "MetaLeft", "MetaRight"
  ]);

  const RISKY_COMBOS = new Set([
    "Ctrl + C", "Ctrl + V", "Ctrl + X", "Ctrl + W", "Ctrl + T", "Ctrl + R", "Ctrl + A", "Ctrl + F",
    "Alt + E", "Alt + F", "Alt + D", "Ctrl + Alt + E",
    "Alt + 0", "Alt + 1", "Alt + 2", "Alt + 3", "Alt + 4"
  ]);

  function codeToDisplayKey(code) {
    if (!code) return "";
    if (code.startsWith("Key")) return code.slice(3);
    if (code.startsWith("Digit")) return code.slice(5);
    if (/^F\d{1,2}$/.test(code)) return code;
    if (CODE_FRIENDLY[code]) return CODE_FRIENDLY[code];
    return code;
  }

  function buildShortcutObj(e) {
    if (MODIFIER_CODES.has(e.code)) return null;
    const isFunctionKey = /^F\d{1,2}$/.test(e.code);
    const hasMod = e.ctrlKey || e.altKey || e.shiftKey || e.metaKey;
    if (!hasMod && !isFunctionKey) {
      return { invalidReason: "为防止打字或看视频误触，请使用组合键（如 Alt+Q、Ctrl+Shift+S）或功能键（F1-F12）" };
    }
    const parts = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (e.metaKey) parts.push("Meta");
    parts.push(codeToDisplayKey(e.code));
    return {
      ctrl: Boolean(e.ctrlKey),
      alt: Boolean(e.altKey),
      shift: Boolean(e.shiftKey),
      meta: Boolean(e.metaKey),
      code: e.code,
      label: parts.join(" + ")
    };
  }

  function matchShortcut(e, sc) {
    if (!sc || !sc.code) return false;
    return (
      e.code === sc.code &&
      Boolean(e.ctrlKey) === Boolean(sc.ctrl) &&
      Boolean(e.altKey) === Boolean(sc.alt) &&
      Boolean(e.shiftKey) === Boolean(sc.shift) &&
      Boolean(e.metaKey) === Boolean(sc.meta)
    );
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }

  // --- Minimalist Styles (clean dark theme, no blur) ---
  const style = document.createElement("style");
  style.textContent = `
    #be-toast-wrap {
      position: fixed;
      top: 18px;
      right: 18px;
      z-index: 2147483647;
      display: flex;
      flex-direction: column;
      gap: 8px;
      pointer-events: none;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
    }
    .be-toast {
      min-width: 240px;
      max-width: 380px;
      padding: 10px 14px;
      border-radius: 8px;
      background: #1c1f26;
      color: #eef0f4;
      border: 1px solid #343a46;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.48);
      font-size: 13px;
      line-height: 1.45;
      opacity: 0;
      transform: translateY(-6px);
      transition: opacity 0.16s ease, transform 0.16s ease;
    }
    .be-toast.show { opacity: 1; transform: translateY(0); }
    .be-toast.ok { border-left: 3px solid #34c759; }
    .be-toast.warn { border-left: 3px solid #f5a623; }
    .be-toast.err { border-left: 3px solid #ff5c5c; }
    .be-toast.info { border-left: 3px solid #00aeec; }

    /* Subtle corner entry capsule */
    #be-corner-entry {
      position: fixed;
      right: 18px;
      bottom: 24px;
      z-index: 2147483644;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 11px;
      border-radius: 999px;
      background: #1a1d24;
      border: 1px solid #353c4a;
      color: #d7dce6;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.42);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
      transition: border-color 0.15s ease, color 0.15s ease;
    }
    #be-corner-entry:hover {
      border-color: #00aeec;
      color: #ffffff;
    }
    #be-corner-entry .be-ce-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #00aeec;
    }
    #be-corner-entry.hidden { display: none !important; }

    /* Cover / Player hover button */
    #be-hover-btn {
      position: fixed;
      z-index: 2147483645;
      display: none;
      align-items: center;
      gap: 5px;
      padding: 4px 10px;
      border-radius: 6px;
      border: 1px solid rgba(0, 174, 236, 0.72);
      background: rgba(20, 23, 29, 0.94);
      color: #eef0f4;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
    }
    #be-hover-btn:hover {
      background: #00aeec;
      color: #08131a;
      border-color: #00aeec;
    }

    /* Shared Modal Styles */
    .be-backdrop {
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      background: rgba(0, 0, 0, 0.68);
      display: none;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
    }
    .be-backdrop.open { display: flex; }

    .be-modal {
      width: 540px;
      max-width: 92vw;
      max-height: 84vh;
      background: #1b1e24;
      border: 1px solid #343a46;
      border-radius: 10px;
      color: #eef0f4;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      box-shadow: 0 18px 46px rgba(0, 0, 0, 0.62);
    }
    .be-modal-wide { width: 640px; }

    .be-m-head {
      padding: 13px 16px;
      border-bottom: 1px solid #2e3440;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .be-m-title { font-size: 14.5px; font-weight: 600; color: #ffffff; }
    .be-m-sub { font-size: 12px; color: #959fb1; margin-top: 2px; }

    .be-m-body {
      flex: 1;
      overflow-y: auto;
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .be-section {
      background: #14171c;
      border: 1px solid #2b303b;
      border-radius: 8px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .be-sec-title {
      font-size: 12.5px;
      font-weight: 600;
      color: #00aeec;
      letter-spacing: 0.2px;
    }

    .be-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .be-row-label {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .be-row-label span { font-size: 13px; color: #eef0f4; }
    .be-row-label small { font-size: 11.5px; color: #8c96a8; }

    /* Interactive Key Recorder Box */
    .be-recorder {
      min-width: 170px;
      padding: 6px 12px;
      border-radius: 6px;
      border: 1px solid #3c4352;
      background: #1e222a;
      color: #ffffff;
      font-family: Consolas, "Cascadia Code", monospace;
      font-size: 12.5px;
      font-weight: 600;
      text-align: center;
      cursor: pointer;
      outline: none;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .be-recorder:hover { border-color: #00aeec; }
    .be-recorder.recording {
      border-color: #00aeec;
      background: #112a36;
      color: #5cd4ff;
    }

    .be-warn-line {
      font-size: 11.5px;
      color: #ffd06b;
      background: rgba(245, 166, 35, 0.12);
      border: 1px solid rgba(245, 166, 35, 0.35);
      border-radius: 6px;
      padding: 6px 9px;
      display: none;
    }
    .be-warn-line.show { display: block; }

    .be-radio-group {
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .be-radio-item {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 7px 9px;
      border-radius: 6px;
      background: #1b1f26;
      border: 1px solid #2d323e;
      cursor: pointer;
      font-size: 12.5px;
    }
    .be-radio-item:hover { border-color: #00aeec; }
    .be-radio-item input { margin-top: 3px; accent-color: #00aeec; cursor: pointer; }
    .be-radio-item small { display: block; color: #8c96a8; font-size: 11.5px; margin-top: 2px; }

    .be-toggle {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 12.5px;
      cursor: pointer;
    }
    .be-toggle small { display: block; color: #8c96a8; font-size: 11.5px; }
    .be-toggle input[type="checkbox"] {
      width: 16px;
      height: 16px;
      accent-color: #00aeec;
      cursor: pointer;
      flex-shrink: 0;
    }

    .be-status-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 11px;
      border-radius: 6px;
      background: #14171c;
      border: 1px solid #2b303b;
      font-size: 12px;
    }
    .be-status-left { display: flex; align-items: center; gap: 7px; }
    .be-dot { width: 8px; height: 8px; border-radius: 50%; background: #8c96a8; }
    .be-dot.ok { background: #34c759; }
    .be-dot.err { background: #ff5c5c; }

    .be-tools {
      padding: 10px 16px;
      border-bottom: 1px solid #2e3440;
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .be-tools input[type="text"] {
      flex: 1;
      min-width: 140px;
      background: #13161b;
      color: #eef0f4;
      border: 1px solid #343a46;
      border-radius: 6px;
      padding: 6px 10px;
      font-size: 12.5px;
      outline: none;
    }
    .be-tools input[type="text"]:focus { border-color: #00aeec; }

    .be-list {
      flex: 1;
      overflow-y: auto;
      padding: 10px 16px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-height: 46vh;
    }
    .be-list-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 7px 10px;
      border-radius: 6px;
      background: #14171c;
      border: 1px solid #2b303b;
      cursor: pointer;
    }
    .be-list-item:hover { border-color: #00aeec; }
    .be-list-item.is-current {
      border-color: rgba(0, 174, 236, 0.55);
      background: #14222b;
    }
    .be-list-item input { accent-color: #00aeec; width: 15px; height: 15px; cursor: pointer; flex-shrink: 0; }
    .be-list-item img {
      width: 68px;
      height: 42px;
      object-fit: cover;
      border-radius: 4px;
      background: #111;
      flex-shrink: 0;
    }
    .be-item-main { flex: 1; min-width: 0; }
    .be-item-name {
      font-size: 12.5px;
      color: #eef0f4;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .be-item-meta { font-size: 11px; color: #8c96a8; margin-top: 2px; }
    .be-badge-cur {
      font-size: 10.5px;
      padding: 1px 6px;
      border-radius: 4px;
      background: rgba(0, 174, 236, 0.2);
      color: #5cd4ff;
      flex-shrink: 0;
    }

    .be-m-foot {
      padding: 12px 16px;
      border-top: 1px solid #2e3440;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .be-foot-actions { display: flex; align-items: center; gap: 8px; }

    .be-btn {
      padding: 6px 12px;
      border-radius: 6px;
      border: 1px solid #3b4252;
      background: #262b34;
      color: #eef0f4;
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
    }
    .be-btn:hover { background: #323845; }
    .be-btn-primary {
      background: #00aeec;
      border-color: #00aeec;
      color: #07131a;
      font-weight: 600;
    }
    .be-btn-primary:hover { background: #29c1f7; }
    .be-btn-sm { padding: 4px 9px; font-size: 12px; }
  `;
  document.head.appendChild(style);

  // --- Toast UI ---
  const toastWrap = document.createElement("div");
  toastWrap.id = "be-toast-wrap";
  document.body.appendChild(toastWrap);

  function showToast(msg, type = "info", duration = 3200) {
    const el = document.createElement("div");
    el.className = `be-toast ${type}`;
    el.textContent = msg;
    toastWrap.appendChild(el);
    requestAnimationFrame(() => el.classList.add("show"));
    setTimeout(() => {
      el.classList.remove("show");
      setTimeout(() => el.remove(), 200);
    }, duration);
  }

  // --- Video Extraction Helpers ---
  function extractVideoFromUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return null;
    const bvMatch = rawUrl.match(/BV[0-9A-Za-z]{10}/);
    const pMatch = rawUrl.match(/[?&]p=(\d+)/i);
    const page = pMatch ? parseInt(pMatch[1], 10) : null;
    if (bvMatch) {
      const bvid = bvMatch[0];
      const cleanUrl = page
        ? `https://www.bilibili.com/video/${bvid}?p=${page}`
        : `https://www.bilibili.com/video/${bvid}`;
      return { bvid, page, url: cleanUrl };
    }
    const avMatch = rawUrl.match(/\/video\/av(\d+)/i);
    if (avMatch) {
      return { bvid: "", page, url: `https://www.bilibili.com/video/av${avMatch[1]}` };
    }
    return null;
  }

  function extractTitleFromCard(cardEl, linkEl) {
    const candidates = [
      linkEl && linkEl.getAttribute("title"),
      cardEl && cardEl.querySelector(".bili-video-card__info--tit")?.getAttribute("title"),
      cardEl && cardEl.querySelector(".bili-video-card__info--tit")?.textContent,
      cardEl && cardEl.querySelector(".title")?.getAttribute("title"),
      cardEl && cardEl.querySelector(".title")?.textContent,
      cardEl && cardEl.querySelector("img")?.getAttribute("alt"),
      linkEl && linkEl.textContent
    ];
    for (const c of candidates) {
      const t = (c || "").replace(/\s+/g, " ").trim();
      if (t && t.length >= 2) return t.slice(0, 80);
    }
    return "";
  }

  const CARD_SELECTORS = [
    ".bili-video-card",
    ".feed-card",
    ".video-page-card-small",
    ".video-page-operator-card-small",
    ".small-item",
    ".bili-dyn-card-video",
    ".rank-item",
    ".video-card",
    ".bili-watch-card",
    ".bili-video-card__wrap"
  ].join(",");

  function getCurrentPageVideo() {
    const cur = extractVideoFromUrl(window.location.href);
    if (!cur) return null;
    const titleEl = document.querySelector("h1.video-title, .video-title");
    const title = (titleEl ? titleEl.textContent : document.title.replace(/_哔哩哔哩.*$/, "")).trim();
    return Object.assign(cur, { title });
  }

  function findVideoTarget(el, allowPlayerFallback = true) {
    if (!el || !(el instanceof Element)) return null;

    const directA = el.closest('a[href*="/video/BV"], a[href*="bvid=BV"], a[href*="/video/av"]');
    if (directA) {
      const parsed = extractVideoFromUrl(directA.href || directA.getAttribute("href") || "");
      if (parsed) {
        const card = directA.closest(CARD_SELECTORS) || directA;
        return Object.assign(parsed, {
          title: extractTitleFromCard(card, directA),
          anchorEl: card
        });
      }
    }

    const card = el.closest(CARD_SELECTORS);
    if (card) {
      const a = card.querySelector('a[href*="/video/BV"], a[href*="bvid=BV"], a[href*="/video/av"]');
      if (a) {
        const parsed = extractVideoFromUrl(a.href || a.getAttribute("href") || "");
        if (parsed) {
          return Object.assign(parsed, {
            title: extractTitleFromCard(card, a),
            anchorEl: card
          });
        }
      }
    }

    if (allowPlayerFallback) {
      const inPlayer = el.closest(".bpx-player-container, #bilibili-player, .bpx-player-video-area, h1.video-title");
      if (inPlayer) {
        const cur = getCurrentPageVideo();
        if (cur) return Object.assign(cur, { anchorEl: inPlayer });
      }
    }
    return null;
  }

  // Track last hovered element so pressing shortcut while hovering a card works reliably
  let lastPointerX = -1;
  let lastPointerY = -1;
  document.addEventListener("mousemove", (e) => {
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
  }, { passive: true });

  function getHoveredCardVideo() {
    if (lastPointerX < 0 || lastPointerY < 0) return null;
    const el = document.elementFromPoint(lastPointerX, lastPointerY);
    if (!el) return null;
    return findVideoTarget(el, false);
  }

  // --- Bridge API Calls ---
  function bridgeRequest(method, path, bodyObj = null, timeout = 8000) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method,
        url: `${getBridgeBase()}${path}`,
        headers: bodyObj ? { "Content-Type": "application/json" } : {},
        data: bodyObj ? JSON.stringify(bodyObj) : undefined,
        timeout,
        onload(res) {
          try {
            const data = JSON.parse(res.responseText || "{}");
            resolve({ status: res.status, data });
          } catch (_) {
            reject(new Error("Eagle 后台响应格式异常"));
          }
        },
        onerror() {
          reject(new Error("未连接到 Eagle 后台服务（请确认 Eagle 已启动并升级到 v2.1 插件）"));
        },
        ontimeout() {
          reject(new Error("连接 Eagle 后台超时"));
        }
      });
    });
  }

  async function sendToEagle(items, triggerName) {
    const arr = Array.isArray(items) ? items : [items];
    const cleanItems = arr
      .filter((x) => x && (x.url || x.bvid))
      .map((x) => ({
        url: x.url,
        bvid: x.bvid || "",
        page: x.page || null,
        title: x.title || "",
        trigger: triggerName
      }));

    if (cleanItems.length === 0) {
      showToast("未识别到有效的 B 站视频", "warn");
      return;
    }

    try {
      const { data } = await bridgeRequest("POST", "/collect", { items: cleanItems }, 6000);
      if (data.ok) {
        const firstTitle = cleanItems[0].title || cleanItems[0].bvid || "视频";
        const msg =
          cleanItems.length === 1
            ? `已加入 Eagle 采集队列：${firstTitle}${cleanItems[0].page ? ` (P${cleanItems[0].page})` : ""}`
            : `已将 ${data.queued} 个分P/视频加入 Eagle 队列`;
        const suffix = data.loggedIn ? "" : "（未登录，最高 480P）";
        showToast(`${msg}${suffix}`, data.loggedIn ? "ok" : "warn");
      } else {
        showToast(`采集失败：${data.error || "未知错误"}`, "err");
      }
    } catch (err) {
      showToast(err.message, "err", 4800);
    }
  }

  // --- Smart Multi-P Capture Flow ---
  async function smartCaptureVideo(target, triggerName) {
    if (!target) {
      showToast("当前位置未识别到 B 站视频", "warn");
      return;
    }

    // If user chose "current" mode, skip /info lookup for zero-latency capture
    if (settings.multiPMode === "current") {
      await sendToEagle(target, triggerName);
      return;
    }

    // Query Eagle /info to accurately detect multi-P list
    try {
      const q = new URLSearchParams({
        url: target.url || target.bvid,
        ...(target.page ? { page: String(target.page) } : {})
      });
      const { status, data } = await bridgeRequest("GET", `/info?${q.toString()}`, null, 8000);

      // Compatibility fallback if user hasn't upgraded Eagle plugin from v2.0 to v2.1 yet
      if (status === 404) {
        showToast("检测到 Eagle 插件仍为旧版 v2.0，请升级到 v2.1 以启用分P识别（本次按当前视频采集）", "warn", 4200);
        await sendToEagle(target, triggerName);
        return;
      }

      if (!data.ok || !Array.isArray(data.pages) || data.pages.length <= 1) {
        await sendToEagle(target, triggerName);
        return;
      }

      // Multi-P video detected!
      if (settings.multiPMode === "all") {
        const allItems = data.pages.map((p) => ({
          bvid: data.bvid,
          page: p.page,
          url: `https://www.bilibili.com/video/${data.bvid}?p=${p.page}`,
          title: `${data.title} - P${p.page} ${p.part}`
        }));
        await sendToEagle(allItems, `${triggerName}·全P`);
        return;
      }

      // Default mode: "ask" -> Open Multi-P Picker Modal
      openMultiPModal(data, triggerName);
    } catch (err) {
      showToast(err.message, "err", 4500);
    }
  }

  // ==========================================================
  // UI 1: Multi-P Picker Modal (分 P 智能选择弹窗)
  // ==========================================================
  const mpBackdrop = document.createElement("div");
  mpBackdrop.className = "be-backdrop";
  mpBackdrop.id = "be-multip-backdrop";
  mpBackdrop.innerHTML = `
    <div class="be-modal">
      <div class="be-m-head">
        <div style="min-width:0;">
          <div id="be-mp-title" class="be-m-title">检测到多 P 视频</div>
          <div id="be-mp-sub" class="be-m-sub"></div>
        </div>
        <button id="be-mp-close" class="be-btn be-btn-sm" type="button">取消 (Esc)</button>
      </div>
      <div class="be-tools">
        <input id="be-mp-range" type="text" placeholder="快速选集，如 1-5 或 1,3,8，输入后回车选中" />
        <button id="be-mp-apply-range" class="be-btn be-btn-sm" type="button">应用区间</button>
        <button id="be-mp-all" class="be-btn be-btn-sm" type="button">全选</button>
        <button id="be-mp-none" class="be-btn be-btn-sm" type="button">清空</button>
      </div>
      <div id="be-mp-list" class="be-list"></div>
      <div class="be-m-foot">
        <span id="be-mp-count" style="font-size:12px;color:#959fb1;">已选 1 / 1 P</span>
        <div class="be-foot-actions">
          <button id="be-mp-only-cur" class="be-btn" type="button">仅采当前 P</button>
          <button id="be-mp-submit" class="be-btn be-btn-primary" type="button">采集已选 (Enter)</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(mpBackdrop);

  let mpState = { info: null, trigger: "" };

  function updateMpCount() {
    if (!mpState.info) return;
    const n = mpBackdrop.querySelectorAll('#be-mp-list input[type="checkbox"]:checked').length;
    mpBackdrop.querySelector("#be-mp-count").textContent = `已选 ${n} / ${mpState.info.pages.length} P`;
  }

  function closeMultiPModal() {
    mpBackdrop.classList.remove("open");
    mpState = { info: null, trigger: "" };
  }

  function submitSelectedMultiP() {
    if (!mpState.info) return;
    const info = mpState.info;
    const trigger = mpState.trigger;
    const checked = Array.from(mpBackdrop.querySelectorAll('#be-mp-list input[type="checkbox"]:checked'))
      .map((cb) => info.pages[Number(cb.dataset.idx)]);
    if (checked.length === 0) {
      showToast("请至少勾选一个分 P", "warn");
      return;
    }
    const items = checked.map((p) => ({
      bvid: info.bvid,
      page: p.page,
      url: `https://www.bilibili.com/video/${info.bvid}?p=${p.page}`,
      title: `${info.title} - P${p.page} ${p.part}`
    }));
    closeMultiPModal();
    sendToEagle(items, trigger);
  }

  function applyRangeExpression() {
    if (!mpState.info) return;
    const raw = mpBackdrop.querySelector("#be-mp-range").value.trim();
    if (!raw) return;
    const wanted = new Set();
    raw.split(/[,，\s]+/).forEach((seg) => {
      const m = seg.match(/^(\d+)\s*[-~至到]\s*(\d+)$/);
      if (m) {
        const a = Math.min(Number(m[1]), Number(m[2]));
        const b = Math.max(Number(m[1]), Number(m[2]));
        for (let i = a; i <= b; i++) wanted.add(i);
      } else if (/^\d+$/.test(seg)) {
        wanted.add(Number(seg));
      }
    });
    if (wanted.size === 0) {
      showToast("区间格式示例：1-5 或 1,3,7", "warn");
      return;
    }
    mpBackdrop.querySelectorAll('#be-mp-list input[type="checkbox"]').forEach((cb) => {
      const pNum = mpState.info.pages[Number(cb.dataset.idx)].page;
      cb.checked = wanted.has(pNum);
    });
    updateMpCount();
  }

  function openMultiPModal(info, triggerName) {
    mpState = { info, trigger: triggerName };
    const curP = info.currentPage || 1;
    mpBackdrop.querySelector("#be-mp-title").textContent = `检测到多 P 视频（共 ${info.pages.length} 集）`;
    mpBackdrop.querySelector("#be-mp-sub").textContent = `${info.title} · ${info.bvid}`;
    mpBackdrop.querySelector("#be-mp-range").value = "";
    mpBackdrop.querySelector("#be-mp-only-cur").textContent = `仅采当前 P${curP}`;

    const listEl = mpBackdrop.querySelector("#be-mp-list");
    listEl.innerHTML = "";
    info.pages.forEach((p, idx) => {
      const isCur = p.page === curP;
      const row = document.createElement("label");
      row.className = `be-list-item${isCur ? " is-current" : ""}`;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.dataset.idx = String(idx);
      cb.checked = isCur;
      cb.addEventListener("change", updateMpCount);

      const main = document.createElement("div");
      main.className = "be-item-main";
      const name = document.createElement("div");
      name.className = "be-item-name";
      name.textContent = `P${p.page} · ${p.part}`;
      const meta = document.createElement("div");
      meta.className = "be-item-meta";
      meta.textContent = `时长 ${formatDuration(p.duration)}`;
      main.appendChild(name);
      main.appendChild(meta);

      row.appendChild(cb);
      row.appendChild(main);
      if (isCur) {
        const badge = document.createElement("span");
        badge.className = "be-badge-cur";
        badge.textContent = "当前观看";
        row.appendChild(badge);
      }
      listEl.appendChild(row);
    });

    updateMpCount();
    mpBackdrop.classList.add("open");
    mpBackdrop.querySelector("#be-mp-submit").focus();
  }

  mpBackdrop.querySelector("#be-mp-close").addEventListener("click", closeMultiPModal);
  mpBackdrop.addEventListener("click", (e) => { if (e.target === mpBackdrop) closeMultiPModal(); });
  mpBackdrop.querySelector("#be-mp-all").addEventListener("click", () => {
    mpBackdrop.querySelectorAll('#be-mp-list input[type="checkbox"]').forEach((c) => (c.checked = true));
    updateMpCount();
  });
  mpBackdrop.querySelector("#be-mp-none").addEventListener("click", () => {
    mpBackdrop.querySelectorAll('#be-mp-list input[type="checkbox"]').forEach((c) => (c.checked = false));
    updateMpCount();
  });
  mpBackdrop.querySelector("#be-mp-apply-range").addEventListener("click", applyRangeExpression);
  mpBackdrop.querySelector("#be-mp-range").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      applyRangeExpression();
    }
  });
  mpBackdrop.querySelector("#be-mp-only-cur").addEventListener("click", () => {
    if (!mpState.info) return;
    const info = mpState.info;
    const curP = info.currentPage || 1;
    const pObj = info.pages.find((p) => p.page === curP) || info.pages[0];
    const trigger = mpState.trigger;
    closeMultiPModal();
    sendToEagle({
      bvid: info.bvid,
      page: pObj.page,
      url: `https://www.bilibili.com/video/${info.bvid}?p=${pObj.page}`,
      title: `${info.title} - P${pObj.page} ${pObj.part}`
    }, trigger);
  });
  mpBackdrop.querySelector("#be-mp-submit").addEventListener("click", submitSelectedMultiP);

  // ==========================================================
  // UI 2: Visual Settings & Shortcut Recorder Modal (可视化管理界面)
  // ==========================================================
  const setBackdrop = document.createElement("div");
  setBackdrop.className = "be-backdrop";
  setBackdrop.id = "be-settings-backdrop";
  setBackdrop.innerHTML = `
    <div class="be-modal">
      <div class="be-m-head">
        <div>
          <div class="be-m-title">B站采集器 · 快捷键与分 P 设置</div>
          <div class="be-m-sub">纯净零冲突版：无任何右键或拖拽监听，100% 不干扰 Eagle 官方扩展</div>
        </div>
        <button id="be-set-close" class="be-btn be-btn-sm" type="button">关闭</button>
      </div>

      <div class="be-m-body">
        <div class="be-status-bar">
          <div class="be-status-left">
            <span id="be-set-dot" class="be-dot"></span>
            <span id="be-set-status-text">正在检测 Eagle 后台连接...</span>
          </div>
          <button id="be-set-ping" class="be-btn be-btn-sm" type="button">刷新状态</button>
        </div>

        <div class="be-section">
          <div class="be-sec-title">自定义快捷键（点击按钮后直接按下目标组合键）</div>
          <div class="be-row">
            <div class="be-row-label">
              <span>采集当前 / 悬停视频</span>
              <small>播放页秒采当前视频；列表页悬停封面时直接采该视频</small>
            </div>
            <button id="be-rec-capture" class="be-recorder" type="button"></button>
          </div>
          <div class="be-row">
            <div class="be-row-label">
              <span>批量采集本页视频</span>
              <small>弹出本页所有视频勾选列表，支持搜索与全选</small>
            </div>
            <button id="be-rec-batch" class="be-recorder" type="button"></button>
          </div>
          <div id="be-rec-warn" class="be-warn-line"></div>
        </div>

        <div class="be-section">
          <div class="be-sec-title">多 P（多集）视频处理方式</div>
          <div class="be-radio-group">
            <label class="be-radio-item">
              <input type="radio" name="be-mp-mode" value="ask" />
              <div>
                <strong>智能弹窗选择（推荐）</strong>
                <small>单 P 视频直接静默秒采；多 P 视频自动弹窗，支持单选、全选或输入区间（如 1-5）</small>
              </div>
            </label>
            <label class="be-radio-item">
              <input type="radio" name="be-mp-mode" value="current" />
              <div>
                <strong>始终仅采当前播放的这一 P</strong>
                <small>零弹窗，按下快捷键后直接采集当前正在看的那一集</small>
              </div>
            </label>
            <label class="be-radio-item">
              <input type="radio" name="be-mp-mode" value="all" />
              <div>
                <strong>始终采集全部分 P</strong>
                <small>零弹窗，自动将该视频所有分集加入 Eagle 后台顺序下载</small>
              </div>
            </label>
          </div>
        </div>

        <div class="be-section">
          <div class="be-sec-title">页面辅助与兼容开关</div>
          <label class="be-toggle">
            <div>
              <span>列表页鼠标悬停卡片时支持快捷键秒采</span>
              <small>鼠标移到首页/搜索页/UP空间视频封面上直接按采集快捷键即可</small>
            </div>
            <input id="be-opt-hover-sc" type="checkbox" />
          </label>
          <label class="be-toggle">
            <div>
              <span>封面 / 播放器左上角悬浮「采集到 Eagle」按钮</span>
              <small>零快捷键冲突，单手点鼠标也能随时采集</small>
            </div>
            <input id="be-opt-hover-btn" type="checkbox" />
          </label>
          <label class="be-toggle">
            <div>
              <span>显示页面右下角「Eagle 采集」极简入口</span>
              <small>关闭后页面零残留，仍可随时从浏览器右上角油猴图标打开本设置面板</small>
            </div>
            <input id="be-opt-corner" type="checkbox" />
          </label>
        </div>
      </div>

      <div class="be-m-foot">
        <button id="be-set-reset" class="be-btn be-btn-sm" type="button">恢复默认快捷键</button>
        <div class="be-foot-actions">
          <button id="be-set-batch-now" class="be-btn" type="button">打开本页批量采集</button>
          <button id="be-set-done" class="be-btn be-btn-primary" type="button">完成</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(setBackdrop);

  let recordingField = null; // "captureShortcut" | "batchShortcut" | null

  function showRecorderWarning(msg) {
    const el = setBackdrop.querySelector("#be-rec-warn");
    if (!msg) {
      el.classList.remove("show");
      el.textContent = "";
    } else {
      el.textContent = msg;
      el.classList.add("show");
    }
  }

  function renderSettingsUI() {
    const capBtn = setBackdrop.querySelector("#be-rec-capture");
    const batBtn = setBackdrop.querySelector("#be-rec-batch");
    capBtn.textContent = recordingField === "captureShortcut" ? "按下组合键 (Backspace禁用)" : (settings.captureShortcut ? settings.captureShortcut.label : "已禁用");
    batBtn.textContent = recordingField === "batchShortcut" ? "按下组合键 (Backspace禁用)" : (settings.batchShortcut ? settings.batchShortcut.label : "已禁用");
    capBtn.classList.toggle("recording", recordingField === "captureShortcut");
    batBtn.classList.toggle("recording", recordingField === "batchShortcut");

    setBackdrop.querySelectorAll('input[name="be-mp-mode"]').forEach((r) => {
      r.checked = r.value === settings.multiPMode;
    });
    setBackdrop.querySelector("#be-opt-hover-sc").checked = Boolean(settings.enableHoverShortcut);
    setBackdrop.querySelector("#be-opt-hover-btn").checked = Boolean(settings.enableHoverButton);
    setBackdrop.querySelector("#be-opt-corner").checked = Boolean(settings.showCornerEntry);
  }

  async function refreshBridgeStatusInSettings() {
    const dot = setBackdrop.querySelector("#be-set-dot");
    const txt = setBackdrop.querySelector("#be-set-status-text");
    dot.className = "be-dot";
    txt.textContent = "正在检测 Eagle 后台连接...";
    try {
      const { data } = await bridgeRequest("GET", "/ping", null, 3000);
      if (data.ok) {
        dot.className = "be-dot ok";
        const acc = data.loggedIn ? `账号：${data.uname}` : "未登录（最高 480P）";
        txt.textContent = `已连接 Eagle 插件 v${data.version} · ${acc} · 队列 ${data.queueLength} 项`;
      } else {
        dot.className = "be-dot err";
        txt.textContent = "Eagle 后台返回异常";
      }
    } catch (_) {
      dot.className = "be-dot err";
      txt.textContent = `未检测到 Eagle 后台 (127.0.0.1:${settings.bridgePort})，请先启动 Eagle`;
    }
  }

  function openSettingsModal() {
    recordingField = null;
    showRecorderWarning("");
    renderSettingsUI();
    setBackdrop.classList.add("open");
    refreshBridgeStatusInSettings();
  }

  function closeSettingsModal() {
    recordingField = null;
    setBackdrop.classList.remove("open");
  }

  setBackdrop.querySelector("#be-set-close").addEventListener("click", closeSettingsModal);
  setBackdrop.querySelector("#be-set-done").addEventListener("click", closeSettingsModal);
  setBackdrop.addEventListener("click", (e) => { if (e.target === setBackdrop) closeSettingsModal(); });
  setBackdrop.querySelector("#be-set-ping").addEventListener("click", refreshBridgeStatusInSettings);
  setBackdrop.querySelector("#be-set-batch-now").addEventListener("click", () => {
    closeSettingsModal();
    openBatchModal();
  });

  setBackdrop.querySelector("#be-rec-capture").addEventListener("click", () => {
    recordingField = recordingField === "captureShortcut" ? null : "captureShortcut";
    showRecorderWarning("");
    renderSettingsUI();
  });
  setBackdrop.querySelector("#be-rec-batch").addEventListener("click", () => {
    recordingField = recordingField === "batchShortcut" ? null : "batchShortcut";
    showRecorderWarning("");
    renderSettingsUI();
  });

  setBackdrop.querySelectorAll('input[name="be-mp-mode"]').forEach((r) => {
    r.addEventListener("change", () => {
      if (r.checked) saveSettings({ multiPMode: r.value });
    });
  });

  setBackdrop.querySelector("#be-opt-hover-sc").addEventListener("change", (e) => {
    saveSettings({ enableHoverShortcut: e.target.checked });
  });
  setBackdrop.querySelector("#be-opt-hover-btn").addEventListener("change", (e) => {
    saveSettings({ enableHoverButton: e.target.checked });
  });
  setBackdrop.querySelector("#be-opt-corner").addEventListener("change", (e) => {
    saveSettings({ showCornerEntry: e.target.checked });
  });

  setBackdrop.querySelector("#be-set-reset").addEventListener("click", () => {
    recordingField = null;
    saveSettings({
      captureShortcut: DEFAULT_SETTINGS.captureShortcut,
      batchShortcut: DEFAULT_SETTINGS.batchShortcut
    });
    showRecorderWarning("");
    renderSettingsUI();
    showToast("已恢复默认快捷键（Alt+Q / Alt+Shift+Q）", "ok");
  });

  // --- Subtle Corner Entry Capsule ---
  const cornerEntry = document.createElement("button");
  cornerEntry.id = "be-corner-entry";
  cornerEntry.type = "button";
  cornerEntry.innerHTML = `<span class="be-ce-dot"></span><span>Eagle 采集设置</span>`;
  cornerEntry.addEventListener("click", openSettingsModal);
  document.body.appendChild(cornerEntry);

  function applyUiVisibility() {
    cornerEntry.classList.toggle("hidden", !settings.showCornerEntry);
    if (!settings.enableHoverButton) {
      hoverBtn.style.display = "none";
      hoverVideo = null;
    }
  }

  // ==========================================================
  // UI 3: Cover / Player Hover Button (零冲突点击入口)
  // ==========================================================
  const hoverBtn = document.createElement("button");
  hoverBtn.id = "be-hover-btn";
  hoverBtn.type = "button";
  hoverBtn.textContent = "采集到 Eagle";
  document.body.appendChild(hoverBtn);

  let hoverVideo = null;
  let hideBtnTimer = null;

  function scheduleHideHoverBtn() {
    clearTimeout(hideBtnTimer);
    hideBtnTimer = setTimeout(() => {
      hoverBtn.style.display = "none";
      hoverVideo = null;
    }, 180);
  }

  hoverBtn.addEventListener("mouseenter", () => clearTimeout(hideBtnTimer));
  hoverBtn.addEventListener("mouseleave", scheduleHideHoverBtn);
  hoverBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (hoverVideo) {
      smartCaptureVideo(hoverVideo, "悬浮按钮");
    }
  });

  document.addEventListener("mouseover", (e) => {
    if (!settings.enableHoverButton) return;
    if (e.target === hoverBtn || hoverBtn.contains(e.target)) return;

    const coverArea = e.target.closest(
      ".bili-video-card__image--wrap, .bili-video-card__cover, .pic-box, .cover, .bpx-player-video-area"
    );
    if (!coverArea) return;
    const target = findVideoTarget(coverArea, true);
    if (!target) return;

    const rect = coverArea.getBoundingClientRect();
    if (rect.width < 110 || rect.height < 65) return;

    clearTimeout(hideBtnTimer);
    hoverVideo = target;
    hoverBtn.style.top = `${Math.max(8, rect.top + 8)}px`;
    hoverBtn.style.left = `${Math.max(8, rect.left + 8)}px`;
    hoverBtn.style.display = "inline-flex";
  }, true);

  document.addEventListener("mouseout", (e) => {
    if (hoverBtn.style.display === "none") return;
    if (e.relatedTarget === hoverBtn || hoverBtn.contains(e.relatedTarget)) return;
    const stillInCover =
      e.relatedTarget instanceof Element &&
      e.relatedTarget.closest(
        ".bili-video-card__image--wrap, .bili-video-card__cover, .pic-box, .cover, .bpx-player-video-area"
      );
    if (!stillInCover) scheduleHideHoverBtn();
  }, true);

  window.addEventListener("scroll", () => {
    if (hoverBtn.style.display !== "none") {
      hoverBtn.style.display = "none";
      hoverVideo = null;
    }
  }, true);

  // ==========================================================
  // UI 4: Batch Page Collector Modal (本页批量采集弹窗)
  // ==========================================================
  const batchBackdrop = document.createElement("div");
  batchBackdrop.className = "be-backdrop";
  batchBackdrop.id = "be-batch-backdrop";
  batchBackdrop.innerHTML = `
    <div class="be-modal be-modal-wide">
      <div class="be-m-head">
        <span class="be-m-title">批量采集本页 B 站视频到 Eagle</span>
        <button id="be-b-close" class="be-btn be-btn-sm" type="button">关闭</button>
      </div>
      <div class="be-tools">
        <input id="be-b-filter" type="text" placeholder="按标题或 BV 号筛选..." />
        <button id="be-b-all" class="be-btn be-btn-sm" type="button">全选</button>
        <button id="be-b-none" class="be-btn be-btn-sm" type="button">清空</button>
      </div>
      <div id="be-b-list" class="be-list"></div>
      <div class="be-m-foot">
        <span id="be-b-count" style="font-size:12px;color:#959fb1;">已选 0 个</span>
        <button id="be-b-submit" class="be-btn be-btn-primary" type="button">批量加入采集队列</button>
      </div>
    </div>
  `;
  document.body.appendChild(batchBackdrop);

  let batchItems = [];

  function scanPageVideos() {
    const map = new Map();
    const links = document.querySelectorAll('a[href*="/video/BV"], a[href*="bvid=BV"]');
    for (const a of links) {
      const parsed = extractVideoFromUrl(a.href || a.getAttribute("href") || "");
      if (!parsed || !parsed.bvid) continue;
      if (map.has(parsed.bvid)) continue;

      const card = a.closest(CARD_SELECTORS) || a.parentElement;
      const title = extractTitleFromCard(card, a) || parsed.bvid;
      const img = card ? card.querySelector("img") : null;
      let cover = (img && (img.currentSrc || img.src || img.getAttribute("data-src"))) || "";
      if (cover.startsWith("//")) cover = `https:${cover}`;

      map.set(parsed.bvid, { bvid: parsed.bvid, page: parsed.page, url: parsed.url, title, cover });
    }
    return Array.from(map.values());
  }

  function updateBatchCount() {
    const checked = batchBackdrop.querySelectorAll('#be-b-list input[type="checkbox"]:checked').length;
    batchBackdrop.querySelector("#be-b-count").textContent = `已选 ${checked} / ${batchItems.length} 个`;
  }

  function renderBatchList(keyword = "") {
    const listEl = batchBackdrop.querySelector("#be-b-list");
    listEl.innerHTML = "";
    const kw = keyword.trim().toLowerCase();

    batchItems.forEach((item, idx) => {
      if (kw && !item.title.toLowerCase().includes(kw) && !item.bvid.toLowerCase().includes(kw)) return;
      const row = document.createElement("label");
      row.className = "be-list-item";

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.dataset.idx = String(idx);
      cb.addEventListener("change", updateBatchCount);

      const img = document.createElement("img");
      img.referrerPolicy = "no-referrer";
      if (item.cover) img.src = item.cover;

      const main = document.createElement("div");
      main.className = "be-item-main";
      const nameEl = document.createElement("div");
      nameEl.className = "be-item-name";
      nameEl.textContent = item.title;
      const bvEl = document.createElement("div");
      bvEl.className = "be-item-meta";
      bvEl.textContent = item.bvid;

      main.appendChild(nameEl);
      main.appendChild(bvEl);
      row.appendChild(cb);
      row.appendChild(img);
      row.appendChild(main);
      listEl.appendChild(row);
    });
    updateBatchCount();
  }

  function openBatchModal() {
    batchItems = scanPageVideos();
    if (batchItems.length === 0) {
      showToast("当前页面未扫描到 B 站视频卡片", "warn");
      return;
    }
    batchBackdrop.querySelector("#be-b-filter").value = "";
    renderBatchList("");
    batchBackdrop.classList.add("open");
  }

  function closeBatchModal() {
    batchBackdrop.classList.remove("open");
  }

  batchBackdrop.querySelector("#be-b-close").addEventListener("click", closeBatchModal);
  batchBackdrop.addEventListener("click", (e) => { if (e.target === batchBackdrop) closeBatchModal(); });
  batchBackdrop.querySelector("#be-b-filter").addEventListener("input", (e) => renderBatchList(e.target.value));
  batchBackdrop.querySelector("#be-b-all").addEventListener("click", () => {
    batchBackdrop.querySelectorAll('#be-b-list input[type="checkbox"]').forEach((c) => (c.checked = true));
    updateBatchCount();
  });
  batchBackdrop.querySelector("#be-b-none").addEventListener("click", () => {
    batchBackdrop.querySelectorAll('#be-b-list input[type="checkbox"]').forEach((c) => (c.checked = false));
    updateBatchCount();
  });
  batchBackdrop.querySelector("#be-b-submit").addEventListener("click", () => {
    const selected = Array.from(batchBackdrop.querySelectorAll('#be-b-list input[type="checkbox"]:checked'))
      .map((c) => batchItems[Number(c.dataset.idx)]);
    if (selected.length === 0) {
      showToast("请至少勾选一个视频", "warn");
      return;
    }
    closeBatchModal();
    sendToEagle(selected, "批量采集");
  });

  // ==========================================================
  // Global Keyboard Handler (Recorder + Modals + Custom Hotkeys)
  // ==========================================================
  window.addEventListener("keydown", (e) => {
    // 1. If currently recording a new shortcut in Settings UI
    if (recordingField && setBackdrop.classList.contains("open")) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      if (e.key === "Escape") {
        recordingField = null;
        showRecorderWarning("");
        renderSettingsUI();
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        saveSettings({ [recordingField]: null });
        recordingField = null;
        showRecorderWarning("");
        renderSettingsUI();
        showToast("已禁用该项快捷键", "info");
        return;
      }

      const rec = buildShortcutObj(e);
      if (!rec) return; // Only modifier pressed so far
      if (rec.invalidReason) {
        showRecorderWarning(rec.invalidReason);
        return;
      }

      const otherField = recordingField === "captureShortcut" ? "batchShortcut" : "captureShortcut";
      if (settings[otherField] && settings[otherField].label === rec.label) {
        showRecorderWarning(`快捷键 ${rec.label} 已被另一项功能占用，请换一个组合键。`);
        return;
      }

      saveSettings({ [recordingField]: rec });
      recordingField = null;
      if (RISKY_COMBOS.has(rec.label)) {
        showRecorderWarning(`已保存 ${rec.label}，注意该组合键可能与浏览器默认功能或 Eagle 截图快捷键冲突。`);
      } else {
        showRecorderWarning("");
        showToast(`快捷键已更新为：${rec.label}`, "ok");
      }
      renderSettingsUI();
      return;
    }

    // 2. Escape / Enter inside open modals
    if (mpBackdrop.classList.contains("open")) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMultiPModal();
      } else if (e.key === "Enter" && document.activeElement?.id !== "be-mp-range") {
        e.preventDefault();
        submitSelectedMultiP();
      }
      return;
    }
    if (setBackdrop.classList.contains("open")) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSettingsModal();
      }
      return;
    }
    if (batchBackdrop.classList.contains("open")) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeBatchModal();
      }
      return;
    }

    // 3. Ignore typing in inputs / comment boxes
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.target && e.target.isContentEditable) return;

    // 4. Match custom Batch Shortcut first (in case it shares base key with Capture + Shift)
    if (matchShortcut(e, settings.batchShortcut)) {
      e.preventDefault();
      e.stopPropagation();
      openBatchModal();
      return;
    }

    // 5. Match custom Capture Shortcut
    if (matchShortcut(e, settings.captureShortcut)) {
      e.preventDefault();
      e.stopPropagation();
      const hovered = settings.enableHoverShortcut ? getHoveredCardVideo() : null;
      const target = hovered || getCurrentPageVideo();
      if (target) {
        smartCaptureVideo(target, hovered ? `悬停 ${settings.captureShortcut.label}` : `快捷键 ${settings.captureShortcut.label}`);
      } else {
        const batchHint = settings.batchShortcut ? `；按 ${settings.batchShortcut.label} 可批量采集本页` : "";
        showToast(`当前不在播放页且未悬停视频卡片${batchHint}`, "warn");
      }
    }
  }, true);


  // --- Tampermonkey Toolbar Menu ---
  GM_registerMenuCommand("⚙️ 打开快捷键与分 P 设置面板", openSettingsModal);
  GM_registerMenuCommand("🎬 采集当前页面视频", () => {
    const cur = getCurrentPageVideo();
    if (cur) smartCaptureVideo(cur, "油猴菜单");
    else showToast("当前不是 B 站视频播放页", "warn");
  });
  GM_registerMenuCommand("📦 批量采集本页视频", openBatchModal);

  applyUiVisibility();
})();
