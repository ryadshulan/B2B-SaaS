'use client';
import { useState, useEffect, type FormEvent } from 'react';

type Thread = { id: string; peer: string };
type Detail = {
  thread: Thread;
  canReply: boolean;
  messages: { id: string; direction: string; status: string; body: string; happened_at: string }[];
};
const labels: Record<string, string> = {
  received: 'واردة',
  sending: 'جارٍ الإرسال',
  accepted: 'قبل المزوّد الإرسال',
  failed: 'فشل الإرسال',
  unknown: 'لم يتأكد الإرسال',
  window_closed: 'انتهت نافذة الرد النصي (٢٤ ساعة)',
  disconnected: 'القناة غير متصلة',
};
const api = '/api/v1';
async function read<T>(path: string, ws = '', data?: unknown): Promise<T> {
  const response = await fetch(api + path, {
    credentials: 'same-origin',
    cache: 'no-store',
    method: data ? 'POST' : 'GET',
    headers: {
      ...(ws ? { 'X-Workspace-Id': ws } : {}),
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json() as Promise<T>;
}
export default function Home() {
  const [ws, setWs] = useState(''),
    [name, setName] = useState(''),
    [rows, setRows] = useState<Thread[]>([]),
    [selected, select] = useState('');
  const [detail, setDetail] = useState<Detail | null>(null),
    [connection, setConnection] = useState(''),
    [notice, setNotice] = useState(''),
    [draft, setDraft] = useState(''),
    [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState<{ key: string; body: string; thread: string } | null>(
    null,
  );
  const [query, setQuery] = useState('');
  const [descending, setDescending] = useState(false);
  const digits = (text: string) =>
    text
      .normalize('NFKC')
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
      .replace(/[\s()+-]/g, '');
  const visible = rows
    .filter((r) => digits(r.peer).includes(digits(query)))
    .sort((a, b) => a.peer.localeCompare(b.peer, 'en', { numeric: true }) * (descending ? -1 : 1));
  function openThread(id: string) {
    if (selected === id) return;
    select(id);
    setDetail(null);
    setDraft('');
    setNotice('');
  }
  async function workspace() {
    const { data } = await read<{ data: { workspaces: { id: string; name: string }[] } }>(
      '/workspaces',
    );
    const first = data.workspaces[0];
    if (!first) throw new Error('empty');
    setWs(first.id);
    setName(first.name);
  }
  useEffect(() => {
    void workspace().catch(() => {});
  }, []);
  useEffect(() => {
    if (!ws) return;
    let live = true;
    const refresh = async () => {
      try {
        const [list, state, thread] = await Promise.all([
          read<Thread[]>('/workspaces/current/inbox', ws),
          read<{ mode: string; connected: boolean }>('/workspaces/current/inbox/connection', ws),
          selected ? read<Detail>('/workspaces/current/inbox/' + selected, ws) : null,
        ]);
        if (live) {
          setRows(list);
          setDetail(thread);
          setConnection(
            (state.mode === 'simulated' ? 'مزوّد محاكى' : 'رقم Meta التجريبي') +
              ' · ' +
              (state.connected ? 'قناة مهيّأة' : 'القناة غير مهيّأة'),
          );
        }
      } catch {
        if (live) setNotice('تعذّر تحديث صندوق الوارد.');
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 2500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [ws, selected]);
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    setBusy(true);
    try {
      await read('/auth/login', '', {
        email: fields.get('email'),
        password: fields.get('password'),
      });
      await workspace();
      setNotice('');
    } catch (err) {
      setNotice(
        err instanceof Error && err.message === 'empty'
          ? 'لا توجد مساحة عمل لهذا الحساب.'
          : 'تعذّر تسجيل الدخول. تحقق من البريد وكلمة المرور.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (busy || !draft.trim() || !detail?.canReply) return;
    setBusy(true);
    const key =
      attempt?.body === draft && attempt.thread === selected ? attempt.key : crypto.randomUUID();
    setAttempt({ key, body: draft, thread: selected });
    try {
      const result = await read<{ status: string }>(
        '/workspaces/current/inbox/' + selected + '/replies',
        ws,
        { body: draft, key },
      );
      setNotice(labels[result.status] ?? 'تم تحديث الحالة');
      setDraft('');
      setAttempt(null);
      setDetail(await read<Detail>('/workspaces/current/inbox/' + selected, ws));
    } catch {
      setNotice('تعذّر تأكيد الرد. أعد المحاولة بنفس النص للتحقق من حالته.');
    } finally {
      setBusy(false);
    }
  }
  if (!ws)
    return (
      <main className="login">
        <h1>مركز واتساب</h1>
        <form onSubmit={(event) => void login(event)}>
          <h2>تسجيل الدخول</h2>
          <label>
            البريد الإلكتروني
            <input name="email" type="email" dir="ltr" autoComplete="username" required />
          </label>
          <label>
            كلمة المرور
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <button disabled={busy}>دخول</button>
        </form>
        <p role="status">{notice}</p>
      </main>
    );
  return (
    <main className={'desk ' + (selected ? 'opened' : '')}>
      <nav className="rail" aria-label="مساحة الموظف">
        <div title="واتساب سنتر" className="mark" aria-label="واتساب سنتر">
          <i />
          <i />
          <i />
        </div>
        <button
          className="inboxNav"
          disabled={busy}
          onClick={() => openThread('')}
          aria-label="صندوق الوارد"
        >
          <span className="chatIcon" aria-hidden="true" />
          <span>الوارد</span>
        </button>
      </nav>
      <header className="mast">
        <div className="brand">
          <b>واتساب سنتر</b>
          <span className="sep">/</span>
          <span>{name}</span>
        </div>
        <span className="connection">{connection}</span>
      </header>
      <aside className="threads" aria-label="المحادثات">
        <div className="listHead">
          <h1>صندوق الوارد</h1>
          <span className="count">{rows.length.toLocaleString('ar')}</span>
        </div>
        <label className="search">
          <span aria-hidden="true">⌕</span>
          <input
            type="search"
            aria-label="البحث برقم المحادثة"
            placeholder="ابحث برقم المحادثة"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="sort">
          <span>المحادثات</span>
          <label>
            ترتيب الرقم{' '}
            <select
              aria-label="ترتيب الرقم"
              value={descending ? 'desc' : 'asc'}
              onChange={(e) => setDescending(e.target.value === 'desc')}
            >
              <option value="asc">تصاعدي</option>
              <option value="desc">تنازلي</option>
            </select>
          </label>
        </div>
        <div className="entries">
          {visible.map((r) => (
            <button
              disabled={busy}
              key={r.id}
              aria-pressed={selected === r.id}
              className={'entry ' + (selected === r.id ? 'active' : '')}
              onClick={() => openThread(r.id)}
            >
              <span className="avatar" aria-hidden="true">
                {r.peer.slice(-2)}
              </span>
              <bdi>{r.peer}</bdi>
              <span className="chevron" aria-hidden="true">
                ‹
              </span>
            </button>
          ))}
          {!visible.length && (
            <p className="hint">
              {rows.length ? 'لا توجد محادثات تطابق البحث.' : 'لم تصل رسائل بعد.'}
            </p>
          )}
        </div>
      </aside>
      <section className="chat" aria-label="المحادثة">
        {!selected ? (
          <div className="empty">
            <span className="chatIcon" />
            <h2>اختر محادثة</h2>
            <p>تظهر هنا رسائل المحادثة التي تختارها.</p>
          </div>
        ) : (
          <>
            <div className="conversationHead">
              <button type="button" disabled={busy} className="back" onClick={() => openThread('')}>
                العودة إلى المحادثات
              </button>
              {detail && (
                <>
                  <div className="person">
                    <span className="avatar">{detail.thread.peer.slice(-2)}</span>
                    <div>
                      <small>المحادثة مع</small>
                      <h2>
                        <bdi>{detail.thread.peer}</bdi>
                      </h2>
                    </div>
                  </div>
                  <details key={selected}>
                    <summary>تفاصيل المحادثة</summary>
                    <dl>
                      <dt>رقم التواصل</dt>
                      <dd>
                        <bdi>{detail.thread.peer}</bdi>
                      </dd>
                      <dt>مساحة العمل</dt>
                      <dd>{name}</dd>
                      <dt>عدد الرسائل</dt>
                      <dd>{detail.messages.length.toLocaleString('ar')}</dd>
                    </dl>
                  </details>
                </>
              )}
            </div>
            {detail ? (
              <>
                <div className="history">
                  {detail.messages.map((m, i) => {
                    const date = new Date(m.happened_at);
                    const previous = detail.messages[i - 1];
                    const day =
                      !previous ||
                      date.toDateString() !== new Date(previous.happened_at).toDateString();
                    return (
                      <div key={m.id} className="line">
                        {day && (
                          <div className="day">
                            <span>
                              {date.toLocaleDateString('ar', {
                                day: 'numeric',
                                month: 'long',
                                year: 'numeric',
                              })}
                            </span>
                          </div>
                        )}
                        <article className={m.direction}>
                          <p dir="auto">{m.body}</p>
                          <small className={m.status === 'failed' ? 'failure' : ''}>
                            {labels[m.status]} ·{' '}
                            {date.toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })}
                          </small>
                        </article>
                      </div>
                    );
                  })}
                </div>
                <form className="composer" onSubmit={(e) => void send(e)}>
                  <label>
                    الرد النصي
                    <textarea
                      placeholder="اكتب ردك هنا…"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      maxLength={4096}
                      disabled={busy || !detail.canReply}
                    />
                  </label>
                  <div className="sendRow">
                    <span className={detail.canReply ? 'window' : 'failure'}>
                      {detail.canReply ? 'نافذة الرد مفتوحة' : labels.window_closed}
                    </span>
                    <button disabled={busy || !detail.canReply || !draft.trim()}>إرسال الرد</button>
                  </div>
                </form>
              </>
            ) : (
              <p className="hint">جارٍ تحميل المحادثة…</p>
            )}
          </>
        )}
        <p role="status" className={'notice ' + (notice === labels.failed ? 'failure' : '')}>
          {notice}
        </p>
      </section>
    </main>
  );
}
