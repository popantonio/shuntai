import type { ShuntDenial } from '../contract.js';

function record(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === 'object') return value as Record<string, unknown>;
}

function decisionForCode(code: unknown, message: string): ShuntDenial | undefined {
  switch (code) {
    case 'shunt_agent_killed':
      return { status: 451, body: { error: { code, message } } };
    case 'shunt_budget_exceeded':
    case 'shunt_loop_detected':
      return { status: 429, body: { error: { code, message } } };
  }
}

/** Decode the public HTTP status and JSON body of a Shunt denial. */
export function parseShuntDecision(status: number, body: unknown): ShuntDenial | undefined {
  const error = record(record(body)?.error);
  if (typeof error?.message !== 'string') return;
  const decision = decisionForCode(error.code, error.message);
  return decision?.status === status ? decision : undefined;
}

/** Read a decision from an OpenAI or Anthropic SDK exception. */
export function getShuntDecision(exception: unknown): ShuntDenial | undefined {
  const sdkError = record(exception);
  if (typeof sdkError?.status !== 'number') return;
  // OpenAI exposes the inner error. Anthropic exposes the entire response body.
  return parseShuntDecision(sdkError.status, sdkError.error) ?? parseShuntDecision(sdkError.status, sdkError);
}
