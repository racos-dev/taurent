# Taurent — Agent Guide

Taurent is a pnpm/Rust monorepo for Tauri-based qBittorrent clients. Build the smallest complete change a single maintainer can carry. Preserve the existing architecture and platform behavior.

## Find the code

Read this guide, then inspect the affected source, imports, callers and tests with `rg` and `rg --files`. The package ownership below is the architecture guide. Keep durable behavioral constraints here or beside their implementation. Avoid hand-maintained directory inventories.

## Before writing code

Read the affected implementation and its callers. Trace the behavior from the UI through the bridge to Rust when relevant. Take the first answer that fully meets the requirement.

1. Does this code need to exist for the current requirement? Delete unnecessary code and skip speculative features.
2. Is the behavior already implemented here? Find and reuse the canonical function, type, component, hook, query, command or test helper.
3. Can the standard library, React, CSS, Tauri, Rust or an existing dependency do it directly?
4. Only then write new code. Keep the implementation and the number of files it touches as small as correctness permits.

Use the `ponytail` skill in coding sessions and `ponytail-review` on the diff. These repository rules apply even when a harness lacks the plugin. Review correctness and security separately from simplification.

## Coding rules

- **One owner per behavior.** Fix the root cause in its existing owner and check all callers. Keep one implementation of domain rules, query keys, invalidation, capability decisions and session state. Extend the existing feature module before creating another implementation elsewhere.
- **No abstraction before a second use.** A new shared helper, interface, trait, factory or generic needs at least two real consumers of the same behavior or a required architectural boundary. A private function may isolate a meaningful operation when it improves readability. Avoid forwarding wrappers, providers for hypothetical platforms, configuration for constants and layers that merely rename existing APIs.
- **Keep related code together.** Put a feature's private helpers, types and view logic alongside its implementation. Use the existing domain folder and public API. Extract code when it has a clear responsibility or real reuse. Avoid new catch-all utility modules, barrels for private files and splitting code solely to meet a file-size target.
- **Plain TypeScript and Rust.** Prefer direct functions, concrete types and straightforward control flow. Use React and Rust standard facilities before custom frameworks. Keep names descriptive and public surfaces small. Add a dependency only when existing facilities cannot meet the need simply, and explain its purpose in the PR.
- **Use the existing UI system.** Reuse the shared primitives, domain components, semantic tokens and interaction patterns. For an actual shared behavior, improve the existing component or hook once. Retain the platform-specific presentation where desktop and mobile interactions differ. Avoid one-off copies of established controls and generic component props that have no consumer.
- **One source of truth.** Use React Query for server-backed query state, the existing session/sync stores for live data, and local React state for interaction state. Derive values from their source. Avoid mirrored stores, effects that copy derived state, duplicate polling, ad-hoc invalidation and extra caches. Keep existing session scope and live-sync performance guarantees.
- **One supported code path.** Reuse the existing transport, capability checks and error handling. Add retries, fallbacks, memoization or caching only for a documented requirement, observed failure or measured bottleneck. Use bounded recovery where a network operation needs it. Avoid parallel legacy paths and guessed future compatibility.
- **Delete when replacing.** Remove superseded code, exports, branches and configuration when their last consumer goes away. Keep in-scope cleanup part of the change. Record a deliberate shortcut with a `ponytail:` comment naming the real limit and when to revisit it. Avoid unrelated migrations or refactors.
- **Small checks for real behavior.** Use existing test suites and fixtures. For non-trivial behavior, add or extend the smallest runnable regression check that exercises the affected path and fails if the behavior breaks. A trivial edit needs no new test. Before review, ask what code can be removed or replaced with an existing facility, and resolve concrete complexity findings in scope.

## Toolchain and workspace facts

- Node floor: `>=24.0.0`; CI uses Node `24`.
- Package manager: pnpm `>=11.0.0`; root `packageManager` is `pnpm@11.0.0`.
- JS workspace packages live in `apps/*` and `packages/*`.
- Rust workspace members are `crates/qb-core`, `crates/qb-tauri`, `apps/desktop/src-tauri`, and `apps/mobile/src-tauri`.
- The stack is React 19, Vite 8, Tailwind CSS 4, Tauri 2, Vitest, Playwright, and WebdriverIO for native desktop E2E.

