import { api } from "./api";
import { uiIcon } from "./ui-icons";
import { VPS_PRICE_CYCLES, VPS_SEARCH_CYCLES, type VpsPrice, type VpsProduct, type VpsStockOverview, type VpsStockStatus, type VpsWatch } from "./shared";

const endpoint = "/api/admin/vps-stock";
const stockLabels: Record<VpsStockStatus, string> = { in_stock: "有货", sold_out: "售罄", preorder: "可预订", unknown: "库存未知" };
const timeFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

function escape(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]!);
}

function priceLabel(price: VpsPrice | null) {
  return price ? price.currency + " " + price.amount + " / " + (VPS_PRICE_CYCLES[price.cycle] ?? price.cycle) : "价格未知";
}

function watchCard(watch: VpsWatch, emailReady: boolean) {
  const phase = watch.delivery?.status;
  const delivery = phase === "sent" ? "邮件已发出 · " + timeFormat.format(watch.delivery!.at)
    : phase === "failed" ? "邮件发送失败" : phase === "pending" ? "邮件待发送" : "暂无邮件记录";
  const checked = Math.max(watch.stockCheckedAt ?? 0, watch.checkedAt ?? 0);
  return `<article class="subscription-item" data-vps-id="${escape(watch.id)}">
    <div class="subscription-item-main">
      <div class="subscription-item-heading"><strong title="${escape(watch.name)}">${escape(watch.name)}</strong>
        <span class="subscription-status ${watch.active ? "is-active" : "is-inactive"}">${watch.active ? "监控中" : "已暂停"}</span>
      </div>
      <p>${escape(watch.merchant)} · ${stockLabels[watch.status]} · ${escape(priceLabel(watch.price))}</p>
      <p>${checked ? "套餐最近观测 " + escape(timeFormat.format(checked)) : "暂无套餐观测"} · ${escape(delivery)}</p>
      ${watch.priceError ? '<p class="vps-stock-error">' + escape(watch.priceError) + '</p>' : ""}
      ${watch.delivery?.error ? '<p class="vps-stock-error">' + escape(watch.delivery.error) + '</p>' : ""}
      ${watch.url ? '<a href="' + escape(watch.url) + '" target="_blank" rel="noopener noreferrer">打开商品页 ↗</a>' : ""}
    </div>
    <div class="subscription-item-actions">
      <button type="button" class="control-button" data-vps-edit="active" ${!watch.active && !emailReady ? "disabled" : ""}>${watch.active ? "暂停" : "恢复"}</button>
      <button type="button" class="control-button" data-vps-edit="price" aria-pressed="${watch.priceAlert}">涨价提醒：${watch.priceAlert ? "已开" : "已关"}</button>
      <button type="button" class="danger-control" data-vps-edit="delete">删除</button>
    </div>
  </article>`;
}

