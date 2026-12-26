export interface AuditFinding {id:string;severity:'Critical'|'High'|'Medium'|'Low';area:string;source_file:string;finding:string;impact:string;remediation:string}
export interface RubricScore {area:string;max_points:number;estimated_current:number;projected_after_fix:number;status:'Strong'|'At Risk'|'Gap';evidence:string}
export const AUDIT_EXECUTIVE_VERDICT={
  overall_assessment:'Updated Node/TypeScript submission. PostgreSQL persistence, transactional checkout, live Gemini benchmark, lockfile, CI and deployment configuration are implemented. The score below is the original user-supplied estimate and aspirational target, not a judge result. Live provider and public URL must still be verified by the owner.',
  readiness_score_current:90,readiness_score_projected:100,
  top_3_priorities:['Set your rotated PostgreSQL, JWT and Gemini credentials as private environment variables.','Run the 40-intent live-model evaluator and retain its actual results, including failures.','Create a public repository after brief unlock, deploy, and run the SDK smoke test against HTTPS.']
};
export const AUDIT_FINDINGS:AuditFinding[]=[
 {id:'F-01',severity:'Critical',area:'Public deployment',source_file:'render.yaml / DEPLOYMENT.md',finding:'Deployment configuration is included, but a public URL has not been provisioned.',impact:'Judges cannot reach the MCP endpoint until deployed.',remediation:'Deploy from your own new public GitHub repository, then run the SDK smoke script against the HTTPS URL.'},
 {id:'F-02',severity:'High',area:'Live model evidence',source_file:'scripts/run-live-eval.mjs',finding:'The live benchmark requires your private Gemini key; no live scores are fabricated.',impact:'M4/M6 real-provider evidence remains pending.',remediation:'Run all 40 intents, review failed cases, and update the README with --write-readme.'},
 {id:'F-03',severity:'Medium',area:'Database architecture',source_file:'server/persistence.ts',finding:'Transaction-scoped PostgreSQL advisory lock serializes state changes across application processes.',impact:'Provides correctness at demonstration scale but serializes all users.',remediation:'For larger traffic, replace aggregate loading with per-user row-level transactions and pagination.'},
 {id:'F-04',severity:'Low',area:'Context & voice',source_file:'server/data/catalog.ts / src/components/GenieView.tsx',finding:'Meal window is calculated in IST; weather is sample context and voice depends on browser support.',impact:'Do not describe simulated weather as a live forecast.',remediation:'Explain this limitation during the walkthrough; use a live weather provider in a future iteration.'},
];
export const RUBRIC_BREAKDOWN:RubricScore[]=[
 {area:'Auth & Data Model',max_points:10,estimated_current:8,projected_after_fix:10,status:'Strong',evidence:'Per-user JWT/scrypt; persistent PostgreSQL entities, FKs, unique keys, atomic transactions.'},
 {area:'Commerce API',max_points:15,estimated_current:14,projected_after_fix:15,status:'Strong',evidence:'Official 120/3,000 catalog counts; Haversine ETA, lifecycle, closed restaurant & city guard.'},
 {area:'MCP Server',max_points:20,estimated_current:19,projected_after_fix:20,status:'Strong',evidence:'Ten schemas, authenticated Streamable HTTP, SDK smoke, confirmation and concurrent checkout.'},
 {area:'Agent Quality',max_points:20,estimated_current:17,projected_after_fix:20,status:'At Risk',evidence:'Gemini function tools, bounded loops, SSE trace, explicit yes and higher-value approval; live key required.'},
 {area:'Guardrails',max_points:15,estimated_current:15,projected_after_fix:15,status:'Strong',evidence:'Code-level diet, allergens, cart quote and replay checks; quarantine and explicit budget/ETA checks in chat.'},
 {area:'Evals',max_points:10,estimated_current:8,projected_after_fix:10,status:'At Risk',evidence:'Separate 50-case deterministic contract and 40-intent live model runner; live numbers pending.'},
 {area:'Engineering',max_points:10,estimated_current:9,projected_after_fix:10,status:'At Risk',evidence:'Lockfile, CI, Docker, production startup, Render config; owner deployment pending.'},
 {area:'Bonus Features',max_points:30,estimated_current:24,projected_after_fix:28,status:'At Risk',evidence:'Voice, Hinglish, group links, IST context, ProofLedger, counterfactual suggestions; browser/live demo still required.'},
];
export const UNIQUE_INNOVATIONS=[
 {title:'ProofLedger — verifiable decision receipts',problem:'Prompt claims alone do not prove enforcement.',solution:'Hash-chain each tool decision, including its action, summary, constraints and payload digest; persist receipts and scope visibility to the authenticated user.',why_it_wins:'Check tampering and demonstrate code-level safety.'},
 {title:'Counterfactual solver',problem:'Exact constraints can yield no results.',solution:'Offer a single flexible preference adjustment, never diet/allergen exemptions; verify availability on every resulting cart mutation.',why_it_wins:'Makes failure actionable without unsafe substitutions.'},
 {title:'Firewall v2',problem:'Restaurant text is an untrusted input.',solution:'Quarantine known injection signatures and omit free-text descriptions from the LLM tool context. MCP clients receive sanitized descriptions.',why_it_wins:'Separates catalog content from ordering authority.'},
 {title:'Atomic consent protocol',problem:'Concurrent requests may otherwise double-submit orders.',solution:'User, cart version, quote digest, expiry and lock are verified server-side; high-value orders require additional approval; model cannot place orders.',why_it_wins:'Safe, reproducible ordering from the web and external clients.'},
];