## Package names for `pnpm --filter`

- Desktop app: `taurent`
- Mobile app: `taurent-mobile`
- Shared packages: `@taurent/shared`, `@taurent/bridge`, `@taurent/web-core`, `@taurent/web-ui`

## Commands agents are likely to guess wrong

- Prefer `pnpm desktop:dev`. `pnpm desktop` only starts plain Vite in a browser and skips the native Tauri runtime.
- `pnpm desktop:build` runs the desktop frontend build (`pnpm --filter taurent build`), not a native Tauri bundle. For a native desktop bundle use `pnpm --filter taurent tauri:build`.
- Server capabilities are sourced from `crates/qb-core/capabilities/qbittorrent-capabilities.toml`. Generated Rust/TypeScript outputs are gitignored; when changing capability flags or version thresholds, edit that TOML first, then run `pnpm codegen:capabilities`. Common pnpm dev/build/test/CI scripts run codegen before they need those files.
- Mobile dev commands are long-lived watch processes: `pnpm mobile:dev`, `pnpm mobile:dev:ios`, `pnpm mobile:dev:android`. Use bounded timeouts when verifying.
- `pnpm mobile:smoke` is `tauri dev` for the mobile app, so it is also long-lived.
- Root `pnpm test:unit` covers `@taurent/shared`, `@taurent/bridge`, `@taurent/web-core`, and `taurent`; it does not include `taurent-mobile`.
- Root `pnpm desktop:ci` includes lint, typecheck, both app frontend builds, unit tests, and desktop renderer E2E.

## Focused verification

- Whole JS workspace: `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`
- Local CI smoke: `pnpm ci:local` (script tests, lint, typecheck, shared/desktop unit tests, and mobile unit tests)
- Full local CI path: `pnpm ci:local:full` (local smoke, Rust CI, both frontend builds, and both renderer E2E suites)
- Single package/app: `pnpm --filter <name> lint`, `pnpm --filter <name> typecheck`, `pnpm --filter <name> build`
- Desktop tests:
  - `pnpm desktop:test` -> Vitest
  - `pnpm desktop:test:browser` -> Vitest browser mode
  - `pnpm desktop:renderer:e2e` -> Playwright against mocked desktop renderer runtime
- Mobile tests:
  - `pnpm mobile:test` -> Vitest
  - `pnpm mobile:renderer:e2e` -> Playwright renderer E2E
- If you touch Rust, mirror CI with:
  - `cargo fmt --all --check`
  - `cargo check --workspace --locked`
  - `cargo test --workspace --locked`
  - `cargo clippy --workspace --all-targets --locked`

## Architecture that changes where code belongs

- Layering is strict: `apps/*` -> `@taurent/web-core` + `@taurent/web-ui` -> `@taurent/bridge` -> Rust crates.
- Locate the existing owner first. Common frontend behavior belongs in the relevant shared package when both apps consume it or it defines a canonical frontend contract. Keep single-app presentation and platform glue in that app. Keep private helpers in their owning module until actual reuse warrants extraction.
- `packages/shared` owns canonical frontend domain types, schemas, pure utilities in their domain, theme tokens, icon primitives and genuinely shared small stores.
- `packages/web-core` owns session lifecycle, QueryClient factory/scoping, shared hooks, screen controllers, feature capability probing, and invalidation.
- `packages/web-ui` owns reusable UI primitives, domain components, dialogs, layout components, and screen bodies. Keep it presentational.
- `packages/bridge` owns frontend/native contracts, transport, adapters, logging, and the Tauri API dependency point.
- `crates/qb-core` owns qBittorrent HTTP, auth, domain rules, wire validation/normalization, capability resolution and Tauri-independent logic. `crates/qb-tauri` owns shared Tauri commands, managed state, persistence, live-sync orchestration and platform integration. App native crates own their platform-specific wiring.
- TypeScript/React owns rendering, visual state, route composition, interactions and presentation view models. Validate qBittorrent responses at the Rust DTO boundary. Keep frontend form validation and typed IPC contracts, and avoid reimplementing native domain rules in TypeScript.

