import { describe, expect, it } from "vitest";
import {
	extractBoundedJsonObject,
	ModelJsonParseError,
} from "../src/model-json.js";

const fence = "\x60\x60\x60";
const complex = {
	title: 'A "{ quoted }" marker and \\ path',
	nested: [{ note: "\nline}" }],
};
const json = JSON.stringify(complex);

describe("bounded model JSON object extraction", () => {
	it.each([
		["bare object", json],
		["bare object with whitespace", " \t" + json + "\r\n"],
		["single JSON fence", fence + "JSON\r\n" + json + "\r\n" + fence],
		[
			"unlabelled fence with surrounding prose",
			"Plan:\n" + fence + "\n" + json + "\n" + fence + "\nDone.",
		],
		[
			"one prose-wrapped top-level object",
			'Plan "{quoted}" follows.\n' + json + "\nDone.",
		],
	])("accepts %s", (_label, input) => {
		expect(extractBoundedJsonObject(input)).toEqual(complex);
	});

	it("does not interpret fence markers inside a valid bare JSON string", () => {
		const value = { literal: fence + "json" + fence };
		expect(extractBoundedJsonObject(JSON.stringify(value))).toEqual(value);
	});

	it.each([
		["white space", " \n\t", "empty"],
		["empty fence", fence + "json\n\n" + fence, "empty"],
		["plain prose", "No structured answer.", "no_json_object"],
		["two objects", "{} {}", "multiple_json_objects"],
		[
			"two fences",
			fence + "\n{}\n" + fence + "\n" + fence + "json\n{}\n" + fence,
			"multiple_json_objects",
		],
		[
			"fence and outside object",
			"{}\n" + fence + "\n{}\n" + fence,
			"multiple_json_objects",
		],
		[
			"two objects in one fence",
			fence + "\n{} {}\n" + fence,
			"multiple_json_objects",
		],
		["unterminated object", '{"x":1', "unclosed_json"],
		["unterminated nested string", 'Plan:\n{"x":"unfinished', "unclosed_json"],
		["unterminated fence", fence + "json\n{}", "unclosed_json"],
		[
			"illegal fence language",
			fence + "js\n{}\n" + fence,
			"invalid_json_syntax",
		],
		["multiple incompatible delimiters", '{"x":[}', "invalid_json_syntax"],
		["trailing comma", '{"x":true,}', "invalid_json_syntax"],
		["single quote", "{'x':true}", "invalid_json_syntax"],
		["comment in object", '{"x":/*comment*/true}', "invalid_json_syntax"],
		["trailing comma outside", "{},", "invalid_json_syntax"],
		["quoted key with no enclosing object", '"x": {}', "invalid_json_syntax"],
		[
			"prose inside a fence",
			fence + "json\nHere is the plan: {}\n" + fence,
			"invalid_json_syntax",
		],
		["bare array with object", '[{"x":true}]', "non_object_root"],
		["prose-wrapped array", 'Plan:\n[{"x":true}]\nDone.', "non_object_root"],
		["fenced array", fence + '\n[{"x":true}]\n' + fence, "non_object_root"],
		["string root with braces", '"{not an object}"', "non_object_root"],
		["boolean root", "false", "non_object_root"],
		["null root", "null", "non_object_root"],
		["number root", "10", "non_object_root"],
		["scalar sibling after object", "{} false", "non_object_root"],
		["scalar sibling before object", "null {}", "non_object_root"],
		[
			"comment outside the opening brace",
			"/* comment */ {}",
			"invalid_json_syntax",
		],
	])("rejects %s", (_label, input, kind) => {
		expect(() => extractBoundedJsonObject(input)).toThrow(
			expect.objectContaining({
				code: "LLM_UNAVAILABLE",
				diagnostic: expect.objectContaining({ parseErrorKind: kind }),
			}),
		);
	});

	it("enforces 32 KiB of UTF-8 before trimming the envelope", () => {
		const payload = "🚀".repeat(8189) + "界";
		const bare = JSON.stringify({ v: payload });
		expect(Buffer.byteLength(bare)).toBe(32767);
		expect(extractBoundedJsonObject(bare + "\n")).toEqual({ v: payload });
		expect(() => extractBoundedJsonObject(bare + "\n ")).toThrow(
			expect.objectContaining({
				diagnostic: {
					parseErrorKind: "invalid_json_syntax",
					parseErrorOffset: 32768,
					hadFence: false,
					leadingNonWsChars: 0,
					trailingNonWsChars: 0,
				},
			}),
		);
	});

	it("derives byte offsets and wrapper counts without returning a text fragment", () => {
		try {
			extractBoundedJsonObject("说🚀\n{} \n{}");
			throw new Error("Expected the second object to be rejected");
		} catch (error) {
			expect(error).toBeInstanceOf(ModelJsonParseError);
			if (!(error instanceof ModelJsonParseError)) throw error;
			expect(error.diagnostic).toEqual({
				parseErrorKind: "multiple_json_objects",
				parseErrorOffset: 12,
				hadFence: false,
				leadingNonWsChars: 2,
				trailingNonWsChars: 2,
			});
			expect(JSON.stringify(error)).not.toContain("说");
		}
	});
});
