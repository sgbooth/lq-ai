import type { JxmlComment } from "@/lib/docx/docxTypes";
import {
  type CommentedDocument,
  type DiffSegment,
  type DocumentOperation,
  type DocumentParagraph,
  occurrencesOf,
  paragraphReferences,
  resolveReference,
  type SearchReplace,
} from "@/lib/docx/docxDocumentEdits";
import { findTextEdits } from "@/lib/docx/docxTrackedEdits";
import { defineTool, type JsonSchema } from "@/lib/chat/chatTypes";
import { assignParagraphIds, type ModelDocument } from "@/lib/liveDocument/modelDocument";

//* Live document chat: what lets a chat in the add-in edit the open Word document as tracked
// changes. The document is a list of paragraphs, each with an id that survives edits around
// it (modelDocument.ts), which is what the model names paragraphs by. All three tools run in
// the add-in. The edit tool needs the user's approval, which the chat panel asks for.
// Every request and every tool result carries the whole model document.

/** The open document as read: paragraphs in order, with ids, and the comment threads. */
export type LiveDocumentSnapshot = {
  paragraphs: Array<{
    /** What the model calls the paragraph; kept while its text is unchanged. */
    id: string;
    index: number;
    text: string;
    /** The number Word shows for a list paragraph, with its parents: "§6.a.(i)". */
    ref?: string;
    /** The paragraph already holds tracked insertions or deletions. */
    revisions?: boolean;
    /** Set for a paragraph inside a table: which table (in document order), row and cell. */
    cell?: { table: number; row: number; cell: number };
  }>;
  /** One entry per comment thread, in the order Word stores them; replies sit under theirs. */
  comments?: SnapshotComment[];
  /** Comments that couldn't be read or placed. */
  commentWarnings?: string[];
};

type SnapshotComment = {
  id: string;
  /** The paragraph the commented text starts in, and where it ends when that differs. */
  paragraph?: number;
  lastParagraph?: number;
  /** The commented text, clipped. Absent for a comment on a point. */
  quote?: string;
  author?: string;
  date?: string;
  text: string;
  resolved?: boolean;
  replies?: Array<{ author?: string; date?: string; text: string }>;
};

const QUOTE_CHARS = 500;

// The comment a reply chain starts from; a cycle (already warned about) stops at the reply.
const threadRootOf = (comment: JxmlComment, byId: Map<string, JxmlComment>) => {
  const seen = new Set([comment.id]);
  let root = comment;
  for (
    let parent = byId.get(root.parentId ?? "");
    parent;
    parent = byId.get(parent.parentId ?? "")
  ) {
    if (seen.has(parent.id)) break;
    seen.add(parent.id);
    root = parent;
  }
  return root;
};

const snapshotComments = (
  paragraphs: DocumentParagraph[],
  comments: JxmlComment[]
): SnapshotComment[] => {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const positions = new Map(
    paragraphs.map((paragraph, index) => [paragraph.id ?? `p:${paragraph.index}`, index])
  );
  const replies = new Map<string, JxmlComment[]>();
  for (const comment of comments) {
    const root = threadRootOf(comment, byId);
    if (root !== comment) replies.set(root.id, [...(replies.get(root.id) ?? []), comment]);
  }
  const said = (comment: JxmlComment) => ({
    ...(comment.author ? { author: comment.author } : {}),
    ...(comment.date ? { date: comment.date } : {}),
    text: comment.text,
  });
  return comments
    .filter((comment) => threadRootOf(comment, byId) === comment)
    .map((comment) => {
      const { anchor } = comment;
      const first = anchor && positions.get(anchor.start.paragraphId);
      const last = anchor && positions.get(anchor.end.paragraphId);
      const thread = replies.get(comment.id);
      return {
        id: comment.id,
        ...(first !== undefined ? { paragraph: first } : {}),
        ...(last !== undefined && last !== first ? { lastParagraph: last } : {}),
        ...(anchor?.text
          ? {
              quote:
                anchor.text.length > QUOTE_CHARS
                  ? `${anchor.text.slice(0, QUOTE_CHARS - 1)}…`
                  : anchor.text,
            }
          : {}),
        ...said(comment),
        ...(comment.resolved ? { resolved: true } : {}),
        ...(thread ? { replies: thread.map(said) } : {}),
      };
    });
};

