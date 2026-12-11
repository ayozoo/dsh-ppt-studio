import { HostFault } from "./faults.js";

const MAX_MODEL_JSON_BYTES = 32 * 1024;

type ParseErrorKind =
	| "empty"
	| "no_json_object"
	| "multiple_json_objects"
	| "unclosed_json"
	| "invalid_json_syntax"
	| "non_object_root";
type Span = { start: number; end: number };
type Reject = (kind: ParseErrorKind, offset?: number, span?: Span) => never;

export class ModelJsonParseError extends HostFault {
	constructor(
		readonly diagnostic: {
			parseErrorKind: ParseErrorKind;
			parseErrorOffset: number | null;
			hadFence: boolean;
			leadingNonWsChars: number;
			trailingNonWsChars: number;
		},
	) {
		super("LLM_UNAVAILABLE", "The model did not produce a valid JSON result.");
	}
}

export function enforceModelJsonByteLimit(bytes: number) {
	if (bytes > MAX_MODEL_JSON_BYTES)
		throw new ModelJsonParseError({
			parseErrorKind: "invalid_json_syntax",
			parseErrorOffset: MAX_MODEL_JSON_BYTES,
			hadFence: false,
			leadingNonWsChars: 0,
			trailingNonWsChars: 0,
		});
}

function tryParse(text: string): unknown {
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return undefined;
	}
}

function isObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Find a whole object without interpreting brace-like characters in JSON strings.
// Reject an outer array rather than extracting one of its elements.
function scanObject(text: string, start: number, end: number, reject: Reject) {
	const stack: string[] = [];
	let objectStart = start;
	let quoteStart = -1;
	let escaped = false;
	let first: Span | undefined;
	for (let index = start; index < end; index++) {
		const character = text[index];
		if (quoteStart !== -1) {
			if (escaped) escaped = false;
			else if (character === "\\") escaped = true;
			else if (character === '"') quoteStart = -1;
			continue;
		}
		if (character === '"') {
			quoteStart = index;
		} else if (character === "{" || character === "[") {
			if (!stack.length) {
				if (character === "[") reject("non_object_root", index);
				if (first) reject("multiple_json_objects", index, first);
				objectStart = index;
			}
			stack.push(character === "{" ? "}" : "]");
		} else if (character === "}" || character === "]") {
			if (stack.pop() !== character)
				reject("invalid_json_syntax", index, first);
			if (!stack.length) first = { start: objectStart, end: index + 1 };
		}
	}
	if (stack.length || quoteStart !== -1)
		reject("unclosed_json", stack.length ? objectStart : quoteStart, {
			start: stack.length ? objectStart : quoteStart,
			end,
		});
	return first;
}

function nonWhitespace(text: string) {
	let count = 0;
	for (const character of text) {
		if (!/\s/u.test(character)) count++;
	}
	return count;
}

export function extractBoundedJsonObject(
	text: string,
): Record<string, unknown> {
	enforceModelJsonByteLimit(Buffer.byteLength(text, "utf8"));
	let hadFence = false;
	const reject: Reject = (kind, offset, span) => {
		throw new ModelJsonParseError({
			parseErrorKind: kind,
			parseErrorOffset:
				offset === undefined
					? null
					: Buffer.byteLength(text.slice(0, offset), "utf8"),
			hadFence,
			leadingNonWsChars: span ? nonWhitespace(text.slice(0, span.start)) : 0,
			trailingNonWsChars: span ? nonWhitespace(text.slice(span.end)) : 0,
		});
	};
	const trimmed = text.trim();
	if (!trimmed) return reject("empty");
	const bare = tryParse(trimmed);
	if (isObject(bare)) return bare;
	if (bare !== undefined)
		return reject("non_object_root", text.length - text.trimStart().length);

	const fences = [...text.matchAll(/^ {0,3}(?:\x60{3,}|~{3,})[^\r\n]*/gmu)];
	const [opening, closing] = fences;
	if (opening) {
		hadFence = true;
		if (fences.length > 2)
			return reject("multiple_json_objects", fences[2]?.index);
		if (!/^ {0,3}\x60{3}(?:json)?[ \t]*$/iu.test(opening[0]))
			return reject("invalid_json_syntax", opening.index);
		if (!closing) return reject("unclosed_json", opening.index);
		if (!/^ {0,3}\x60{3}[ \t]*$/u.test(closing[0]))
			return reject("invalid_json_syntax", closing.index);
		const closingEnd = closing.index + closing[0].length;
		if (
			/(?:\x60{3,}|~{3,})/u.test(
				text.slice(0, opening.index) + text.slice(closingEnd),
			)
		)
			return reject("multiple_json_objects", opening.index);
		const before = scanObject(text, 0, opening.index, reject);
		const after = scanObject(text, closingEnd, text.length, reject);
		if (before || after)
			return reject(
				"multiple_json_objects",
				(before ?? after)?.start,
				before ?? after,
			);
		const start = opening.index + opening[0].length;
		const end = closing.index;
		const body = text.slice(start, end);
		const content = body.trim();
		if (!content) return reject("empty");
		const fenced = tryParse(content);
		if (isObject(fenced)) return fenced;
		if (fenced !== undefined)
			return reject(
				"non_object_root",
				start + body.length - body.trimStart().length,
			);
		const span = scanObject(text, start, end, reject);
		return reject(
			span ? "invalid_json_syntax" : "no_json_object",
			undefined,
			span,
		);
	}

	const span = scanObject(text, 0, text.length, reject);
	if (!span) return reject("no_json_object");
	const leading = text.slice(0, span.start);
	const trailing = text.slice(span.end);
	if (
		tryParse(leading.trim()) !== undefined ||
		tryParse(trailing.trim()) !== undefined
	)
		return reject("non_object_root", undefined, span);
	if (/(?:\x60{3,}|~{3,})/u.test(leading + trailing)) {
		hadFence = true;
		return reject("invalid_json_syntax", undefined, span);
	}
	// Commas and comments adjacent to an object are syntax, not explanatory text.
	if (
		/^\s*(?:\/\/|\/\*)/u.test(leading) ||
		/^\s*(?:[,;]|\/\/|\/\*)/u.test(trailing) ||
		/^\s*"(?:\\.|[^"\\])*"\s*:\s*$/u.test(leading)
	)
		return reject("invalid_json_syntax", undefined, span);
	const value = tryParse(text.slice(span.start, span.end));
	if (isObject(value)) return value;
	return reject("invalid_json_syntax", undefined, span);
}
