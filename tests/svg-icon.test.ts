import {afterEach,describe,expect,it,vi} from "vitest";
import {svgIconPng} from "../src/svg-icon";
import {placeholderSvg} from "./icon-placeholder-fixture";

function setup(width=480,height=240,mode:"load"|"error"|"timeout"="load") {
  const draw=vi.fn(),canvas={width:0,height:0,getContext:()=>({drawImage:draw}),toBlob:(callback:(blob:Blob|null)=>void)=>callback(new Blob(["png"],{type:"image/png"}))};
  class FakeImage {naturalWidth=width;naturalHeight=height;onload:(()=>void)|null=null;onerror:(()=>void)|null=null;
    set src(_value:string){if(mode!=="timeout")queueMicrotask(()=>mode==="load"?this.onload?.():this.onerror?.());}}
  vi.stubGlobal("Image",FakeImage);vi.stubGlobal("document",{createElement:vi.fn((tag:string)=>{expect(tag).toBe("canvas");return canvas;})});
  const create=vi.spyOn(URL,"createObjectURL").mockReturnValue("blob:svg-test"),revoke=vi.spyOn(URL,"revokeObjectURL").mockImplementation(()=>{});
  return {canvas,draw,create,revoke};
}
const encoded=btoa('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240"/>');
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();vi.useRealTimers();});
describe("SVG 图标栅格化",()=>{
  it("只以 Blob 图片解码，按比例缩小到 256 像素并输出 PNG，释放临时 URL",async()=>{
    const t=setup();const png=await svgIconPng(encoded);expect(png.type).toBe("image/png");expect(png.size).toBeGreaterThan(0);
    expect(t.canvas.width).toBe(256);expect(t.canvas.height).toBe(128);expect(t.draw).toHaveBeenCalledTimes(1);expect(t.create.mock.calls[0][0]).toBeInstanceOf(Blob);expect(t.revoke).toHaveBeenCalledWith("blob:svg-test");
  });
  it("拒绝损坏、超限、解码失败和超大尺寸，错误路径同样释放 URL",async()=>{
    const t=setup(100000,100000);await expect(svgIconPng(encoded)).rejects.toThrow("尺寸");expect(t.draw).not.toHaveBeenCalled();expect(t.revoke).toHaveBeenCalledTimes(1);
    await expect(svgIconPng("invalid%base64")).rejects.toThrow("数据无效");await expect(svgIconPng("A".repeat(1400000))).rejects.toThrow("大小限制");
  });
  it("解码失败不生成 PNG",async()=>{
    const t=setup(48,46,"error");await expect(svgIconPng(encoded)).rejects.toThrow("无法解码");expect(t.draw).not.toHaveBeenCalled();expect(t.revoke).toHaveBeenCalledTimes(1);
  });
  it("解码最多等待 6 秒",async()=>{
    vi.useFakeTimers();const t=setup(48,46,"timeout");const operation=svgIconPng(encoded),check=expect(operation).rejects.toThrow("超时");await vi.advanceTimersByTimeAsync(6001);await check;expect(t.revoke).toHaveBeenCalledTimes(1);
  });
  it("占位模板在创建 Blob 图片和 Canvas 之前拒绝",async()=>{
    const t=setup();await expect(svgIconPng(btoa(placeholderSvg()))).rejects.toMatchObject({code:"ICON_NOT_FOUND",message:"未找到站点图标。"});
    expect(t.create).not.toHaveBeenCalled();expect(t.draw).not.toHaveBeenCalled();
  });
});
