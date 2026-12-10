/** Client-visible HTTP status and JSON body returned for a policy denial. */
export type ShuntDenial =
  | { status: 429; body: { error: { code: 'shunt_budget_exceeded' | 'shunt_loop_detected'; message: string } } }
  | { status: 451; body: { error: { code: 'shunt_agent_killed'; message: string } } };
