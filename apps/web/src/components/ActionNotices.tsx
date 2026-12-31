export function ActionNotices({
	error,
	notice,
	onDismissError,
	onDismissNotice,
}: {
	error: string;
	notice: string;
	onDismissError: () => void;
	onDismissNotice: () => void;
}) {
	return (
		<div className="action-notices">
			<div className="notice error" hidden={!error}>
				<div role="alert">
					{error && (
						<>
							<strong>Action needs attention.</strong> {error}
						</>
					)}
				</div>
				<button
					type="button"
					onClick={onDismissError}
					aria-label="Dismiss error"
				>
					×
				</button>
			</div>
			<div className="notice success" hidden={!notice}>
				<output>{notice}</output>
				<button
					type="button"
					onClick={onDismissNotice}
					aria-label="Dismiss notice"
				>
					×
				</button>
			</div>
		</div>
	);
}
