/**
 * Reusable CI/CD pipeline functions for Dagger
 *
 * Multi-language module with composable pipeline steps for:
 * - .NET: restore, build, test, pack, NuGet publish
 * - Node.js: install, typecheck, lint, test, build (npm/pnpm/bun)
 * - VS Code Extensions: build, package VSIX, publish to Marketplace
 * - Next.js: lint, typecheck, build, static export
 * - npm Packages: typecheck, test, pack, publish to npm
 * - Cloudflare Workers: typecheck, deploy via wrangler
 * - Node Audit: Node.js dependency vulnerability checks
 * - .NET Audit: .NET dependency vulnerability checks
 * - GitHub Release: create releases with artifact uploads
 * - Docker: build from Dockerfile, push to any OCI registry
 * - Cloudflare Pages: deploy a static artifact to Pages (env-by-branch)
 * - Preview Deploy: PR preview deployments to Cloudflare Pages (deprecated → use Cloudflare Pages)
 * - DB Migrations: EF Core migration validation
 * - Changelog: conventional commit parsing to markdown
 * - Postgres: ephemeral Postgres service for integration tests
 *
 * Each sub-module can be accessed via its factory function:
 *   dagger call node ci --source=.
 *   dagger call vscode-extension ci --source=.
 *   dagger call nextjs ci --source=.
 *   dagger call npm-package ci --source=.
 *   dagger call cloudflare-worker ci --source=.
 *   dagger call node-audit audit --source=.
 *   dagger call dotnet-audit audit --source=. --solution="MyLib.sln"
 *   dagger call github-release create --tag=v1.0.0 --repo=user/repo
 *   dagger call docker ci --source=.
 *   dagger call frontend write-runtime-config --dir=./out --config-json='{"k":"v"}'
 *   dagger call cloudflare-pages deploy --source=./out --project-name=my-site --branch=staging
 *   dagger call preview-deploy deploy --source=./out --project-name=my-site  # deprecated
 *   dagger call dotnet-migrations validate --source=. --project=src/MyApp
 *   dagger call changelog generate --commits="feat: ..."
 *   dagger call postgres service --db-name=mydb
 *
 * .NET functions remain on the root object for backward compatibility:
 *   dagger call build --source=. --solution="MyLib.sln"
 */
import {
  dag,
  Container,
  Directory,
  Secret,
  Service,
  object,
  func,
} from "@dagger.io/dagger"

import { posix } from "node:path"

/** Where .NET functions mount the source. */
const SOURCE_DIR = "/src"
/** Where test lanes write their TRX files, one subdirectory per lane. */
const RESULTS_DIR = "/dotnet-test-results"
/** Where .NET restore caches downloaded NuGet packages across runs on the same engine. */
const NUGET_CACHE = "/cache/nuget-packages"

import { NodeCi } from "./node.js"
import { Frontend } from "./frontend.js"
import { VscodeExtension } from "./vscode-extension.js"
import { Nextjs } from "./nextjs.js"
import { NpmPackage } from "./npm-package.js"
import { CloudflareWorker } from "./cloudflare-worker.js"
import { Versioning } from "./versioning.js"
import { NodeAudit } from "./node-audit.js"
import { DotnetAudit } from "./dotnet-audit.js"
import { GithubRelease } from "./github-release.js"
import { Docker } from "./docker.js"
import { PreviewDeploy } from "./preview-deploy.js"
import { CloudflarePages } from "./cloudflare-pages.js"
import { DotnetMigrations } from "./dotnet-migrations.js"
import { Changelog } from "./changelog.js"
import { Postgres } from "./postgres.js"
import {
  assertTestFloor,
  countTrx,
  parseFirstTestProject,
  parseListedClasses,
  partitionClasses,
  shardRunSettings,
  timeline,
  trxTimes,
} from "./dotnet-test-results.js"

export { NodeCi } from "./node.js"
export { Frontend } from "./frontend.js"
export { VscodeExtension } from "./vscode-extension.js"
export { Nextjs } from "./nextjs.js"
export { NpmPackage } from "./npm-package.js"
export { CloudflareWorker } from "./cloudflare-worker.js"
export { Versioning } from "./versioning.js"
export { NodeAudit } from "./node-audit.js"
export { DotnetAudit } from "./dotnet-audit.js"
export { GithubRelease } from "./github-release.js"
export { Docker } from "./docker.js"
export { PreviewDeploy } from "./preview-deploy.js"
export { CloudflarePages } from "./cloudflare-pages.js"
export { DotnetMigrations } from "./dotnet-migrations.js"
export { Changelog } from "./changelog.js"
export { Postgres } from "./postgres.js"

