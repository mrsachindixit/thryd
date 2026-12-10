import type { BackendName } from "@thryd/core";

/**
 * Embedded zero-token demo transcripts so `npx thryd --demo` works from any
 * directory (and inside compiled standalone binaries) without cloning the repo.
 */
const DEMO_CLAUDE = [
  '{"type":"summary","summary":"Auth token refresh & rate limit hardening","leafUuid":"a12"}',
  '{"type":"user","uuid":"u1","parentUuid":null,"sessionId":"demo-claude-001","cwd":"/workspace/myapp","version":"2.1.339","timestamp":"2026-12-07T10:00:00Z","message":{"role":"user","content":"Inspect src/auth/session.ts and fix the concurrent 401 refresh bug"}}',
  '{"type":"assistant","uuid":"a1","parentUuid":"u1","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:00:02Z","message":{"role":"assistant","model":"claude-sonnet-4-6","usage":{"input_tokens":1200,"output_tokens":180,"cache_read_input_tokens":800},"content":[{"type":"thinking","thinking":"Let\'s read src/auth/session.ts and search for callers."},{"type":"tool_use","id":"tool_read_1","name":"Read","input":{"file_path":"src/auth/session.ts"}}]}}',
  '{"type":"user","uuid":"u2","parentUuid":"a1","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:00:03Z","toolUseResult":{"file":{"filePath":"src/auth/session.ts","numLines":42}},"message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tool_read_1","content":"export async function refreshAccessToken() {\\n  const res = await fetch(\'/api/refresh\');\\n  return res.json();\\n}"}]}}',
  '{"type":"assistant","uuid":"a2","parentUuid":"u2","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:00:05Z","message":{"role":"assistant","model":"claude-sonnet-4-6","usage":{"input_tokens":1500,"output_tokens":240,"cache_read_input_tokens":900},"content":[{"type":"tool_use","id":"tool_task_1","name":"Task","input":{"description":"Find all callers of refreshAccessToken","subagent_type":"Explore"}}]}}',
  '{"type":"assistant","uuid":"sa1","parentUuid":"a2","parentToolUseId":"tool_task_1","isSidechain":true,"sessionId":"demo-claude-001","timestamp":"2026-12-07T10:00:06Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"tool_grep_1","name":"Grep","input":{"pattern":"refreshAccessToken","path":"src"}}]}}',
  '{"type":"user","uuid":"su1","parentUuid":"sa1","parentToolUseId":"tool_task_1","isSidechain":true,"sessionId":"demo-claude-001","timestamp":"2026-12-07T10:00:07Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tool_grep_1","content":"src/http/client.ts:44:  await refreshAccessToken();"}]}}',
  '{"type":"user","uuid":"u3","parentUuid":"a2","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:00:09Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tool_task_1","content":"Found 1 caller at src/http/client.ts:44"}]}}',
  '{"type":"assistant","uuid":"a3","parentUuid":"u3","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:00:11Z","message":{"role":"assistant","model":"claude-sonnet-4-6","usage":{"input_tokens":1800,"output_tokens":220,"cache_read_input_tokens":1100},"content":[{"type":"tool_use","id":"tool_edit_1","name":"Edit","input":{"file_path":"src/auth/session.ts","old_string":"export async function refreshAccessToken() {","new_string":"let refreshPromise: Promise<Token> | null = null;\\nexport async function refreshAccessToken() {\\n  if (refreshPromise) return refreshPromise;"}}]}}',
  '{"type":"user","uuid":"u4","parentUuid":"a3","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:00:12Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tool_edit_1","content":"Updated src/auth/session.ts"}]}}',
  '{"type":"assistant","uuid":"a4","parentUuid":"u4","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:00:14Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"tool_bash_tsc1","name":"Bash","input":{"command":"npx tsc --noEmit"}},{"type":"tool_use","id":"tool_bash_1","name":"Bash","input":{"command":"npm test -- session.test.ts"}}]}}',
  '{"type":"user","uuid":"u5","parentUuid":"a4","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:00:16Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tool_bash_tsc1","content":"0 type errors"},{"type":"tool_result","tool_use_id":"tool_bash_1","is_error":true,"content":"FAIL src/auth/session.test.ts\\nError: expected refreshPromise to reset on rejection\\nexit 1"}]}}',
  '{"type":"assistant","uuid":"a5","parentUuid":"u5","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:00:18Z","message":{"role":"assistant","usage":{"input_tokens":2100,"output_tokens":310,"cache_read_input_tokens":1200},"content":[{"type":"text","text":"I fixed the in-flight lock, though one test failed because `refreshPromise` needs a `finally` block to reset on error."}]}}',
  '{"type":"user","uuid":"u6","parentUuid":"a5","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:01:00Z","message":{"role":"user","content":[{"type":"text","text":"Instead of clearing manually, add a finally block and re-run tests"}]}}',
  '{"type":"assistant","uuid":"a6","parentUuid":"u6","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:01:02Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"tool_edit_2","name":"Edit","input":{"file_path":"src/auth/session.ts","old_string":"if (refreshPromise) return refreshPromise;","new_string":"if (refreshPromise) return refreshPromise;\\n  refreshPromise = doRefresh().finally(() => { refreshPromise = null; });\\n  return refreshPromise;"}}]}}',
  '{"type":"user","uuid":"u7","parentUuid":"a6","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:01:03Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tool_edit_2","content":"Updated src/auth/session.ts"}]}}',
  '{"type":"assistant","uuid":"a7","parentUuid":"u7","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:01:05Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"tool_bash_tsc2","name":"Bash","input":{"command":"npx tsc --noEmit"}},{"type":"tool_use","id":"tool_bash_2","name":"Bash","input":{"command":"npm test -- session.test.ts"}}]}}',
  '{"type":"user","uuid":"u8","parentUuid":"a7","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:01:07Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tool_bash_tsc2","content":"0 type errors"},{"type":"tool_result","tool_use_id":"tool_bash_2","content":"PASS src/auth/session.test.ts (15 passed)"}]}}',
  '{"type":"assistant","uuid":"a8","parentUuid":"u8","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:01:09Z","message":{"role":"assistant","usage":{"input_tokens":2300,"output_tokens":190,"cache_read_input_tokens":1600},"content":[{"type":"text","text":"Added the `finally` cleanup so rejected refreshes clear `refreshPromise`. All 15 tests now pass."}]}}',
  '{"type":"user","uuid":"u9","parentUuid":"a8","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:02:00Z","message":{"role":"user","content":[{"type":"text","text":"Now run the full integration suite across all workspaces"}]}}',
  '{"type":"assistant","uuid":"a9","parentUuid":"u9","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:02:02Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"tool_bash_3","name":"Bash","input":{"command":"npm run test:integration"}}]}}',
  '{"type":"user","uuid":"u10","parentUuid":"a9","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:02:05Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tool_bash_3","is_error":true,"content":"[Request interrupted by user for tool use]"}]}}',
  '{"type":"system","subtype":"turn_interrupted","uuid":"sys1","parentUuid":"u10","sessionId":"demo-claude-001","timestamp":"2026-12-07T10:02:05Z","content":"Turn interrupted by user"}',
].join("\n");

