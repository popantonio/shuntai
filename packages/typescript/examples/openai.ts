import OpenAI from 'openai';
import { createShunt, getShuntDecision } from '@shuntai/sdk';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} before running this example.`);
  return value;
}

async function main(): Promise<number> {
  const transport = createShunt({
    baseURL: required('SHUNT_BASE_URL'), // e.g. http://127.0.0.1:8787/openai/v1
    tenantId: required('SHUNT_TENANT_ID'),
    agentId: required('SHUNT_AGENT_ID'),
  });
  const client = new OpenAI({ ...transport, apiKey: required('OPENAI_API_KEY'), maxRetries: 0 });
  try {
    const stream = await client.chat.completions.create({
      model: required('OPENAI_MODEL'), messages: [{ role: 'user', content: 'Hello' }], stream: true,
    });
    for await (const chunk of stream) process.stdout.write(chunk.choices[0]?.delta.content ?? '');
    process.stdout.write('\n');
    return 0;
  } catch (error) {
    const decision = getShuntDecision(error);
    if (decision) {
      console.error(`Shunt HTTP ${decision.status} ${decision.body.error.code}`);
      return 2;
    }
    if (error instanceof OpenAI.RateLimitError) {
      console.error(`OpenAI rate limit (HTTP ${error.status})`);
      return 3;
    }
    throw error;
  }
}

process.exitCode = await main();