@object()
export class DaggerPipelines {
  // ── Sub-module accessors ────────────────────────────────────────────

  /**
   * Node.js CI pipeline (install, typecheck, lint, test, build)
   */
  @func()
  node(): NodeCi {
    return new NodeCi()
  }

  /**
   * Frontend monorepo CI pipeline (Turborepo + pnpm: typecheck, test, build, export)
   */
  @func()
  frontend(): Frontend {
    return new Frontend()
  }

  /**
   * VS Code Extension pipeline (build, package VSIX, publish)
   */
  @func()
  vscodeExtension(): VscodeExtension {
    return new VscodeExtension()
  }

  /**
   * Next.js pipeline (lint, typecheck, build, static export)
   */
  @func()
  nextjs(): Nextjs {
    return new Nextjs()
  }

  /**
   * npm Package pipeline (typecheck, test, pack, publish)
   */
  @func()
  npmPackage(): NpmPackage {
    return new NpmPackage()
  }

  /**
   * Cloudflare Worker pipeline (typecheck, deploy)
   */
  @func()
  cloudflareWorker(): CloudflareWorker {
    return new CloudflareWorker()
  }

  /**
   * Version resolver (NerdBank-style semver from branch context)
   */
  @func()
  versioning(): Versioning {
    return new Versioning()
  }

  /**
   * Node.js dependency audit pipeline
   */
  @func()
  nodeAudit(): NodeAudit {
    return new NodeAudit()
  }

  /**
   * .NET dependency audit pipeline
   */
  @func()
  dotnetAudit(): DotnetAudit {
    return new DotnetAudit()
  }

  /**
   * GitHub Release pipeline (create releases with artifact uploads)
   */
  @func()
  githubRelease(): GithubRelease {
    return new GithubRelease()
  }

  /**
   * Docker build and push pipeline (Dockerfile → registry)
   */
  @func()
  docker(): Docker {
    return new Docker()
  }

  /**
   * PR preview deploy pipeline (Cloudflare Pages)
   *
   * @deprecated Use `cloudflarePages` instead — the Cloudflare-specific deploy
   * now lives in the explicitly named `cloudflare-pages` module. Retained for
   * back-compat with existing callers until they migrate.
   */
  @func()
  previewDeploy(): PreviewDeploy {
    return new PreviewDeploy()
  }

  /**
   * Cloudflare Pages deploy pipeline (static artifact → Pages, env-by-branch)
   */
  @func()
  cloudflarePages(): CloudflarePages {
    return new CloudflarePages()
  }

  /**
   * EF Core migration validation pipeline
   */
  @func()
  dotnetMigrations(): DotnetMigrations {
    return new DotnetMigrations()
  }

  /**
   * Changelog generation from conventional commits
   */
  @func()
  changelog(): Changelog {
    return new Changelog()
  }

  /**
   * Reusable Postgres service pipeline (ephemeral DB for integration tests)
   */
  @func()
  postgres(): Postgres {
    return new Postgres()
  }

  // ── .NET pipeline functions ─────────────────────────────────────────
  /**
   * Base .NET SDK container with source mounted and restored
   */
  @func()
  restore(
    source: Directory,
    solution: string,
    dotnetVersion: string = "8.0",
  ): Container {
    return dag
      .container()
      .from(`mcr.microsoft.com/dotnet/sdk:${dotnetVersion}`)
      .withMountedCache(NUGET_CACHE, dag.cacheVolume(`dotnet-nuget-packages-${dotnetVersion}`))
      .withEnvVariable("NUGET_PACKAGES", NUGET_CACHE)
      .withMountedDirectory(SOURCE_DIR, source)
      .withWorkdir(SOURCE_DIR)
      .withExec(["dotnet", "restore", solution])
  }

  /**
   * Build in Release configuration
   */
  @func()
  build(
    source: Directory,
    solution: string,
    dotnetVersion: string = "8.0",
    configuration: string = "Release",
  ): Container {
    return this.restore(source, solution, dotnetVersion).withExec([
      "dotnet",
      "build",
      solution,
      "--no-restore",
      "--configuration",
      configuration,
    ])
  }

