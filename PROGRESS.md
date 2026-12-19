# Progress

## macOS compatibility checkpoint — 2026-12-19

Apple Silicon discovery and read-only checks are working. Original-owner
continuation is **blocked**, not a completed port. See [macOS evidence and
next gate](docs/macos.md). The Windows release below is unchanged.

## Windows preview

Updated: 2026-10-11 (Asia/Shanghai). Current installed/package checkpoint is `704b256`. The installed app has 598 English/Simplified Chinese keys; full Windows Node validation passed **199/199 with zero skips**. Strict installer/portable comparisons, publication scans, cold-state preservation and single-owner handover passed. Root visually reviewed About, Diagnostics, account activity, Goal counters and ToolActivity in both locales. The `auto` language preference, privacy, widget and notification settings were verified restored and persisted across GUI-only exit/relaunch while the same Core/helper owner remained. The user accepts the uncompleted natural Goal and unobserved foreground toast as evidence limits for this preview, not as passes or release gates. Physical Windows reboot remains deferred to the next version.

## Evidence

| Check | Result | Scope |
| --- | --- | --- |
| Legacy unit suite | PASS: 25/25 | Baseline isolated tests, no live model request |
| Legacy running state | Monitoring enabled; one watched task, three inactive records | Private runtime snapshot; no task content published |
| Legacy rollback | Commit and annotated tag saved | Local workspace baseline |
| New repository | Independent import with sanitized documentation | No earlier commits existed to preserve |
| Community research | COMPLETE: all eleven requested repositories inspected | Pinned HEADs, actual licenses, official protocol/framework sources in `docs/research.md` |
| Stack decision | Tauri 2 + Rust + React/TypeScript + existing Node sidecar | ADR accepted; no measured memory claim |
| Publication surface scan | PASS on `704b256`: installed/release payload scan 142 files / 0 failures; strict payload comparisons found 0 private paths | CI Core and Windows package workflows passed on exact commit `704b256` |
| Remote CI | PASS on `704b256` | [Core validation](https://github.com/xdcgh/codex-control-center/actions/runs/38106024259) and [Windows package build](https://github.com/xdcgh/codex-control-center/actions/runs/38106024176) succeeded |
| Core v2 headless suite | PASS: 199/199, 0 failures, 0 skips | Full Windows `npm test` on the exact code packaged at `704b256`, using the protected Debug helper; fixture adapters remain separate from natural acceptance |
| Native locale/notification tests | PASS: 9/9 at prior native checkpoint; not rerun at `f81886b` | System locale, overrides, eight translated events, transition deduplication, per-cycle completion and explicit TEST notification |
| Chinese / English interface | PASS for installed `704b256`: `auto` restored and persisted across GUI-only restart; bilingual About and new pages visually reviewed | Privacy remained on; widget hidden; notifications and `weeklyLow` restored. Installed catalog is 598 keys. |
| Notification suppression | PASS for installed Settings TEST suppression | Master Windows-notification switch and `weeklyLow` were disabled; TEST showed the not-sent caption; original settings were restored. This does not establish toast popup display or every event type. |
| Installed data pages | PASS on `704b256`: Diagnostics, official account activity, current Goal counters and ToolActivity | Diagnostics refresh showed 11 provenance rows and four separate ledgers. Root visually checked official account history without recording values, Goal status/counters with budget not provided, and Activity unavailable/incomplete-coverage plus heuristic-unavailable explanations in both locales. |
| Current Codex compatibility | PASS: six read-only Doctor checks on CLI 0.162.0-alpha.2 / Desktop internal 26.1002.52244 | Exact bundle/version registry; current service returns weekly-only with 5h unavailable, never inferred as zero |
| Frontend build | PASS on `704b256` | 598 localized catalog entries; About, diagnostics, account activity, Goal and ToolActivity surfaces were visually reviewed |
| ToolActivity | PASS for safe reporting on installed `704b256` | Incomplete source coverage remains Unavailable; only explicit begin/end observations represent execution. The inactivity heuristic was Unavailable and never triggers recovery. |
| Core v2 live execution | ACTIVE: legacy gracefully stopped, disabled and backed up; records and delivery intents imported | One Core writer; original Desktop backend retained |
| Core v2 scheduler | Priority/reserve/concurrency/cooldown/retries/manual policy implemented and tested | ACK lag and new-Turn lifecycle keep concurrency slots occupied |
| Desktop GUI | Live native application opened; Dashboard, Threads list/ThreadDetails, Quota, Settings, Pricing, Token, Performance and DatabaseRecovery surface visually inspected | Authenticated existing owner; privacy mode, single instance and close-to-tray checked. ThreadDetails was expanded without policy/resume actions. f0cd45f fixes the known localized enum omissions |
| Desktop widget | PASS for installed UI restart: expanded/locked/pinned/visible and position retained | Same Core/Desktop process identities; physical reboot and changed-monitor topology not tested |
| Token/pricing/performance | Per-model/tier/effort/collaboration/turn statistics and model/tier performance comparisons implemented and independently tested | Separate ledgers; partial response coverage is explicit; global/fork consumption and exact model timings remain unavailable |
| Windows package CI | PASS on `704b256` | [Windows desktop package](https://github.com/xdcgh/codex-control-center/actions/runs/38106024176); Core validation [38106024259](https://github.com/xdcgh/codex-control-center/actions/runs/38106024259) also succeeded |
| Core / package CI at `cbf5895` | PASS on committed baseline | [Core validation](https://github.com/xdcgh/codex-control-center/actions/runs/38104892985) and [Windows package](https://github.com/xdcgh/codex-control-center/actions/runs/38104892987) are green; the subsequent ToolActivity changes are locally validated by the 199/199 suite, not by these CI runs |
| New Desktop smoke | PASS: one Normal and one Goal turn, two live model calls total | Owned agent fixtures, gpt-6-luna/low; Goal quota trigger was SIMULATED and cannot establish natural acceptance |
| Natural Core v2 quota cycle | INCOMPLETE; user accepted this evidence limit for the preview | Latest report has 5 cycles, 4 with a resume timestamp and 1 without; all five Goal outcomes remain PENDING. Aggregate FAIL includes historical failed episodes and does not prove terminal completion. This remains disclosed and is not a preview-release gate. |
| Public repository | Created and initial commits/tags verified remotely | https://github.com/xdcgh/codex-control-center; passed history/working-file security gate |
| Live Core v2 doctor | PASS: protocol, quota, dynamic catalog (7 models), Thread read, Goal read, dry-run resume | Existing Goal read only; no model turn initiated |
| Legacy real quota cycle | Original Goal automatically continued after natural reset | Legacy 120-second buffer; incomplete final lifecycle, separate from new acceptance |
| SQLite maintenance | PASS: v1 migration backup, bounded history aggregates, explicit offline corruption preservation and mandatory review fence | Live v1→v2 upgrade also passed: 4 tasks, 6 intents, policy and all observed history rows retained; automatic pre-upgrade backup and quick_check verified |
| Dependency notices | COMPLETE for current locked npm/Cargo/Node payload | Full license bundle and MPL source availability; no unresolved license conflict identified |
| Actual localized NSIS payload | PASS on `704b256` | Authenticode `NotSigned`; installed-vs-loose and installed-vs-ZIP passed 45/45 files (44 exact non-main files plus expected NSS/UNK main marker difference, normalized hash match), official Node digest/manifest/licenses/five helpers pass, private-path matches 0. Installer SHA256 `33a5ae418792c7a3a9bc30eac1cc4363bceb31f447e5766ed22151cdba300b8a`; ZIP `4dc6941457d0e451dd37a8930c0f2c50fdb7d3ac98af51fbe8fd2b57e577e33a`; SHA256SUMS `9e33216071d08f661399f1371660a45e09af6c64be8a94d3b93823e81b8029f1` |
| Binary publication security | PASS on `704b256` | Preinstall scan 97 files/0 findings; postinstall scan 142 files/0 findings; strict installer payload path matches 0. |
| Official pricing check | HTTP 200 through existing local proxy; no prices modified | Direct fetch returned 403. Child-only proxy support and finite checker timeout added; no Windows settings changed |
| Login startup | PASS for owned-task to GUI startup migration | Disabled-but-running task status bug fixed; repeat on final build; physical Windows login not observed |
| Tray and startup controls | PASS for installed navigation, Pause, Start Windows and Exit UI/keep Core | Root invoked Dashboard/Threads/Widget/Diagnostics; Tray Pause disabled auto-resume; Settings restored it without invoking Tray Resume. Start Windows off/on removed/restored the correct background entry. Exit UI/keep Core re-launched the app while the same Core/helper owner remained. Resume Eligible and Exit All were not executed. |
| v0.1.0 release | Public `704b256` preview prerelease published and verified | Exactly three remote assets match local digests. [v0.1.0 preview](https://github.com/xdcgh/codex-control-center/releases/tag/v0.1.0). This is a preview, not a production-stable release or full original-scope-completion claim. |
| Developer credit request | PASS on installed `704b256` | About credit naming xudc2 and Codex was visually confirmed in English and Simplified Chinese. |

## Execution

The main agent coordinates implementation, integration, Git preservation, and acceptance. GPT-6.1 Sol owns architecture and complex code. GPT-6 Luna performs source research and independent validation. Agents share files with explicit ownership boundaries.

The installed legacy watchdog is gracefully stopped and its login task disabled, with source, original state and task XML backed up privately. Core v2 preserves the imported send ledger and records. Startup testing migrated the owned development task to the GUI login entry: the task is disabled while its current Core run continues, and the GUI reuses that owner. A second GUI instance did not create another execution process.

The installed `704b256` app has 598 catalog keys; its full Node suite passed 199/199 with zero skips and both CI workflows passed on the exact commit. Root visually checked the bilingual About, Diagnostics inventory (11 rows/four ledgers), official account activity, current Goal counters and ToolActivity in English and Simplified Chinese. Privacy remained on; the widget stayed hidden; `auto` and notification preferences were restored and persisted across GUI-only exit/relaunch. Account/Goal numeric values are omitted; the Goal budget was not provided. ToolActivity showed incomplete coverage and heuristic status as Unavailable without triggering recovery. The read-only account probe found five summary fields and 262 days of daily buckets, with optional `threadUsage` null. Cold state retained all three files with zero mismatches, the protected Desktop remained, and one Core owner was verified. The natural report still has five cycles, four with resume timestamps and one without; all outcomes are PENDING and aggregate status is FAIL because of historical episodes. The user accepts this evidence limit and the lack of a visible toast as preview evidence boundaries, not passes or additional preview-release gates. The public v0.1.0 preview is published; it is not a production-stable release. Physical Windows reboot is deferred to the next version.
