import "./assistant.css";
import { api, ApiError } from "./api";
import { uiIcon } from "./ui-icons";
import { ASSISTANT_HISTORY_ANSWER_LIMIT, ASSISTANT_HISTORY_LIMIT, ASSISTANT_QUESTION_LIMIT, type AssistantReply, type AssistantRequest } from "./shared";

const avatar = `<span class="assistant-avatar" aria-hidden="true">${uiIcon("sparkles", 22)}</span>`;

export function mountAssistant(onSessionExpired: () => void) {
  const root = document.createElement("aside");
  root.className = "assistant-widget";
  root.setAttribute("aria-label", "AI 助手");
  root.innerHTML = `
    <button class="assistant-launcher" type="button" aria-label="打开 AI 助手" title="打开 AI 助手" aria-expanded="false" aria-controls="assistant-panel">${avatar}</button>
    <section id="assistant-panel" class="assistant-panel" role="dialog" aria-labelledby="assistant-title" hidden>
      <header class="assistant-header">
        ${avatar}<div class="assistant-header-copy"><h2 id="assistant-title">AI 助手</h2><span>Workers AI · 导航与通用问答</span></div>
        <button class="assistant-action assistant-new" type="button" title="开始新对话">${uiIcon("refresh", 14)}<span>新对话</span></button>
        <button class="assistant-action assistant-close" type="button" aria-label="收起 AI 助手" title="收起 AI 助手">${uiIcon("close", 17)}</button>
      </header>
      <div class="assistant-scroll">
        <div class="assistant-welcome">
          <p>你想了解什么？</p>
          <div class="assistant-examples">
            <button type="button">Docker 容器和虚拟机有什么区别？</button>
            <button type="button">怎么导入浏览器书签？</button>
            <button type="button">导航里有 DNS 检测工具吗？</button>
          </div>
        </div>
        <div class="assistant-messages" role="log" aria-label="对话记录"></div>
      </div>
      <p class="assistant-status" role="status" hidden></p>
      <form class="assistant-composer">
        <label class="sr-only" for="assistant-question">输入问题</label>
        <textarea id="assistant-question" rows="2" maxlength="${ASSISTANT_QUESTION_LIMIT}" placeholder="输入问题（Enter 发送，Shift+Enter 换行）" required></textarea>
        <button class="primary-button assistant-send" type="submit" disabled aria-label="发送">${uiIcon("send", 15)}<span>发送</span></button>
      </form>
      <p class="assistant-disclosure">消息将发送至 Cloudflare Workers AI。</p>
    </section>`;

  const launcher = root.querySelector<HTMLButtonElement>(".assistant-launcher")!;
  const panel = root.querySelector<HTMLElement>(".assistant-panel")!;
  const close = root.querySelector<HTMLButtonElement>(".assistant-close")!;
  const welcome = root.querySelector<HTMLElement>(".assistant-welcome")!;
  const scroller = root.querySelector<HTMLElement>(".assistant-scroll")!;
  const messages = root.querySelector<HTMLElement>(".assistant-messages")!;
  const status = root.querySelector<HTMLElement>(".assistant-status")!;
  const form = root.querySelector<HTMLFormElement>(".assistant-composer")!;
  const input = root.querySelector<HTMLTextAreaElement>("#assistant-question")!;
  const send = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const listeners = new AbortController();
  const mobile = matchMedia("(max-width: 600px), (pointer: coarse)");
  const history: AssistantRequest["history"] = [];
  let activeRequest: AbortController | undefined;

  function setOpen(open: boolean) {
    panel.hidden = !open;
    launcher.hidden = open;
    launcher.setAttribute("aria-expanded", String(open));
    if (open) {
      updateViewport();
      (mobile.matches ? close : input).focus();
      scroller.scrollTop = scroller.scrollHeight;
    } else launcher.focus();
  }

  function updateViewport() {
    const viewport = window.visualViewport;
    if (!viewport || panel.hidden) return;
    const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    root.style.setProperty("--assistant-keyboard-inset", `${inset}px`);
    root.style.setProperty("--assistant-viewport-height", `${viewport.height}px`);
  }

  function setStatus(text: string, failed = false) {
    status.textContent = text;
    status.hidden = !text;
    status.classList.toggle("is-error", failed);
  }

  function updateComposer() {
    input.readOnly = !!activeRequest;
    send.disabled = !!activeRequest || !input.value.trim();
  }

  function addMessage(text: string, fromUser = false) {
    const bubble = document.createElement("article");
    bubble.className = `assistant-message${fromUser ? " is-user" : ""}`;
    bubble.setAttribute("aria-label", fromUser ? "你" : "AI 助手");
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    bubble.append(paragraph);
    messages.append(bubble);
    return bubble;
  }

  function reset() {
    activeRequest?.abort();
    activeRequest = undefined;
    history.length = 0;
    messages.replaceChildren();
    welcome.hidden = false;
    input.value = "";
    setStatus("");
    updateComposer();
  }

  launcher.addEventListener("click", () => setOpen(true));
  close.addEventListener("click", () => setOpen(false));
  root.querySelector<HTMLButtonElement>(".assistant-new")!.addEventListener("click", () => {
    reset();
    input.focus();
  });
  for (const button of welcome.querySelectorAll("button")) {
    button.addEventListener("click", () => {
      input.value = button.textContent ?? "";
      updateComposer();
      input.focus();
    });
  }
  input.addEventListener("input", updateComposer);
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!send.disabled) form.requestSubmit(send);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && !root.hidden && !panel.hidden) {
      event.preventDefault();
      setOpen(false);
    }
  }, { signal: listeners.signal });
  for (const event of ["resize", "scroll"]) window.visualViewport?.addEventListener(event, updateViewport, { signal: listeners.signal });
  window.addEventListener("pagehide", reset, { signal: listeners.signal });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const question = input.value.trim();
    if (!question || activeRequest) return;
    const request = new AbortController();
    activeRequest = request;
    const payload: AssistantRequest = { question, history };
    input.value = "";
    updateComposer();
    welcome.hidden = true;
    const pending = addMessage(question, true);
    setStatus("正在回复…");
    scroller.scrollTop = scroller.scrollHeight;

    try {
      const reply = await api<AssistantReply>("/api/admin/assistant/chat", { method: "POST", body: JSON.stringify(payload), signal: request.signal });
      if (activeRequest !== request) return;
      if (typeof reply.answer !== "string" || !reply.answer.trim() || !Array.isArray(reply.sites)) throw new Error("AI 回复格式有误，请重试。");
      const bubble = addMessage(reply.answer);
      for (const site of reply.sites) {
        if (!site || typeof site.title !== "string" || typeof site.category !== "string" || typeof site.url !== "string") continue;
        const url = URL.canParse(site.url) ? new URL(site.url) : null;
        if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) continue;
        const link = document.createElement("a");
        link.className = "assistant-site";
        link.href = url.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        const title = document.createElement("strong");
        title.textContent = site.title;
        const detail = document.createElement("span");
        detail.textContent = `${site.category} · ${url.hostname}`;
        link.append(title, detail);
        bubble.append(link);
      }
      history.push({ question, answer: reply.answer.slice(0, ASSISTANT_HISTORY_ANSWER_LIMIT) });
      if (history.length > ASSISTANT_HISTORY_LIMIT) history.shift();
      setStatus("");
      scroller.scrollTop = scroller.scrollHeight;
    } catch (caught) {
      if (activeRequest !== request) return;
      if (caught instanceof ApiError && caught.status === 401) {
        onSessionExpired();
        return;
      }
      pending.remove();
      welcome.hidden = history.length > 0;
      input.value = question;
      const raw = caught instanceof Error ? caught.message : "发送失败，请重试。";
      setStatus(raw.replace(/^\/api\/admin\/assistant\/chat（HTTP \d+）：/, ""), true);
    } finally {
      if (activeRequest === request) {
        activeRequest = undefined;
        updateComposer();
      }
    }
  });

  document.body.append(root);
  return {
    setBlocked(blocked: boolean) { root.hidden = blocked; },
    destroy() {
      reset();
      listeners.abort();
      root.remove();
    },
  };
}
