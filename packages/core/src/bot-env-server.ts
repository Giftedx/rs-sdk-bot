// The server that a bot.env names: the one parse of its SERVER line. This is a leaf module with no imports:
// bot/rules.ts (the bot facade) and session-admission.ts (which fleet-trade-claim.ts imports) both read it, and an
// import of bot/rules.ts from the session admission would join a module cycle through inprocess.ts.

/** The trimmed value of the bot.env SERVER line: '' for an empty line, undefined when the line is missing. Callers that
 * need their own default or case (fleet-vault.ts, specialist-supply.ts, scripts/pvp-relog-combat.ts) start here. */
export function serverLineOf(env: string): string | undefined {
    return env.match(/^SERVER=(.*)$/m)?.[1]?.trim();
}

/** The bot's server from its bot.env SERVER line; empty or missing means our local practice server. */
export function serverFromEnv(env: string): string {
    return serverLineOf(env) || 'localhost:8888';
}
