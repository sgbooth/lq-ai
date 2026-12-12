import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/apiClient", () => ({ apiRequest: vi.fn() }));

import type { ChatEvent, ChatRequest } from "@/lib/chat/chatTypes";
import { OPEN_DOCUMENT_VALUE } from "@/lib/skillInputs";
import { apiRequest } from "@/services/apiClient";
import { documentChatConnection } from "@/services/documentChatConnection";
import {
  keepSkillsOnAtom,
  resetStoreForTests,
  selectedSkillNamesAtom,
  skillInputDefsAtom,
  skillInputValuesAtom,
  skillsAtom,
  store,
} from "@/store";

const request: ChatRequest = {
  domainId: "word-document",
  messages: [{ id: "u1", role: "user", parts: [{ type: "text", content: "Review it" }] }],
  settings: { modelId: "haiku-4-5" },
  subject: { domain: null, document: { blocks: [{ id: "a1", text: "Clause one." }] } },
  items: [],
  tools: [],
};

const collect = async () => {
  const events: ChatEvent[] = [];
  for await (const event of documentChatConnection.send(request, new AbortController().signal))
    events.push(event);
  return events;
};

const sentBody = () => JSON.parse(String(vi.mocked(apiRequest).mock.calls[0][1]?.body));

describe("documentChatConnection", () => {
  beforeEach(() => {
    resetStoreForTests();
    vi.mocked(apiRequest).mockReset();
    vi.mocked(apiRequest).mockResolvedValue({ content: "Done.", citations: [] });
  });

  it("sends no skill fields when the row is empty", async () => {
    await collect();
    const body = sentBody();
    expect(body.model).toBe("haiku-4-5");
    expect(body).not.toHaveProperty("skills");
    expect(body).not.toHaveProperty("skillInputs");
  });

  it("sends the row's skills with their inputs, the open document filling a document input", async () => {
    store.set(selectedSkillNamesAtom, ["nda-review"]);
    store.set(skillInputDefsAtom, {
      "nda-review": [
        { name: "document", type: "document", required: true },
        { name: "party", type: "text", required: true },
      ],
    });
    store.set(skillInputValuesAtom, { "nda-review": { party: "Acme" } });

    expect(await collect()).toEqual([{ type: "text", delta: "Done." }]);
    expect(sentBody()).toMatchObject({
      skills: ["nda-review"],
      skillInputs: { "nda-review": { document: OPEN_DOCUMENT_VALUE, party: "Acme" } },
    });
  });

  it("clears the skill row once answered, unless Keep skills on is set", async () => {
    store.set(selectedSkillNamesAtom, ["plain"]);
    store.set(skillInputValuesAtom, { plain: { note: "x" } });
    await collect();
    expect(store.get(selectedSkillNamesAtom)).toEqual([]);
    expect(store.get(skillInputValuesAtom)).toEqual({});

    store.set(keepSkillsOnAtom, true);
    store.set(selectedSkillNamesAtom, ["plain"]);
    await collect();
    expect(store.get(selectedSkillNamesAtom)).toEqual(["plain"]);
  });

  it("keeps the skill row when the request fails", async () => {
    vi.mocked(apiRequest).mockRejectedValue(new Error("502"));
    store.set(selectedSkillNamesAtom, ["plain"]);
    await expect(collect()).rejects.toThrow("502");
    expect(store.get(selectedSkillNamesAtom)).toEqual(["plain"]);
  });

  it("stops before sending when a required input is empty, naming the skill by its title", async () => {
    store.set(skillsAtom, [
      { name: "nda-review", version: "1", scope: "builtin", title: "NDA Review" },
    ]);
    store.set(selectedSkillNamesAtom, ["nda-review"]);
    store.set(skillInputDefsAtom, {
      "nda-review": [{ name: "party", type: "text", required: true }],
    });

    expect(await collect()).toEqual([
      {
        type: "error",
        message: "NDA Review needs party. Click the skill to fill them in.",
      },
    ]);
    expect(apiRequest).not.toHaveBeenCalled();
    expect(store.get(selectedSkillNamesAtom)).toEqual(["nda-review"]);
  });
});
