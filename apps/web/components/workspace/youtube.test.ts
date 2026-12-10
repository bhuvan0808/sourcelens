import { describe, expect, it } from "vitest";

import {
  formatTimestamp,
  leadingTimestamp,
  safeExternalUrl,
  youtubeEmbedUrl,
} from "@/components/workspace/youtube";

describe("leadingTimestamp", () => {
  it("reads [m:ss] at the start", () => {
    expect(leadingTimestamp("[0:42] The board met in March.")).toBe(42);
    expect(leadingTimestamp("[12:05] text")).toBe(725);
    expect(leadingTimestamp("  [1:00] leading spaces")).toBe(60);
  });

  it("reads [h:mm:ss] at the start", () => {
    expect(leadingTimestamp("[1:02:05] later")).toBe(3725);
    expect(leadingTimestamp("[0:00:09] early")).toBe(9);
  });

  it("accepts minutes past an hour in the short form", () => {
    expect(leadingTimestamp("[75:30] long talk")).toBe(4530);
  });

  it("ignores text that does not begin with a timestamp", () => {
    expect(leadingTimestamp("The board met at [0:42].")).toBeNull();
    expect(leadingTimestamp("")).toBeNull();
    expect(leadingTimestamp("[a:bc] no")).toBeNull();
    expect(leadingTimestamp("(0:42) round brackets")).toBeNull();
    expect(leadingTimestamp("[42] no colon")).toBeNull();
  });

  it("rejects out-of-range fields", () => {
    expect(leadingTimestamp("[1:75] bad seconds")).toBeNull();
    expect(leadingTimestamp("[1:60:00] bad minutes")).toBeNull();
    expect(leadingTimestamp("[1:00:60] bad seconds")).toBeNull();
  });
});

describe("formatTimestamp", () => {
  it("formats minutes and hours", () => {
    expect(formatTimestamp(0)).toBe("0:00");
    expect(formatTimestamp(65)).toBe("1:05");
    expect(formatTimestamp(3725)).toBe("1:02:05");
    expect(formatTimestamp(-3)).toBe("0:00");
  });
});

describe("youtubeEmbedUrl", () => {
  it("builds a nocookie embed with an optional start", () => {
    expect(youtubeEmbedUrl("dQw4w9WgXcQ")).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0",
    );
    expect(youtubeEmbedUrl("dQw4w9WgXcQ", 725)).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&start=725",
    );
    expect(youtubeEmbedUrl("dQw4w9WgXcQ", 0)).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0",
    );
  });

  it("refuses anything that is not a video id", () => {
    expect(youtubeEmbedUrl("../../evil")).toBeNull();
    expect(youtubeEmbedUrl("short")).toBeNull();
    expect(youtubeEmbedUrl("dQw4w9WgXcQ?x=1")).toBeNull();
  });
});

describe("safeExternalUrl", () => {
  it("keeps http and https only", () => {
    expect(safeExternalUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeExternalUrl("http://example.com")).toBe("http://example.com/");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal attack string, not a template.
    expect(safeExternalUrl("javascript:alert('${1}')")).toBeNull();
    expect(safeExternalUrl("data:text/html,hi")).toBeNull();
    expect(safeExternalUrl("not a url")).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
  });
});
