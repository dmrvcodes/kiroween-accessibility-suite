# How Kiro was used

Kiro specs and steering defined what to build, in which order and how to check it. This page starts with what they produced, follows one full cycle from a criterion to a hosted fix, and ends with repository counts.

## What the specs and steering produced

- **A timer contract in the spec.** Captions requirements C-3 and C-5 ask for a visible waiting state while the hosted caption service wakes and for a bounded provider opening. The design fixed the order provider open 10 s < gateway opening deadline 12 s < client ready wait 18 s. The contract was committed together with the first gateway fix (15.a), and the client timer (15.b) and the wake loop (15.c) were then written against it. A new test for the provider-opening criterion failed on the old gateway, which had ended the stream at 7 s with `not_configured`.
- **Two defects found by the hosted smoke, then fixed.** The clean-profile hosted run that Task 15 calls for found that the warm-up request repeated on every service-worker restart, which would keep the free service awake while a panel stays open, and that an empty status region was drawn as a box. After the fix, a 100 s check against a local counting server recorded 1 `GET /health` request instead of 4.
- **Steering rules that show in the product.** [`product.md`](../.kiro/steering/product.md) requires that loss, uncertainty and unsupported states are visible to the user. In the 2026-11-24 browser test, provisional text carried a "Provisional:" label, and a dropped connection left the entry "Gap: Audio unavailable from 0:06 to 0:09." The 45-second recovery window comes from the success criteria in `product.md` and from Captions requirement C-13.
- **Unverified work stays marked.** [`development.md`](../.kiro/steering/development.md) allows a task checkbox only after verification passes. Captions Task 14 is still open because the VoiceOver and NVDA checklists have not been run, and the dated implementation notes record what was not verified.

<!-- 10 s, 12 s, 18 s, 7 s, not_configured: .kiro/specs/captions/tasks.md, "2026-12-02 — Task 15.a" note ("Pre-fix evidence"). Commit order on 2026-12-02: b6fac89 16:57:28 (15.a code), 3040cee 16:57:34 (spec), 3e88fed 17:15:05 (15.b), c7042e3 20:26:13 (15.c): git log --format='%h %ad %s' --date=iso 842b09c..dd160af. Two defects, 4 → 1, 100 s: docs/verification/2026-12-02-hosted-staging-smoke.md, "Findings" and "Fixes on 2026-12-03". "Provisional:" label, gap entry 0:06–0:09: docs/verification/2026-11-24-task14.md, Acceptance scenario steps 3 and 5. 45 seconds: .kiro/steering/product.md "Success criteria"; .kiro/specs/captions/requirements.md C-13. Task 14 open: .kiro/specs/captions/tasks.md, "2026-11-24 14:30 EET — Task 14" note. -->

## Steering

Four steering files in [`.kiro/steering/`](../.kiro/steering/) set the rules every task followed:

- [`product.md`](../.kiro/steering/product.md): target users, MVP boundaries, out-of-scope items and success criteria.
- [`architecture.md`](../.kiro/steering/architecture.md): package boundaries, dependency direction, the shared document model, runtime ownership in each extension and gateway security.
- [`development.md`](../.kiro/steering/development.md): one task at a time, requirement IDs per task, strict TypeScript, and which behaviors need unit or property-based tests.
- [`accessibility.md`](../.kiro/steering/accessibility.md): WCAG 2.2 AA, keyboard and focus rules, live-region rules for captions, and the validation steps for each flow.