export function mountVpsStock(root: HTMLElement) {
  root.innerHTML = `<div class="vps-stock-toolbar">
      <p data-vps-health class="reminder-settings-copy" role="status">正在加载关注列表…</p>
      <button type="button" class="control-button" data-vps-refresh>${uiIcon("refresh", 14)}<span>刷新</span></button>
    </div>
    <p data-vps-error class="vps-stock-error" role="alert" hidden></p>
    <form data-search-form class="stack-form vps-stock-search">
      <div class="form-two">
        <label>商家<select name="merchant"><option value="">请选择商家</option></select></label>
        <label>计费周期<select name="cycle"><option value="">全部周期</option>
          ${VPS_SEARCH_CYCLES.map((cycle) => `<option value="${cycle}">${VPS_PRICE_CYCLES[cycle]}付</option>`).join("")}
        </select></label>
      </div>
      <label>套餐搜索<input name="query" type="search" maxlength="120" placeholder="输入名称可搜索全部商家" /></label>
      <div class="form-actions"><button type="submit" class="secondary-button" disabled>查找套餐</button></div>
      <p data-vps-search-status class="form-hint" role="status" hidden></p>
      <div class="vps-stock-results" data-vps-results hidden></div>
      <div class="form-actions" data-vps-selection hidden>
        <button type="button" class="primary-button" data-vps-add></button>
        <button type="button" class="control-button" data-vps-clear>清空选择</button>
      </div>
    </form>
    <div class="subscription-list" data-vps-watches></div>`;
  const get = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const form = get<HTMLFormElement>("form");
  const errors = get("[data-vps-error]");
  const results = get("[data-vps-results]");
  const list = get("[data-vps-watches]");
  const selection = get("[data-vps-selection]");
  const add = get<HTMLButtonElement>("[data-vps-add]");
  const merchant = get<HTMLSelectElement>('select[name="merchant"]');
  const cycle = get<HTMLSelectElement>('select[name="cycle"]');
  const query = get<HTMLInputElement>('input[name="query"]');
  const search = get<HTMLButtonElement>('button[type="submit"]');
  const searchStatus = get("[data-vps-search-status]");
  const selected = new Set<string>();
  let products: VpsProduct[] = [];
  let overview: VpsStockOverview | undefined;
  let busy = false;

  function refreshSearchButton() {
    search.disabled = busy || (!merchant.value && !query.value.trim());
  }

  function report(message = "") {
    errors.hidden = !message;
    errors.textContent = message;
  }

  function renderResults() {
    const activeIds = new Set(overview?.watches.map((watch) => watch.id));
    for (const id of activeIds) selected.delete(id);
    results.hidden = !products.length;
    results.innerHTML = products.map((product) => {
      const exists = activeIds.has(product.id);
      return `<label class="vps-stock-option"><input type="checkbox" value="${escape(product.id)}" ${exists ? "disabled" : ""} ${selected.has(product.id) ? "checked" : ""} />
        <span><strong>${escape(product.name)}</strong><small>${escape(product.merchant)} · ${stockLabels[product.status]} · ${escape(priceLabel(product.price))}${exists ? " · 已关注" : ""}</small></span></label>`;
    }).join("");
    renderSelection();
  }

  function renderSelection() {
    selection.hidden = !selected.size;
    add.textContent = "添加 " + selected.size + " 个套餐";
    add.disabled = busy || !overview?.storageReady || !overview.emailReady;
  }

  function show(data: VpsStockOverview) {
    overview = data;
    form.hidden = !data.storageReady;
    const health = get("[data-vps-health]");
    health.textContent = !data.storageReady ? "请先应用数据库迁移。"
      : !data.emailReady ? "请在提醒邮箱中启用 VPS 提醒并完成 Resend 配置后添加套餐。"
      : data.lastEventCheck ? "补货事件最近检查 " + timeFormat.format(data.lastEventCheck) : "补货提醒每分钟检查一次";
    list.innerHTML = data.watches.map((watch) => watchCard(watch, data.emailReady)).join("") ||
      (data.storageReady ? '<p class="reminder-settings-copy">还没有关注的套餐。</p>' : "");
    report(data.eventError ?? "");
    renderResults();
  }

  function errorMessage(caught: unknown) {
    return caught instanceof Error ? caught.message : "操作失败，请重试。";
  }

  async function act(control: HTMLButtonElement, task: () => Promise<void>) {
    if (busy) return;
    busy = true;
    control.disabled = true;
    refreshSearchButton();
    report();
    renderSelection();
    try { await task(); }
    catch (caught) { report(errorMessage(caught)); }
    finally {
      busy = false;
      control.disabled = false;
      refreshSearchButton();
      renderSelection();
    }
  }

  const refresh = get<HTMLButtonElement>("[data-vps-refresh]");
  refresh.addEventListener("click", () => void act(refresh, async () => show(await api<VpsStockOverview>(endpoint))));
  merchant.addEventListener("change", refreshSearchButton);
  query.addEventListener("input", refreshSearchButton);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const keyword = query.value.trim();
    if (!merchant.value && !keyword) return;
    const filters = new URLSearchParams();
    if (merchant.value) filters.set("merchant", merchant.value);
    if (keyword) filters.set("q", keyword);
    if (cycle.value) filters.set("cycle", cycle.value);
    void act(search, async () => {
      const found = await api<{ products: VpsProduct[]; truncated: boolean }>(endpoint + "/products?" + filters);
      products = found.products;
      searchStatus.hidden = false;
      searchStatus.textContent = found.truncated ? `按原币标价升序显示前 ${products.length} 个套餐`
        : products.length ? `找到 ${products.length} 个套餐 · 按原币标价升序` : "没有匹配的套餐。";
      renderResults();
    });
  });
  results.addEventListener("change", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.checked && selected.size >= 20) {
      input.checked = false;
      report("一次最多添加 20 个套餐。");
      return;
    }
    if (input.checked) selected.add(input.value);
    else selected.delete(input.value);
    renderSelection();
  });
  get("[data-vps-clear]").addEventListener("click", () => { selected.clear(); renderResults(); });
  add.addEventListener("click", () => void act(add, async () => {
    const data = await api<VpsStockOverview>(endpoint + "/watches", {
      method: "POST", body: JSON.stringify({ productIds: [...selected], active: true }),
    });
    selected.clear();
    show(data);
    refresh.focus();
  }));
  list.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-vps-edit]");
    const id = button?.closest<HTMLElement>("[data-vps-id]")?.dataset.vpsId;
    const watch = overview?.watches.find((item) => item.id === id);
    if (!button || !watch) return;
    const action = button.dataset.vpsEdit;
    if (action === "delete" && !confirm("删除此套餐的关注？")) return;
    const options = action === "delete" ? { method: "DELETE" } : {
      method: "PUT",
      body: JSON.stringify({ active: action === "active" ? !watch.active : watch.active, priceAlert: action === "price" ? !watch.priceAlert : watch.priceAlert }),
    };
    void act(button, async () => {
      show(await api<VpsStockOverview>(endpoint + "/watches/" + encodeURIComponent(watch.id), options));
      const card = [...list.querySelectorAll<HTMLElement>("[data-vps-id]")].find((item) => item.dataset.vpsId === watch.id);
      (card?.querySelector<HTMLButtonElement>('[data-vps-edit="' + action + '"]') ?? refresh).focus();
    });
  });

  form.hidden = true;
  void act(refresh, async () => show(await api<VpsStockOverview>(endpoint)));
  void api<{ merchants: { id: string; name: string }[] }>(endpoint + "/merchants").then(({ merchants }) => {
    for (const item of merchants) merchant.add(new Option(item.name, item.id));
  }).catch(() => {
    searchStatus.hidden = false;
    searchStatus.textContent = "商家列表暂不可用，仍可按套餐名称搜索。";
  });
}
