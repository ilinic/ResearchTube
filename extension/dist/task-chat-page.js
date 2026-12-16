(() => {
  // chat-composer.js
  function resolveChatComposer() {
    const candidates = [...document.querySelectorAll('[contenteditable="true"][role="textbox"], rich-textarea [contenteditable="true"], .ql-editor[contenteditable="true"], #prompt-textarea, textarea')].filter((element) => {
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return bounds.width > 0 && bounds.height > 0 && style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity ?? "1") > 0 && !element.disabled && element.getAttribute("aria-disabled") !== "true" && (element.getAttribute("contenteditable") === "true" || element.tagName === "TEXTAREA");
    });
    const rich = candidates.filter((element) => element.matches('[data-composer-markdown], .ProseMirror, rich-textarea [contenteditable="true"], .ql-editor'));
    const live = rich.length ? rich : candidates;
    if (live.length !== 1) return { composer: null, root: null, form: null };
    const composer = live[0];
    const form = composer.closest("form");
    const root = composer.closest("[data-composer-body]") || form || composer.closest("input-area-v2, .input-area-container, rich-textarea")?.parentElement || composer.closest("rich-textarea");
    return root ? { composer, root, form } : { composer: null, root: null, form: null };
  }
  function inspectChatComposer() {
    const { composer, root, form } = resolveChatComposer();
    if (!root) return { found: false, textEmpty: false, attachments: [], selectedFiles: [], removeTargets: [], hoverTargets: [] };
    const visible = (element) => {
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return bounds.width > 0 && bounds.height > 0 && style.display !== "none" && style.visibility !== "hidden";
    };
    const cardSelector = '[data-composer-attachments] [class~="group/composer-attachment"], [data-composer-attachments] .composer-attachment-surface[role="button"], [data-file-id], [data-testid*="attachment"]';
    const isContainer = (card) => {
      const id = card?.getAttribute("data-testid") || "";
      return /^(?:composer-)?attachments?(?:-(?:list|container|wrapper|area|region|tray|panel|button|menu|upload|placeholder|empty))?$/i.test(id) || card?.getAttribute("data-composer-attachments") !== null && card?.hasAttribute?.("data-composer-attachments");
    };
    const previewImages = [...root.querySelectorAll("img")].filter((image) => {
      if (!visible(image)) return false;
      const src = image.getAttribute("src") || "";
      const bounds = image.getBoundingClientRect();
      return /^(?:blob:|data:)/i.test(src) || /^https?:/i.test(src) && bounds.width >= 40 && bounds.height >= 40;
    });
    const attachmentCard = (button) => {
      const group = button.closest('[class~="group/composer-attachment"]');
      const marked = group && root.contains(group) ? group : button.closest(cardSelector);
      if (marked && marked !== root && !isContainer(marked) && root.contains(marked) && !marked.contains(composer)) return marked;
      let parent = button.parentElement;
      for (let depth = 0; parent && parent !== root && depth < 5; depth++, parent = parent.parentElement) {
        if (parent.contains(composer)) break;
        if (previewImages.some((image) => parent.contains(image))) return parent;
      }
      return null;
    };
    const label = (button) => {
      const attributes = ["aria-label", "title", "data-testid", "data-tooltip", "data-tooltip-content"];
      const described = (button.getAttribute("aria-describedby") || "").split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ");
      return [...attributes.map((name) => button.getAttribute(name) || ""), button.innerText || "", described].join(" ").trim();
    };
    const closeIcon = (button) => {
      if (/^(?:×|✕|✖|x)$/i.test((button.innerText || "").trim())) return true;
      if (button.querySelector('svg.lucide-x, svg[data-icon="x"], svg[data-icon="xmark"], use[href="#x"], use[href="#xmark"]')) return true;
      const segments = [...button.querySelectorAll("svg line")].map((line) => ["x1", "y1", "x2", "y2"].map((name) => Number(line.getAttribute(name))));
      for (const path of button.querySelectorAll("svg path")) {
        const d = path.getAttribute("d") || "";
        if (/[^MmLl0-9.,+\-\s]/.test(d)) continue;
        const tokens = d.match(/[MmLl]|[-+]?(?:\d*\.\d+|\d+\.?\d*)/g) || [];
        let command = "", x = 0, y = 0;
        for (let index = 0; index < tokens.length; ) {
          if (/^[MmLl]$/.test(tokens[index])) command = tokens[index++];
          if (!command || index + 1 >= tokens.length || /^[MmLl]$/.test(tokens[index]) || /^[MmLl]$/.test(tokens[index + 1])) break;
          let nx = Number(tokens[index++]), ny = Number(tokens[index++]);
          if (command === command.toLowerCase()) {
            nx += x;
            ny += y;
          }
          if (command.toLowerCase() === "l") segments.push([x, y, nx, ny]);
          else command = command === "m" ? "l" : "L";
          x = nx;
          y = ny;
        }
      }
      if (segments.length !== 2 || segments.some((points) => points.some((n) => !Number.isFinite(n)))) return false;
      const [a, b] = segments;
      const diagonal = ([x1, y1, x2, y2]) => Math.abs(x2 - x1) > 2 && Math.abs(Math.abs(x2 - x1) - Math.abs(y2 - y1)) < 1;
      return diagonal(a) && diagonal(b) && (a[2] - a[0]) * (a[3] - a[1]) * (b[2] - b[0]) * (b[3] - b[1]) < 0 && Math.abs(a[0] + a[2] - b[0] - b[2]) < 1 && Math.abs(a[1] + a[3] - b[1] - b[3]) < 1;
    };
    const controls = [...root.querySelectorAll('button, [role="button"]')].map((button) => ({ button, card: attachmentCard(button), label: label(button) }));
    const removals = controls.filter(({ button, card, label: text2 }) => {
      if (button === card || button.matches?.(".composer-attachment-surface") || button.getAttribute("aria-haspopup") === "dialog") return false;
      const remove = /(?:\b(?:remove|delete)\b|удалить)/i.test(text2);
      const fileLabel = /(?:\b(?:files?|attachments?|images?|uploads?)\b|файл|вложени|изображени)/i.test(text2);
      return remove && (fileLabel || /^(?:remove|delete|удалить)\s*$/i.test(text2) || card) || card && button !== card && (/^(?:close|dismiss|cancel|закрыть)$/i.test(text2) || closeIcon(button));
    });
    const selectedFiles = [...document.querySelectorAll('input[type="file"]')].filter((input) => root.contains(input) || form && input.closest("form") === form || !input.closest("form")).flatMap((input) => [...input.files || []].map((file) => ({ name: file.name, size: file.size, lastModified: file.lastModified })));
    const visibleRemovals = removals.filter(({ button }) => visible(button));
    const center = (element) => {
      const bounds = element.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    };
    const removeTargets = visibleRemovals.map(({ button }) => {
      const style = getComputedStyle(button);
      return { ...center(button), enabled: !button.disabled && button.getAttribute("aria-disabled") !== "true" && style.pointerEvents !== "none" && Number(style.opacity ?? "1") > 0 };
    });
    const cards = /* @__PURE__ */ new Set();
    const addCard = (card) => {
      if (!card || card === root || isContainer(card) || card.contains(composer) || !visible(card)) return;
      if (card.tagName === "BUTTON" && !card.matches(".composer-attachment-surface")) return;
      if ([...cards].some((existing) => existing.contains(card))) return;
      for (const existing of cards) if (card.contains(existing)) cards.delete(existing);
      cards.add(card);
    };
    for (const card of root.querySelectorAll(cardSelector)) addCard(card);
    for (const { card } of removals) addCard(card);
    for (const image of previewImages) {
      const marked = image.closest('[class~="group/composer-attachment"]') || image.closest(cardSelector);
      if (marked && !isContainer(marked)) addCard(marked);
      else if (removals.some(({ card }) => card?.contains(image)) || /^(?:blob:|data:)/i.test(image.getAttribute("src") || "") && !image.closest?.('button, [role="button"]')) addCard(image.parentElement);
    }
    const attachments = [...cards].map((card) => {
      const removal = removals.find((item) => card.contains(item.button));
      const image = card.querySelector("img");
      const opener = card.querySelector('[aria-haspopup="dialog"], button.composer-attachment-surface[aria-label]');
      const removalName = (removal?.button.getAttribute("aria-label") || "").replace(/^(?:remove|delete|удалить)\s+/i, "");
      const name = opener?.getAttribute("aria-label") || card.getAttribute("aria-label") || image?.getAttribute("alt") || (/^(?:remove|delete|удалить)\s+/i.test(removal?.button.getAttribute("aria-label") || "") ? removalName : null);
      return { name: name || null, text: [card.innerText || "", removal?.label || "", image?.getAttribute("alt") || ""].join(" ").slice(0, 500) };
    });
    const hoverTargets = [...cards].map(center);
    const previewCount = cards.size;
    const text = composer.value ?? composer.innerText ?? composer.textContent ?? "";
    return {
      found: true,
      textEmpty: String(text).replace(/[\u200b\u200c\u200d\ufeff]/g, "").trim() === "",
      textLength: String(text).length,
      editor: composer.tagName,
      scope: root === form ? "form" : "composerBody",
      attachments,
      selectedFiles,
      removeTargets,
      hoverTargets,
      previewCount
    };
  }

  // task-chat.js
  var repeatActions = [
    "Continue saved authorized task",
    "Resume saved authorized task",
    "Proceed with saved authorized work",
    "Carry on with saved authorized work",
    "Resume saved authorized work",
    "Continue saved authorized work",
    "Advance the saved authorized task",
    "Advance the saved authorized work",
    "Pick up the saved authorized task",
    "Pick up the saved authorized work",
    "Return to the saved authorized task",
    "Return to the saved authorized work",
    "Carry forward the saved authorized task",
    "Carry forward the saved authorized work",
    "Keep working on the saved authorized task",
    "Keep working on the saved authorized work",
    "Continue executing the saved authorized task",
    "Resume executing the saved authorized task",
    "Continue the saved authorized assignment",
    "Resume the saved authorized assignment"
  ];
  var repeatContext = [
    "use verified chatTabId: ",
    "verified chatTabId: ",
    "use current verified chatTabId: ",
    "current verified chatTabId: ",
    "use live verified chatTabId: ",
    "live verified chatTabId: ",
    "use this verified chatTabId: ",
    "use exact verified chatTabId: ",
    "pass verified chatTabId: ",
    "pass current verified chatTabId: ",
    "route via verified chatTabId: ",
    "work via verified chatTabId: ",
    "use only verified chatTabId: ",
    "tools: verified chatTabId: ",
    "for tools use verified chatTabId: ",
    "for chat tools: verified chatTabId: ",
    "use refreshed verified chatTabId: ",
    "refreshed verified chatTabId: ",
    "use supplied verified chatTabId: ",
    "supplied verified chatTabId: "
  ];
  var repeatConstraints = [
    "no new timer",
    "do not start a new timer",
    "do not create a timer",
    "keep the existing timer",
    "reuse the existing timer",
    "use the existing timer",
    "keep this timer",
    "reuse this timer",
    "use this timer",
    "no additional timer",
    "no second timer",
    "no extra timer",
    "never start another timer",
    "never create another timer",
    "do not create another timer",
    "do not start another timer",
    "do not add a timer",
    "avoid another timer",
    "keep only this timer",
    "retain the current timer"
  ];
  var REPEAT_PROMPT_VARIANTS = repeatActions.length * repeatContext.length * repeatConstraints.length;
  function installComposerWatchdog(seconds, inspect, readOnly = false) {
    const previous = window.__researchtubeComposerWatchdog;
    if (previous) {
      previous.seconds = seconds;
      if (!readOnly) previous.autoSend = true;
      return previous.read();
    }
    let key = null, changedAt = performance.now(), revision = 0, suppressed = false, requesting = false, holds = 0;
    const state = { seconds, autoSend: !readOnly };
    function read() {
      const { composer, root } = resolveChatComposer();
      const inspected = inspect();
      const text = composer ? String(composer.value ?? composer.innerText ?? composer.textContent ?? "") : "";
      const attachments = Math.max(inspected.attachments?.length || 0, inspected.selectedFiles?.length || 0, inspected.previewCount || 0);
      const next = JSON.stringify([Boolean(composer), text, attachments]);
      if (next !== key) {
        key = next;
        revision++;
        changedAt = performance.now();
      }
      if (!text.trim() && !attachments) suppressed = false;
      const send = root?.querySelector('button[type="submit"]');
      const generating = Boolean(document.querySelector('button[data-testid="stop-button"], button[aria-label="Stop generating"], button[aria-label="Stop streaming"], button[aria-label="Stop"], button[aria-label="\u041E\u0441\u0442\u0430\u043D\u043E\u0432\u0438\u0442\u044C"]'));
      return {
        found: Boolean(composer && root),
        text,
        attachments,
        revision,
        stableMs: performance.now() - changedAt,
        idle: !generating,
        sendEnabled: Boolean(send && !send.disabled && send.getAttribute("aria-disabled") !== "true"),
        blocked: holds > 0 || suppressed
      };
    }
    state.read = read;
    state.hold = () => {
      holds++;
    };
    state.release = (preserve) => {
      holds = Math.max(0, holds - 1);
      if (preserve) suppressed = true;
    };
    state.suppress = () => {
      suppressed = true;
    };
    const sample = () => {
      if (!state.autoSend) return;
      const value = read();
      if (requesting || value.blocked || !value.found || !value.idle || !value.sendEnabled || !value.text.trim() && !value.attachments || value.stableMs < state.seconds * 1e3) return;
      requesting = true;
      chrome.runtime.sendMessage({ type: "researchtube_composer_watchdog", revision: value.revision }).then((reply) => {
        if (reply?.sent && read().revision === value.revision) state.suppress();
      }).catch(() => {
      }).finally(() => {
        requesting = false;
      });
    };
    const timer = setInterval(sample, 1e3);
    const input = (event) => {
      const { composer } = resolveChatComposer();
      if (event.isTrusted && composer && (event.target === composer || composer.contains(event.target))) suppressed = false;
      read();
    };
    document.addEventListener("input", input, true);
    document.addEventListener("change", input, true);
    state.dispose = () => {
      clearInterval(timer);
      document.removeEventListener("input", input, true);
      document.removeEventListener("change", input, true);
      delete window.__researchtubeComposerWatchdog;
    };
    window.__researchtubeComposerWatchdog = state;
    return read();
  }

  // task-chat-page.js
  globalThis.__researchtubeInstallComposerWatchdog = (seconds, readOnly = false) => installComposerWatchdog(seconds, inspectChatComposer, readOnly);
})();