<!-- ls .kiro/steering/*.md | wc -l → 4 -->

## One full cycle: the sleeping caption service

The hosted caption service runs on a free Render instance that sleeps after 15 minutes without traffic. Before this cycle, a slow start could end a stream after 5 s, and Captions gave the user no hint that the service was waking.

1. **Spec first** (`3040cee`, 2026-12-02). C-3 gained the criterion "WHEN the gateway is starting after a quiet period THE SYSTEM SHALL tell the user that the caption service is starting and what to do next, and SHALL NOT require the user to re-enter the access code." C-5 gained three criteria for a provider that takes up to 10 s to open, a bounded opening deadline that ends with `provider_unavailable` and releases capacity, and a client wait longer than that deadline. The design gained the timer contract (provider open 10 s < gateway opening deadline 12 s < client ready wait 18 s), and Task 15 gained sub-items 15.a–15.c. This spec commit landed together with the 15.a code commit, 6 seconds after it.
2. **15.a, gateway opening deadline** (`b6fac89`). The 5 s configure deadline kept running while the provider opened. A new test failed on the unchanged gateway: the stream ended at 7 s with `not_configured`. The fix replaces it with a 12 s opening deadline. Gateway tests went from 102 to 109.
3. **15.b, client timers and copy** (`3e88fed`, `5549da5`). The stream-ready wait went from 5 s to 18 s and the reconnect deadline from 20 s to 30 s. Error text no longer tells the user to start a local gateway, and the typed access code stays in the field after a failure. A mutation check confirmed that the new tests fail against the old component.
4. **15.c, wake loop** (`c7042e3`, `56846ca`). Before Unlock and before Start, Captions sends a 3 s health probe; if it fails, the panel shows "Starting the caption service. This can take up to a minute." and Captions retries with 8 s probes and 2 s pauses for up to 90 s. The tab-capture stream ID is requested only after the service answers. When a panel connects, the service worker also sends one pre-warm probe, at most one per 60 s, with the limit kept in the worker's memory. Captions tests went from 274 to 308, including fast-check properties with a virtual clock.
5. **Hosted smoke** (`0a4ce81`, [record](verification/2026-12-02-hosted-staging-smoke.md)). In a clean Chrome profile against the hosted fake-provider gateway, the whole path passed with sample captions. The pre-warm woke the sleeping service in 17.4 s and 17.8 s, and a Start after 16.6 minutes of inactivity waited 13.2 s and then captured the tab. The smoke found two defects:
   - Chrome restarted the service worker about every 30 s while the panel was open (5 worker instances in 150 s). A new worker does not remember the last pre-warm, so by code reading each restart sent it again and an open panel would keep the free service awake. The measurement in the next step confirmed this.
   - An empty status region was drawn as a box in the recovery view.
6. **Fixes** (`5a3046d`, `ce05df9`). The panel now tells the worker whether it is opening or reconnecting, and only an opening pre-warms. Measured with the development build against a local counting server, with the panel open for 100 s: 4 `GET /health` requests before the fix and 1 after. An `:empty` rule removes the box; a unit test covers it, and it has not been re-checked in a browser.

<!-- 15 minutes: docs/deployment/render.md. 5 s, 7 s, 12 s, 18 s, 20 s → 30 s, 102 → 109, 274 → 308: .kiro/specs/captions/tasks.md notes "2026-12-02 — Task 15.a", "Task 15.b", "Task 15.c". 3 s, 8 s, 2 s, 90 s, 60 s: same 15.c note. 17.4 s, 17.8 s, 16.6 min, 13.2 s, 30 s worker restarts, 5 instances in 150 s, 4 → 1, 100 s: docs/verification/2026-12-02-hosted-staging-smoke.md. Commits: git log --oneline 842b09c..dd160af. -->

## Repository counts

The counts in this section were computed from the repository at commit `dd160af`; the method for each is in an HTML comment next to it.

### Specs

Three specs, each with `requirements.md`, `design.md` and `tasks.md`, implemented in the order given in [`.kiro/specs/README.md`](../.kiro/specs/README.md):

| Spec | EARS criteria | Tasks | Tasks marked `[x]` | Other markers | Tasks with Kiro execution history |
|------|--------------:|------:|-------------------:|---------------|----------------------------------:|
| [shared-foundation](../.kiro/specs/shared-foundation/) | 29 | 8 | 8 | none | 7 |
| [reader](../.kiro/specs/reader/) | 32 | 10 | 8 | Tasks 9 and 10 `[~]` | 10 |
| [captions](../.kiro/specs/captions/) | 49 | 15 | 13 | Task 14 `[ ]`, Task 15 `[-]` | 12 |
| **Total** | **110** | **33** | **29** | | **29** |

Of the 110 criteria, 85 start from a trigger line (69 `WHEN`, 15 `IF`, 1 `WHILE`) and 25 are unconditional `THE SYSTEM SHALL` rules. Requirement IDs (SF-1…SF-10, R-1…R-10, C-1…C-13) are cited in every task, in the implementation notes and in many test names.

<!--
EARS criteria: one criterion = one line that contains "SHALL" in a requirements.md file
(THE SYSTEM SHALL, THEN THE SYSTEM SHALL, THE GATEWAY SHALL).
  grep -c 'SHALL' .kiro/specs/{shared-foundation,reader,captions}/requirements.md → 29, 32, 49
Trigger lines: grep -hE '^(WHEN|WHILE|IF) ' .kiro/specs/*/requirements.md | awk '{print $1}' | sort | uniq -c → 69 WHEN, 15 IF, 1 WHILE
Pairing: awk '/SHALL/{ if (prev ~ /^(WHEN|IF|WHILE) /) t++; else u++ } NF{prev=$0}' per file → 25+24+36 triggered, 4+8+13 unconditional.
Tasks: grep -cE '^- \[.\] [0-9]+\.' and grep -cE '^- \[x\] [0-9]+\.' on each tasks.md → 8/8, 10/8, 15/13.
Execution history: committed tasks.meta.json (git show HEAD:...), count keys of "executionHistory" whose array is non-empty → 7, 10, 12 (57 entries in total: 14, 18, 25).
Shared-foundation Task 5 and Captions Tasks 1, 3 and 4 have no recorded execution.
-->

