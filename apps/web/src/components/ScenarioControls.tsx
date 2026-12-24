export function ScenarioControls({
	label,
	options,
	selected,
	onSelect,
}: {
	label: string;
	options: readonly string[];
	selected: number;
	onSelect: (index: number) => void;
}) {
	return (
		<nav className="column-evidence-controls" aria-label={label}>
			{options.map((option, index) => (
				<button
					key={option}
					type="button"
					className={
						selected === index ? "button primary small" : "button outline small"
					}
					aria-pressed={selected === index}
					onClick={() => onSelect(index)}
				>
					{option}
				</button>
			))}
		</nav>
	);
}