/**
 * The document as read. A paragraph still in `previous` (the snapshot the model has) keeps
 * its id there; a new one gets a new id.
 */
export const toLiveDocumentSnapshot = (
  paragraphs: DocumentParagraph[],
  commented: Pick<CommentedDocument, "comments" | "warnings"> = { comments: [], warnings: [] },
  previous?: LiveDocumentSnapshot
): LiveDocumentSnapshot => {
  const references = paragraphReferences(paragraphs);
  const comments = snapshotComments(paragraphs, commented.comments);
  const ids = assignParagraphIds(
    previous?.paragraphs ?? [],
    paragraphs.map((paragraph) => paragraph.text)
  );
  return {
    paragraphs: paragraphs.map((paragraph, index) => ({
      id: ids[index],
      index,
      text: paragraph.text,
      ...(references[index] ? { ref: references[index] } : {}),
      ...(paragraph.runs.some((run) => run.type === "insertion" || run.type === "deletion")
        ? { revisions: true }
        : {}),
      ...(paragraph.cell
        ? {
            cell: {
              table: paragraph.cell.table,
              row: paragraph.cell.row,
              cell: paragraph.cell.cell,
            },
          }
        : {}),
    })),
    ...(comments.length ? { comments } : {}),
    ...(commented.warnings.length ? { commentWarnings: commented.warnings } : {}),
  };
};

/** The snapshot of a document read with its comments, with ids carried over from `previous`. */
export const toCommentedSnapshot = (document: CommentedDocument, previous?: LiveDocumentSnapshot) =>
  toLiveDocumentSnapshot(document.paragraphs, document, previous);

const emptyInput: JsonSchema = { type: "object", properties: {}, additionalProperties: false };
const noInput = (): Record<string, never> => ({});

export const readSelectionTool = defineTool<Record<string, never>>({
  name: "read_selection",
  description:
    "Read what the user has selected in Word, or where the cursor is: the selected text and the " +
    "ids of the first and last paragraphs it touches, with the document as it is now. Call it " +
    'when the user refers to "this", "the selection" or "here".',
  inputSchema: emptyInput,
  parse: noInput,
});

export const readDocumentTool = defineTool<Record<string, never>>({
  name: "read_document",
  description:
    "Read the open Word document again. Returns the whole document. Call it when the user says " +
    "they changed the document, or when an edit failed because the document changed.",
  inputSchema: emptyInput,
  parse: noInput,
});

/** What read_document returns. */
export type ReadDocumentOutput = { document: ModelDocument };

/** What read_selection returns. */
export type ReadSelectionOutput = {
  /** The selected text; empty when the cursor is only placed. */
  text: string;
  /** The id of the paragraph the selection starts in. */
  first: string;
  /** The id of the paragraph the selection ends in. */
  last: string;
  document: ModelDocument;
};

// One flat shape for every kind of operation: some providers handle a union in a tool
// schema poorly. editDocumentXml checks the fields each kind needs.
export const DOCUMENT_OPERATION_KINDS = [
  "replace",
  "rewrite",
  "insertParagraph",
  "deleteParagraph",
] as const;

export type DocumentOperationInput = {
  kind: (typeof DOCUMENT_OPERATION_KINDS)[number];
  paragraph?: string;
  ref?: string;
  find?: string;
  replace?: string;
  occurrence?: number;
  text?: string;
  after?: string;
  selection?: string;
};

export const documentOperationInputSchema: JsonSchema = {
  type: "object",
  required: ["kind"],
  additionalProperties: false,
  properties: {
    kind: {
      type: "string",
      enum: [...DOCUMENT_OPERATION_KINDS],
      description:
        "replace: swap literal text within one paragraph. rewrite: give a paragraph its full new " +
        "text. insertParagraph: add new paragraphs. deleteParagraph: delete a whole paragraph.",
    },
    paragraph: {
      type: "string",
      description: "The paragraph's id, for replace, rewrite and deleteParagraph.",
    },
    ref: {
      type: "string",
      description:
        "Instead of paragraph (or after, for insertParagraph): the paragraph's ref as shown in " +
        'the document, e.g. "§6.a.(i)". Use it when the user names a paragraph by its number.',
    },
    find: { type: "string", description: "replace: the exact text to find, as it appears." },
    replace: { type: "string", description: "replace: the text to put in its place." },
    occurrence: {
      type: "integer",
      minimum: 1,
      description: "replace: which occurrence (1 is the first). Omit to replace every one.",
    },
    text: {
      type: "string",
      description:
        "rewrite: the paragraph's full new text. insertParagraph: the new text, one paragraph per line.",
    },
    after: {
      type: "string",
      description:
        'insertParagraph: the id of the paragraph to insert after; "start" inserts before the first.',
    },
    selection: {
      type: "string",
      description:
        "Instead of paragraph (and find and occurrence, for replace): the id of a selection the " +
        'user attached, from its <context kind="selection" id="…"> tag.',
    },
  },
};

