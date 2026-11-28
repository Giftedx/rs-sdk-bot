// Zero-dependency worker result text predicates shared by outcome-classifier and fleet outcome-inbox.

export const SHOP_STOCK_WAIT_RE = /\bboughtTotal=0\b[\s\S]*\bstop=stock-wait\b|\bstop=stock-wait\b[\s\S]*\bboughtTotal=0\b/i;
export const shopStockWaitText = (text: string) => SHOP_STOCK_WAIT_RE.test(text);

const CLAIM_HELD_RE = /^RESULT fail (?:login: )?(?:Error: )?fleet (?:account|trade) claim held\b/;
export const isClaimHeldResult = (result: string) => CLAIM_HELD_RE.test(result);

const STOP_RESULT_RE = /\bstop file\b|\bstopped\b|\bstop requested\b|\/stop unavailable\b|\bAbortError\b|\boperation was aborted\b/;
export const isStopResult = (result: string) => STOP_RESULT_RE.test(result);
