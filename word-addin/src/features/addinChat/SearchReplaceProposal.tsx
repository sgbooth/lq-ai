import { ActionIcon, Badge, Group, Paper, Stack, Text } from "@mantine/core";
import type { FC } from "react";
import { actions } from "@/actions";
import { Icon } from "@/components/Icon";
import {
  type LiveDocumentSnapshot,
  previewSearchReplace,
  type SearchReplaceInput,
  toSearchReplace,
} from "@/lib/liveDocument/liveDocumentChat";
import { Segment } from "@/features/addinChat/DocumentEditProposal";
import { scrollToParagraph } from "@/word/Word";

// The body of a propose_search_replace approval card: what will be searched for, and every
// paragraph it would change, as a diff against the document when the proposal arrived. The
// preview runs the same matching the write does, so what is shown is what is written.

/** Paragraphs shown before the rest are summed up. */
const SHOWN = 20;

type Props = {
  input: SearchReplaceInput;
  /** The document when the proposal arrived. */
  before: LiveDocumentSnapshot;
};

const describe = ({ search, replace, regex, matchCase = true }: SearchReplaceInput) =>
  `${regex ? "Pattern" : "Text"} “${search}” → “${replace}”${matchCase ? "" : ", any case"}`;

export const SearchReplaceProposal: FC<Props> = ({ input, before }) => {
  let matches: ReturnType<typeof previewSearchReplace>;
  try {
    matches = previewSearchReplace(before, toSearchReplace(input));
  } catch (error) {
    return (
      <Text size="xs" c="red">
        {error instanceof Error ? error.message : String(error)}
      </Text>
    );
  }

  const locate = (paragraph: number) =>
    scrollToParagraph(paragraph).catch((error: unknown) =>
      actions.showErrorNotification("Could not show the paragraph", String(error))
    );

  return (
    <Stack gap={4}>
      <Text size="sm">{input.reason}</Text>
      <Group gap={6} wrap="nowrap">
        <Text size="xs" c="dimmed" style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
          {describe(input)}
        </Text>
        <Badge size="xs" variant="light" color={matches.length ? "ink" : "gray"}>
          {matches.length === 1 ? "1 paragraph" : `${matches.length} paragraphs`}
        </Badge>
      </Group>
      {!matches.length && (
        <Text size="xs" c="dimmed">
          Nothing in the document matches.
        </Text>
      )}
      {matches.slice(0, SHOWN).map((match) => (
        <Paper key={match.id} withBorder p={6}>
          <Group gap={6} wrap="nowrap" align="flex-start">
            <Text
              size="xs"
              style={{ flex: 1, minWidth: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
            >
              {match.segments.map((segment, index) => (
                <Segment key={index} segment={segment} />
              ))}
            </Text>
            <ActionIcon
              size="xs"
              variant="subtle"
              color="gray"
              onClick={() => locate(match.paragraph)}
              title="Show in the document"
              aria-label="Show in the document"
            >
              <Icon.Search size={14} />
            </ActionIcon>
          </Group>
        </Paper>
      ))}
      {matches.length > SHOWN && (
        <Text size="xs" c="dimmed">
          And {matches.length - SHOWN} more paragraphs.
        </Text>
      )}
    </Stack>
  );
};
