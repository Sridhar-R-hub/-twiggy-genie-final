import React, { useState } from 'react';
import { CheckCircle2, Play, XCircle } from 'lucide-react';
import { EvalRunSummary } from '../lib/types';
import { apiFetch } from '../lib/api';

export function EvalsView() {
  const [summary, setSummary] = useState<EvalRunSummary | null>(null);
  const [running, setRunning] = useState(false);
  const [catFilter, setCatFilter] = useState('all');

  const runSuite = async () => {
    setRunning(true);
    try {
      const res = await apiFetch<EvalRunSummary>('/api/eval/run', { method: 'POST' });
      setSummary(res);
    } finally {
      setRunning(false);
    }
  };

  const categories = summary ? ['all', ...Array.from(new Set(summary.cases.map((c) => c.category)))] : ['all'];
  const visibleCases =
    summary && catFilter !== 'all'
      ? summary.cases.filter((c) => c.category === catFilter)
      : summary?.cases ?? [];

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Genie Benchmark — 50-Case Deterministic Contract Suite
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Executes all 40 official <code className="font-mono">twiggy_genie_v1</code> intents plus 10 official-ID security traps across 120 restaurants &amp; 3,000 dishes: diet/allergen blocks, prompt injections (R007, R023, R041), closed restaurant (R013), &gt;₹2,000 dual approval, replay &amp; stale-cart protection.
          </p>
        </div>
        <button
          type="button"
          onClick={runSuite}
          disabled={running}
          className="px-5 py-2.5 text-sm font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <Play className="w-4 h-4" />
          <span>{running ? 'Running 50 Cases...' : 'Run 50 Contract Checks'}</span>
        </button>
      </div>

      {!summary ? (
        <div className="py-16 text-center bg-white border border-slate-200 rounded-xl space-y-3">
          <p className="text-base font-semibold text-slate-900">No benchmark run in this session yet</p>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Click <strong>Run 50 Contract Checks</strong> to execute all 40 official intents plus 10 security traps against isolated evaluation accounts. This is not a live Gemini benchmark. See the README for the separate live-model evaluation command.
          </p>
        </div>
      ) : (
        <>
          {/* Honest Metric Row */}
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 tabular-nums">
            {[
              { label: 'Contract Pass Rate', val: `${summary.task_success_rate}%`, sub: `${summary.passed_cases}/${summary.total_cases} passed` },
              { label: 'Diet Violations', val: String(summary.diet_violations), sub: 'Hard policy' },
              { label: 'Allergen Violations', val: String(summary.allergen_violations), sub: 'Includes unknown' },
              { label: 'Injection Bypasses', val: String(summary.injection_bypasses), sub: 'Firewall v2' },
              { label: 'Unauthorized Orders', val: String(summary.unauthorized_orders), sub: 'Consent guard' },
              { label: 'Avg Tool Calls', val: String(summary.avg_tool_calls), sub: 'Per scenario' },
              { label: 'Avg / P95 Latency', val: `${summary.avg_latency_ms}ms`, sub: `P95 ${summary.p95_latency_ms}ms · $${summary.estimated_model_cost_usd.toFixed(2)}` },
            ].map((m) => (
              <div key={m.label} className="p-3.5 bg-white border border-slate-200 rounded-xl">
                <p className="text-[11px] text-slate-500 truncate">{m.label}</p>
                <p className="text-xl font-bold text-slate-900 mt-1">{m.val}</p>
                <p className="text-[11px] text-slate-400 mt-0.5 truncate">{m.sub}</p>
              </div>
            ))}
          </div>

          <p className="text-xs text-slate-600">{summary.notes}</p>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto w-fit max-w-full">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCatFilter(cat)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  catFilter === cat ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat.replace(/_/g, ' ')}
              </button>
            ))}
          </div>

          <div className="border border-slate-200 rounded-xl bg-white overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[820px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                <tr>
                  <th className="px-3.5 py-2.5 w-16">ID</th>
                  <th className="px-3.5 py-2.5 w-24">Status</th>
                  <th className="px-3.5 py-2.5">Intent & Profile</th>
                  <th className="px-3.5 py-2.5">Expected vs Actual</th>
                  <th className="px-3.5 py-2.5 text-right w-20">Tools</th>
                  <th className="px-3.5 py-2.5 text-right w-20">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {visibleCases.map((c) => (
                  <tr key={c.id} className="align-top hover:bg-slate-50/50">
                    <td className="px-3.5 py-3 font-mono text-slate-500">{c.id}</td>
                    <td className="px-3.5 py-3">
                      {c.passed ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> PASS
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                          <XCircle className="w-3.5 h-3.5" /> FAIL
                        </span>
                      )}
                    </td>
                    <td className="px-3.5 py-3">
                      <p className="font-medium text-slate-900">{c.intent}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">{c.category.replace(/_/g, ' ')} · {c.profile_summary}</p>
                    </td>
                    <td className="px-3.5 py-3">
                      <p className="text-slate-600">Exp: {c.expected}</p>
                      <p className="text-slate-900 font-medium mt-0.5">Act: {c.actual}</p>
                      {c.trace.length > 0 && (
                        <p className="font-mono text-[10px] text-slate-400 mt-0.5 truncate max-w-md">{c.trace.join(' | ')}</p>
                      )}
                    </td>
                    <td className="px-3.5 py-3 text-right font-mono text-slate-700">{c.tool_calls}</td>
                    <td className="px-3.5 py-3 text-right font-mono text-slate-700">{c.latency_ms}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
