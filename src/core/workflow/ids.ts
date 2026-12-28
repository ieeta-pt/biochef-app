// The agent names a Snakemake rule after each block, with its dots and hyphens as
// underscores, and refuses an id that does not make a Python name.
export function ruleNameOf(id: string): string {
  return id.replace(/[.-]/g, '_');
}

export function makesRuleName(id: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(ruleNameOf(id));
}

// "<tool id>-<n>" or "input-<n>", with the first number free on the canvas. Two blocks
// added at the same moment used to get the same id from the clock. Two ids that only
// differ in a dot or a hyphen would make the same rule, so both count as taken.
export function newId(prefix: string, taken: Iterable<string>): string {
  const rules = new Set([...taken].map(ruleNameOf));
  for (let n = 1; ; n += 1) {
    const id = `${prefix}-${n}`;
    if (!rules.has(ruleNameOf(id))) return id;
  }
}
