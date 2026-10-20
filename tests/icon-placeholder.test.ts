import {describe,expect,it} from "vitest";
import {isIconPlaceholder} from "../src/icon-placeholder";
import {iconFromLink,providerIconSite} from "../src/icon-url";
import {placeholderSvg} from "./icon-placeholder-fixture";
const check=(source:string)=>isIconPlaceholder(new TextEncoder().encode(source));
describe("第三方占位图识别",()=>{
  it("识别实际灰底字母模板及空白、引号、颜色缩写变化",()=>{
    for(const letter of ["G","A","7"])expect(check(placeholderSvg(letter))).toBe(true);
    expect(check(placeholderSvg().replaceAll('"',"'").replace("#cccccc","#ccc").replace("#000000","#000").replace(/\n\s*/g,""))).toBe(true);
  });
  it("不把正常字母 Logo、图形 SVG 或 HTML 当作占位模板",()=>{
    for(const source of [placeholderSvg("GO"),placeholderSvg().replace('width="100"','width="48"'),placeholderSvg().replace("#cccccc","#ffffff"),placeholderSvg().replace("</svg>",'<path d="M0 0h10v10z"/></svg>'),'<svg xmlns="http://www.w3.org/2000/svg"><text>G</text></svg>',"<html>G</html>"])expect(check(source)).toBe(false);
  });
  it("仅识别本站所用图标服务的固定来源链接",()=>{
    expect(providerIconSite("https://www.faviconextractor.com/favicon/go.sssc.nyc.mn?larger=true")).toBe("https://go.sssc.nyc.mn/");
    expect(providerIconSite("https://a.favicon.im/chatgpt.com?larger=true&throw-error-on-404=true")).toBe("https://chatgpt.com/");
    expect(providerIconSite("https://favicon.vemetric.com/chatgpt.com?size=128&format=png")).toBe("https://chatgpt.com/");
    for(const value of ["🌐","/icons/0123456789abcdef0123456789abcdef","https://other.example/favicon/site.example","https://www.faviconextractor.com/favicon/site.example%2Fevil","https://a.favicon.im/site.example%2Fevil","https://a.favicon.im/path/site.example","https://user:pass@a.favicon.im/site.example"])expect(providerIconSite(value)).toBeNull();
  });
  it("统一使用 Vemetric 的固定图片格式及尺寸，只发送域名",()=>{
    for(const url of ["https://chatgpt.com/private?q=secret","chatgpt.com","http://chatgpt.com:8080/path"])
      expect(iconFromLink(url)).toBe("https://favicon.vemetric.com/chatgpt.com?size=128&format=png");
    for(const url of ["file:///etc/passwd","javascript:alert(1)","not a domain"])expect(iconFromLink(url)).toBe("");
  });
});
