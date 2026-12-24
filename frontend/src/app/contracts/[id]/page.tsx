'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { Socket } from 'socket.io-client';
import {
  ArrowLeft,
  BrainCircuit,
  CheckCircle2,
  CreditCard,
  FileSignature,
  Mic,
  MicOff,
  Printer,
  Receipt,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { createNamespaceSocket, disconnectSocket } from '@/lib/socket';
import { useAuth } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import { useToast } from '@/components/ui/ToastProvider';
import { PageSkeleton } from '@/components/ui/Skeleton';
import EmptyState from '@/components/ui/EmptyState';

interface ContractDetail {
  id: number;
  contract_code: string;
  student_id: number;
  parent_id: number;
  mentor_id: number;
  student_name: string;
  parent_name: string;
  mentor_name: string;
  subject_name: string | null;
  session_count: number;
  price_per_session: string | number;
  platform_fee_pct: string | number;
  escrow_balance: string | number;
  trial_session_id: number | null;
  parent_signed_at: string | null;
  student_signed_at: string | null;
  mentor_signed_at: string | null;
  status: string;
}

interface SessionDetail {
  id: number;
  session_type: string;
  scheduled_at: string;
  focus_gap_note: string | null;
  mentor_feedback: string | null;
  status: string;
  reverse_proof_text: string | null;
  ai_mastery_score: number | null;
  ai_feedback_json: {
    strengths?: string[];
    missing_concepts?: string[];
    follow_up_question?: string;
    comment?: string;
  } | null;
  mentor_approved: boolean;
}

interface ChatMsg {
  id: number;
  sender_id: number;
  sender_name: string;
  content_sanitized: string;
  blocked_pii: boolean;
  created_at: string;
}

interface SettlementReceipt {
  session_id: number;
  session_fee: number;
  platform_fee: number;
  mentor_payout: number;
  bonus_points_added: number;
}

interface ContractDocument {
  document_title: string;
  platform: string;
  contract_code: string;
  status: string;
  created_at: string;
  parties: {
    ben_a_parent: { full_name: string; email: string; signed_at: string | null };
    ben_b_student: { full_name: string; email: string; school_name: string; signed_at: string | null };
    ben_c_mentor: { full_name: string; email: string; organization: string; signed_at: string | null };
  };
  financial_terms: {
    subject_name: string;
    session_count: number;
    price_per_session: number;
    total_value: number;
    platform_fee_pct: number;
    escrow_balance: number;
  };
  clauses: string[];
}

function getLifecycleStep(c: ContractDetail): number {
  if (c.status === 'COMPLETED') return 5;
  if (c.status === 'IN_PROGRESS') return 4;
  if (c.status === 'ESCROW_PAID') return 3;
  const allSigned = Boolean(c.parent_signed_at && c.student_signed_at && c.mentor_signed_at);
  if (allSigned) return 2;
  return 1;
}

function ContractDetailPageContent() {
  const params = useParams();
  const contractId = String(params?.id || '');
  const { user, loading: authLoading } = useAuth();
  const toast = useToast();

  const chatSocketRef = useRef<Socket | null>(null);
  const [contract, setContract] = useState<ContractDetail | null>(null);
  const [sessions, setSessions] = useState<SessionDetail[]>([]);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [loading, setLoading] = useState(true);

  const [chatText, setChatText] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [docData, setDocData] = useState<ContractDocument | null>(null);
  const [receipt, setReceipt] = useState<SettlementReceipt | null>(null);

  // Reverse Proof Modal state
  const [rpSession, setRpSession] = useState<SessionDetail | null>(null);
  const [rpText, setRpText] = useState('');
  const [rpRecording, setRpRecording] = useState(false);
  const [rpSubmitting, setRpSubmitting] = useState(false);

  const loadContract = useCallback(async () => {
    if (!user || !contractId) return;
    try {
      const [cRes, chatRes] = await Promise.all([
        apiFetch<{ contract: ContractDetail; sessions: SessionDetail[] }>(
          `/api/contracts/${contractId}`
        ),
        apiFetch<{ messages: ChatMsg[] }>(`/api/contracts/chat/contract_${contractId}`),
      ]);
      setContract(cRes.contract);
      setSessions(cRes.sessions || []);
      setMessages(chatRes.messages || []);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải chi tiết Hợp đồng 3 bên.');
    } finally {
      setLoading(false);
    }
  }, [user, contractId, toast]);

  useEffect(() => {
    if (!authLoading) {
      if (user) void loadContract();
      else setLoading(false);
    }
  }, [user, authLoading, loadContract]);

  // Realtime Contract Chat over /contract-chat namespace
  useEffect(() => {
    if (!user || !contractId) return;
    const channelKey = `contract_${contractId}`;
    const socket = createNamespaceSocket('/contract-chat');
    chatSocketRef.current = socket;

    socket.on('connect', () => {
      socket.emit('contract:join', { channelKey });
    });

    socket.on('contract:new_message', (msg: ChatMsg) => {
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
    });

    return () => {
      disconnectSocket(socket);
      chatSocketRef.current = null;
    };
  }, [user, contractId]);

  async function handleSign() {
    if (!contract) return;
    try {
      const res = await apiFetch<{ message: string }>(`/api/contracts/${contract.id}/sign`, {
        method: 'PATCH',
        body: {},
      });
      toast.success(res.message);
      await loadContract();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể ký hợp đồng.');
    }
  }

  async function handlePayEscrow() {
    if (!contract) return;
    try {
      const res = await apiFetch<{ message: string }>(`/api/contracts/${contract.id}/pay-escrow`, {
        method: 'POST',
      });
      toast.success(res.message);
      await loadContract();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể nạp ký quỹ.');
    }
  }

  async function handleOpenDocument() {
    if (!contract) return;
    try {
      const doc = await apiFetch<ContractDocument>(`/api/contracts/${contract.id}/document`);
      setDocData(doc);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải văn bản hợp đồng.');
    }
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!contract || !user || !chatText.trim()) return;
    setSendingChat(true);
    const receiverId =
      user.id === contract.mentor_id ? contract.student_id : contract.mentor_id;

    try {
      const res = await apiFetch<{ message: string; data: ChatMsg }>(
        `/api/contracts/chat/contract_${contract.id}`,
        {
          method: 'POST',
          body: { receiver_id: receiverId, content: chatText.trim() },
        }
      );
      setChatText('');
      if (res.data?.blocked_pii) {
        toast.warning(res.message);
      }
      // Optimistic append in case socket event hasn't arrived yet (deduped by id)
      if (res.data) {
        setMessages((prev) => (prev.some((m) => m.id === res.data.id) ? prev : [...prev, res.data]));
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi tin nhắn.');
    } finally {
      setSendingChat(false);
    }
  }

  function handleVoiceDictation() {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onend: () => void;
        onerror: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onend: () => void;
        onerror: () => void;
        start: () => void;
      };
    };

    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      toast.info('Trình duyệt hiện tại chưa hỗ trợ nhập giọng nói tiếng Việt. Bạn có thể gõ trực tiếp.');
      return;
    }

    const rec = new SpeechRec();
    rec.lang = 'vi-VN';
    rec.interimResults = false;
    setRpRecording(true);
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setRpText((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onend = () => setRpRecording(false);
    rec.onerror = () => setRpRecording(false);
    rec.start();
  }

  async function handleSubmitReverseProof(e: React.FormEvent) {
    e.preventDefault();
    if (!rpSession || rpText.trim().length < 15) return;
    setRpSubmitting(true);
    try {
      const res = await apiFetch<{ message: string; mastery_score: number; passed: boolean }>(
        '/api/ai/grade-reverse-proof',
        {
          method: 'POST',
          body: {
            session_id: rpSession.id,
            topic_goal: rpSession.focus_gap_note,
            explanation_text: rpText.trim(),
          },
        }
      );
      if (res.passed) toast.success(res.message);
      else toast.warning(res.message);
      setRpSession(null);
      setRpText('');
      await loadContract();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể chấm Bằng chứng ngược.');
    } finally {
      setRpSubmitting(false);
    }
  }

  async function handleMentorConfirm(sessionId: number) {
    if (!contract) return;
    try {
      const res = await apiFetch<{
        message: string;
        settlement: { platform_fee: number; mentor_payout: number; bonus_points_added: number };
      }>(`/api/contracts/sessions/${sessionId}/mentor-confirm`, {
        method: 'PATCH',
        body: { mentor_feedback: 'Học sinh đã chứng minh hiểu bản chất qua Bằng chứng ngược.' },
      });
      setReceipt({
        session_id: sessionId,
        session_fee: Number(contract.price_per_session),
        platform_fee: res.settlement.platform_fee,
        mentor_payout: res.settlement.mentor_payout,
        bonus_points_added: res.settlement.bonus_points_added,
      });
      toast.success(res.message);
      await loadContract();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xác nhận nghiệm thu.');
    }
  }

  if (authLoading || loading) return <PageSkeleton />;

  if (!user || !contract) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <EmptyState
          icon={FileSignature}
          title={!user ? 'Vui lòng đăng nhập' : 'Không tìm thấy Hợp đồng 3 bên'}
          description="Đăng nhập bằng tài khoản Phụ huynh, Học sinh hoặc Cố vấn tham gia hợp đồng để xem chi tiết."
          actionLabel={!user ? 'Đăng nhập ngay' : 'Quay lại danh sách Hợp đồng'}
          actionHref={!user ? '/auth' : '/contracts'}
        />
      </main>
    );
  }

  const allSigned = Boolean(
    contract.parent_signed_at && contract.student_signed_at && contract.mentor_signed_at
  );
  const currentStep = getLifecycleStep(contract);
  const alreadySignedByMe =
    (user.role === 'PARENT' && Boolean(contract.parent_signed_at)) ||
    (user.role === 'STUDENT' && Boolean(contract.student_signed_at)) ||
    (user.role === 'MENTOR' && Boolean(contract.mentor_signed_at));

  const LIFECYCLE_STEPS = [
    { step: 1, label: 'Học thử' },
    { step: 2, label: 'Ký 3 bên' },
    { step: 3, label: 'Ký quỹ chặng' },
    { step: 4, label: 'Đang học & Nghiệm thu' },
    { step: 5, label: 'Hoàn tất' },
  ];

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      {/* Header */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/contracts"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Quay lại danh sách Hợp đồng
          </Link>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-extrabold text-slate-900">
            <FileSignature className="h-6 w-6 text-indigo-600" />
            Hợp đồng {contract.contract_code}
          </h1>
        </div>

        <button
          type="button"
          onClick={() => void handleOpenDocument()}
          className="inline-flex items-center gap-2 rounded-2xl bg-slate-900 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-slate-800"
        >
          <Printer className="h-4 w-4" />
          <span>Xem &amp; In/Xuất PDF Hợp đồng 3 bên</span>
        </button>
      </div>

      {/* 5-Step Contract Lifecycle Progress */}
      <section className="no-print rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="grid grid-cols-5 gap-2">
          {LIFECYCLE_STEPS.map((st) => {
            const done = currentStep >= st.step;
            return (
              <div key={st.step} className="flex flex-col items-center text-center">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-extrabold ${
                    done ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-100 text-slate-400'
                  }`}
                >
                  {done ? <CheckCircle2 className="h-4 w-4" /> : st.step}
                </div>
                <span
                  className={`mt-1.5 text-[11px] font-bold ${
                    done ? 'text-indigo-900' : 'text-slate-400'
                  }`}
                >
                  {st.label}
                </span>
              </div>
            );
          })}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <p className="text-xs font-semibold text-slate-600">
            Số dư ký quỹ Escrow:{' '}
            <strong className="text-emerald-700">{formatVnd(contract.escrow_balance)}</strong> ·{' '}
            {contract.session_count} buổi × {formatVnd(contract.price_per_session)} · Phí dịch vụ
            nền tảng {Number(contract.platform_fee_pct)}%
          </p>

          <div className="flex flex-wrap gap-2">
            {['PARENT', 'STUDENT', 'MENTOR'].includes(user.role) && !alreadySignedByMe && (
              <button
                type="button"
                onClick={() => void handleSign()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700"
              >
                <FileSignature className="h-4 w-4" />
                <span>Ký xác nhận ({user.role_name})</span>
              </button>
            )}

            {(user.role === 'PARENT' || user.role === 'SUPER_ADMIN') &&
              allSigned &&
              contract.status === 'PENDING_SIGN' && (
                <button
                  type="button"
                  onClick={() => void handlePayEscrow()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-700"
                >
                  <CreditCard className="h-4 w-4" />
                  <span>Nạp ký quỹ chặng {contract.session_count} buổi</span>
                </button>
              )}
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {[
            { label: 'Bên A · Phụ huynh', name: contract.parent_name, signed: contract.parent_signed_at },
            { label: 'Bên B · Học sinh', name: contract.student_name, signed: contract.student_signed_at },
            { label: 'Bên C · Cố vấn', name: contract.mentor_name, signed: contract.mentor_signed_at },
          ].map((party) => (
            <div
              key={party.label}
              className={`rounded-2xl border p-3.5 ${
                party.signed ? 'border-emerald-200 bg-emerald-50/70' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-slate-500">{party.label}</span>
                {party.signed ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Đã ký
                  </span>
                ) : (
                  <span className="text-amber-600">Chờ ký</span>
                )}
              </div>
              <div className="mt-1 text-sm font-extrabold text-slate-900">{party.name}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Settlement Receipt Banner (sau khi Cố vấn xác nhận nghiệm thu) */}
      {receipt && (
        <section className="no-print rounded-3xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-emerald-900">
              <Receipt className="h-4 w-4 text-emerald-600" />
              Phiếu đối soát nghiệm thu buổi #{receipt.session_id}
            </h2>
            <button
              type="button"
              onClick={() => setReceipt(null)}
              className="text-xs font-bold text-emerald-700 hover:underline"
            >
              Ẩn phiếu
            </button>
          </div>
          <div className="mt-3 grid gap-3 text-xs sm:grid-cols-4">
            <div className="rounded-xl bg-white p-3">
              <div className="text-slate-500">Học phí buổi</div>
              <div className="mt-0.5 text-sm font-extrabold text-slate-900">
                {formatVnd(receipt.session_fee)}
              </div>
            </div>
            <div className="rounded-xl bg-white p-3">
              <div className="text-slate-500">Phí nền tảng ({Number(contract.platform_fee_pct)}%)</div>
              <div className="mt-0.5 text-sm font-extrabold text-amber-700">
                -{formatVnd(receipt.platform_fee)}
              </div>
            </div>
            <div className="rounded-xl bg-white p-3">
              <div className="text-slate-500">Thực nhận về ví Cố vấn</div>
              <div className="mt-0.5 text-sm font-extrabold text-emerald-700">
                +{formatVnd(receipt.mentor_payout)}
              </div>
            </div>
            <div className="rounded-xl bg-white p-3">
              <div className="text-slate-500">Điểm thưởng tiến bộ</div>
              <div className="mt-0.5 text-sm font-extrabold text-indigo-700">
                +{receipt.bonus_points_added} điểm
              </div>
            </div>
          </div>
        </section>
      )}

      <div className="no-print grid gap-6 lg:grid-cols-12">
        {/* Sessions + Reverse Proof + Resubmit when < 70% */}
        <section className="space-y-4 lg:col-span-7">
          <h2 className="text-lg font-extrabold text-slate-900">
            Lịch học &amp; Nghiệm thu Bằng chứng ngược ({sessions.length} buổi)
          </h2>

          {sessions.length === 0 ? (
            <EmptyState
              icon={FileSignature}
              title="Chưa sinh lịch học chặng"
              description="Các buổi học sẽ được tạo tự động ngay khi đủ 3 chữ ký điện tử và Phụ huynh hoàn tất ký quỹ."
            />
          ) : (
            sessions.map((s) => {
              const score = s.ai_mastery_score;
              const needsRedo = score !== null && score < 70 && s.status !== 'VERIFIED_DONE';
              const canMentorConfirm =
                (user.role === 'MENTOR' || user.role === 'SUPER_ADMIN') &&
                s.status !== 'VERIFIED_DONE' &&
                (score ?? 0) >= 70;

              return (
                <div
                  key={s.id}
                  className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-lg bg-indigo-50 px-2.5 py-0.5 text-xs font-extrabold text-indigo-700">
                      Buổi #{s.id} · {s.session_type}
                    </span>
                    <span
                      className={`rounded-full px-3 py-0.5 text-[11px] font-extrabold ${
                        s.status === 'VERIFIED_DONE'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {s.status === 'VERIFIED_DONE' ? 'Đã nghiệm thu & Giải ngân' : s.status}
                    </span>
                  </div>

                  <p className="text-sm font-bold text-slate-900">{s.focus_gap_note}</p>

                  {score !== null && (
                    <div
                      className={`rounded-2xl border p-3.5 text-xs ${
                        score >= 70
                          ? 'border-sky-200 bg-sky-50/70'
                          : 'border-amber-200 bg-amber-50/80'
                      }`}
                    >
                      <div className="flex items-center justify-between font-extrabold">
                        <span className={score >= 70 ? 'text-sky-900' : 'text-amber-900'}>
                          Điểm Bằng chứng ngược: {score}/100 (
                          {score >= 70 ? 'Đạt chuẩn ≥ 70%' : 'Chưa đạt 70% – Cần bổ sung'})
                        </span>
                        {s.mentor_approved && (
                          <span className="text-emerald-700">✓ Cố vấn đã nghiệm thu</span>
                        )}
                      </div>
                      {s.ai_feedback_json?.strengths && s.ai_feedback_json.strengths.length > 0 && (
                        <p className="mt-1 text-slate-700">
                          <strong>Điểm mạnh:</strong> {s.ai_feedback_json.strengths.join('; ')}
                        </p>
                      )}
                      {s.ai_feedback_json?.missing_concepts &&
                        s.ai_feedback_json.missing_concepts.length > 0 && (
                          <p className="mt-1 text-amber-900">
                            <strong>Kiến thức còn thiếu cần bổ sung:</strong>{' '}
                            {s.ai_feedback_json.missing_concepts.join('; ')}
                          </p>
                        )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    {(user.role === 'STUDENT' || user.role === 'SUPER_ADMIN') &&
                      s.status !== 'VERIFIED_DONE' && (
                        <button
                          type="button"
                          onClick={() => {
                            setRpSession(s);
                            setRpText(s.reverse_proof_text || '');
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold text-white ${
                            needsRedo
                              ? 'bg-amber-500 hover:bg-amber-600'
                              : 'bg-sky-600 hover:bg-sky-700'
                          }`}
                        >
                          {needsRedo ? (
                            <RotateCcw className="h-3.5 w-3.5" />
                          ) : (
                            <BrainCircuit className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {needsRedo
                              ? 'Làm lại & Nộp bổ sung Bằng chứng ngược'
                              : 'Nộp Bằng chứng ngược'}
                          </span>
                        </button>
                      )}

                    {canMentorConfirm && (
                      <button
                        type="button"
                        onClick={() => void handleMentorConfirm(s.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Xác nhận nghiệm thu &amp; Giải ngân</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </section>

        {/* Realtime Safe Chat (Masked-Phone Proxy) */}
        <section className="flex h-[560px] flex-col rounded-3xl border border-slate-200 bg-white shadow-sm lg:col-span-5">
          <div className="border-b border-slate-200 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <span>Trao đổi an toàn trực tiếp</span>
              </div>
              <span className="h-2 w-2 rounded-full bg-emerald-500" title="Đang kết nối" />
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Hệ thống tự động ẩn SĐT, mạng xã hội và liên kết ngoài để bảo vệ học sinh.
            </p>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.map((m) => {
              const isMine = m.sender_id === user.id;
              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                >
                  <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold text-slate-400">
                    <span>{m.sender_name}</span>
                    <span>·</span>
                    <span>
                      {new Date(m.created_at).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      isMine ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-800'
                    }`}
                  >
                    {m.content_sanitized}
                  </div>
                  {m.blocked_pii && (
                    <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                      <ShieldAlert className="h-3 w-3" /> Đã ẩn thông tin liên hệ ngoài vì an toàn học đường
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <form onSubmit={(e) => void handleSendChat(e)} className="flex gap-2 border-t border-slate-200 p-3">
            <input
              type="text"
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
              placeholder="Nhắn tin trao đổi bài học..."
              className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={sendingChat || !chatText.trim()}
              className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" /> Gửi
            </button>
          </form>
        </section>
      </div>

      {/* Modal Bằng chứng ngược */}
      {rpSession && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => void handleSubmitReverseProof(e)}
            className="w-full max-w-xl space-y-4 rounded-3xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  Nộp Bằng chứng ngược – Buổi #{rpSession.id}
                </h3>
                <p className="text-xs text-slate-500">
                  Giải thích lại bản chất kiến thức vừa học bằng lời của em (đạt ≥ 70% để hoàn tất).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRpSession(null)}
                className="rounded-xl p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {rpSession.ai_feedback_json?.missing_concepts &&
              rpSession.ai_feedback_json.missing_concepts.length > 0 && (
                <div className="rounded-2xl bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200">
                  <strong>Gợi ý bổ sung từ lần nộp trước:</strong>{' '}
                  {rpSession.ai_feedback_json.missing_concepts.join('; ')}
                </div>
              )}

            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700">Bài giải thích của em</label>
              <button
                type="button"
                onClick={handleVoiceDictation}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold ${
                  rpRecording
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                }`}
              >
                {rpRecording ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                <span>{rpRecording ? 'Đang ghi âm...' : 'Nhập bằng giọng nói'}</span>
              </button>
            </div>

            <textarea
              rows={5}
              required
              minLength={15}
              value={rpText}
              onChange={(e) => setRpText(e.target.value)}
              placeholder="Trình bày lại kiến thức và ví dụ tự đặt của em..."
              className="w-full rounded-2xl border border-slate-300 p-3.5 text-sm focus:border-indigo-500 focus:outline-none"
            />

            <button
              type="submit"
              disabled={rpSubmitting || rpText.trim().length < 15}
              className="w-full rounded-2xl bg-sky-600 px-5 py-3 text-sm font-extrabold text-white hover:bg-sky-700 disabled:opacity-60"
            >
              {rpSubmitting ? 'Đang chấm điểm...' : 'Gửi chấm Bằng chứng ngược'}
            </button>
          </form>
        </div>
      )}

      {/* Printable Vietnamese Administrative 3-Party Contract PDF Modal */}
      {docData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="print-only-full flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="no-print flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <span className="text-sm font-extrabold text-slate-900">
                Bản in Hợp đồng 3 bên – {docData.contract_code}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-indigo-700"
                >
                  <Printer className="h-4 w-4" /> In / Lưu PDF
                </button>
                <button
                  type="button"
                  onClick={() => setDocData(null)}
                  className="rounded-xl p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="space-y-5 overflow-y-auto p-8 text-sm leading-relaxed text-slate-900">
              {/* Quốc hiệu & Tiêu ngữ */}
              <div className="text-center">
                <div className="text-xs font-extrabold uppercase tracking-wide">
                  CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
                </div>
                <div className="text-xs font-bold underline underline-offset-4">
                  Độc lập – Tự do – Hạnh phúc
                </div>
                <h2 className="mt-4 text-lg font-extrabold uppercase">
                  {docData.document_title}
                </h2>
                <p className="mt-1 text-xs font-semibold text-slate-600">
                  Số: {docData.contract_code} · Ngày lập:{' '}
                  {new Date(docData.created_at).toLocaleDateString('vi-VN')}
                </p>
              </div>

              {/* Thông tin 3 bên */}
              <div className="grid gap-3 rounded-2xl border border-slate-300 p-4 text-xs sm:grid-cols-3">
                <div>
                  <div className="font-extrabold uppercase text-slate-900">BÊN A (PHỤ HUYNH)</div>
                  <div className="mt-1 font-bold">{docData.parties.ben_a_parent.full_name}</div>
                  <div className="text-slate-600">{docData.parties.ben_a_parent.email}</div>
                </div>
                <div>
                  <div className="font-extrabold uppercase text-slate-900">BÊN B (HỌC SINH)</div>
                  <div className="mt-1 font-bold">{docData.parties.ben_b_student.full_name}</div>
                  <div className="text-slate-600">{docData.parties.ben_b_student.school_name}</div>
                </div>
                <div>
                  <div className="font-extrabold uppercase text-slate-900">BÊN C (CỐ VẤN)</div>
                  <div className="mt-1 font-bold">{docData.parties.ben_c_mentor.full_name}</div>
                  <div className="text-slate-600">{docData.parties.ben_c_mentor.organization}</div>
                </div>
              </div>

              {/* Bảng giá & Phí nền tảng */}
              <div className="overflow-hidden rounded-2xl border border-slate-300">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 font-extrabold text-slate-800">
                    <tr>
                      <th className="px-3 py-2">Môn / Chuyên đề</th>
                      <th className="px-3 py-2 text-center">Số buổi</th>
                      <th className="px-3 py-2 text-right">Đơn giá/buổi</th>
                      <th className="px-3 py-2 text-right">Phí nền tảng</th>
                      <th className="px-3 py-2 text-right">Tổng ký quỹ</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-t border-slate-200 font-semibold">
                      <td className="px-3 py-2.5">{docData.financial_terms.subject_name}</td>
                      <td className="px-3 py-2.5 text-center">{docData.financial_terms.session_count}</td>
                      <td className="px-3 py-2.5 text-right">
                        {formatVnd(docData.financial_terms.price_per_session)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {docData.financial_terms.platform_fee_pct}%
                      </td>
                      <td className="px-3 py-2.5 text-right font-extrabold text-indigo-800">
                        {formatVnd(docData.financial_terms.total_value)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* 5 Điều khoản cam kết */}
              <div className="space-y-2 text-xs">
                <div className="font-extrabold uppercase">Các điều khoản cam kết</div>
                {docData.clauses.map((cl, idx) => (
                  <p key={idx} className="text-justify leading-relaxed">
                    {cl}
                  </p>
                ))}
              </div>

              {/* Khung chữ ký điện tử 3 bên */}
              <div className="grid grid-cols-3 gap-4 border-t border-slate-300 pt-5 text-center text-xs">
                {[
                  {
                    role: 'ĐẠI DIỆN BÊN A (PHỤ HUYNH)',
                    name: docData.parties.ben_a_parent.full_name,
                    signedAt: docData.parties.ben_a_parent.signed_at,
                  },
                  {
                    role: 'ĐẠI DIỆN BÊN B (HỌC SINH)',
                    name: docData.parties.ben_b_student.full_name,
                    signedAt: docData.parties.ben_b_student.signed_at,
                  },
                  {
                    role: 'ĐẠI DIỆN BÊN C (CỐ VẤN)',
                    name: docData.parties.ben_c_mentor.full_name,
                    signedAt: docData.parties.ben_c_mentor.signed_at,
                  },
                ].map((sig) => (
                  <div key={sig.role} className="space-y-1.5">
                    <div className="text-[11px] font-extrabold">{sig.role}</div>
                    <div className="text-[11px] italic text-emerald-700">
                      {sig.signedAt
                        ? `Đã ký điện tử: ${new Date(sig.signedAt).toLocaleString('vi-VN')}`
                        : '(Chưa ký xác nhận)'}
                    </div>
                    <div className="pt-2 font-extrabold">{sig.name}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

export default function ContractDetailPage() {
  return (
    <RoleGuard>
      <ContractDetailPageContent />
    </RoleGuard>
  );
}
