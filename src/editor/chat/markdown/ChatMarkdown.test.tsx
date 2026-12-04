import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ImagePreviewProvider } from "@/editor/chat/image/ExpandedImagePreview";
import { ChatMarkdown, isPlainStreamingMarkdown } from "./ChatMarkdown";

afterEach(() => cleanup());

beforeEach(() => {
  HTMLElement.prototype.hasPointerCapture = () => false;
  HTMLElement.prototype.setPointerCapture = () => undefined;
  HTMLElement.prototype.releasePointerCapture = () => undefined;
});

describe("ChatMarkdown", () => {
  it("opens links in a new browsing context", () => {
    const { container } = render(<ChatMarkdown text={"See the [porch](https://example.com/porch)."} />);
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://example.com/porch");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toContain("noopener");
  });

  it("highlights fenced blocks with language classes", () => {
    const { container } = render(<ChatMarkdown text={"```ts\nconst walls = 4;\n```"} />);
    expect(container.querySelector("pre")).toBeTruthy();
    expect(container.querySelector("pre")?.textContent).toContain("const walls = 4;");
    expect(container.querySelector("code.hljs, code[class*='language-']")).toBeTruthy();
  });

  it("renders sanitized raw HTML and strips scripts", () => {
    const { container } = render(
      <ChatMarkdown text={"<details><summary>More</summary>Oak porch</details><script>alert(1)</script>"} />,
    );
    expect(container.querySelector("details")).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();
    expect(container.innerHTML).not.toContain("alert(1)");
  });

  it("sets data-streaming while text is still arriving", () => {
    const { container } = render(<ChatMarkdown text="A south porch" streaming />);
    expect(container.querySelector(".chat-markdown")?.hasAttribute("data-streaming")).toBe(true);
  });

  it("keeps plain streaming prose off the Markdown parser path", () => {
    expect(isPlainStreamingMarkdown("A south porch is taking shape.")).toBe(true);
    expect(isPlainStreamingMarkdown("- South porch")).toBe(false);
    const { container } = render(<ChatMarkdown text="A south porch is taking shape." streaming />);
    expect(container.querySelector("p")?.textContent).toBe("A south porch is taking shape.");
  });

  it("renders frozen prefix and live tail together", () => {
    const { container } = render(<ChatMarkdown text={"Porch.\n\nSouth"} streaming />);
    expect(container.textContent).toContain("Porch.");
    expect(container.textContent).toContain("South");
  });

  it("opens a markdown picture in the centered preview", () => {
    render(
      <ImagePreviewProvider>
        <ChatMarkdown text={"![porch](https://example.com/porch.png)"} />
      </ImagePreviewProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "View porch" }));
    expect(document.querySelector("[data-hearth-picture-preview]")).toBeTruthy();
    expect(screen.getByRole("region", { name: "porch, zoomable picture" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close picture" }));
    expect(document.querySelector("[data-hearth-picture-preview]")).toBeNull();
  });

  it("renders headings, lists, quotes, and rules as structured elements", () => {
    const { container } = render(
      <ChatMarkdown
        text={"# Report\n\n## Status\n\n- White volumes\n- Recessed entry\n\n1. First\n2. Second\n\n> Note\n\n---\n\n| Metric | State |\n| --- | --- |\n| Walls | 19 |"}
      />,
    );
    const root = container.querySelector(".chat-markdown");
    expect(root?.querySelector("h1")?.textContent).toBe("Report");
    expect(root?.querySelector("h2")?.textContent).toBe("Status");
    expect(root?.querySelectorAll("ul li")).toHaveLength(2);
    expect(root?.querySelectorAll("ol li")).toHaveLength(2);
    expect(root?.querySelector("blockquote")?.textContent).toContain("Note");
    expect(root?.querySelector("hr")).toBeTruthy();
    expect(root?.querySelector("table")).toBeTruthy();
    expect(root?.querySelector("table")?.parentElement?.className).toContain("overflow-x-auto");
  });

  it("keeps GFM task-list classes for checkbox styling", () => {
    const { container } = render(<ChatMarkdown text={"- [ ] Walls\n- [x] Doors"} />);
    expect(container.querySelector("ul.contains-task-list")).toBeTruthy();
    expect(container.querySelectorAll("li.task-list-item")).toHaveLength(2);
  });
});
