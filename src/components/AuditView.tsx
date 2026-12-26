import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileCode2, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { downloadVerifiedZip, formatZipSize } from '../lib/download';

interface PatchFileMeta {
  path: string;
  action: 'Replace' | 'Add New' | 'Merge';
  purpose: string;
  bytes: number;
}

interface ProjectBundleMeta {
  zip_name: string;
  file_count: number;
  total_bytes: number;
  top_entries: string[];
}

interface AuditData {
  verdict: {
    overall_assessment: string;
    readiness_score_current: number;
    readiness_score_projected: number;
    top_3_priorities: string[];
  };
  findings: Array<{
    id: string;
    severity: 'Critical' | 'High' | 'Medium' | 'Low';
    area: string;
    source_file: string;
    finding: string;
    impact: string;
    remediation: string;
  }>;
  rubric: Array<{
    area: string;
    max_points: number;
    estimated_current: number;
    projected_after_fix: number;
    status: 'Strong' | 'At Risk' | 'Gap';
    evidence: string;
  }>;
  innovations: Array<{
    title: string;
    problem: string;
    solution: string;
    why_it_wins: string;
  }>;
}

export function AuditView() {
  const [data, setData] = useState<AuditData | null>(null);
  const [patchFiles, setPatchFiles] = useState<PatchFileMeta[]>([]);
  const [bundleMeta, setBundleMeta] = useState<ProjectBundleMeta | null>(null);
  const [severityFilter, setSeverityFilter] = useState<'All' | 'Critical' | 'High' | 'Medium' | 'Low'>('All');
  const [dlFullStatus, setDlFullStatus] = useState<{ busy: boolean; msg: string; err?: boolean }>({ busy: false, msg: '' });
  const [dlPatchStatus, setDlPatchStatus] = useState<{ busy: boolean; msg: string; err?: boolean }>({ busy: false, msg: '' });

  useEffect(() => {
    apiFetch<AuditData>('/api/audit/report').then(setData).catch(() => null);
    apiFetch<{ files: PatchFileMeta[] }>('/api/patch/files')
      .then((r) => setPatchFiles(r.files))
      .catch(() => null);
    apiFetch<ProjectBundleMeta>('/api/project/summary')
      .then(setBundleMeta)
      .catch(() => null);
  }, []);

  if (!data) {
    return <div className="max-w-[1360px] mx-auto px-6 py-12 text-sm text-slate-500">Loading audit report...</div>;
  }

  const filteredFindings =
    severityFilter === 'All'
      ? data.findings
      : data.findings.filter((f) => f.severity === severityFilter);

  const coreCurrent = data.rubric.filter((r) => r.area !== 'Bonus Features').reduce((a, b) => a + b.estimated_current, 0);
  const coreProjected = data.rubric.filter((r) => r.area !== 'Bonus Features').reduce((a, b) => a + b.projected_after_fix, 0);
  const bonusProjected = data.rubric.find((r) => r.area === 'Bonus Features')?.projected_after_fix ?? 0;

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-6 space-y-8">
      {/* Executive Header */}
      <section className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-5">
          <div className="max-w-3xl">
            <p className="text-xs font-medium text-orange-700">Submission readiness · self-audit</p>
            <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              One-Shot Compliance Audit of Your Uploaded Submission
            </h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {data.verdict.overall_assessment}
            </p>
          </div>
          <div className="flex items-center gap-6 shrink-0 tabular-nums">
            <div>
              <p className="text-xs text-slate-500">Original estimate (core)</p>
              <p className="text-3xl font-bold text-slate-900">{coreCurrent}<span className="text-sm font-normal text-slate-400">/100</span></p>
            </div>
            <div className="h-10 w-px bg-slate-200" />
            <div>
              <p className="text-xs text-slate-500">Target (not judged)</p>
              <p className="text-3xl font-bold text-orange-600">{coreProjected + bonusProjected}<span className="text-sm font-normal text-slate-400">/130</span></p>
            </div>
          </div>
        </div>

        {/* Complete Working Project Download */}
        <div className="p-5 rounded-xl border border-orange-300 bg-orange-50/60 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-orange-700">
                Option 1 · Recommended (Ready to Run)
              </p>
              <h2 className="text-lg font-bold text-slate-900">
                Download Complete Working Twiggy Genie Project (.zip)
              </h2>
              <p className="text-xs text-slate-700 max-w-2xl leading-relaxed">
                The entire full-stack app seeded with the official <code className="font-mono">twiggy_genie_v1</code> dataset (<strong>120 restaurants, 3,000 dishes, 40 intents</strong>) — React UI, Express API, Streamable HTTP <code className="font-mono">/mcp</code> server, Gemini agent, Firewall v2, ProofLedger, 50-case evals, <code className="font-mono">ARCHITECTURE.md</code>, unit tests, <code className="font-mono">README.md</code>, and <code className="font-mono">START_HERE.txt</code>.{' '}
                {bundleMeta ? `${bundleMeta.file_count} files (${(bundleMeta.total_bytes / 1024).toFixed(0)} KB uncompressed). ` : ''}
                Zero secrets included.
              </p>
            </div>
            <button
              type="button"
              disabled={dlFullStatus.busy}
              onClick={async () => {
                setDlFullStatus({ busy: true, msg: '' });
                const r = await downloadVerifiedZip({
                  directUrl: '/api/project/download.zip',
                  fallbackJsonUrl: '/api/project/bundle',
                  filename: 'twiggy-genie-upgraded.zip',
                  minBytes: 500_000,
                });
                setDlFullStatus({
                  busy: false,
                  err: !r.ok,
                  msg: r.ok
                    ? `Verified & downloaded valid ZIP (${formatZipSize(r.sizeBytes)}). Should NOT be 10 KB — extract with Windows Explorer!`
                    : r.error || 'Download failed.',
                });
              }}
              className="px-5 py-3 text-sm font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-60 rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{dlFullStatus.busy ? 'Preparing ZIP (~3.2 MB)...' : 'Download Full Project (.zip)'}</span>
            </button>
          </div>
          {dlFullStatus.msg && (
            <p className={`text-xs font-medium ${dlFullStatus.err ? 'text-red-700' : 'text-emerald-700'}`}>
              {dlFullStatus.msg}
            </p>
          )}
          <p className="text-[11px] text-slate-600">
            Includes the full updated sources, migrations, lockfile, and deployment guides. Run locally: Unzip → <code className="font-mono bg-white px-1 rounded border border-orange-200">npm ci</code> → copy <code className="font-mono bg-white px-1 rounded border border-orange-200">.env.example</code> to <code className="font-mono bg-white px-1 rounded border border-orange-200">.env</code> (add PostgreSQL URL, JWT secret and Gemini key) → <code className="font-mono bg-white px-1 rounded border border-orange-200">npm run dev</code> → open <code className="font-mono">http://localhost:3000</code>.
          </p>
        </div>

        {/* Downloadable Python Fix Pack */}
        <div className="p-5 rounded-xl border border-slate-200 bg-white space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Option 2 · For this Node/TypeScript project
              </p>
              <h2 className="text-base font-bold text-slate-900">
                Download TypeScript Upgrade Pack (.zip)
              </h2>
              <p className="text-xs text-slate-600 max-w-2xl">
                Use the full project ZIP for a clean installation. The upgrade pack contains replacement files for this Node/TypeScript version, not the older Python project.
              </p>
            </div>
            <button
              type="button"
              disabled={dlPatchStatus.busy}
              onClick={async () => {
                setDlPatchStatus({ busy: true, msg: '' });
                const r = await downloadVerifiedZip({
                  directUrl: '/api/patch/download.zip',
                  fallbackJsonUrl: '/api/patch/bundle',
                  filename: 'twiggy-genie-fixes.zip',
                  minBytes: 5_000,
                });
                setDlPatchStatus({
                  busy: false,
                  err: !r.ok,
                  msg: r.ok ? `Verified & downloaded valid ZIP (${formatZipSize(r.sizeBytes)}).` : r.error || 'Download failed.',
                });
              }}
              className="px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{dlPatchStatus.busy ? 'Preparing...' : 'Download TypeScript Fixes (.zip)'}</span>
            </button>
          </div>
          {dlPatchStatus.msg && (
            <p className={`text-xs font-medium ${dlPatchStatus.err ? 'text-red-700' : 'text-emerald-700'}`}>
              {dlPatchStatus.msg}
            </p>
          )}

          {patchFiles.length > 0 && (
            <div className="border border-slate-200 rounded-lg bg-white divide-y divide-slate-100 overflow-hidden">
              {patchFiles.map((f) => (
                <div key={f.path} className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/60">
                  <div className="min-w-0 flex items-center gap-2.5">
                    <FileCode2 className="w-4 h-4 text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-mono font-medium text-slate-900 truncate">
                        {f.path}
                        <span className="ml-2 font-sans text-[11px] font-normal text-slate-500">
                          {f.action} · {(f.bytes / 1024).toFixed(1)} KB
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-600 truncate">{f.purpose}</p>
                    </div>
                  </div>
                  <a
                    href={`/api/patch/file?path=${encodeURIComponent(f.path)}`}
                    download={f.path.split('/').pop()}
                    className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 hover:border-orange-500 hover:text-orange-700 rounded-md whitespace-nowrap shrink-0 transition-colors"
                  >
                    Download
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Immediate Critical Action Alert */}
        <div className="p-4 rounded-xl border border-red-200 bg-red-50/70 space-y-2">
          <p className="text-sm font-semibold text-red-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
            Reminder: Rotate Previously Shared .env Credentials
          </p>
          <p className="text-xs text-red-900/90 leading-relaxed">
            If credentials have ever been exposed, rotate them before publishing. Keep your actual database connection string, JWT secret and Gemini key outside Git.</p>
        </div>

        {/* Top 3 Priorities */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {data.verdict.top_3_priorities.map((p, idx) => (
            <div key={idx} className="p-4 rounded-xl border border-slate-200 bg-white">
              <p className="text-xs font-medium text-slate-400 tabular-nums">0{idx + 1}. Priority Fix</p>
              <p className="mt-1.5 text-sm text-slate-800 leading-relaxed">{p}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Findings Table */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">Detailed Audit Findings ({filteredFindings.length})</h2>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(['All', 'Critical', 'High', 'Medium', 'Low'] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverityFilter(sev)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  severityFilter === sev ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {sev}
              </button>
            ))}
          </div>
        </div>

        <div className="border border-slate-200 rounded-xl overflow-hidden bg-white overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[760px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 font-medium">
              <tr>
                <th className="px-4 py-3 w-24">ID / Level</th>
                <th className="px-4 py-3 w-44">Area & File</th>
                <th className="px-4 py-3">Issue & Rubric Impact</th>
                <th className="px-4 py-3">Concrete Fix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredFindings.map((f) => (
                <tr key={f.id} className="align-top hover:bg-slate-50/50">
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <p className="font-mono text-xs text-slate-500">{f.id}</p>
                    <p
                      className={`text-xs font-semibold mt-0.5 ${
                        f.severity === 'Critical'
                          ? 'text-red-700'
                          : f.severity === 'High'
                            ? 'text-orange-700'
                            : f.severity === 'Medium'
                              ? 'text-amber-700'
                              : 'text-slate-600'
                      }`}
                    >
                      {f.severity}
                    </p>
                  </td>
                  <td className="px-4 py-3.5">
                    <p className="font-semibold text-slate-900 text-xs">{f.area}</p>
                    <p className="font-mono text-[11px] text-slate-500 mt-0.5">{f.source_file}</p>
                  </td>
                  <td className="px-4 py-3.5 space-y-1">
                    <p className="text-xs text-slate-800 leading-relaxed">{f.finding}</p>
                    <p className="text-xs text-slate-500 leading-relaxed">Impact: {f.impact}</p>
                  </td>
                  <td className="px-4 py-3.5">
                    <p className="text-xs text-slate-800 leading-relaxed">{f.remediation}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Rubric Scorecard */}
      <section className="space-y-4">
        <h2 className="text-lg font-bold text-slate-900">Official Competition Rubric Projection</h2>
        <div className="border border-slate-200 rounded-xl overflow-hidden bg-white overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[680px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 font-medium">
              <tr>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3 text-right">Current</th>
                <th className="px-4 py-3 text-right">After Fixes</th>
                <th className="px-4 py-3 text-right">Max</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {data.rubric.map((r) => (
                <tr key={r.area} className="hover:bg-slate-50/50">
                  <td className="px-4 py-3 font-medium text-slate-900">{r.area}</td>
                  <td className="px-4 py-3 text-right font-mono text-slate-700">{r.estimated_current}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-orange-700">{r.projected_after_fix}</td>
                  <td className="px-4 py-3 text-right font-mono text-slate-400">{r.max_points}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-medium ${
                        r.status === 'Strong'
                          ? 'text-emerald-700'
                          : r.status === 'At Risk'
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}
                    >
                      {r.status === 'Strong' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      )}
                      {r.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">{r.evidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 4 Unique Competition-Winning Innovations */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Why This Architecture Wins: 4 Unique Differentiators (Live in This App)
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Every concept below is implemented live in the Genie, Restaurants, MCP, and Evals tabs — not slideware.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data.innovations.map((inn) => (
            <div key={inn.title} className="p-5 rounded-xl border border-slate-200 bg-white space-y-2.5">
              <h3 className="text-base font-semibold text-slate-900">{inn.title}</h3>
              <p className="text-xs text-slate-600">
                <strong className="text-slate-900">Gap in standard entries:</strong> {inn.problem}
              </p>
              <p className="text-xs text-slate-600">
                <strong className="text-slate-900">Our implementation:</strong> {inn.solution}
              </p>
              <p className="text-xs text-orange-700 font-medium pt-1 border-t border-slate-100">
                Judge takeaway: {inn.why_it_wins}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
