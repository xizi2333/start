import { api, ApiError } from "./api";
import {
  TRANSFER_FILE_LIMIT, TRANSFER_PART_SIZE, transferPartCount, transferPartSize,
  type TransferPart, type TransferStatus,
} from "./file-transfer-shared";

export interface UploadDestination {
  id: string;
  name: string;
  folder: string;
  permanent: boolean;
}

export const transferApi = "/api/admin/files";
export const transferPath = (id: string) => `${transferApi}/${id}`;

export function filesFromDrop(transfer: Pick<DataTransfer, "items" | "files">) {
  const items = Array.from(transfer.items).filter((item) => item.kind === "file");
  const files: File[] = [];
  let skippedFolders = 0;
  for (const item of items) {
    const entryItem = item as DataTransferItem & { getAsEntry?(): FileSystemEntry | null };
    const entry = entryItem.getAsEntry?.() ?? entryItem.webkitGetAsEntry?.();
    if (entry?.isDirectory) {
      skippedFolders++;
      continue;
    }
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return { files: items.length ? files : Array.from(transfer.files), skippedFolders };
}

async function hash(blob: Blob) {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function uploadPart(path: string, blob: Blob, sha256: string, signal: AbortSignal, progress: (bytes: number) => void) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    const cancel = () => request.abort();
    request.open("PUT", path);
    request.setRequestHeader("content-type", "application/octet-stream");
    request.setRequestHeader("x-transfer-sha256", sha256);
    request.upload.onprogress = (event) => progress(event.loaded);
    request.onerror = () => reject(new ApiError("网络中断，请检查连接后继续上传。"));
    request.onabort = () => reject(signal.reason ?? new DOMException("上传已暂停。", "AbortError"));
    request.onloadend = () => signal.removeEventListener("abort", cancel);
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) { resolve(); return; }
      let failure: { error?: string; code?: string } | null;
      try { failure = JSON.parse(request.responseText); } catch { failure = null; }
      reject(new ApiError(failure?.error ?? "分片上传失败，请重试。", request.status, failure?.code));
    };
    signal.addEventListener("abort", cancel, { once: true });
    request.send(blob);
  });
}

async function retry<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try { return await operation(); }
    catch (caught) {
      if (attempt >= 2 || signal.aborted || !(caught instanceof ApiError)
          || (caught.status !== undefined && ![408, 429, 502, 503, 504].includes(caught.status) && caught.code !== "TRANSFER_BUSY")) throw caught;
      await new Promise<void>((resolve) => window.setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
}

export async function uploadTransfer(
  file: File,
  destination: UploadDestination,
  signal: AbortSignal,
  update: (bytes: number, text: string) => void,
  resumed?: TransferStatus,
) {
  if (file.size > TRANSFER_FILE_LIMIT) throw new Error("单文件最多 5 GiB。");
  if (resumed && file.size !== resumed.file.size) throw new Error("请选择与该任务相同大小的原文件。");
  const url = transferPath(destination.id);
  const state = await retry(() => api<TransferStatus>(transferApi, {
    method: "POST", body: JSON.stringify({ ...destination, size: file.size }), signal,
  }), signal);
  if (state.file.state === "ready") return;

  const count = transferPartCount(file.size);
  const slice = (n: number) => file.slice((n - 1) * TRANSFER_PART_SIZE, (n - 1) * TRANSFER_PART_SIZE + transferPartSize(file.size, n));
  const done = new Map<number, TransferPart>(state.parts.map((part) => [part.partNumber, part]));
  let confirmed = 0;
  if (done.size) {
    update(0, "正在校验已上传的分片…");
    for (const part of done.values()) {
      signal.throwIfAborted();
      if (await hash(slice(part.partNumber)) !== part.sha256) {
        throw new Error("所选文件与已上传内容不同，请重新选择原文件。");
      }
      confirmed += part.size;
    }
  }

  const pending = Array.from({ length: count }, (_, index) => index + 1).filter((n) => !done.has(n));
  const uploads = new AbortController();
  const partSignal = AbortSignal.any([signal, uploads.signal]);
  const sent = new Map<number, number>();
  const report = () => update(confirmed + [...sent.values()].reduce((sum, value) => sum + value, 0), "正在上传…");
  report();
  const uploadNext = async () => {
    for (const n of pendingIterator) {
      partSignal.throwIfAborted();
      const blob = slice(n);
      const sha256 = await hash(blob);
      await retry(() => {
        sent.delete(n);
        report();
        return uploadPart(`${url}/parts/${n}`, blob, sha256, partSignal, (loaded) => { sent.set(n, loaded); report(); });
      }, partSignal);
      sent.delete(n);
      confirmed += blob.size;
      report();
    }
  };
  const pendingIterator = pending.values();
  const run = () => uploadNext().catch((caught) => { uploads.abort(caught); throw caught; });
  const outcomes = await Promise.allSettled([run(), run()]);
  if (outcomes.some(({ status }) => status === "rejected")) throw partSignal.reason;
  signal.throwIfAborted();
  update(file.size, "正在确认文件…");
  await retry(() => api<TransferStatus>(`${url}/complete`, { method: "POST", body: "{}", signal }), signal);
}