### Implementation notes

Each `tasks.md` also holds dated implementation notes: what was built, decisions that differ from the design, the exact verification commands and their results, and what was not verified. There are 8 notes in shared-foundation, 8 in Reader and 33 in Captions.

<!-- grep -c '^### 2026' .kiro/specs/{shared-foundation,captions}/tasks.md → 8, 33; grep -c '^### Task' .kiro/specs/reader/tasks.md → 8 -->

### Property-based tests

The development steering asks for property-based tests on transcript revision ordering, duplicate finals, document round trips and bookmark stability. 19 of the 64 committed test files import fast-check. They contain 34 `fc.assert` calls, with 30 `fc.property` and 4 `fc.asyncProperty` definitions. Examples: transcript reduction under reordered, duplicated and delayed events (`apps/captions/tests/transcript-reducer.test.ts`), media time mapping across pause, seek and rate changes (`apps/captions/tests/time-mapping.test.ts`), lossless transfer round trips (`packages/core/src/transfer/transfer-bundle.test.ts`) and the caption-service wake loop under a virtual clock (`apps/captions/tests/gateway-wake.test.ts`).

<!--
git ls-files | grep -E '\.test\.(ts|tsx)$' | wc -l → 64
git ls-files | grep -E '\.test\.(ts|tsx)$' | xargs grep -l 'from "fast-check"' | wc -l → 19
in those files: grep -o 'fc\.assert(' → 34; grep -o 'fc\.property(' → 30; grep -o 'fc\.asyncProperty(' → 4
-->

## What was not done in Kiro

Deployment, the Render configuration and the browser verification runs were driven from Claude Code, not Kiro. In this cycle, the hosted smoke record (`0a4ce81`), the two fixes (`5a3046d`, `ce05df9`), the switch of `render.yaml` to the Deepgram profile (`63556ff`) and the local Deepgram run record (`dd160af`) carry a Claude Code co-author trailer.

<!-- git log -1 --format='%(trailers:key=Co-Authored-By,valueonly)' <commit> -->
