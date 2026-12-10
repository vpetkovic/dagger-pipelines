/**
 * Frontend monorepo CI pipeline functions for Dagger
 *
 * Tailored to pnpm-workspace + Turborepo frontends where the root scripts
 * (typecheck / test / build) fan out across every package and app via
 * `turbo run <task>`. A single `ci()` therefore validates the whole graph,
 * so any individual app stays buildable regardless of which package changed.
 *
 * Differs from the generic `node` (NodeCi) module, which hardcodes
 * `npx tsc --noEmit` for type checking — that does not fit a Turborepo root
 * whose type checking is delegated per-package through `turbo run typecheck`.
 */
import {
  dag,
  Container,
  Directory,
  object,
  func,
} from "@dagger.io/dagger"

import { runCommand } from "./node-utils.js"

const PNPM_STORE = "/cache/pnpm-store"
const TURBO_CACHE = "/cache/turbo"
const METRO_CACHE = "/tmp/metro-cache"

/** What the container generates; never taken from the host, never hashed by Turborepo. */
const GENERATED = ["node_modules", "dist", ".turbo", "*.tsbuildinfo"]

/** Workspace manifests and lockfile inputs that `pnpm install --frozen-lockfile` reads. */
const MANIFEST_INCLUDE = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  ".npmrc",
  "patches/**",
  "**/package.json",
]

/**
 * Commits the mounted source to a throwaway git repository that ignores
 * GENERATED, unless the source already is a repository or the image has no
 * git. Turborepo hashes a task's inputs from git; without it, it hashes every
 * file on disk, so output and logs that earlier tasks wrote change the hash and
 * nothing replays.
 */
const INDEX_SOURCE =
  "test -e .git || ! command -v git >/dev/null || { git init -q" +
  ` && printf '%s\\n' ${GENERATED.map((p) => `'${p}'`).join(" ")} > .git/info/exclude` +
  " && git add -A && git -c user.name=ci -c user.email=ci@localhost commit -q -m source; }"

@object()
export class Frontend {
  /**
   * Base container: Node + corepack-pinned pnpm, source mounted, deps installed.
   *
   * Uses corepack so the pnpm version declared in the workspace's
   * `package.json` "packageManager" field is honored. Installing pnpm globally
   * via npm would pull the latest pnpm and can break `--frozen-lockfile`
   * against a lockfile produced by a pinned, older pnpm.
   *
   * The pnpm store and Turborepo's local cache are engine cache volumes,
   * reused by later calls on the same engine.
   */
  @func()
  install(source: Directory, nodeVersion: string = "22"): Container {
    // Strip host build artifacts so the container always resolves its own
    // platform's binaries. A mounted node_modules from another platform
    // (e.g. a developer's macOS checkout) leaks the wrong esbuild/turbo
    // native binaries and breaks `--frozen-lockfile` installs.
    const cleanSource = dag.directory().withDirectory("/", source, {
      exclude: GENERATED.map((pattern) => `**/${pattern}`),
    })

    // Install dependencies from manifests and lockfile alone so code-only edits reuse the
    // installed node_modules layer without re-running `pnpm install --frozen-lockfile`.
    const manifests = dag.directory().withDirectory("/", cleanSource, {
      include: MANIFEST_INCLUDE,
    })

    return dag
      .container()
      .from(`node:${nodeVersion}`)
      .withExec(["corepack", "enable"])
      .withMountedCache(PNPM_STORE, dag.cacheVolume(`frontend-pnpm-store-node${nodeVersion}`))
      .withEnvVariable("npm_config_store_dir", PNPM_STORE)
      .withMountedCache(TURBO_CACHE, dag.cacheVolume(`frontend-turbo-cache-node${nodeVersion}`))
      .withEnvVariable("TURBO_CACHE_DIR", TURBO_CACHE)
      .withMountedCache(METRO_CACHE, dag.cacheVolume(`frontend-metro-cache-node${nodeVersion}`))
      .withWorkdir("/app")
      .withDirectory("/app", manifests)
      .withExec(["pnpm", "install", "--frozen-lockfile"])
      .withDirectory("/app", cleanSource)
      .withExec(["sh", "-c", INDEX_SOURCE])
  }

  /**
   * Type-check the whole workspace (`pnpm run typecheck` → `turbo run typecheck`).
   */
  @func()
  async typecheck(source: Directory, nodeVersion: string = "22"): Promise<string> {
    return this.install(source, nodeVersion)
      .withExec(runCommand("pnpm", "typecheck"))
      .stdout()
  }

  /**
   * Run the whole workspace test suite (`pnpm run test` → `turbo run test`).
   */
  @func()
  async test(source: Directory, nodeVersion: string = "22"): Promise<string> {
    return this.install(source, nodeVersion)
      .withExec(runCommand("pnpm", "test"))
      .stdout()
  }

  /**
   * Build every package and app (`pnpm run build` → `turbo run build`).
   */
  @func()
  build(source: Directory, nodeVersion: string = "22"): Container {
    return this.install(source, nodeVersion)
      .withExec(runCommand("pnpm", "build"))
  }

  /**
   * Full CI pipeline: install → typecheck → test → build (whole graph).
   *
   * Returns the built container. Because the root scripts delegate to
   * `turbo run`, this validates that every package and app is type-safe,
   * tested, and buildable — the guarantee that no single change silently
   * breaks another app.
   */
  @func()
  ci(source: Directory, nodeVersion: string = "22"): Container {
    return this.install(source, nodeVersion)
      .withExec(runCommand("pnpm", "typecheck"))
      .withExec(runCommand("pnpm", "test"))
      .withExec(runCommand("pnpm", "build"))
  }

  /**
   * Build the workspace and export a single app's output directory.
   *
   * Returns the built output as a `Directory`, ready to hand to a deploy step
   * (e.g. `preview-deploy deploy`). Defaults to the showcase app's Vite `dist`.
   */
  @func()
  buildDir(
    source: Directory,
    outputPath: string = "apps/showcase/dist",
    nodeVersion: string = "22",
  ): Directory {
    return this.build(source, nodeVersion).directory(`/app/${outputPath}`)
  }

  /**
   * Write a runtime config document into a built artifact directory.
   *
   * Environment-specific public values (e.g. a Clerk publishable key, API base
   * URL) are served per environment at runtime instead of inlined at build
   * time, so the same artifact can be promoted across environments
   * ("build once, promote"). This writes `configJson` to `<configPath>` inside
   * the directory and returns the augmented directory, ready for a
   * host-specific deploy step (e.g. `cloudflare-pages deploy`).
   *
   * Platform-neutral on purpose: the config schema lives with the caller, not
   * here, so this is reusable for any static host.
   */
  @func()
  writeRuntimeConfig(
    dir: Directory,
    configJson: string,
    configPath: string = "config.json",
  ): Directory {
    return dir.withNewFile(configPath, configJson)
  }
}
