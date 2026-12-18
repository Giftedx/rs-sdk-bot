// The server that a bot.env names. This is a leaf module with no imports: bot/rules.ts (the bot facade) and
// session-admission.ts (which fleet-trade-claim.ts imports) both read it, and an import of bot/rules.ts from the
// session admission would join a module cycle through inprocess.ts.

/** The bot's server from its bot.env SERVER line; empty or missing means our local practice server. */
export function serverFromEnv(env: string): string {
    const v = env.match(/^SERVER=(.*)$/m)?.[1]?.trim();
    return v ? v : 'localhost:8888';
}
