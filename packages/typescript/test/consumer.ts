import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { createShunt, getShuntDecision, type ShuntDenial, type ShuntOptions } from '@shuntai/sdk';

export function clients(options: ShuntOptions) {
  const transport = createShunt(options);
  return [new OpenAI(transport), new Anthropic(transport)] as const;
}

export function decisionCode(error: unknown) {
  const denial: ShuntDenial | undefined = getShuntDecision(error);
  if (denial?.status === 451) {
    const code: 'shunt_agent_killed' = denial.body.error.code;
    return code;
  }
  return denial?.body.error.code;
}
