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
    <main>
      <header>
        <div>
          <small>{name}</small>
          <h1>صندوق الوارد</h1>
        </div>
        <span>{connection}</span>
      </header>
      <div className={'panes ' + (selected ? 'opened' : '')}>
        <aside aria-label="المحادثات">
          <h2>المحادثات</h2>
          {rows.length === 0 && <p>لم تصل رسائل بعد.</p>}
          {rows.map((r) => (
            <button
              disabled={busy}
              className={r.id === selected ? 'current' : ''}
              key={r.id}
              onClick={() => {
                select(r.id);
                setDetail(null);
                setDraft('');
                setNotice('');
              }}
            >
              <bdi>{r.peer}</bdi>
            </button>
          ))}
        </aside>
        <section>
          {selected ? (
            <>
              <button
                disabled={busy}
                className="back"
                onClick={() => {
                  select('');
                  setNotice('');
                }}
              >
                العودة إلى المحادثات
              </button>
              {detail?.thread.id === selected && (
                <>
                  <h2>
                    <bdi>{detail.thread.peer}</bdi>
                  </h2>
                  <div className="messages">
                    {detail.messages.map((m) => (
                      <article key={m.id} className={m.direction}>
                        <p dir="auto">{m.body}</p>
                        <small>
                          {labels[m.status]} ·{' '}
                          {new Date(m.happened_at).toLocaleTimeString('ar', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </small>
                      </article>
                    ))}
                  </div>
                  <form onSubmit={(event) => void send(event)}>
                    <label>
                      الرد النصي
                      <textarea
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        maxLength={4096}
                        disabled={busy || !detail.canReply}
                      />
                    </label>
                    {!detail.canReply && <p>{labels.window_closed}</p>}
                    <button disabled={busy || !detail.canReply || !draft.trim()}>إرسال الرد</button>
                  </form>
                </>
              )}
            </>
          ) : (
            <p>اختر محادثة للاطلاع على رسائلها.</p>
          )}
        </section>
      </div>
      <p role="status">{notice}</p>
    </main>
  );
}
