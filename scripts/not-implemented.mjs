// Placeholder for commands whose implementation lands in a later phase (see CLAUDE.md).
const [command, phase] = process.argv.slice(2);
console.error(`"${command}" is not implemented yet (planned for Phase ${phase}).`);
process.exit(1);
