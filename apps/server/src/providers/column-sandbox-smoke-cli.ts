// Fail closed until operator authentication and safe sandbox entity controls exist.
process.stderr.write(
	"Column sandbox smoke is disabled pending authenticated operator controls and verified isolated sandbox entities.\n",
);
process.exitCode = 1;
