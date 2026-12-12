import type { ChatConnection } from "@/lib/chat/chatTypes";
import type { DocumentChatResponse } from "@/lib/documentChat";
import {
  buildDocumentChatInstruction,
  editTools,
  parseDocumentChatReply,
} from "@/lib/liveDocument/documentChatTurn";
import { describeMissingInputs, resolveSkillInputs } from "@/lib/skillInputs";
import { apiRequest } from "@/services/apiClient";
import { skillClient } from "@/services/skillClient";
import {
  keepSkillsOnAtom,
  selectedSkillNamesAtom,
  skillInputDefsAtom,
  skillInputValuesAtom,
  skillsAtom,
  store,
} from "@/store";

/**
 * ChatPanel's connection for the Word add-in, over `POST /api/v1/word-addin/document-chat`.
 * One request per user message: the reply's edits become tool calls the user approves and
 * applies locally, and nothing is sent back after an apply (`continuesAfterTools: false`).
 * The next message carries what the user did with each edit. See
 * `lib/liveDocument/documentChatTurn.ts`.
 *
 * The skills in the composer's skill row go with every message, with their inputs
 * (`skillInputs`); the gateway assembles them into the system message as in regular chat. A
 * skill with a required input the user hasn't filled in stops the send with a message that
 * says which. Unless Settings' "Keep skills on" is set, the row clears once the reply has
 * come back, so the skills went with that message only, as in the web app.
 *
 * The composer's thinking level has no field on this endpoint, so it isn't sent.
 */
export const documentChatConnection: ChatConnection = {
  continuesAfterTools: false,
  async *send(request, signal) {
    const skills = store.get(selectedSkillNamesAtom);
    const { skillInputs, missing } = resolveSkillInputs(
      skills,
      store.get(skillInputDefsAtom),
      store.get(skillInputValuesAtom)
    );
    if (missing.length) {
      const catalog = store.get(skillsAtom);
      const titleOf = (name: string) => catalog.find((s) => s.name === name)?.title ?? name;
      yield { type: "error", message: describeMissingInputs(missing, titleOf) };
      return;
    }
    // apiRequest adds the /api/v1 prefix.
    const response = await apiRequest<DocumentChatResponse>("/word-addin/document-chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userInstruction: buildDocumentChatInstruction(request),
        ...(request.settings.modelId ? { model: request.settings.modelId } : {}),
        ...(skills.length ? { skills } : {}),
        ...(skillInputs ? { skillInputs } : {}),
      }),
      signal,
    });
    if (skills.length && !store.get(keepSkillsOnAtom)) skillClient.clearRow();
    const names = editTools(request.tools).map((tool) => tool.name);
    yield* parseDocumentChatReply(response.content, names);
  },
};
