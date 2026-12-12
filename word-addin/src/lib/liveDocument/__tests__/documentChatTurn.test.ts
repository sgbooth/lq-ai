import { describe, expect, it } from "vitest";
import type { ChatRequest } from "@/lib/chat/chatTypes";
import {
  buildDocumentChatInstruction,
  EDIT_FENCE,
  parseDocumentChatReply,
} from "@/lib/liveDocument/documentChatTurn";

const request = (overrides: Partial<ChatRequest> = {}): ChatRequest => ({
  domainId: "word-document",
  messages: [{ id: "u1", role: "user", parts: [{ type: "text", content: "Fix the typo" }] }],
  settings: { modelId: "smart" },
  subject: {
    domain: null,
    document: { blocks: [{ id: "a1f3", text: "Teh notice period", ref: "§6" }] },
  },
  items: [],
  tools: [
    { name: "read_document", description: "Read", inputSchema: { type: "object" } },
    {
      name: "propose_document_edits",
      description: "Propose",
      inputSchema: { type: "object" },
      needsApproval: true,
    },
  ],
  ...overrides,
});

const fence = (json: string) => "```" + EDIT_FENCE + "\n" + json + "\n```";

describe("buildDocumentChatInstruction", () => {
  it("keeps the keys the backend's system prompt names, with the document as paragraphs", () => {
    const parsed = JSON.parse(buildDocumentChatInstruction(request()));
    expect(Object.keys(parsed)).toEqual([
      "input_schema",
      "citations_schema",
      "output_schema",
      "input",
    ]);
    expect(parsed.input.instruction).toBe("Fix the typo");
    expect(parsed.input.paragraphs).toEqual([
      { paragraphId: "a1f3", text: "Teh notice period", ref: "§6" },
    ]);
    expect(parsed.input.conversation).toBeUndefined();
  });

  it("offers only the tools that need approval", () => {
    const parsed = JSON.parse(buildDocumentChatInstruction(request()));
    expect(parsed.output_schema.edit_formats.map((tool: { name: string }) => tool.name)).toEqual([
      "propose_document_edits",
    ]);
  });

  it("sends earlier turns with each edit and what the user did with it", () => {
    const parsed = JSON.parse(
      buildDocumentChatInstruction(
        request({
          messages: [
            { id: "u0", role: "user", parts: [{ type: "text", content: "Fix it" }] },
            {
              id: "a0",
              role: "assistant",
              parts: [
                { type: "text", content: "One fix." },
                {
                  type: "tool-call",
                  id: "c1",
                  name: "propose_document_edits",
                  input: { reason: "typo" },
                  state: "complete",
                  output: { applied: true },
                },
              ],
            },
            { id: "u1", role: "user", parts: [{ type: "text", content: "Thanks" }] },
          ],
        })
      )
    );
    expect(parsed.input.instruction).toBe("Thanks");
    expect(parsed.input.conversation).toEqual([
      { role: "user", text: "Fix it" },
      {
        role: "assistant",
        text: "One fix.",
        edits: [
          {
            tool: "propose_document_edits",
            input: { reason: "typo" },
            outcome: "applied by the user",
          },
        ],
      },
    ]);
  });

  it("sends files the user added as text", () => {
    const parsed = JSON.parse(
      buildDocumentChatInstruction(
        request({ items: [{ id: "f1", kind: "file", label: "Letter.txt", text: "Dear" }] })
      )
    );
    expect(parsed.input.files).toEqual([{ name: "Letter.txt", text: "Dear" }]);
  });
});

describe("parseDocumentChatReply", () => {
  const tools = ["propose_document_edits"];

  it("returns plain text when there are no edits", () => {
    expect(parseDocumentChatReply("It is a lease.", tools)).toEqual([
      { type: "text", delta: "It is a lease." },
    ]);
  });

  it("turns each edit block into a tool call and takes it out of the text", () => {
    const input = { reason: "typo", operations: [{ kind: "replace", paragraph: "a1f3" }] };
    const events = parseDocumentChatReply(
      `One fix.\n\n${fence(JSON.stringify({ tool: "propose_document_edits", input }))}`,
      tools
    );
    expect(events[0]).toEqual({ type: "text", delta: "One fix." });
    expect(events[1]).toMatchObject({ type: "tool-call", name: "propose_document_edits", input });
    expect(events).toHaveLength(2);
  });

  it("accepts an edit whose input fields sit beside the tool name", () => {
    const events = parseDocumentChatReply(
      fence(JSON.stringify({ tool: "propose_document_edits", reason: "typo", operations: [] })),
      tools
    );
    expect(events).toEqual([
      expect.objectContaining({
        type: "tool-call",
        name: "propose_document_edits",
        input: { reason: "typo", operations: [] },
      }),
    ]);
  });

  it("reports a block it can't read instead of dropping it", () => {
    const events = parseDocumentChatReply(`Fix.\n${fence("{not json")}`, tools);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "text" });
    expect((events[0] as { delta: string }).delta).toContain("its JSON could not be read");
  });

  it("reports a block naming a tool it doesn't offer", () => {
    const events = parseDocumentChatReply(
      fence(JSON.stringify({ tool: "delete_everything", input: {} })),
      tools
    );
    expect(events).toEqual([
      {
        type: "text",
        delta: '> An edit could not be shown: there is no tool "delete_everything".',
      },
    ]);
  });
});
