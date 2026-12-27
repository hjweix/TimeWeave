import { expect, test } from "vitest";
import { taskDescriptionPreview } from "./taskDescriptionPreview";

test("keeps readable text while removing Markdown display syntax and image targets", () => {
  const markdown = [
    "## 上线准备",
    "- [ ] 核对 **时间表**",
    "![图片](https://example.com/image.png)",
    "[查看清单](https://example.com/checklist)",
    "<!-- 内部注释 -->",
    "```shell",
    "echo 示意命令",
    "```",
  ].join("\n");
  expect(taskDescriptionPreview(markdown)).toBe("上线准备\n☐ 核对 时间表\n\n查看清单");
  expect(taskDescriptionPreview("![示意图](example.png)")).toBe("");
});

test("preserves line breaks, paragraphs and list markers", () => {
  expect(taskDescriptionPreview("第一行\r\n第二行\n\n* 项目一\n+ 项目二\n3) 第三步\n- [x] 完成"))
    .toBe("第一行\n第二行\n\n• 项目一\n• 项目二\n3. 第三步\n☑ 完成");
});
