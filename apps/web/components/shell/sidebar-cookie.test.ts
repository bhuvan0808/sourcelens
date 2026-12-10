import { describe, expect, it } from "vitest";

import {
  readSidebarCookie,
  SIDEBAR_COOKIE_MAX_AGE,
  sidebarCookieString,
  sidebarOpenFromCookie,
} from "./sidebar-cookie";

describe("sidebar cookie", () => {
  it("is open unless it says closed", () => {
    expect(sidebarOpenFromCookie(undefined)).toBe(true);
    expect(sidebarOpenFromCookie(null)).toBe(true);
    expect(sidebarOpenFromCookie("open")).toBe(true);
    expect(sidebarOpenFromCookie("something")).toBe(true);
    expect(sidebarOpenFromCookie("closed")).toBe(false);
  });

  it("finds its value among other cookies", () => {
    expect(readSidebarCookie("")).toBeNull();
    expect(readSidebarCookie("a=1; b=2")).toBeNull();
    expect(readSidebarCookie("a=1; sl-sidebar=closed; b=2")).toBe("closed");
    expect(readSidebarCookie("sl-sidebar=open")).toBe("open");
    expect(readSidebarCookie("xsl-sidebar=closed")).toBeNull();
  });

  it("writes a year-long, site-wide, SameSite=Lax cookie", () => {
    expect(sidebarCookieString(false, false)).toBe(
      `sl-sidebar=closed; Path=/; Max-Age=${SIDEBAR_COOKIE_MAX_AGE}; SameSite=Lax`,
    );
    expect(sidebarCookieString(true, true)).toBe(
      `sl-sidebar=open; Path=/; Max-Age=${SIDEBAR_COOKIE_MAX_AGE}; SameSite=Lax; Secure`,
    );
    expect(SIDEBAR_COOKIE_MAX_AGE).toBe(31_536_000);
  });
});