  /**
   * Run tests for a specific test project or the full solution
   *
   * Set `minTests` or `minTestAssemblies` above 0 to fail the run when fewer tests executed
   * (skipped tests left out) or fewer test assemblies ran. The counts come from the TRX file each
   * test assembly writes. The defaults, 0, check nothing and add no logger.
   *
   * `firstTestProjects` (comma-separated paths from the source root) start at once, each as its own
   * `dotnet test`, while the rest of the solution runs alongside them. Name a slow project here so
   * it does not start last and run alone. It applies to a solution run, not to `testProject`.
   *
   * `testVerbosity` is `dotnet test --verbosity`. `minimal` prints only failures and the summary,
   * which keeps a large suite's log readable; the TRX files the floors read still hold every result.
   */
  @func()
  async test(
    source: Directory,
    solution: string,
    dotnetVersion: string = "8.0",
    configuration: string = "Release",
    testProject: string = "",
    minTests: number = 0,
    minTestAssemblies: number = 0,
    firstTestProjects: string = "",
    testVerbosity: string = "normal",
  ): Promise<string> {
    const target = testProject || solution
    const built = this.build(source, solution, dotnetVersion, configuration)
    return this.runTests(built, target, configuration, minTests, minTestAssemblies, firstTestProjects, testVerbosity)
  }

  /**
   * Runs `dotnet test` in `container` and, when a floor is set, holds the run to it. With
   * `firstTestProjects`, each named project and the rest of the solution run as separate lanes at
   * the same time, each with its own output and results directory; the run fails when any lane fails.
   */
  private async runTests(
    container: Container,
    target: string,
    configuration: string,
    minTests: number,
    minTestAssemblies: number,
    firstTestProjects: string,
    testVerbosity: string,
  ): Promise<string> {
    const floored = minTests > 0 || minTestAssemblies > 0
    const lane = (base: Container, what: string, name: string, extraArgs: string[] = []) =>
      base.withExec([
        "dotnet",
        "test",
        what,
        "--no-build",
        "--configuration",
        configuration,
        "--verbosity",
        testVerbosity,
        ...extraArgs,
        ...(floored ? ["--logger", "trx", "--results-directory", posix.join(RESULTS_DIR, name)] : []),
      ])
    const lanes = firstTestProjects.trim() === ""
      ? [{ name: "all", ran: lane(container, target, "all") }]
      : await this.lanes(container, target, configuration, firstTestProjects, lane)

    const output = (await Promise.all(lanes.map(({ ran }) => ran.stdout()))).join("\n")
    if (!floored) return output

    const files = (
      await Promise.all(
        lanes.map(async ({ name, ran }) => {
          const results = ran.directory(posix.join(RESULTS_DIR, name))
          const names = await results.glob("**/*.trx")
          return Promise.all(names.map((file) => results.file(file).contents()))
        }),
      )
    ).flat()
    console.log(`Test assemblies, from their TRX files:\n${timeline(trxTimes(files))}`)
    const report = assertTestFloor(countTrx(files), minTests, minTestAssemblies)
    console.log(report)
    return `${output}\n${report}`
  }

  /**
   * One lane per project in `firstTestProjects` (comma-separated paths from the source root, each
   * optionally suffixed with `:N` to shard its test classes across N parallel `dotnet test`
   * processes) and one for the rest of `solution`, run through a solution filter. Refuses a target
   * that is not a solution, an invalid shard count, or a project the solution does not list.
   */
  private async lanes(
    container: Container,
    solution: string,
    configuration: string,
    firstTestProjects: string,
    lane: (base: Container, what: string, name: string, extraArgs?: string[]) => Container,
  ): Promise<{ name: string; ran: Container }[]> {
    if (!/\.slnx?$/.test(solution))
      throw new Error(`firstTestProjects needs a solution (.sln or .slnx), not ${solution}`)
    const normal = (path: string) => posix.normalize(path.trim().replace(/\\/g, "/"))
    const solutionDir = posix.dirname(normal(solution))
    const fromRoot = (project: string) => normal(posix.join(solutionDir, project))
    const listed = (await container.withExec(["dotnet", "sln", solution, "list"]).stdout())
      .split("\n")
      .map(normal)
      .filter((line) => /\.(cs|fs|vb)proj$/.test(line))

    const parsed = firstTestProjects
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry !== "")
      .map((entry) => parseFirstTestProject(entry, normal))
      .filter(({ path }) => path !== ".")
    // Deduplicate by path, keeping the highest requested shard count.
    const byPath = new Map<string, number>()
    for (const { path, shards } of parsed) {
      byPath.set(path, Math.max(byPath.get(path) ?? 1, shards))
    }
    const first = [...byPath.entries()].map(([path, shards]) => ({ path, shards }))
    const missing = first.filter(({ path }) => !listed.some((project) => fromRoot(project) === path))
    if (missing.length > 0)
      throw new Error(`firstTestProjects not in ${solution}: ${missing.map((m) => m.path).join(", ")}`)

