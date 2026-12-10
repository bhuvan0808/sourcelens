import { randomUUID } from "node:crypto";
import { Folder } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { cleanFolderName, sortFoldersByName, toFolder } from "./folders.js";

describe("cleanFolderName", () => {
  it("trims and turns runs of white space and control characters into one space", () => {
    expect(cleanFolderName("  Contracts  ")).toBe("Contracts");
    expect(cleanFolderName("Q1\nreports\t\t2026")).toBe("Q1 reports 2026");
    expect(cleanFolderName("a\u0000b\u007fc\u0085d")).toBe("a b c d");
    expect(cleanFolderName("Tax   returns")).toBe("Tax returns");
  });

  it("leaves nothing of a name made only of spaces and control characters", () => {
    expect(cleanFolderName("   ")).toBe("");
    expect(cleanFolderName("\u0001\u0002\n")).toBe("");
  });

  it("replaces lone surrogates, which Postgres refuses, and keeps paired ones", () => {
    expect(cleanFolderName("a\ud800b")).toBe("a�b");
    expect(cleanFolderName("b\udc00")).toBe("b�");
    expect(cleanFolderName("Trips \u{1F30D}")).toBe("Trips \u{1F30D}");
  });

  it("composes accents, so names that look the same are stored the same", () => {
    expect(cleanFolderName("Résumé")).toBe("Résumé");
  });
});

function folder(name: string, createdAt = "2026-12-10T10:00:00.000Z", id = randomUUID()): Folder {
  return { id, name, createdAt, documentCount: 0 };
}

describe("sortFoldersByName", () => {
  it("orders by name as people read it: case ignored, numbers by value", () => {
    const names = ["folder 10", "b folder", "Folder 2", "A folder", "Ärger"];
    const sorted = sortFoldersByName(names.map((n) => folder(n))).map((f) => f.name);
    expect(sorted).toEqual(["A folder", "Ärger", "b folder", "Folder 2", "folder 10"]);
  });

  it("breaks ties between names that compare equal by creation time, then id", () => {
    const older = folder("Resume", "2026-12-01T10:00:00.000Z");
    const newer = folder("Résumé", "2026-12-02T10:00:00.000Z");
    expect(sortFoldersByName([newer, older]).map((f) => f.id)).toEqual([older.id, newer.id]);

    const first = folder(
      "Same",
      "2026-12-01T10:00:00.000Z",
      "00000000-0000-4000-8000-000000000001",
    );
    const second = folder(
      "same",
      "2026-12-01T10:00:00.000Z",
      "00000000-0000-4000-8000-000000000002",
    );
    expect(sortFoldersByName([second, first]).map((f) => f.id)).toEqual([first.id, second.id]);
  });

  it("does not change the list it is given", () => {
    const list = [folder("b"), folder("a")];
    sortFoldersByName(list);
    expect(list.map((f) => f.name)).toEqual(["b", "a"]);
  });
});

describe("toFolder", () => {
  it("maps a row to the shared shape with a UTC timestamp", () => {
    const id = randomUUID();
    // PostgREST renders timestamptz with an offset; the shared schema wants "Z".
    const value = toFolder({ id, name: "Contracts", created_at: "2026-12-10T08:30:00+00:00" }, 3);
    expect(value).toEqual({
      id,
      name: "Contracts",
      createdAt: "2026-12-10T08:30:00.000Z",
      documentCount: 3,
    });
    expect(Folder.parse(value)).toEqual(value);
  });
});
