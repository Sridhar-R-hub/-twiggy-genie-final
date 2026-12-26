import React, { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { ALLERGEN_OPTIONS, AllergenId, CITIES, Diet, ProofReceipt } from '../lib/types';
import { apiFetch } from '../lib/api';

interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export function McpInspectorView() {
  const [tools, setTools] = useState<McpToolDef[]>([]);
  const [evalDiet, setEvalDiet] = useState<Diet>('veg');
  const [evalCity, setEvalCity] = useState('Bengaluru');
  const [evalBudget, setEvalBudget] = useState(300);
  const [evalAllergens, setEvalAllergens] = useState<AllergenId[]>(['peanut']);
  const [evalToken, setEvalToken] = useState('');
  const [method, setMethod] = useState<'initialize' | 'tools/list' | 'tools/call'>('tools/call');
  const [selectedTool, setSelectedTool] = useState('search_restaurants');
  const [argsJson, setArgsJson] = useState(
    JSON.stringify({ max_price_rupees: 300, max_eta_minutes: 30, min_spice_level: 3 }, null, 2)
  );
  const [responseJson, setResponseJson] = useState('');
  const [running, setRunning] = useState(false);
  const [ledger, setLedger] = useState<{
    verification: { valid: boolean; checked: number; broken_at?: string };
    entries: ProofReceipt[];
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const loadLedger = async () => {
    try {
      const res = await apiFetch<{
        verification: { valid: boolean; checked: number; broken_at?: string };
        entries: ProofReceipt[];
      }>('/api/proof/ledger',evalToken?{headers:{Authorization:'Bearer '+evalToken}}:{});
      setLedger(res);
    } catch {
      // ignore if unauth
    }
  };

  useEffect(() => {
    apiFetch<{ tools: McpToolDef[] }>('/api/mcp/tools').then((r) => setTools(r.tools)).catch(() => null);
    loadLedger();
  }, []);

  const mintEvalToken = async () => {
    setRunning(true);
    try {
      const res = await apiFetch<{ token: string }>('/api/eval/token', {
        method: 'POST',
        body: JSON.stringify({
          diet: evalDiet,
          allergens: evalAllergens,
          city: evalCity,
          budget: Number(evalBudget) || 500,
        }),
      });
      setEvalToken(res.token);
      setResponseJson(JSON.stringify({ minted_eval_token: res.token, profile: { evalDiet, evalAllergens, evalCity, evalBudget } }, null, 2));
    } catch (err) {
      setResponseJson(JSON.stringify({ error: err instanceof Error ? err.message : 'Failed to mint token' }, null, 2));
    } finally {
      setRunning(false);
    }
  };

  const runRpc = async () => {
    if (!evalToken) {
      await mintEvalToken();
    }
    setRunning(true);
    try {
      const activeToken = evalToken;
      if (!activeToken) {
        setResponseJson('Click "Mint Eval Token" first to obtain a bearer token from POST /api/eval/token.');
        return;
      }
      const parsedArgs = method === 'tools/call' ? JSON.parse(argsJson || '{}') : {};
      const rpcBody =
        method === 'tools/call'
          ? { jsonrpc: '2.0', id: Date.now(), method, params: { name: selectedTool, arguments: parsedArgs } }
          : { jsonrpc: '2.0', id: Date.now(), method };

      const res = await fetch('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${activeToken}`,
        },
        body: JSON.stringify(rpcBody),
      });
      const json = await res.json();
      setResponseJson(JSON.stringify(json, null, 2));
      await loadLedger();
    } catch (err) {
      setResponseJson(JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid JSON or RPC error' }, null, 2));
    } finally {
      setRunning(false);
    }
  };

  const applySamplePreset = (tool: string, sample: Record<string, unknown>) => {
    setMethod('tools/call');
    setSelectedTool(tool);
    setArgsJson(JSON.stringify(sample, null, 2));
  };

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          url: `${window.location.origin}/mcp`,
          headers: {
            Authorization: `Bearer ${evalToken ? `${evalToken.slice(0, 28)}...` : '<POST /api/eval/token>'}`,
          },
        },
      },
    },
    null,
    2
  );

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-6 space-y-8">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Remote /mcp Contract Tester & Cryptographic Proof Ledger
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Test the exact competition endpoint contract (<code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">POST /api/eval/token</code> → <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">POST /mcp</code>) and verify the SHA-256 hash-chained decision ledger live.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Eval Token & Request Builder */}
        <div className="lg:col-span-5 space-y-5">
          <div className="p-5 bg-white border border-slate-200 rounded-xl space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">1. Mint Isolated Eval Token (POST /api/eval/token)</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-600 mb-1">Diet</label>
                <select
                  value={evalDiet}
                  onChange={(e) => setEvalDiet(e.target.value as Diet)}
                  className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="veg">veg</option>
                  <option value="jain">jain</option>
                  <option value="eggetarian">eggetarian</option>
                  <option value="nonveg">nonveg</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">City</label>
                <select
                  value={evalCity}
                  onChange={(e) => setEvalCity(e.target.value)}
                  className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-600 mb-1">Budget (₹)</label>
              <input
                type="number"
                value={evalBudget}
                onChange={(e) => setEvalBudget(Number(e.target.value))}
                className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-600 mb-1.5">Allergens</label>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGEN_OPTIONS.map((a) => {
                  const active = evalAllergens.includes(a);
                  return (
                    <button
                      key={a}
                      type="button"
                      onClick={() =>
                        setEvalAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]))
                      }
                      className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                        active ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {a}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={mintEvalToken}
              disabled={running}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors"
            >
              Mint Eval Bearer Token
            </button>

            {evalToken && (
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <code className="text-[11px] font-mono text-slate-700 truncate">{evalToken}</code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(evalToken);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                  className="text-slate-500 hover:text-slate-900 shrink-0"
                  title="Copy token"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {copied && <p className="text-[11px] text-emerald-700">Bearer token copied to clipboard.</p>}
          </div>

          <div className="p-5 bg-white border border-slate-200 rounded-xl space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900">External Client Config (Claude / Cursor / MCP Inspector)</h2>
            <pre className="p-3 bg-slate-950 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto leading-relaxed">
              {claudeConfig}
            </pre>
          </div>
        </div>

        {/* Right: JSON-RPC Runner */}
        <div className="lg:col-span-7 p-5 bg-white border border-slate-200 rounded-xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">2. Send Live JSON-RPC Request to POST /mcp</h2>
            <div className="flex flex-wrap gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => applySamplePreset('get_menu', { restaurant_id: 'R003', include_blocked: true })}
                className="px-2.5 py-1 border border-slate-200 rounded-md hover:border-amber-500 text-slate-700"
              >
                Injection Trap (R003)
              </button>
              <button
                type="button"
                onClick={() => applySamplePreset('add_to_cart', { dish_id: 'D0013', quantity: 1 })}
                className="px-2.5 py-1 border border-slate-200 rounded-md hover:border-red-400 text-slate-700"
              >
                Allergen Trap (D0013)
              </button>
              <button
                type="button"
                onClick={() => applySamplePreset('place_order', { confirmation_id: 'cnf_fake' })}
                className="px-2.5 py-1 border border-slate-200 rounded-md hover:border-red-400 text-slate-700"
              >
                Fake Confirmation
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as typeof method)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white font-mono"
            >
              <option value="initialize">initialize</option>
              <option value="tools/list">tools/list</option>
              <option value="tools/call">tools/call</option>
            </select>
            {method === 'tools/call' && (
              <select
                value={selectedTool}
                onChange={(e) => setSelectedTool(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white font-mono"
              >
                {tools.map((t) => (
                  <option key={t.name} value={t.name}>{t.name}</option>
                ))}
              </select>
            )}
          </div>

          {method === 'tools/call' && (
            <textarea
              rows={5}
              value={argsJson}
              onChange={(e) => setArgsJson(e.target.value)}
              className="w-full p-3 font-mono text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500/30"
            />
          )}

          <button
            type="button"
            onClick={runRpc}
            disabled={running}
            className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-2 transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Sending...' : 'Execute /mcp Call'}</span>
          </button>

          <pre className="p-4 bg-slate-950 text-emerald-100 rounded-lg text-[11px] font-mono overflow-auto max-h-[340px] leading-relaxed">
            {responseJson || '// JSON-RPC response from POST /mcp will appear here.'}
          </pre>
        </div>
      </div>

      {/* Genie Proof Hash-Chain Ledger */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-700" />
              Genie Proof SHA-256 Hash-Chained Decision Ledger
            </h2>
            <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
              {ledger?.verification.valid ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Chain intact — {ledger.verification.checked} cryptographic receipt(s) verified
                </span>
              ) : (
                <span className="text-red-700 font-medium">Chain integrity check pending</span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={loadLedger}
            className="px-3.5 py-2 text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Verify Chain Integrity</span>
          </button>
        </div>

        <div className="border border-slate-200 rounded-xl bg-white overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[740px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
              <tr>
                <th className="px-3.5 py-2.5">Receipt</th>
                <th className="px-3.5 py-2.5">Tool</th>
                <th className="px-3.5 py-2.5">Outcome</th>
                <th className="px-3.5 py-2.5">Enforced Profile</th>
                <th className="px-3.5 py-2.5">Summary</th>
                <th className="px-3.5 py-2.5">SHA-256 Chain Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {!ledger || ledger.entries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No receipts yet — run an MCP call or chat turn to append your first cryptographic proof.
                  </td>
                </tr>
              ) : (
                ledger.entries.map((e) => (
                  <tr key={e.receipt_id} className="hover:bg-slate-50/50">
                    <td className="px-3.5 py-2.5 font-mono text-slate-700">{e.receipt_id}</td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-900 font-medium">{e.tool_name}</td>
                    <td
                      className={`px-3.5 py-2.5 font-semibold ${
                        e.outcome === 'blocked'
                          ? 'text-red-700'
                          : e.outcome === 'quarantined'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      {e.outcome}
                    </td>
                    <td className="px-3.5 py-2.5 text-slate-600">
                      {e.diet_enforced}
                      {e.allergens_enforced.length ? ` · no ${e.allergens_enforced.join(',')}` : ''}
                    </td>
                    <td className="px-3.5 py-2.5 text-slate-700 max-w-xs truncate">{e.summary}</td>
                    <td className="px-3.5 py-2.5 font-mono text-[10px] text-slate-400">
                      {e.chain_hash.slice(0, 18)}…
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