## Frontend and session invariants

- `packages/shared`, `packages/web-core`, and `packages/web-ui` must never import `@tauri-apps/*`.
- Route native work through `@taurent/bridge` contracts/adapters or app-specific platform glue.
- `packages/web-core` should stay headless: no UI rendering and no concrete platform imports.
- `packages/web-ui` should not own data fetching, routing, session lifecycle, or platform behavior.
- Apps create a single React Query client at the app shell level. Scope server-backed queries by server ID and session generation. Reuse shared event-driven invalidation.
- Both apps initialize `setupTauriLogging()` before importing/rendering `App`. Preserve that bootstrap order and the backend-owned live-sync event and snapshot recovery paths.
- The renderer ships with its Rust backend. Change both sides of IPC contracts together. Older-renderer compatibility paths require an explicit request. Preserve support for the documented qBittorrent versions through the existing capability source.

## Never simplify away

- Validate untrusted data at its owning boundary. Keep typed command results, actionable errors, authentication and TLS behavior, scoped session state and native permission checks. Never swallow a failure or report success for a failed operation.
- Preserve cancellation, concurrency and session-generation checks, optimistic rollback and synchronization guarantees. Use the existing mechanisms for stale responses, disconnects, server switches and mutations that can fail partway.
- Preserve safe file operations and destructive-action confirmation. Keep credentials, cookies, tracker secrets, signing material and sensitive paths out of logs, errors and committed fixtures.
- Keep accessibility, keyboard focus, touch targets, desktop/mobile behavior and supported qBittorrent versions. Test the relevant failure path and use native/device verification when the behavior depends on it. Renderer mocks exercise rendering and interaction only.

## Tauri-native workflow

- Trace native changes through the bridge contracts, command registration and the relevant Rust implementation.
- Keep app-side Tauri crates thin and platform-specific. Route common native and qBittorrent behavior through its existing owner in `crates/qb-tauri` or `crates/qb-core`.
- Keep `src-tauri/src/main.rs` as a thin passthrough; application bootstrap and builder setup belong in `src-tauri/src/lib.rs`.
- Register every Tauri command in `tauri::generate_handler![...]`; if the frontend invokes it, it must be wired there.
- Add or update capability permissions before using core APIs or plugins; Tauri v2 denies by default.
- Tauri plugin dependencies must be declared directly in each app crate's `Cargo.toml`, even if transitively available through `qb-tauri`. Tauri v2's build script resolves capability permissions such as `dialog:allow-open` and `fs:allow-read` from direct dependencies only.
- Use Tauri v2 APIs only. Prefer owned types in async commands, return `Result<T, E>` for fallible commands, and avoid blocking the main thread.
- Preserve the bridge boundary: shared frontend packages stay free of `@tauri-apps/*`, and renderer code should reach native behavior through `@taurent/bridge` contracts/adapters.

## Desktop-specific invariants

- Desktop renderer code must not create its own qBittorrent client/session lifecycle. Reuse session state through `BridgeAdapter.getSessionSnapshot()` and session events.
- Auxiliary desktop dialogs/windows are route-driven and live under `apps/desktop/src/windows/*`, wired in `apps/desktop/src/App.tsx` and rendered via `AuxWindowLayout` or `DialogWindowLayout`.
- Do not add new desktop-only in-tree overlay modals for create/edit/rename/delete flows.
- Desktop Playwright runs with `VITE_AUTOMATION=1` and Vite aliases that mock the desktop bridge and Tauri APIs. It does not exercise a real Tauri backend.
- Desktop Playwright is configured with `fullyParallel: false`; do not assume tests are parallel-safe.

## Mobile-specific invariants

