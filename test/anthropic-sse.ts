// Claude API（Messages）のストリーミング応答を組み立てる。
export type Citation = { source: string; cited_text: string };
export type Block = { type: "text"; text: string[]; citations?: Citation[] } | { type: "tool_use"; name: string; input: object };

export type Usage = { input_tokens: number; output_tokens: number; cache_creation_input_tokens: number; cache_read_input_tokens: number };

export function anthropicStreamEvents(blocks: Block[] | string[], used: Partial<Usage> = {}): string[] {
  const list: Block[] = blocks.map((b) => (typeof b === "string" ? { type: "text", text: [b] } : b));
  const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const usage: Usage = { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...used };
  return [
    event("message_start", {
      message: { id: "msg_test", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [], stop_reason: null, stop_sequence: null, usage },
    }),
    ...list.flatMap((block, index) =>
      block.type === "text"
        ? [
            event("content_block_start", { index, content_block: { type: "text", text: "" } }),
            ...block.text.map((text) => event("content_block_delta", { index, delta: { type: "text_delta", text } })),
            ...(block.citations ?? []).map((c, i) =>
              event("content_block_delta", {
                index,
                delta: { type: "citations_delta", citation: { type: "search_result_location", source: c.source, title: null, cited_text: c.cited_text, search_result_index: i, start_block_index: 0, end_block_index: 1 } },
              }),
            ),
            event("content_block_stop", { index }),
          ]
        : [
            event("content_block_start", { index, content_block: { type: "tool_use", id: `toolu_${index}`, name: block.name, input: {} } }),
            event("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } }),
            event("content_block_stop", { index }),
          ],
    ),
    event("message_delta", { delta: { stop_reason: list.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: usage.output_tokens } }),
    event("message_stop", {}),
  ];
}
