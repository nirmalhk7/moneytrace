export function ActionControls<T extends string>({
	state,
	setState,
	actions,
}: {
	state: T;
	setState: (value: T) => void;
	actions: Array<[label: string, from: T | null, to: T]>;
}) {
	return (
		<div className="column-evidence-controls">
			{actions.map(([label, from, to]) => (
				<button
					key={label}
					type="button"
					className="button outline small"
					disabled={from !== null && state !== from}
					onClick={() => setState(to)}
				>
					{label}
				</button>
			))}
		</div>
	);
}
