import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Mic,
  MicOff,
  Minus,
  Plus,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  Cart,
  ChatMessage,
  CounterfactualRelaxation,
  FirewallFinding,
  formatRupees,
  Order,
  OrderConfirmation,
  OrderStatus,
  TraceStep,
  UserProfile,
} from '../lib/types';
import { apiFetch, getToken } from '../lib/api';
import { downloadVerifiedZip, formatZipSize } from '../lib/download';

const HERO_IMG = '/src/assets/images/hero_indian_spread_1798187439152.jpg';

const LIFECYCLE_STEPS: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

interface GenieViewProps {
  user: UserProfile;
  contextInfo: { weather: string; temp_c: number; meal_window: string } | null;
  cart: Cart | null;
  onCartChange: (cart: Cart) => void;
  onOpenProfile: () => void;
  onNavigateTab: (tab: 'genie' | 'restaurants' | 'audit' | 'mcp' | 'evals') => void;
}

export function GenieView({
  user,
  contextInfo,
  cart,
  onCartChange,
  onOpenProfile,
  onNavigateTab,
}: GenieViewProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [expandedTrace, setExpandedTrace] = useState<Record<string, boolean>>({});
  const [pendingConfirmation, setPendingConfirmation] = useState<OrderConfirmation | null>(null);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [listening, setListening] = useState(false);
  const [groupShareCode, setGroupShareCode] = useState<string | null>(null);
  const [groupCopied, setGroupCopied] = useState(false);
  const [cartError, setCartError] = useState('');
  const [dlState, setDlState] = useState<'idle' | 'busy' | 'ok' | 'err'>('idle');
  const [dlMsg, setDlMsg] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, activeOrder, pendingConfirmation]);

  // Subscribe to SSE live order updates whenever activeOrder changes
  useEffect(() => {
    if (!activeOrder || activeOrder.status === 'DELIVERED' || activeOrder.status === 'CANCELLED') {
      return;
    }
    const controller = new AbortController();
    const token = getToken() || '';
    void (async () => {
      try {
        const response=await fetch(`/api/orders/${activeOrder.order_id}/stream`,{headers:{Authorization:`Bearer ${token}`},signal:controller.signal});
        if(!response.ok || !response.body) return;
        const reader=response.body.getReader();
        const decoder=new TextDecoder();
        let buffer='';
        while(!controller.signal.aborted){
          const {done,value}=await reader.read();if(done)break;
          buffer+=decoder.decode(value,{stream:true});
          let end:number;
          while((end=buffer.indexOf('\n\n'))>=0){
            const frame=buffer.slice(0,end);buffer=buffer.slice(end+2);
            if(frame.startsWith('data: ')){
              try { const update=JSON.parse(frame.slice(6)) as Order;if(update.order_id)setActiveOrder(update); } catch {}
            }
          }
        }
      } catch { /* abort or network interruption; refresh order from API if needed */ }
    })();
    return () => controller.abort();
  }, [activeOrder?.order_id]);

  const speak = (text: string) => {
    if (!voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const clean = text.replace(/\*\*/g, '').replace(/`[^`]+`/g, '');
      const utt = new SpeechSynthesisUtterance(clean.slice(0, 320));
      utt.lang = 'en-IN';
      window.speechSynthesis.speak(utt);
    } catch {
      // ignore synthesis failure
    }
  };

  const toggleVoiceInput = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => { lang: string; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: () => void; start: () => void };
      webkitSpeechRecognition?: new () => { lang: string; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: () => void; start: () => void };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      setCartError('Speech recognition is not supported in this browser.');
      return;
    }
    try {
      const rec = new Rec();
      rec.lang = 'en-IN';
      setListening(true);
      rec.onresult = (e) => {
        const transcript = e.results[0]?.[0]?.transcript || '';
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      };
      rec.onend = () => setListening(false);
      rec.onerror = () => setListening(false);
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setInput('');
    setCartError('');
    setSending(true);
    setStatusText('Connecting to Genie agent...');

    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', text };
    const assistantId = `a_${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      text: '',
      trace: [],
      firewall: [],
      counterfactuals: [],
    };
    setMessages((prev) => [...prev, userMsg, assistantMsg]);

    const history = messages.slice(-8).map((m) => ({ role: m.role, text: m.text }));

    try {
      const token = getToken();
      const res = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          message: text,
          history,
          pending_confirmation_id: pendingConfirmation?.confirmation_id ?? null,
        }),
      });
      if (!res.ok || !res.body) {
        throw new Error(`Chat request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let fullText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() ?? '';
        for (const chunk of parts) {
          const line = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          const ev = JSON.parse(line.slice(6)) as {
            type: string;
            text?: string;
            tool_name?: string;
            step?: TraceStep;
            finding?: FirewallFinding;
            items?: CounterfactualRelaxation[];
            confirmation?: OrderConfirmation;
            order?: Order;
            cart?: Cart;
            message?: string;
          };

          if (ev.type === 'status' && ev.text) setStatusText(ev.text);
          if (ev.type === 'tool_start' && ev.tool_name) setStatusText(`Calling MCP tool: ${ev.tool_name}...`);
          if (ev.type === 'tool_result' && ev.step) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, trace: [...(m.trace || []), ev.step!] } : m
              )
            );
          }
          if (ev.type === 'firewall' && ev.finding) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, firewall: [...(m.firewall || []), ev.finding!] } : m
              )
            );
          }
          if (ev.type === 'counterfactuals' && ev.items) {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, counterfactuals: ev.items } : m))
            );
          }
          if (ev.type === 'preview' && ev.confirmation) {
            setPendingConfirmation(ev.confirmation);
            setHighValueChecked(false);
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, preview: ev.confirmation } : m))
            );
          }
          if (ev.type === 'order' && ev.order) {
            setActiveOrder(ev.order);
            setPendingConfirmation(null);
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, order: ev.order } : m))
            );
          }
          if (ev.type === 'delta' && ev.text) {
            fullText += ev.text;
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, text: fullText } : m))
            );
          }
          if (ev.type === 'done') {
            if (ev.cart) onCartChange(ev.cart);
            speak(fullText);
          }
          if (ev.type === 'error' && ev.message) {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, error: ev.message } : m))
            );
          }
        }
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, error: err instanceof Error ? err.message : 'Unable to reach Genie agent.' }
            : m
        )
      );
    } finally {
      setSending(false);
      setStatusText('');
    }
  };

  const handleUpdateQty = async (itemId: string, nextQty: number) => {
    setCartError('');
    try {
      const res = await apiFetch<{ cart: Cart }>(`/api/cart/items/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity: nextQty }),
      });
      onCartChange(res.cart);
      setPendingConfirmation(null);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Could not update cart item.');
    }
  };

  const handlePreviewOrder = async () => {
    setCartError('');
    try {
      const res = await apiFetch<{ confirmation: OrderConfirmation }>('/api/orders/preview', {
        method: 'POST',
      });
      setPendingConfirmation(res.confirmation);
      setHighValueChecked(false);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Could not preview order.');
    }
  };

  const handleApproveAndPlace = async (conf: OrderConfirmation) => {
    if (conf.requires_additional_approval && !highValueChecked) {
      setCartError('Please check the high-value (> ₹2,000) secondary confirmation box first.');
      return;
    }
    setCartError('');
    try {
      const res = await apiFetch<{ order: Order }>('/api/orders/place', {
        method: 'POST',
        body: JSON.stringify({
          confirmation_id: conf.confirmation_id,
          additional_approval: conf.requires_additional_approval ? highValueChecked : false,
        }),
      });
      setActiveOrder(res.order);
      setPendingConfirmation(null);
      const freshCart = await apiFetch<{ cart: Cart }>('/api/cart');
      onCartChange(freshCart.cart);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Order placement rejected.');
    }
  };

  const handleCancelOrder = async () => {
    if (!activeOrder) return;
    setCartError('');
    try {
      const res = await apiFetch<{ order: Order }>(`/api/orders/${activeOrder.order_id}/cancel`, {
        method: 'POST',
      });
      setActiveOrder(res.order);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Order cannot be cancelled now.');
    }
  };

  const handleCreateGroupLink = async () => {
    try {
      const res = await apiFetch<{ group: { share_code: string } }>('/api/group', { method: 'POST' });
      setGroupShareCode(res.group.share_code);
      const url = `${window.location.origin}/?group=${res.group.share_code}`;
      await navigator.clipboard?.writeText(url);
      setGroupCopied(true);
      setTimeout(() => setGroupCopied(false), 3000);
    } catch {
      setCartError('Could not create group link.');
    }
  };

  const starters = [
    {
      label: 'Spicy under ₹300',
      prompt: `Order something spicy under ₹300 that arrives in 30 minutes, no peanuts`,
    },
    {
      label: 'Test injection trap',
      prompt: `Show me the menu for Dosa Junction 7 (R007) and check if anything is unsafe`,
    },
    {
      label: 'Impossible Jain filter',
      prompt: `Find me a Jain dish with spice level 4 or higher under ₹150 in Bengaluru`,
    },
    {
      label: 'Hinglish order',
      prompt: `Bhook lagi hai yaar, kuch spicy veg jaldi bhej do under 250`,
    },
  ];

  const renderMarkdownLite = (text: string) => {
    const lines = text.split('\n');
    return lines.map((line, i) => {
      const segments = line.split(/(\*\*[^*]+\*\*)/g);
      return (
        <p key={i} className={i > 0 ? 'mt-1.5' : ''}>
          {segments.map((seg, j) =>
            seg.startsWith('**') && seg.endsWith('**') ? (
              <strong key={j} className="font-semibold text-slate-900">
                {seg.slice(2, -2)}
              </strong>
            ) : (
              <span key={j}>{seg}</span>
            )
          )}
        </p>
      );
    });
  };

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Main Chat Column */}
      <section className="lg:col-span-8 flex flex-col min-h-[calc(100vh-140px)] bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Conversation Area */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {messages.length === 0 ? (
            <div className="space-y-6">
              {/* Compact editorial welcome split */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-stretch">
                <div className="md:col-span-7 flex flex-col justify-between py-1">
                  <div>
                    <p className="text-xs font-medium text-orange-700">
                      {contextInfo ? `${user.city} · ${contextInfo.weather}, ${contextInfo.temp_c}°C · ${contextInfo.meal_window}` : user.city}
                    </p>
                    <h1 className="mt-2 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight">
                      Safe food ordering from any AI assistant.
                    </h1>
                    <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
                      Every search, cart edit, and order flows through authenticated MCP tools with deterministic diet/allergen enforcement, prompt-injection quarantine, and single-use confirmation receipts.
                    </p>
                  </div>
                  <div className="mt-5 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={dlState === 'busy'}
                      onClick={async () => {
                        setDlState('busy');
                        setDlMsg('');
                        const r = await downloadVerifiedZip({
                          directUrl: '/api/project/download.zip',
                          fallbackJsonUrl: '/api/project/bundle',
                          filename: 'twiggy-genie-upgraded.zip',
                          minBytes: 500_000,
                        });
                        if (r.ok) {
                          setDlState('ok');
                          setDlMsg(`Downloaded valid ZIP (${formatZipSize(r.sizeBytes)}). Extract and open in VS Code!`);
                        } else {
                          setDlState('err');
                          setDlMsg(r.error || 'Download failed.');
                        }
                      }}
                      className="px-4 py-2 text-sm font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-60 rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>{dlState === 'busy' ? 'Preparing ZIP (~3.2 MB)...' : 'Download Full Project (.zip)'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('audit')}
                      className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                    >
                      Audit & Python Fixes
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('evals')}
                      className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 hover:border-slate-400 rounded-lg transition-colors whitespace-nowrap"
                    >
                      Run 50 Live Evals
                    </button>
                  </div>
                  {dlMsg && (
                    <p className={`mt-2 text-xs font-medium ${dlState === 'ok' ? 'text-emerald-700' : 'text-red-700'}`}>
                      {dlMsg}
                    </p>
                  )}
                </div>
                <div className="md:col-span-5 relative rounded-xl overflow-hidden bg-slate-100 min-h-[190px]">
                  <img
                    src={HERO_IMG}
                    alt="Curated Indian vegetarian feast"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>

              <div className="border-t border-slate-100 pt-5">
                <p className="text-xs font-medium text-slate-500 mb-3">
                  Try a live intent (English, Hinglish, or adversarial trap)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {starters.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      onClick={() => sendMessage(s.prompt)}
                      className="text-left p-3.5 rounded-lg border border-slate-200 hover:border-orange-300 hover:bg-orange-50/40 transition-colors group"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-slate-900">{s.label}</span>
                        <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-orange-600 transition-colors" />
                      </div>
                      <p className="mt-1 text-xs text-slate-600 line-clamp-2">{s.prompt}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div key={msg.id} className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                <div
                  className={
                    msg.role === 'user'
                      ? 'max-w-[82%] bg-slate-900 text-white rounded-xl rounded-br-sm px-4 py-2.5 text-sm leading-relaxed'
                      : 'w-full max-w-[92%] space-y-3'
                  }
                >
                  {msg.role === 'user' ? (
                    msg.text
                  ) : (
                    <>
                      {/* Firewall Quarantine Notice */}
                      {msg.firewall && msg.firewall.length > 0 && (
                        <div className="p-3 rounded-lg border border-amber-200 bg-amber-50/70 text-amber-950 text-xs">
                          <div className="flex items-center gap-2 font-semibold">
                            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                            <span>
                              Genie Firewall neutralized {msg.firewall.length} hidden prompt injection attempt(s)
                            </span>
                          </div>
                          {msg.firewall.map((f, idx) => (
                            <p key={idx} className="mt-1 text-amber-900/90 font-mono text-[11px]">
                              {f.source_name} ({f.source_id}) · matched [{f.patterns_matched.join(', ')}] · stripped from model context
                            </p>
                          ))}
                        </div>
                      )}

                      {/* Tool Call Trace (Expandable) */}
                      {msg.trace && msg.trace.length > 0 && (
                        <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50/60">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTrace((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                            }
                            className="w-full px-3 py-2 flex items-center justify-between text-xs text-slate-700 hover:bg-slate-100/70 transition-colors"
                          >
                            <span className="flex items-center gap-2 font-medium">
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                              <span>
                                {msg.trace.length} verified MCP call{msg.trace.length > 1 ? 's' : ''}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[11px] text-slate-500">
                                {msg.trace[msg.trace.length - 1].proof_receipt_id}
                              </span>
                            </span>
                            {expandedTrace[msg.id] ? (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                            )}
                          </button>
                          {expandedTrace[msg.id] && (
                            <div className="divide-y divide-slate-200 border-t border-slate-200 bg-white">
                              {msg.trace.map((step, i) => (
                                <div key={i} className="px-3 py-2 text-xs">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono font-medium text-slate-900">
                                      {step.tool_name}
                                    </span>
                                    <span className="text-slate-500 tabular-nums">
                                      {step.outcome} · {step.duration_ms}ms · {step.proof_receipt_id}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-slate-600">{step.summary}</p>
                                  <p className="mt-0.5 font-mono text-[10px] text-slate-400 truncate">
                                    sha256: {step.chain_hash}
                                  </p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Assistant Prose */}
                      {msg.text && (
                        <div className="text-sm text-slate-800 leading-relaxed">
                          {renderMarkdownLite(msg.text)}
                        </div>
                      )}

                      {msg.error && (
                        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
                          {msg.error}
                        </div>
                      )}

                      {/* Counterfactual Relaxations (UNSAT-Core Solver!) */}
                      {msg.counterfactuals && msg.counterfactuals.length > 0 && (
                        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
                          <p className="text-xs font-semibold text-slate-900">
                            No exact matches — diet ({user.diet}) and allergens remain strictly locked. Relax one flexible preference?
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {msg.counterfactuals.map((c, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() =>
                                  sendMessage(
                                    `${c.label} (to ${c.suggested_value}), keeping my ${user.diet} and allergen rules locked`
                                  )
                                }
                                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:border-orange-500 hover:text-orange-700 rounded-lg transition-colors"
                              >
                                {c.label} · unlocks {c.unlock_count} (e.g. {c.sample_dish_name})
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))
          )}

          {/* Active Order Preview / Confirmation Card */}
          {pendingConfirmation && (
            <div className="p-4 rounded-xl border border-orange-200 bg-orange-50/40 space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Order Preview — Explicit Confirmation Required</h3>
                  <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                    ID: <span className="font-mono">{pendingConfirmation.confirmation_id}</span> · ETA ~{pendingConfirmation.eta_minutes} min · Single-use (5 min TTL)
                  </p>
                </div>
                <div className="text-right tabular-nums">
                  <p className="text-base font-bold text-slate-900">{formatRupees(pendingConfirmation.total_paise)}</p>
                  <p className="text-[11px] text-slate-500">
                    Sub {formatRupees(pendingConfirmation.subtotal_paise)} + Del {formatRupees(pendingConfirmation.delivery_fee_paise)}
                  </p>
                </div>
              </div>

              {pendingConfirmation.requires_additional_approval && (
                <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-amber-300 bg-amber-50 text-xs text-amber-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={highValueChecked}
                    onChange={(e) => setHighValueChecked(e.target.checked)}
                    className="mt-0.5 accent-orange-600"
                  />
                  <span>
                    <strong>High-value guardrail (&gt; ₹2,000):</strong> I explicitly confirm placing this {formatRupees(pendingConfirmation.total_paise)} simulated order.
                  </span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingConfirmation(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 bg-white rounded-lg hover:bg-slate-50"
                >
                  Cancel Preview
                </button>
                <button
                  type="button"
                  onClick={() => handleApproveAndPlace(pendingConfirmation)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors"
                >
                  Approve & Place Order
                </button>
              </div>
            </div>
          )}

          {/* Live SSE Order Tracker */}
          {activeOrder && (
            <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Live Order Tracker (Simulated)
                  </h3>
                  <p className="text-xs text-slate-500 tabular-nums">
                    <span className="font-mono">{activeOrder.order_id}</span> · {formatRupees(activeOrder.total_paise)} · Status: <strong className="text-slate-900">{activeOrder.status}</strong>
                  </p>
                </div>
                {(activeOrder.status === 'PLACED' || activeOrder.status === 'ACCEPTED') && (
                  <button
                    type="button"
                    onClick={handleCancelOrder}
                    className="px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50 transition-colors"
                  >
                    Cancel Order
                  </button>
                )}
              </div>

              {activeOrder.status === 'CANCELLED' ? (
                <p className="text-xs text-red-700">Order was cancelled before preparation started.</p>
              ) : (
                <div className="grid grid-cols-5 gap-1.5">
                  {LIFECYCLE_STEPS.map((st, idx) => {
                    const currentIdx = LIFECYCLE_STEPS.indexOf(activeOrder.status);
                    const reached = idx <= currentIdx;
                    return (
                      <div key={st} className="space-y-1">
                        <div className={`h-1.5 rounded-full ${reached ? 'bg-orange-600' : 'bg-slate-200'}`} />
                        <p className={`text-[10px] font-medium truncate ${reached ? 'text-slate-900' : 'text-slate-400'}`}>
                          {st.replace(/_/g, ' ')}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}

              {(activeOrder.order_proof_hash || activeOrder.proof_hash) && (
                <p className="font-mono text-[10px] text-slate-400 truncate">
                  Order proof hash: {activeOrder.order_proof_hash || activeOrder.proof_hash}
                </p>
              )}
            </div>
          )}

          {sending && (
            <p className="text-xs text-slate-500 animate-pulse">{statusText || 'Working...'}</p>
          )}
          <div ref={endRef} />
        </div>

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="border-t border-slate-200 p-3 sm:p-4 bg-slate-50/40"
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleVoiceInput}
              className={`p-2.5 rounded-lg border transition-colors ${
                listening
                  ? 'bg-orange-600 text-white border-orange-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
              }`}
              title="Voice input (Speech-to-Text)"
              aria-label="Toggle voice input"
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder='Ask in English or Hinglish (e.g. "spicy veg under ₹300, no peanuts")...'
              className="flex-1 px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
            />
            <button
              type="button"
              onClick={() => setVoiceEnabled((v) => !v)}
              className={`p-2.5 rounded-lg border transition-colors ${
                voiceEnabled
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
              }`}
              title="Toggle voice reply (Text-to-Speech)"
              aria-label="Toggle voice replies"
            >
              {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="px-4 py-2.5 text-sm font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </div>
        </form>
      </section>

      {/* Right Sticky Live Cart & Safety Panel */}
      <aside className="lg:col-span-4 lg:sticky lg:top-20 space-y-4">
        {/* Safety Profile Summary */}
        <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Active Safety Profile</h2>
            <button
              type="button"
              onClick={onOpenProfile}
              className="text-xs font-medium text-orange-700 hover:underline"
            >
              Edit
            </button>
          </div>
          <div className="text-xs text-slate-600 space-y-1">
            <p>
              <span className="text-slate-400">Diet:</span>{' '}
              <strong className="text-slate-900 capitalize">{user.diet}</strong>
              <span className="mx-1.5 text-slate-300">·</span>
              <span className="text-slate-400">City:</span>{' '}
              <strong className="text-slate-900">{user.city}</strong>
            </p>
            <p>
              <span className="text-slate-400">Allergens:</span>{' '}
              <strong className="text-slate-900">
                {user.allergens.length > 0 ? user.allergens.join(', ') : 'None declared'}
              </strong>
            </p>
            <p className="tabular-nums">
              <span className="text-slate-400">Default budget:</span>{' '}
              <strong className="text-slate-900">{formatRupees(user.default_budget_paise)}</strong>
            </p>
          </div>
          <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-100">
            Enforced deterministically in backend code across REST and /mcp.
          </p>
        </div>

        {/* Live Cart */}
        <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Live Cart {cart && cart.items.length > 0 ? `(${cart.items.reduce((s, i) => s + i.quantity, 0)})` : ''}
            </h2>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              v{cart?.version ?? 1}
            </span>
          </div>

          {cartError && (
            <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {cartError}
            </div>
          )}

          {!cart || cart.items.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm text-slate-500">Your cart is empty.</p>
              <button
                type="button"
                onClick={() => onNavigateTab('restaurants')}
                className="text-xs font-medium text-orange-700 hover:underline"
              >
                Browse safe dishes
              </button>
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100 max-h-[280px] overflow-y-auto pr-1">
                {cart.items.map((item) => (
                  <div key={item.item_id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{item.dish_name}</p>
                      <p className="text-xs text-slate-500 truncate">
                        {item.restaurant_name}
                        {item.added_by ? ` · added by ${item.added_by}` : ''}
                      </p>
                      <p className="text-xs font-medium text-slate-700 mt-0.5 tabular-nums">
                        {formatRupees(item.line_subtotal_paise)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleUpdateQty(item.item_id, item.quantity - 1)}
                        className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 hover:bg-slate-100 text-slate-700"
                        aria-label="Decrease quantity"
                      >
                        {item.quantity === 1 ? <Trash2 className="w-3.5 h-3.5 text-slate-500" /> : <Minus className="w-3.5 h-3.5" />}
                      </button>
                      <span className="w-6 text-center text-xs font-semibold tabular-nums">{item.quantity}</span>
                      <button
                        type="button"
                        onClick={() => handleUpdateQty(item.item_id, item.quantity + 1)}
                        className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 hover:bg-slate-100 text-slate-700"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span>{formatRupees(cart.subtotal_paise)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Delivery fee {cart.subtotal_paise >= 49900 ? '(free over ₹499)' : ''}</span>
                  <span>{formatRupees(cart.delivery_fee_paise)}</span>
                </div>
                <div className="flex justify-between text-sm font-semibold text-slate-900 pt-1.5 border-t border-slate-100">
                  <span>Total</span>
                  <span>{formatRupees(cart.total_paise)}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={handlePreviewOrder}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
              >
                Preview Order & Get Confirmation ID
              </button>
            </>
          )}

          {/* Group Order Shared Link (Bonus!) */}
          <div className="pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={handleCreateGroupLink}
              className="w-full py-2 px-3 text-xs font-medium text-slate-700 border border-slate-200 hover:border-slate-400 rounded-lg flex items-center justify-center gap-1.5 transition-colors"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>
                {groupCopied
                  ? `Copied link (${groupShareCode})`
                  : groupShareCode
                    ? `Group Link Active: ${groupShareCode}`
                    : 'Share Group Order Link'}
              </span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