- Mobile is a Tauri mobile renderer with route-driven screens and a bottom-tab authenticated shell.
- Mobile Vite dev server is fixed to port `1420` with `strictPort: true`; HMR host depends on `TAURI_DEV_HOST` / `TAURI_ENV_PLATFORM`.
- Mobile renderer E2E uses Playwright browser automation; native mobile dev/smoke commands are long-lived Tauri processes.

## Repo-specific lint/style rules

- No fractional Tailwind spacing utilities such as `p-2.5`, `gap-1.5`, or `px-3.5`; use the 4px base spacing scale.
- No literal Tailwind color classes such as `text-white`, `bg-black`, `text-slate-*`, `bg-gray-*`, or `text-amber-*`; use semantic tokens from `packages/shared/src/theme`.
- `console.log` is warned; `console.warn`, `console.error`, and `console.info` are allowed.
- `debugger` is an error.
- `prefer-const`, `no-var`, and strict equality are enforced.

## Icon sizes

`packages/shared/src/icons/sizes.ts` exports the canonical icon scale:

```ts
export const ICON_SIZES = {
  xs: 10,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
} as const;
export type IconSize = keyof typeof ICON_SIZES;
```

The `Icon` component accepts `iconSize?: IconSize`. Direct Lucide usage should reference `ICON_SIZES` constants rather than magic numbers.


## Agent delivery

Taurent uses the issue-driven build workflow in `.claude/`. See [docs/delivery.md](docs/delivery.md) for setup, issue labels and workflow operation. These rules apply to autonomous delivery of GitHub issues. Interactive requests from the owner may authorize work directly.

- GitHub issues define the scope and observable acceptance criteria. Read the issue and comments, this guide, the relevant source and the documentation the issue references. Reuse existing code and platform features before adding code. Keep the diff small and run a simplification pass before review.
- Ready issues carry `afk`, have no `hitl`, `in-progress`, `stuck`, `proposed` or `epic` label, and all native GitHub blockers are closed. Codex is the default implementer for Taurent. An explicit `implementer:claude` or `implementer:codex` label wins.
- Build each issue in an isolated worktree on `<implementer>/issue-<N>-<slug>` from current `origin/main`. Continue an existing issue PR on its branch. Do not start overlapping changes in parallel. Use `-R racos-dev/taurent` for GitHub issue and PR commands and explicit repository paths for `gh api`.
- Always run `pnpm ci:local` and `git diff --check` before publishing. For frontend changes, run the affected app builds (`pnpm desktop:build`, `pnpm mobile:build`) and renderer E2E suites for changed interactions. For native, IPC or capability-source changes, also run `pnpm ci:rust` and affected frontend checks. Verify each issue criterion directly. Renderer E2E uses mocks. Record any required native/device checks separately. Use an unused `PLAYWRIGHT_PORT` and `CI=1` for each renderer run in a worktree.
- Publish issue PRs using `.github/pull_request_template.md` with `Closes #<N>`, acceptance evidence, checks, screenshots for visible changes, and checks or platforms that could not be verified. Report unavailable verification accurately.
- An independent reviewer approves a specific commit after the relevant checks pass. The merger adds the `ci` label (PR CI and Code Security run on a pull request only once it has it) and requires the approved head, no merge conflict, a passing `CI gate` and both Code Security jobs. Main moving ahead does not by itself require an update: the merger updates the branch only when main changed a file the PR also changes. A changed head requires fresh review, limited to the overlap when it only merges main cleanly. Merge via squash with the reviewed SHA precondition.
- A live build workflow authorizes commits, issue/PR updates and pushes to its own issue branches and gated merges. Interactive sessions commit or push only when asked. No direct pushes to main or force pushes. Releases, signing credentials, real-device requirements and scope decisions requiring the owner are `hitl` work.
- Agents working an issue leave `.claude/`, `.agents/`, `AGENTS.md` and `CLAUDE.md` to the owner. Never commit or print passwords, cookies, private tracker URLs, signing material or other secrets. Cleanup removes only idle, clean Claude worktrees and preserves their branches.
