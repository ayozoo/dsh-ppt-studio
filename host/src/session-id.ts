import { createHash } from "node:crypto";
import { HostResourceIdSchema } from "#contracts";

export function deriveLlmSessionId(id: string): string {
	const deck = HostResourceIdSchema.parse(id);
	if (deck.length <= 51) return `dsh-ppt-deck-${deck}`;
	return `dsh-ppt-dkh-${createHash("sha256").update(deck, "utf8").digest("hex").slice(0, 32)}`;
}
