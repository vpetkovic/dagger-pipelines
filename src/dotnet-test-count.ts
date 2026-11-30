/**
 * Reads the per-assembly summaries `dotnet test` prints and counts the tests that executed, so a
 * pipeline can fail when fewer tests ran than expected. A test project dropped from the solution,
 * or a filter that excludes an assembly, then turns the run red instead of quietly green.
 */

/** The tests one `dotnet test` run reported, summed over every test assembly. */
export interface TestCount {
  /** Test assemblies whose summary was read. */
  assemblies: number
  total: number
  skipped: number
  /** Total minus skipped: the tests that ran. */
  executed: number
}

/**
 * Sums the assembly summaries in `output`. Reads both the block `--verbosity normal` prints
 * ("Total tests: N", then "Passed:", "Failed:" and "Skipped:" lines) and the one-line summary of
 * the quieter verbosities ("Passed!  - Failed: 0, Passed: 5, Skipped: 0, Total: 5").
 */
export function countDotnetTests(output: string): TestCount {
  let assemblies = 0
  let total = 0
  let skipped = 0

  const lines = output.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const oneLine = /^\s*(?:Passed|Failed)!\s+-\s+Failed:\s*\d+,\s*Passed:\s*\d+,\s*Skipped:\s*(\d+),\s*Total:\s*(\d+)/.exec(line)
    if (oneLine) {
      assemblies++
      skipped += Number(oneLine[1])
      total += Number(oneLine[2])
      continue
    }

    const block = /^\s*Total tests:\s*(\d+)\s*$/.exec(line)
    if (!block) continue
    assemblies++
    total += Number(block[1])
    for (let j = i + 1; j < lines.length && !/^\s*Total time:/.test(lines[j]); j++) {
      const skip = /^\s*Skipped:\s*(\d+)\s*$/.exec(lines[j])
      if (skip) skipped += Number(skip[1])
    }
  }

  return { assemblies, total, skipped, executed: total - skipped }
}

/**
 * Throws unless the run in `output` executed at least `minTests` tests. A run whose output holds no
 * test summary counts as zero, so it fails any floor above zero.
 */
export function assertMinTests(output: string, minTests: number): TestCount {
  const count = countDotnetTests(output)
  if (count.executed < minTests) {
    throw new Error(
      `dotnet test executed ${count.executed} test(s) across ${count.assemblies} assembly summary(ies) ` +
        `(${count.total} total, ${count.skipped} skipped), below the floor of ${minTests}. ` +
        `A test project left out of the run, or a filter, drops tests without failing any.`,
    )
  }
  return count
}