const DEMO_PI = [
  '{"type":"session","id":"demo-pi-001","cwd":"/app","model":"claude-sonnet-4-6"}',
  '{"type":"user_message","id":"t1","text":"Add error handling to fetchUser"}',
  '{"type":"agent_start"}',
  '{"type":"tool_execution_start","toolCallId":"c1","toolName":"read","args":{"path":"src/user.ts"}}',
  '{"type":"tool_execution_end","toolCallId":"c1","toolName":"read","result":{"content":[{"type":"text","text":"export const fetchUser = () => fetch(\'/user\');"}]},"isError":false}',
  '{"type":"tool_execution_start","toolCallId":"c2","toolName":"bash","args":{"command":"npm test"}}',
  '{"type":"tool_execution_end","toolCallId":"c2","toolName":"bash","result":{"content":[{"type":"text","text":"PASS (8 tests)"}]},"isError":false}',
  '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"Added try/catch error handling in `fetchUser`."}]}}',
  '{"type":"agent_end","usage":{"input":400,"output":90,"cacheRead":120},"cost":0.004,"durationMs":2100}',
].join("\n");

const DEMO_OPENCODE = [
  '{"type":"session.created","properties":{"info":{"id":"demo-opencode-001","directory":"/app"}}}',
  '{"type":"reasoning","part":{"id":"r1","text":"Inspecting src/server.ts before changing port handling."}}',
  '{"type":"tool_use","part":{"callID":"oc-c1","tool":"read","state":{"status":"completed","input":{"filePath":"src/server.ts"},"output":"const port = 3000;"}}}',
  '{"type":"tool_use","part":{"callID":"oc-c2","tool":"bash","state":{"status":"error","input":{"command":"npm test"},"error":"FAIL port test\\nexit 1"}}}',
  '{"type":"text","part":{"text":"Port test failed because port 3000 is hardcoded; ready to patch."}}',
  '{"type":"step_finish","part":{"tokens":{"input":300,"output":75,"cache":{"read":50}},"cost":0.003}}',
].join("\n");

