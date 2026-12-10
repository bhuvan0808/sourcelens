import { describe, expect, it } from "vitest";

import { recordSentence, recordText } from "@/components/answer/record";

const NBSP = "\u00a0";

describe("recordText", () => {
  it("keeps the run time's number and unit together", () => {
    const text = recordText({ statements: 1, passages: 1, removed: 0 }, 5_300);
    expect(text).toBe(`1 statement checked against 1 passage · 0 removed · 5.3${NBSP}s`);
  });

  it("also for times of a minute or more", () => {
    const text = recordText({ statements: 5, passages: 4, removed: 2 }, 75_000);
    expect(text).toBe(
      `5 statements checked against 4 passages · 2 removed · 1${NBSP}min${NBSP}15${NBSP}s`,
    );
  });

  it("leaves the time out when it is unknown", () => {
    expect(recordText({ statements: 2, passages: 1, removed: 0 }, null)).toBe(
      "2 statements checked against 1 passage · 0 removed",
    );
  });
});

describe("recordSentence", () => {
  it("reads the time with plain spaces, for screen readers", () => {
    expect(recordSentence({ statements: 1, passages: 1, removed: 0 }, 5_300)).toBe(
      "1 statement checked against 1 passage, 0 removed, in 5.3 s.",
    );
  });
});
