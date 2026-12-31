import { useState } from "react";
import { request } from "../lib/api";
export function useEvidenceRequest() {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	async function perform<T>(
		operation: () => Promise<T>,
		fallback: string,
	): Promise<T | undefined> {
		setBusy(true);
		setError("");
		try {
			return await operation();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : fallback);
			return undefined;
		} finally {
			setBusy(false);
		}
	}
	async function createRun(path: string, input: unknown, fallback: string) {
		return perform(
			() =>
				request<{ id: string }>(path, {
					method: "POST",
					body: JSON.stringify(input),
				}),
			fallback,
		);
	}
	return { busy, error, setError, perform, createRun };
}
