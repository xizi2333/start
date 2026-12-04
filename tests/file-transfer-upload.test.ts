import { afterEach, describe, expect, it, vi } from "vitest";
import { TRANSFER_PART_SIZE, type TransferStatus } from "../src/file-transfer-shared";
import { filesFromDrop, uploadTransfer } from "../src/file-transfer-upload";

const destination = { id: "1".repeat(32), name: "movie.mp4", folder: "", permanent: true };
const prefix = new Uint8Array(TRANSFER_PART_SIZE);
const tail = new Uint8Array([71, 12, 230]);

it("拖入文件夹时跳过目录占位，保留同批有效文件和真正的空文件", () => {
  const folderPlaceholder = new File([], "漫画前10章最终版");
  const empty = new File([], "empty.txt");
  const image = new File([tail], "图.png");
  const items = [
    { kind: "file", webkitGetAsEntry: () => ({ isDirectory: true }), getAsFile: () => folderPlaceholder },
    { kind: "file", webkitGetAsEntry: () => ({ isDirectory: false }), getAsFile: () => empty },
    { kind: "file", getAsFile: () => image },
  ];
  const drop = { items, files: [folderPlaceholder, empty, image] } as unknown as Pick<DataTransfer, "items" | "files">;
  expect(filesFromDrop(drop)).toEqual({ files: [empty, image], skippedFolders: 1 });
  expect(filesFromDrop({ ...drop, items: [] as unknown as DataTransferItemList, files: [image] as unknown as FileList }))
    .toEqual({ files: [image], skippedFolders: 0 });
});

async function fixture() {
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", prefix)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const state: TransferStatus = {
    file: { ...destination, size: prefix.length + tail.length, state: "uploading", createdAt: 0, expiresAt: null, shareExpiresAt: null, shareUrl: null },
    parts: [{ partNumber: 1, size: prefix.length, sha256 }],
  };
  const calls: Array<{ path: string; body: Blob; sha256: string }> = [];
  const fetch = vi.fn(async (path: string) => Response.json(path.endsWith("/complete")
    ? { ...state, file: { ...state.file, state: "ready" } } : state));
  class MockXHR {
    upload: { onprogress?: (event: { loaded: number }) => void } = {};
    status = 0;
    responseText = "";
    onload?: () => void;
    onloadend?: () => void;
    onerror?: () => void;
    path = "";
    sha256 = "";
    open(_method: string, path: string) { this.path = path; }
    setRequestHeader(name: string, value: string) { if (name === "x-transfer-sha256") this.sha256 = value; }
    send(body: Blob) {
      calls.push({ path: this.path, body, sha256: this.sha256 });
      this.upload.onprogress?.({ loaded: body.size });
      queueMicrotask(() => {
        if (calls.length === 1) this.onerror?.();
        else { this.status = 200; this.onload?.(); }
        this.onloadend?.();
      });
    }
  }
  vi.stubGlobal("XMLHttpRequest", MockXHR);
  vi.stubGlobal("window", { setTimeout: queueMicrotask });
  vi.stubGlobal("fetch", fetch);
  return { calls, fetch, state };
}

describe("浏览器文件续传", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("校验已传分片，只重试失败的原始分片，然后完成任务", async () => {
    const { calls, fetch, state } = await fixture();
    const file = new File([prefix, tail], destination.name, { type: "video/mp4" });
    const update = vi.fn();
    await uploadTransfer(file, destination, new AbortController().signal, update, state);
    expect(calls.map(({ path }) => path)).toEqual([
      `/api/admin/files/${destination.id}/parts/2`, `/api/admin/files/${destination.id}/parts/2`,
    ]);
    expect(new Uint8Array(await calls[1].body.arrayBuffer())).toEqual(tail);
    expect(calls[1].sha256).toBe(calls[0].sha256);
    expect(update).toHaveBeenLastCalledWith(file.size, "正在确认文件…");
    expect(fetch.mock.calls.map(([path]) => path)).toEqual(["/api/admin/files", `/api/admin/files/${destination.id}/complete`]);
  });

  it("拒绝大小相同但已确认分片不同的文件", async () => {
    const { calls, fetch, state } = await fixture();
    const different = prefix.slice();
    different[0] = 230;
    const file = new File([different, tail], destination.name);
    await expect(uploadTransfer(file, destination, new AbortController().signal, () => {}, state)).rejects.toThrow("所选文件与已上传内容不同");
    expect(calls).toHaveLength(0);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
