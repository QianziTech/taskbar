import { invoke } from "../run-core.mjs";

// Current @opencode/plugin API. V1's chat.message/session.idle API is not used.
// No public pre-stop boundary in the targeted API: binding and manual review only.
export default async function setup(ctx, config) {
  const sessions = new Set();
  const lifetime = new AbortController();
  const registration = await ctx.session.hook("prompt", async (event) => {
    try {
      const result = await invoke(config, "opencode", { event: "UserPromptSubmit",
        session_id: event.sessionID, cwd: ctx.location.directory, prompt: event.prompt.text }, lifetime.signal);
      if (result.additional_context && !lifetime.signal.aborted) {
        await ctx.session.instructions.entry.put({ sessionID: event.sessionID,
          key: "documentation-governance", value: result.additional_context });
        sessions.add(event.sessionID);
      }
    } catch (error) { console.warn(`documentation-governance: ${error.message}`); }
  });
  return async () => {
    lifetime.abort();
    await registration.dispose();
    await Promise.all([...sessions].map(async (sessionID) => {
      try { await ctx.session.instructions.entry.remove({ sessionID, key: "documentation-governance" }); }
      catch (error) { console.warn(`documentation-governance: ${error.message}`); }
    }));
  };
}