    const firstPaths = new Set(first.map((f) => f.path))
    const filter = "/tmp/rest-of-solution.slnf"
    const rest = listed.filter((project) => !firstPaths.has(fromRoot(project)))
    const withFilter = container.withNewFile(
      filter,
      JSON.stringify({ solution: { path: posix.join(SOURCE_DIR, normal(solution)), projects: rest } }),
    )

    const result: { name: string; ran: Container }[] = []
    for (let i = 0; i < first.length; i++) {
      const { path, shards } = first[i]!
      if (shards === 1) {
        result.push({ name: `first-${i}`, ran: lane(container, path, `first-${i}`) })
        continue
      }
      const listedTests = await container
        .withExec(["dotnet", "test", path, "--no-build", "--configuration", configuration, "--list-tests"])
        .stdout()
      const buckets = partitionClasses(parseListedClasses(listedTests), shards)
      if (buckets.length <= 1) {
        result.push({ name: `first-${i}`, ran: lane(container, path, `first-${i}`) })
        continue
      }
      for (let s = 0; s < buckets.length; s++) {
        const settingsPath = `/tmp/shard-${i}-${s}.runsettings`
        const withSettings = container.withNewFile(settingsPath, shardRunSettings(buckets[s]!))
        result.push({
          name: `first-${i}-s${s}`,
          ran: lane(withSettings, path, `first-${i}-s${s}`, ["--settings", settingsPath]),
        })
      }
    }
    result.push({ name: "rest", ran: lane(withFilter, filter, "rest") })
    return result
  }

  /**
   * Pack one or more projects into NuGet packages
   *
   * Pass a single .csproj path or comma-separated list for multi-package solutions.
   * Example: "src/Lib/Lib.csproj" or "src/A/A.csproj,src/B/B.csproj"
   */
  @func()
  pack(
    source: Directory,
    solution: string,
    projects: string,
    version: string = "1.0.0",
    dotnetVersion: string = "8.0",
    configuration: string = "Release",
  ): Container {
    const built = this.build(source, solution, dotnetVersion, configuration)
    const projectList = projects.split(",").map((p) => p.trim())

    let container = built
    for (const project of projectList) {
      container = container.withExec([
        "dotnet",
        "pack",
        project,
        "--no-build",
        "--configuration",
        configuration,
        "--output",
        "/packages",
        `/p:Version=${version}`,
      ])
    }

    return container
  }

  /**
   * Push all .nupkg files from /packages to NuGet.org
   */
  @func()
  async publish(
    container: Container,
    nugetApiKey: Secret,
    nugetSource: string = "https://api.nuget.org/v3/index.json",
  ): Promise<string> {
    return container
      .withSecretVariable("NUGET_API_KEY", nugetApiKey)
      .withExec([
        "sh",
        "-c",
        `dotnet nuget push "/packages/*.nupkg" --api-key "$NUGET_API_KEY" --source "${nugetSource}" --skip-duplicate`,
      ])
      .stdout()
  }

  /**
   * Full CI pipeline: restore → build → test → pack
   *
   * Returns the container with .nupkg files in /packages ready for publish.
   *
   * Set `postgres` to true to run the test step against an ephemeral Postgres
   * bound into the test container, with its connection string exported as the
   * environment variable named by `postgresConnStringEnv` (default
   * `DATABASE_URL`). This is opt-in: with `postgres` false (the default) the
   * test container is untouched and behaves exactly as before. The other
   * `postgres*` parameters tune the image, database name, credentials, bound
   * hostname, and port. `postgresServerArgs` are passed to the server command,
   * for example `-c,fsync=off` for a database that only lives for the run. `firstTestProjects`
   * and `testVerbosity` work as on `test`.
   *
   * Set `minTests` or `minTestAssemblies` above 0 to fail the run when fewer tests executed
   * (skipped tests left out) or fewer test assemblies ran, counted from each assembly's TRX file.
   * The defaults, 0, check nothing.
   */
  @func()
  async ci(
    source: Directory,
    solution: string,
    projects: string,
    version: string = "1.0.0",
    dotnetVersion: string = "8.0",
    configuration: string = "Release",
    testProject: string = "",
    postgres: boolean = false,
    postgresDbName: string = "app",
    postgresUser: string = "postgres",
    postgresPassword: string = "postgres",
    postgresImage: string = "postgres:16-alpine",
    postgresHost: string = "postgres",
    postgresPort: number = 5432,
    postgresConnStringEnv: string = "DATABASE_URL",
    minTests: number = 0,
    minTestAssemblies: number = 0,
    postgresServerArgs: string[] = [],
    firstTestProjects: string = "",
    testVerbosity: string = "normal",
  ): Promise<Container> {
    const built = this.build(source, solution, dotnetVersion, configuration)

    // Bind an ephemeral Postgres to the test container only when opted in;
    // otherwise the test step runs against the plain built container.
    let testContainer = built
    if (postgres) {
      const pg = this.postgres()
      const service = pg.service(
        postgresDbName,
        postgresUser,
        postgresPassword,
        postgresImage,
        postgresPort,
        postgresServerArgs,
      )
      testContainer = await pg.bind(
        built,
        service,
        postgresHost,
        postgresDbName,
        postgresUser,
        postgresPassword,
        postgresPort,
        postgresImage,
        postgresConnStringEnv,
      )
    }

    // Run tests — fail fast before packing
    const target = testProject || solution
    await this.runTests(testContainer, target, configuration, minTests, minTestAssemblies, firstTestProjects, testVerbosity)

    // Pack from the same built container
    const projectList = projects.split(",").map((p) => p.trim())
    let container = built
    for (const project of projectList) {
      container = container.withExec([
        "dotnet",
        "pack",
        project,
        "--no-build",
        "--configuration",
        configuration,
        "--output",
        "/packages",
        `/p:Version=${version}`,
      ])
    }

    return container
  }

  /**
   * Full release pipeline: ci (build → test → pack) → publish to NuGet
   *
   * CLI-friendly function that combines ci + publish in one call.
   * Use this from GitHub Actions or local CLI when you want to build, test,
   * pack, and push to NuGet in a single command.
   */
  @func()
  async release(
    source: Directory,
    solution: string,
    projects: string,
    nugetApiKey: Secret,
    version: string = "1.0.0",
    dotnetVersion: string = "8.0",
    configuration: string = "Release",
    testProject: string = "",
    nugetSource: string = "https://api.nuget.org/v3/index.json",
  ): Promise<string> {
    const packed = await this.ci(
      source,
      solution,
      projects,
      version,
      dotnetVersion,
      configuration,
      testProject,
    )

    return this.publish(packed, nugetApiKey, nugetSource)
  }

  // ── Test functions ──────────────────────────────────────────────────
  // Run against the testdata/ fixture project to validate pipeline steps.
  // Usage: dagger call test-restore, dagger call test-build, etc.

  /**
   * Verify NuGet restore succeeds against the test fixture
   */
  @func()
  async testRestore(): Promise<string> {
    const source = dag.currentModule().source().directory("testdata")
    const container = this.restore(source, "TestProject.sln")
    return container
      .withExec(["dotnet", "restore", "TestProject.sln", "--verbosity", "minimal"])
      .stdout()
  }

  /**
   * Verify build succeeds against the test fixture
   */
  @func()
  async testBuild(): Promise<string> {
    const source = dag.currentModule().source().directory("testdata")
    return this.build(source, "TestProject.sln")
      .withExec(["sh", "-c", "echo BUILD_OK"])
      .stdout()
  }

  /**
   * Verify tests pass against the test fixture
   */
  @func()
  async testTest(): Promise<string> {
    const source = dag.currentModule().source().directory("testdata")
    return this.test(source, "TestProject.sln")
  }

  /**
   * Self-test for `firstTestProjects` on a two-test-project fixture: naming one project runs it and
   * the rest once each (8 tests in 2 assemblies), sharding it (`:2`) runs all 8 tests across 2
   * distinct assemblies with zero duplication or drops, a failing test in the named or sharded lane
   * fails the run, and invalid shard counts, unlisted projects or non-solution targets are refused.
   */
  @func()
  async testFirstTestProjects(): Promise<string> {
    const source = dag.currentModule().source().directory("testdata")
    const solution = "LanesProject.sln"
    const first = "tests/TestLib.Lane.Tests/TestLib.Lane.Tests.csproj"
    const report = await this.test(source, solution, "8.0", "Release", "", 8, 2, first)
    if (!/executed 8 test\(s\) \(8 total\) across 2 test assembly/.test(report))
      throw new Error(`expected 8 tests in 2 assemblies, got: ${report.split("\n").pop()}`)

    const sharded = await this.test(source, solution, "8.0", "Release", "", 8, 2, `${first}:2`)
    if (!/executed 8 test\(s\) \(8 total\) across 2 test assembly/.test(sharded))
      throw new Error(`expected 8 tests in 2 distinct assemblies when sharded, got: ${sharded.split("\n").pop()}`)

    const refusals: [string, () => Promise<unknown>, RegExp][] = [
      [
        "a failing test in the named lane",
        () =>
          this.runTests(this.build(source, solution).withEnvVariable("LANE_FAIL", "1"), solution, "Release", 0, 0, first, "minimal"),
        /exit code|Failed/,
      ],
      [
        "a failing test in a sharded lane",
        () =>
          this.runTests(this.build(source, solution).withEnvVariable("LANE_FAIL", "1"), solution, "Release", 0, 0, `${first}:2`, "minimal"),
        /exit code|Failed/,
      ],
      ["an invalid shard count", () => this.test(source, solution, "8.0", "Release", "", 0, 0, `${first}:0`), /Invalid shard count/],
      ["a project outside the solution", () => this.test(source, solution, "8.0", "Release", "", 0, 0, "tests/Missing/Missing.csproj"), /not in LanesProject\.sln/],
      ["a test project as the target", () => this.test(source, solution, "8.0", "Release", "tests/TestLib.Tests/TestLib.Tests.csproj", 0, 0, first), /needs a solution/],
    ]
    for (const [what, run, expected] of refusals) {
      let refused = false
      try {
        await run()
      } catch (error) {
        refused = expected.test(String(error))
        if (!refused) throw error
      }
      if (!refused) throw new Error(`${what} did not fail the run`)
    }
    return "FIRST_TEST_PROJECTS_OK: 8 tests in 2 assemblies (unsharded & sharded); failing lane, invalid shards, unknown project and non-solution target refused"
  }

  /**
   * Self-test for the test floors: TRX counters are summed and a file without them is refused, the
   * test project's five tests in one assembly meet floors of five and one, and a floor of six tests
   * or two assemblies fails the run.
   */
  @func()
  async testMinTests(): Promise<string> {
    const trx = (total: number, executed: number) =>
      `<TestRun><ResultSummary outcome="Completed"><Counters total="${total}" executed="${executed}" passed="${executed}" failed="0" /></ResultSummary></TestRun>`
    const counted = countTrx([trx(3, 2), trx(620, 620)])
    if (counted.assemblies !== 2 || counted.total !== 623 || counted.executed !== 622)
      throw new Error(`countTrx read ${JSON.stringify(counted)} from the sample`)
    let refusedEmpty = false
    try {
      countTrx(["<TestRun />"])
    } catch {
      refusedEmpty = true
    }
    if (!refusedEmpty) throw new Error("countTrx accepted a TRX file without counters")

    const timed = trxTimes([
      `<TestRun><Times start="2026-01-01T00:00:10Z" finish="2026-01-01T00:00:40Z" /><UnitTest storage="/src/b/Slow.Tests.dll" /></TestRun>`,
      `<TestRun><Times start="2026-01-01T00:00:00Z" finish="2026-01-01T00:00:05Z" /><UnitTest storage="/src/a/Fast.Tests.dll" /></TestRun>`,
      "<TestRun />",
    ])
    const lines = timeline(timed).split("\n")
    if (lines.length !== 2 || !/^\s+0\.0s → \s+5\.0s\s+5\.0s  Fast\.Tests\.dll$/.test(lines[0]!) || !/10\.0s → \s+40\.0s\s+30\.0s  Slow\.Tests\.dll$/.test(lines[1]!))
      throw new Error(`timeline read the sample as:\n${lines.join("\n")}`)

    const source = dag.currentModule().source().directory("testdata")
    await this.test(source, "TestProject.sln", "8.0", "Release", "", 5, 1)

    for (const [minTests, minAssemblies] of [[6, 1], [5, 2]]) {
      let refused = false
      try {
        await this.test(source, "TestProject.sln", "8.0", "Release", "", minTests, minAssemblies)
      } catch (error) {
        refused = /Below a floor/.test(String(error))
        if (!refused) throw error
      }
      if (!refused) throw new Error(`floors of ${minTests} test(s) and ${minAssemblies} assembly(ies) did not fail the run`)
    }
    return "MIN_TESTS_OK"
  }

  /**
   * Verify pack produces .nupkg files in /packages
   */
  @func()
  async testPack(): Promise<string> {
    const source = dag.currentModule().source().directory("testdata")
    return this.pack(
      source,
      "TestProject.sln",
      "src/TestLib/TestLib.csproj",
      "0.0.0-test",
    )
      .withExec(["sh", "-c", "ls /packages/*.nupkg && echo PACK_OK"])
      .stdout()
  }

  /**
   * Verify the full CI pipeline (restore → build → test → pack) end-to-end
   */
  @func()
  async testCi(): Promise<string> {
    const source = dag.currentModule().source().directory("testdata")
    const container = await this.ci(
      source,
      "TestProject.sln",
      "src/TestLib/TestLib.csproj",
      "0.0.0-test",
    )
    return container
      .withExec(["sh", "-c", "ls /packages/*.nupkg && echo CI_OK"])
      .stdout()
  }

  /**
   * Verify the CI pipeline still succeeds end-to-end with Postgres enabled
   *
   * Runs the fixture through `ci` with `postgres` on, so the test step executes
   * with an ephemeral Postgres bound and `DATABASE_URL` exported. Confirms the
   * opt-in path builds, tests, and packs without breaking.
   */
  @func()
  async testCiPostgres(): Promise<string> {
    const source = dag.currentModule().source().directory("testdata")
    const container = await this.ci(
      source,
      "TestProject.sln",
      "src/TestLib/TestLib.csproj",
      "0.0.0-test",
      "8.0",
      "Release",
      "",
      true,
    )
    return container
      .withExec(["sh", "-c", "ls /packages/*.nupkg && echo CI_POSTGRES_OK"])
      .stdout()
  }

  /**
   * Verify a bound Postgres service is genuinely connectable
   *
   * Delegates to the Postgres module's own connection proof: starts a service,
   * waits for readiness, and reports the server version over a real connection.
   */
  @func()
  async testPostgres(): Promise<string> {
    return this.postgres().testConnection()
  }

  // ── Versioning test functions ───────────────────────────────────────

  /**
   * Verify PR version produces correct prerelease suffix
   */
  @func()
  testVersionPr(): string {
    const v = this.versioning()
    const withPr = v.resolve("1.2.0", "pull/47/merge", "156", "pr", "47")
    const withoutPr = v.resolve("1.2.0", "main", "156", "pr", "")
    const autoExtract = v.resolve("1.2.0", "pull/47/merge", "156")
    const expected1 = "1.2.0-pr.47.156"
    const expected2 = "1.2.0-ci.156"
    const expected3 = "1.2.0-pr.47.156"
    if (withPr !== expected1) {
      throw new Error(`PR version: expected ${expected1}, got ${withPr}`)
    }
    if (withoutPr !== expected2) {
      throw new Error(`CI version: expected ${expected2}, got ${withoutPr}`)
    }
    if (autoExtract !== expected3) {
      throw new Error(`Auto-extract PR: expected ${expected3}, got ${autoExtract}`)
    }
    return `PR_OK: ${withPr} | ${withoutPr} | auto=${autoExtract}`
  }

  /**
   * Verify dev/stage branches produce correct prerelease suffixes
   */
  @func()
  testVersionDev(): string {
    const v = this.versioning()
    const dev = v.resolve("2.0.0", "dev", "42")
    const develop = v.resolve("2.0.0", "develop", "42")
    const stage = v.resolve("2.0.0", "stage", "10")
    const staging = v.resolve("2.0.0", "staging", "10")
    const feature = v.resolve("2.0.0", "feature/my-thing", "5")

    if (dev !== "2.0.0-dev.42") throw new Error(`dev: expected 2.0.0-dev.42, got ${dev}`)
    if (develop !== "2.0.0-dev.42") throw new Error(`develop: expected 2.0.0-dev.42, got ${develop}`)
    if (stage !== "2.0.0-rc.10") throw new Error(`stage: expected 2.0.0-rc.10, got ${stage}`)
    if (staging !== "2.0.0-rc.10") throw new Error(`staging: expected 2.0.0-rc.10, got ${staging}`)
    if (feature !== "2.0.0-dev.5") throw new Error(`feature: expected 2.0.0-dev.5, got ${feature}`)

    return `DEV_OK: dev=${dev} | develop=${develop} | stage=${stage} | staging=${staging} | feature=${feature}`
  }

  /**
   * Verify main/master/tag produce clean versions
   */
  @func()
  testVersionRelease(): string {
    const v = this.versioning()
    const main = v.resolve("3.1.0", "main", "0")
    const master = v.resolve("3.1.0", "master", "0")
    const vPrefix = v.resolve("v3.1.0", "main", "0")
    const zeroHeight = v.resolve("3.1.0", "feature/x", "0")

    if (main !== "3.1.0") throw new Error(`main: expected 3.1.0, got ${main}`)
    if (master !== "3.1.0") throw new Error(`master: expected 3.1.0, got ${master}`)
    if (vPrefix !== "3.1.0") throw new Error(`v-prefix: expected 3.1.0, got ${vPrefix}`)
    if (zeroHeight !== "3.1.0") throw new Error(`zero-height: expected 3.1.0, got ${zeroHeight}`)

    return `RELEASE_OK: main=${main} | master=${master} | v-prefix=${vPrefix} | zero-height=${zeroHeight}`
  }

  // ── New module test functions ───────────────────────────────────────

  /**
   * Verify changelog generates correct markdown from conventional commits
   */
  @func()
  testChangelog(): string {
    const c = this.changelog()
    const commits = [
      "abc1234 feat: add user authentication",
      "def5678 fix: resolve login redirect loop",
      "aaa9012 docs: update API reference",
      "bbb3456 feat(auth): add OAuth2 support",
      "ccc7890 chore: bump dependencies",
    ].join("\n")

    const result = c.generate(commits, "1.0.0", "2026-05-07")

    if (!result.includes("## 1.0.0 (2026-05-07)")) {
      throw new Error(`Missing version header, got: ${result.substring(0, 100)}`)
    }
    if (!result.includes("### Features")) {
      throw new Error("Missing Features section")
    }
    if (!result.includes("### Bug Fixes")) {
      throw new Error("Missing Bug Fixes section")
    }
    if (!result.includes("### Documentation")) {
      throw new Error("Missing Documentation section")
    }
    if (!result.includes("**auth:** add OAuth2 support")) {
      throw new Error("Missing scoped feat entry")
    }
    if (!result.includes("### Chores")) {
      throw new Error("Missing Chores section")
    }

    return `CHANGELOG_OK: ${result.split("\n").length} lines generated`
  }

  /**
   * Verify .NET audit runs against the test fixture
   */
  @func()
  async testDotnetAudit(): Promise<string> {
    const source = dag.currentModule().source().directory("testdata")
    const result = await this.dotnetAudit().audit(source, "TestProject.sln")
    return `DOTNET_AUDIT_OK: ${result.length} chars output`
  }

  /**
   * Verify Node.js audit runs against a minimal fixture
   */
  @func()
  async testNodeAudit(): Promise<string> {
    const source = dag.currentModule().source().directory("testdata/node")
    const result = await this.nodeAudit().audit(source)
    return `NODE_AUDIT_OK: ${result.length} chars output`
  }

  /**
   * Verify Docker build from a Dockerfile in testdata
   */
  @func()
  async testDockerBuild(): Promise<string> {
    const source = dag.currentModule().source().directory("testdata")
    const container = this.docker().build(source)
    return container
      .withExec(["cat", "/build-marker.txt"])
      .stdout()
  }

  /**
   * Verify the generic runtime-config writer injects config.json into an
   * artifact directory without disturbing the existing files.
   */
  @func()
  async testWriteRuntimeConfig(): Promise<string> {
    const dir = dag
      .directory()
      .withNewFile("index.html", "<!doctype html><html></html>")

    const configJson =
      '{"clerkPublishableKey":"pk_test_x","apiBaseUrl":"https://api.example.com"}'

    const out = this.frontend().writeRuntimeConfig(dir, configJson)

    const written = await out.file("config.json").contents()
    if (written !== configJson) {
      throw new Error(`config.json mismatch: got ${written}`)
    }

    const html = await out.file("index.html").contents()
    if (!html.includes("<html>")) {
      throw new Error("existing artifact file was lost")
    }

    return `WRITE_CONFIG_OK: ${written.length} chars written, index.html preserved`
  }
}
