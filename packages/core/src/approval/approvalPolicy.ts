// Which tool calls run at once, which wait for the visitor's answer, which the Auto mode's classifier judges and
// which are refused. The decision is pure: the conversation loop shows the card, asks the classifier and runs the tool.

import type { ToolCall, ToolDefinition } from '../types.ts';

// Ask shows a card for a call that nothing else settled, Auto sends it to the classifier and Trust runs it.
export type ApprovalMode = 'ask' | 'auto' | 'trust';

// A site's rule for the calls of a tool: `tool` is one exact name or a pattern of names, and `when`, if given, a
// condition on the call's arguments.
export interface ApprovalRule {
  tool: string | RegExp;
  when?: (args: Record<string, unknown>) => boolean;
  effect: 'allow' | 'ask' | 'deny';
}

export interface ApprovalPolicy {
  mode: ApprovalMode;
  // Read in order: the first rule that matches a call settles it.
  rules?: readonly ApprovalRule[];
}

// The call runs, waits for the visitor's answer, goes to the classifier, or is refused.
export type ApprovalAction = 'run' | 'ask' | 'classify' | 'deny';

// The step of the decision order that settled the call.
export type ApprovalReason = 'not-offered' | 'rule' | 'approved-kind' | 'read-only' | 'mode';

export interface ApprovalDecision {
  action: ApprovalAction;
  reason: ApprovalReason;
}

const RULE_ACTIONS: Record<ApprovalRule['effect'], ApprovalAction> = { allow: 'run', ask: 'ask', deny: 'deny' };
const MODE_ACTIONS: Record<ApprovalMode, ApprovalAction> = { ask: 'ask', auto: 'classify', trust: 'run' };

// A string names one tool exactly. A pattern is read with `search`, which reads the name from its start whatever
// position a global or sticky expression kept from an earlier test, and leaves that position as it was, so the same
// call always gets the same decision.
function matches({ tool, when }: ApprovalRule, call: ToolCall): boolean {
  const named = typeof tool === 'string' ? tool === call.name : call.name.search(tool) !== -1;
  return named && (!when || when(call.arguments));
}

// The decision order, the same in every mode: a tool the model was not offered is refused. Then the site's rules,
// where the first match wins and settles the call before the mode is read, so `deny` holds even in Trust and `ask`
// shows a card even in Auto and Trust. Then the kinds the visitor approved, then a tool annotated read only, then
// the mode. `tool` is the tool the model was offered under the call's name, or nothing when it was offered no such
// tool, and `approvedKinds` the names of the tools the visitor approved for the rest of the conversation.
export function decideApproval({ call, tool, policy, approvedKinds }: {
  call: ToolCall;
  tool?: ToolDefinition;
  policy: ApprovalPolicy;
  approvedKinds?: ReadonlySet<string>;
}): ApprovalDecision {
  if (!tool) {
    return { action: 'deny', reason: 'not-offered' };
  }
  const rule = policy.rules?.find((candidate) => matches(candidate, call));
  if (rule) {
    return { action: RULE_ACTIONS[rule.effect], reason: 'rule' };
  }
  if (approvedKinds?.has(call.name)) {
    return { action: 'run', reason: 'approved-kind' };
  }
  if (tool.annotations?.readOnlyHint === true) {
    return { action: 'run', reason: 'read-only' };
  }
  return { action: MODE_ACTIONS[policy.mode], reason: 'mode' };
}
