import { API_ERROR_RULES, type ApiErrorCode } from "#contracts";

export class HostFault extends Error {
	readonly status: number;
	readonly retryable: boolean;

	constructor(
		readonly code: ApiErrorCode,
		message: string,
		readonly details?: Record<string, unknown>,
		status?: number,
		retryable?: boolean,
	) {
		super(message);
		const rule = (
			API_ERROR_RULES as Partial<
				Record<ApiErrorCode, { status: number; retryable: boolean }>
			>
		)[code];
		this.status = status ?? rule?.status ?? 500;
		this.retryable = retryable ?? rule?.retryable ?? false;
	}
}

export function badInput(
	message = "The request does not match the v1 contract.",
) {
	return new HostFault("INVALID_PAYLOAD", message);
}

export function notFound() {
	return new HostFault(
		"DECK_NOT_FOUND",
		"The requested resource is unavailable.",
		undefined,
		404,
	);
}
