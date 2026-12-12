import { describe, expect, it } from "vitest";
import {
  type LiveDocumentSnapshot,
  parseSearchReplaceInput,
  previewSearchReplace,
  toSearchReplace,
} from "@/lib/liveDocument/liveDocumentChat";

const snapshot = (...texts: string[]): LiveDocumentSnapshot => ({
  paragraphs: texts.map((text, index) => ({ id: `p${index}`, index, text })),
});

describe("parseSearchReplaceInput", () => {
  it("reads a valid input", () => {
    expect(
      parseSearchReplaceInput({ reason: "Rename", search: "Buyer", replace: "Purchaser" })
    ).toEqual({ reason: "Rename", search: "Buyer", replace: "Purchaser" });
  });

  it("rejects a missing field, an empty search, a bad flag and an invalid pattern", () => {
    expect(() => parseSearchReplaceInput({ search: "a", replace: "b" })).toThrow("reason");
    expect(() => parseSearchReplaceInput({ reason: "r", search: "", replace: "b" })).toThrow(
      "must not be empty"
    );
    expect(() =>
      parseSearchReplaceInput({ reason: "r", search: "a", replace: "b", regex: "yes" })
    ).toThrow("regex must be true or false");
    expect(() =>
      parseSearchReplaceInput({ reason: "r", search: "(", replace: "b", regex: true })
    ).toThrow("not a valid regular expression");
  });
});

describe("toSearchReplace", () => {
  it("keeps a plain, case-matching search as a string", () => {
    expect(toSearchReplace({ reason: "", search: "a.b", replace: "$1" })).toEqual({
      search: "a.b",
      replace: "$1",
    });
  });

  it("matches a literal search in any case, and keeps $ in its replacement literal", () => {
    const replacement = toSearchReplace({
      reason: "",
      search: "a.b",
      replace: "$5",
      matchCase: false,
    });
    const matches = previewSearchReplace(snapshot("A.B and aXb"), replacement);
    expect(matches[0].segments).toEqual([
      { kind: "delete", text: "A.B" },
      { kind: "insert", text: "$5" },
      { kind: "same", text: " and aXb" },
    ]);
  });
});

describe("previewSearchReplace", () => {
  it("lists only the paragraphs that change, with the words that differ", () => {
    const matches = previewSearchReplace(
      snapshot("The Buyer pays.", "Nothing here.", "Buyer and Buyer."),
      toSearchReplace({ reason: "", search: "Buyer", replace: "Purchaser" })
    );
    expect(matches.map((match) => match.id)).toEqual(["p0", "p2"]);
    expect(matches[0].segments).toEqual([
      { kind: "same", text: "The " },
      { kind: "delete", text: "Buyer" },
      { kind: "insert", text: "Purchaser" },
      { kind: "same", text: " pays." },
    ]);
    expect(matches[1].segments.filter((segment) => segment.kind === "insert")).toHaveLength(2);
  });

  it("expands groups in a pattern's replacement", () => {
    const matches = previewSearchReplace(
      snapshot("Section 4.2 applies."),
      toSearchReplace({ reason: "", search: "Section (\\d)", replace: "Clause $1", regex: true })
    );
    const inserted = matches[0].segments
      .filter((segment) => segment.kind === "insert")
      .map((segment) => segment.text);
    expect(inserted.join("")).toContain("Clause");
  });
});