const STRING_FIELDS = [
  "paragraph",
  "ref",
  "find",
  "replace",
  "text",
  "after",
  "selection",
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads one operation the model sent, or throws a message the model can act on. */
export const parseDocumentOperationInput = (
  value: unknown,
  at = "operation"
): DocumentOperationInput => {
  if (!isRecord(value)) throw new Error(`${at} must be an object.`);
  const kind = value.kind;
  if (!DOCUMENT_OPERATION_KINDS.includes(kind as DocumentOperationInput["kind"]))
    throw new Error(`${at}.kind must be one of ${DOCUMENT_OPERATION_KINDS.join(", ")}.`);
  const input: DocumentOperationInput = { kind: kind as DocumentOperationInput["kind"] };
  for (const field of STRING_FIELDS) {
    const raw = value[field];
    if (raw === undefined) continue;
    if (typeof raw !== "string") throw new Error(`${at}.${field} must be a string.`);
    input[field] = raw;
  }
  if (value.occurrence !== undefined) {
    const occurrence = value.occurrence;
    if (typeof occurrence !== "number" || !Number.isInteger(occurrence) || occurrence < 1)
      throw new Error(`${at}.occurrence must be a whole number from 1.`);
    input.occurrence = occurrence;
  }
  return input;
};

/** The value of `after` that inserts before the first paragraph. */
export const START = "start";

/**
 * The operation with its `ref` turned into a paragraph id (or `after`, for an insert),
 * looked up in the document as the model saw it.
 */
export const resolveOperationRef = (
  input: DocumentOperationInput,
  snapshot: LiveDocumentSnapshot
): DocumentOperationInput => {
  if (input.ref === undefined) return input;
  const index = resolveReference(
    snapshot.paragraphs.map((paragraph) => paragraph.ref),
    input.ref,
    (at) => snapshot.paragraphs[at].id
  );
  const id = snapshot.paragraphs[index].id;
  return input.kind === "insertParagraph"
    ? { ...input, after: input.after ?? id }
    : { ...input, paragraph: input.paragraph ?? id };
};

/**
 * The flat tool input as a DocumentOperation, with its paragraph ids turned into indexes in
 * the document as the model saw it, or an error the model can act on.
 */
export const toDocumentOperation = (
  input: DocumentOperationInput,
  snapshot: LiveDocumentSnapshot
): DocumentOperation => {
  const missing = (field: string) => new Error(`A ${input.kind} operation needs "${field}".`);
  const indexOf = (id: string) => {
    const index = snapshot.paragraphs.findIndex((paragraph) => paragraph.id === id);
    if (index < 0)
      throw new Error(
        `There is no paragraph "${id}" in the document as you have it. Use an id from the ` +
          "document or its latest updates, or call read_document."
      );
    return index;
  };
  if (input.kind === "insertParagraph") {
    if (input.after === undefined) throw missing("after");
    if (input.text === undefined) throw missing("text");
    const after = input.after === START ? -1 : indexOf(input.after);
    return { kind: "insertParagraph", after, text: input.text };
  }
  if (input.paragraph === undefined) throw missing("paragraph");
  const paragraph = indexOf(input.paragraph);
  if (input.kind === "deleteParagraph") return { kind: "deleteParagraph", paragraph };
  if (input.kind === "rewrite") {
    if (input.text === undefined) throw missing("text");
    return { kind: "rewrite", paragraph, text: input.text };
  }
  if (!input.find) throw missing("find");
  if (input.replace === undefined) throw missing("replace");
  return {
    kind: "replace",
    paragraph,
    find: input.find,
    replace: input.replace,
    occurrence: input.occurrence,
  };
};

/* #region Selection */

/** What the add-in reads of the Word selection (readActiveWordSelectionAnchor in WordDocx.ts). */
export type WordSelection = {
  /** As Word gives it, without a trailing paragraph mark. */
  text: string;
  first: number;
  last: number;
  firstInTable: boolean;
  lastInTable: boolean;
  /** Which match of `text` in its paragraph is the selected one, when Word could search for it. */
  occurrence?: number;
};

/** A selection pinned to the document as read, or why it couldn't be. */
export type SelectionAnchor =
  | { kind: "text"; paragraph: number; find: string; occurrence: number }
  | { kind: "paragraphs"; first: number; last: number }
  | { kind: "unmatched"; reason: string };

const cellKey = (paragraph: LiveDocumentSnapshot["paragraphs"][number]) =>
  paragraph.cell ? `${paragraph.cell.table}:${paragraph.cell.row}:${paragraph.cell.cell}` : "";

/**
 * Pins Word's selection to the snapshot. Word numbers paragraphs the way the snapshot does,
 * table cells included, so the indexes should agree; whether each end is in a table, and the
 * selected text, are checked so that a disagreement is reported rather than edited.
 */
export const anchorSelection = (
  snapshot: LiveDocumentSnapshot,
  selection: WordSelection
): SelectionAnchor => {
  const { first, last, text } = selection;
  const firstParagraph = snapshot.paragraphs[first];
  const lastParagraph = snapshot.paragraphs[last];
  if (!firstParagraph || !lastParagraph)
    return {
      kind: "unmatched",
      reason: `Word puts the selection in paragraph ${last}, which the document as read doesn't have. Read it again.`,
    };
  if (
    !!firstParagraph.cell !== selection.firstInTable ||
    !!lastParagraph.cell !== selection.lastInTable
  )
    return {
      kind: "unmatched",
      reason: `Word and the document as read disagree about whether paragraph ${first} is in a table. Read it again.`,
    };
  if (first !== last) {
    const key = cellKey(firstParagraph);
    const span = snapshot.paragraphs.slice(first, last + 1);
    if (span.some((paragraph) => cellKey(paragraph) !== key))
      return {
        kind: "unmatched",
        reason:
          "The selection crosses the edge of a table cell. Select within one cell, or outside the table.",
      };
    return { kind: "paragraphs", first, last };
  }
  const found = occurrencesOf(firstParagraph.text, text).length;
  // Word couldn't search (the text is too long), so a single match is the only safe one.
  const occurrence = selection.occurrence ?? (found === 1 ? 1 : undefined);
  if (!text || occurrence === undefined) return { kind: "paragraphs", first, last };
  if (found < occurrence)
    return {
      kind: "unmatched",
      reason:
        `The selected text isn't in paragraph ${first} as read. A field or a tracked change can ` +
        "make Word's text differ; read the document again, or select less.",
    };
  return { kind: "text", paragraph: first, find: text, occurrence };
};

/**
 * A selection anchor with its paragraphs named by id, so it still names the same paragraphs
 * after the document has been read again with paragraphs added above them.
 */
export type PinnedSelection =
  | { kind: "text"; paragraph: string; find: string; occurrence: number }
  | { kind: "paragraphs"; first: string; last: string }
  | { kind: "unmatched"; reason: string };

/** The anchor, found in `snapshot`, by paragraph id. */
export const pinSelection = (
  anchor: SelectionAnchor,
  snapshot: LiveDocumentSnapshot
): PinnedSelection => {
  const idAt = (index: number) => snapshot.paragraphs[index].id;
  if (anchor.kind === "text") return { ...anchor, paragraph: idAt(anchor.paragraph) };
  if (anchor.kind === "paragraphs")
    return { kind: "paragraphs", first: idAt(anchor.first), last: idAt(anchor.last) };
  return anchor;
};

/** The tag attributes the model reads for a selection chip with this id. */
export const selectionAttributes = (
  id: string,
  anchor: PinnedSelection
): Record<string, string> => {
  if (anchor.kind === "text")
    return {
      kind: "selection",
      id,
      paragraph: anchor.paragraph,
      occurrence: String(anchor.occurrence),
    };
  if (anchor.kind === "paragraphs")
    return { kind: "selection", id, first: anchor.first, last: anchor.last };
  return { kind: "selection", status: "unmatched", reason: anchor.reason };
};

/**
 * The operation with its `selection` turned into a paragraph (and, for replace, the find and
 * occurrence), from the selections the user attached.
 */
export const resolveOperationSelection = (
  input: DocumentOperationInput,
  selections: ReadonlyMap<string, PinnedSelection>
): DocumentOperationInput => {
  if (input.selection === undefined) return input;
  const anchor = selections.get(input.selection);
  if (!anchor || anchor.kind === "unmatched")
    throw new Error(
      `Selection "${input.selection}" can't be used; name the paragraph and text instead.`
    );
  if (anchor.kind === "paragraphs") {
    if (input.kind === "replace" || anchor.first !== anchor.last)
      throw new Error(
        `Selection "${input.selection}" covers paragraphs ${anchor.first} to ${anchor.last}; ` +
          "make one operation per paragraph, by id."
      );
    return input.kind === "insertParagraph"
      ? { ...input, after: input.after ?? anchor.first }
      : { ...input, paragraph: input.paragraph ?? anchor.first };
  }
  if (input.kind === "insertParagraph") return { ...input, after: input.after ?? anchor.paragraph };
  if (input.kind === "replace")
    return {
      ...input,
      paragraph: anchor.paragraph,
      find: anchor.find,
      occurrence: anchor.occurrence,
    };
  return { ...input, paragraph: input.paragraph ?? anchor.paragraph };
};

/* #endregion */

export type ProposeDocumentEditsInput = {
  /** One sentence on what these edits do. */
  reason: string;
  operations: DocumentOperationInput[];
};

/** Reads a proposal the model sent, or throws a message the model can act on. */
export const parseProposeDocumentEditsInput = (value: unknown): ProposeDocumentEditsInput => {
  if (!isRecord(value)) throw new Error("The input must be an object.");
  if (typeof value.reason !== "string") throw new Error("reason must be a string.");
  if (!Array.isArray(value.operations) || value.operations.length === 0)
    throw new Error("operations must be a list with at least one operation.");
  return {
    reason: value.reason,
    operations: value.operations.map((operation, index) =>
      parseDocumentOperationInput(operation, `operations[${index}]`)
    ),
  };
};

/** What propose_document_edits returns. */
export type ProposeDocumentEditsOutput = {
  applied: boolean;
  message?: string;
  /** Operations that were not made: left out by the user, or invalid. */
  skipped?: Array<{ operation: number; reason: string }>;
  /** Operations the user applied one at a time before approving the rest. */
  appliedSeparately?: number[];
  /** Operations that were written but aren't in the document when it is read back. */
  missing?: number[];
  /** Shown on the card instead of "Applied", e.g. "2 of 3 applied". */
  statusLabel?: string;
  statusColor?: string;
  /** The document after the edits. */
  document?: ModelDocument;
};

export const proposeDocumentEditsTool = defineTool<ProposeDocumentEditsInput>({
  name: "propose_document_edits",
  description:
    "Propose edits to the open Word document. They are made as tracked changes once the user " +
    "approves them. Paragraph ids refer to the document as you have it, before any of " +
    "these operations. Call this instead of describing an edit in prose. Make each " +
    "operation one change the user could accept on its own: they can uncheck any of them, " +
    "and `skipped` in the result lists the ones not made, by position in `operations`. " +
    "`document` in the result is the document after the edits.",
  inputSchema: {
    type: "object",
    required: ["reason", "operations"],
    additionalProperties: false,
    properties: {
      reason: { type: "string", description: "One sentence on what these edits do." },
      operations: { type: "array", minItems: 1, items: documentOperationInputSchema },
    },
  },
  parse: parseProposeDocumentEditsInput,
  needsApproval: true,
});

/* #region Search and replace */

export type SearchReplaceInput = {
  /** One sentence on what the replacement does. */
  reason: string;
  /** The text to find, or a JavaScript regular expression when `regex` is true. */
  search: string;
  /** The text to put in its place; with `regex`, `$1` and the like refer to groups. */
  replace: string;
  regex?: boolean;
  /** False finds the text in any case. Default true. */
  matchCase?: boolean;
};

/** Reads a search and replace the model sent, or throws a message the model can act on. */
export const parseSearchReplaceInput = (value: unknown): SearchReplaceInput => {
  if (!isRecord(value)) throw new Error("The input must be an object.");
  for (const field of ["reason", "search", "replace"] as const)
    if (typeof value[field] !== "string") throw new Error(`${field} must be a string.`);
  if (value.search === "") throw new Error("search must not be empty.");
  for (const field of ["regex", "matchCase"] as const)
    if (value[field] !== undefined && typeof value[field] !== "boolean")
      throw new Error(`${field} must be true or false.`);
  const input: SearchReplaceInput = {
    reason: value.reason as string,
    search: value.search as string,
    replace: value.replace as string,
  };
  if (value.regex !== undefined) input.regex = value.regex as boolean;
  if (value.matchCase !== undefined) input.matchCase = value.matchCase as boolean;
  toSearchReplace(input);
  return input;
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The input as the SearchReplace the library takes. A plain search that matches case stays a
 * string, so `replace` is inserted literally; otherwise it becomes a global RegExp. Throws on
 * an invalid regular expression.
 */
export const toSearchReplace = ({
  search,
  replace,
  regex = false,
  matchCase = true,
}: SearchReplaceInput): SearchReplace => {
  if (!regex && matchCase) return { search, replace };
  const flags = matchCase ? "g" : "gi";
  try {
    return regex
      ? { search: new RegExp(search, flags), replace }
      : // A literal replacement: escape `$` so it isn't read as a group reference.
        {
          search: new RegExp(escapeRegExp(search), flags),
          replace: replace.replace(/\$/g, "$$$$"),
        };
  } catch (error) {
    throw new Error(
      `search is not a valid regular expression: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

/** One paragraph a search and replace would change, as diff segments. */
export type SearchReplaceMatch = { paragraph: number; id: string; segments: DiffSegment[] };

/**
 * What the search and replace would do to the document as read, through the same matching
 * the write uses (findTextEdits), so the preview shows exactly what is written.
 */
export const previewSearchReplace = (
  snapshot: LiveDocumentSnapshot,
  replacement: SearchReplace
): SearchReplaceMatch[] =>
  snapshot.paragraphs.flatMap((paragraph, index) => {
    const edits = findTextEdits(paragraph.text, replacement.search, replacement.replace);
    if (!edits.length) return [];
    const segments: DiffSegment[] = [];
    let at = 0;
    for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
      if (edit.start > at)
        segments.push({ kind: "same", text: paragraph.text.slice(at, edit.start) });
      if (edit.end > edit.start)
        segments.push({ kind: "delete", text: paragraph.text.slice(edit.start, edit.end) });
      if (edit.insert) segments.push({ kind: "insert", text: edit.insert });
      at = Math.max(at, edit.end);
    }
    if (at < paragraph.text.length) segments.push({ kind: "same", text: paragraph.text.slice(at) });
    return [{ paragraph: index, id: paragraph.id, segments }];
  });

/** What propose_search_replace returns. */
export type SearchReplaceOutput = {
  applied: boolean;
  message?: string;
  /** How many paragraphs changed. */
  changed?: number;
  /** Paragraphs with a match that couldn't be edited exactly, by id. */
  skipped?: Array<{ paragraph: string; reason: string }>;
  /** The document after the replacement. */
  document?: ModelDocument;
};

export const proposeSearchReplaceTool = defineTool<SearchReplaceInput>({
  name: "propose_search_replace",
  description:
    "Propose replacing every match of a text or pattern across the whole open Word document, " +
    "as tracked changes, once the user approves. Use it for a change that repeats (a defined " +
    "term, a party name, a spelling); use propose_document_edits for changes to particular " +
    "paragraphs. Only the words that differ are marked. A paragraph whose match can't be " +
    "edited exactly is left alone and listed in `skipped`. `document` in the result is the " +
    "document after the replacement.",
  inputSchema: {
    type: "object",
    required: ["reason", "search", "replace"],
    additionalProperties: false,
    properties: {
      reason: { type: "string", description: "One sentence on what the replacement does." },
      search: {
        type: "string",
        description: "The text to find, or a JavaScript regular expression when regex is true.",
      },
      replace: {
        type: "string",
        description: "The text to put in its place. With regex, $1 and the like refer to groups.",
      },
      regex: {
        type: "boolean",
        description: "Treat search as a regular expression. Default false.",
      },
      matchCase: { type: "boolean", description: "Match case. Default true." },
    },
  },
  parse: parseSearchReplaceInput,
  needsApproval: true,
});

/* #endregion */