const DEMO_AGY = [
  '{"step_index":0,"source":"USER_EXPLICIT","type":"USER_INPUT","status":"DONE","created_at":"2026-12-08T10:00:00Z","content":"<USER_REQUEST>\\nFix the retry backoff jitter bug in src/net/retry.ts and run tests\\n</USER_REQUEST>\\n<ADDITIONAL_METADATA>\\nThe current local time is: 2026-12-08T10:00:00Z.\\n</ADDITIONAL_METADATA>"}',
  '{"step_index":1,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-12-08T10:00:01Z","model":"gemini-pro","input_tokens":850,"cache_read_tokens":200,"output_tokens":95,"thinking":"I should inspect src/net/retry.ts first to check how jitter is calculated.","tool_calls":[{"name":"read_file","args":{"Path":"\\"src/net/retry.ts\\""}}]}',
  '{"step_index":2,"source":"MODEL","type":"GENERIC","status":"DONE","created_at":"2026-12-08T10:00:02Z","content":"Showing lines 1-6 of 6\\n1: export function computeBackoff(attempt: number): number {\\n2:   return Math.pow(2, attempt) * 100;\\n3: }"}',
  '{"step_index":3,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-12-08T10:00:03Z","model":"gemini-pro","input_tokens":980,"cache_read_tokens":400,"output_tokens":110,"tool_calls":[{"name":"edit_file","args":{"Path":"\\"src/net/retry.ts\\"","Target":"\\"return Math.pow(2, attempt) * 100;\\"","Replacement":"\\"const base = Math.pow(2, attempt) * 100;\\\\n  return Math.round(base * (0.5 + Math.random() * 0.5));\\""}}]}',
  '{"step_index":4,"source":"MODEL","type":"GENERIC","status":"DONE","created_at":"2026-12-08T10:00:04Z","content":"Made 1 replacement in src/net/retry.ts."}',
  '{"step_index":5,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-12-08T10:00:05Z","model":"gemini-pro","input_tokens":1100,"cache_read_tokens":600,"output_tokens":80,"tool_calls":[{"name":"run_command","args":{"CommandLine":"\\"npm test -- retry.test.ts\\""}}]}',
  '{"step_index":6,"source":"MODEL","type":"GENERIC","status":"DONE","created_at":"2026-12-08T10:00:07Z","content":"Command exited with code 0.\\n\\nPASS src/net/retry.test.ts (9 passed)"}',
  '{"step_index":7,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-12-08T10:00:08Z","model":"gemini-pro","input_tokens":1200,"cache_read_tokens":750,"output_tokens":140,"content":"Added bounded jitter (`0.5x..1.0x`) in `computeBackoff()` inside `src/net/retry.ts` and verified all 9 retry tests pass."}',
  '{"step_index":8,"source":"USER_EXPLICIT","type":"USER_INPUT","status":"DONE","created_at":"2026-12-08T10:01:00Z","content":"<USER_REQUEST>\\nAdd a brief JSDoc comment explaining the 0.5x..1.0x jitter range\\n</USER_REQUEST>"}',
  '{"step_index":9,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-12-08T10:01:02Z","model":"gemini-pro","input_tokens":1350,"cache_read_tokens":900,"output_tokens":85,"tool_calls":[{"name":"edit_file","args":{"Path":"\\"src/net/retry.ts\\"","Target":"\\"export function computeBackoff\\"","Replacement":"\\"/** Exponential backoff with bounded 0.5x..1.0x jitter. */\\\\nexport function computeBackoff\\""}}]}',
  '{"step_index":10,"source":"MODEL","type":"GENERIC","status":"DONE","created_at":"2026-12-08T10:01:03Z","content":"Made 1 replacement in src/net/retry.ts."}',
  '{"step_index":11,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-12-08T10:01:05Z","model":"gemini-pro","input_tokens":1420,"cache_read_tokens":980,"output_tokens":70,"content":"Added JSDoc documenting the `0.5x..1.0x` jitter range in `src/net/retry.ts`."}',
].join("\n");

export function getDemoTranscript(backend: BackendName = "claude"): string {
  switch (backend) {
    case "pi":
      return DEMO_PI;
    case "opencode":
      return DEMO_OPENCODE;
    case "agy":
      return DEMO_AGY;
    default:
      return DEMO_CLAUDE;
  }
}
