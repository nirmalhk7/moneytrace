import { useRef, useState } from "react";
import { request } from "../lib/api";
import { type BucketAudit, auditBucketReport } from "../lib/bucket-report";
export const bucketNames = [
	"available",
	"pending",
	"locked",
	"holding",
] as const;
type Bucket = (typeof bucketNames)[number];
export type Comparison = {
	disclaimer: string;
	rows: Array<{
		transactionId: string;
		transactionType: string;
		available: {
			status: string;
			reportAmount: string;
			ledgerAmount: string | null;
			reason: string | null;
		};
		pending: { status: string; reason: string };
		locked: { status: string; reason: string };
		holding: { status: string; reason: string };
	}>;
};
export function useBucketReportAudit() {
	const [file, setFile] = useState<File | null>(null);
	const [account, setAccount] = useState("");
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");
	const [opening, setOpening] = useState<Record<Bucket, string>>({
		available: "",
		pending: "",
		locked: "",
		holding: "",
	});
	const [result, setResult] = useState<BucketAudit | null>(null);
	const [error, setError] = useState("");
	const revision = useRef(0);
	const { comparison, setComparison, compare } = useBucketComparison(
		file,
		result,
		revision,
		setError,
	);
	function invalidate() {
		revision.current += 1;
		setResult(null);
		setComparison(null);
		setError("");
	}
	async function inspect() {
		const current = ++revision.current;
		setError("");
		setResult(null);
		setComparison(null);
		try {
			if (!file) throw new Error("Choose a JSON report first.");
			const audited = auditBucketReport(
				await file.text(),
				account.trim(),
				from.trim(),
				to.trim(),
				opening,
			);
			if (current === revision.current) setResult(audited);
		} catch (cause) {
			if (current === revision.current)
				setError(
					cause instanceof Error ? cause.message : "Unable to inspect report.",
				);
		}
	}

	return {
		file,
		setFile,
		account,
		setAccount,
		from,
		setFrom,
		to,
		setTo,
		opening,
		setOpening,
		result,
		error,
		comparison,
		invalidate,
		inspect,
		compare,
	};
}

function useBucketComparison(
	file: File | null,
	result: BucketAudit | null,
	revision: { current: number },
	setError: (message: string) => void,
) {
	const [comparison, setComparison] = useState<Comparison | null>(null);
	async function compare() {
		const current = ++revision.current;
		setError("");
		setComparison(null);
		try {
			if (!file || !result || result.issues.length)
				throw new Error(
					"Check the report and resolve arithmetic issues first.",
				);
			const text = await file.text();
			if (current !== revision.current) return;
			const rows: unknown = JSON.parse(text);
			const compared = await request<Comparison>(
				"/api/column/report-ledger-comparison",
				{ method: "POST", body: JSON.stringify({ rows }) },
			);
			if (current === revision.current) setComparison(compared);
		} catch (cause) {
			if (current === revision.current)
				setError(
					cause instanceof Error
						? cause.message
						: "Unable to compare ledger evidence.",
				);
		}
	}
	return { comparison, setComparison, compare };
}
