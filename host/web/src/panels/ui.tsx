import type { ReactNode } from 'react';

export function Panel({ title, aside, children, className = '' }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={'panel ' + className}>
      <header className="flex min-h-10 items-center justify-between gap-2 border-b border-line px-3 py-2">
        <h2 className="shrink-0 whitespace-nowrap text-[13px] font-semibold tracking-wide text-ink">{title}</h2>
        {aside && <div className="flex flex-wrap items-center justify-end gap-1.5">{aside}</div>}
      </header>
      <div className="p-3">{children}</div>
    </section>
  );
}

export function Pill({ tone = 'muted', children, title }: { tone?: 'ok' | 'slow' | 'stop' | 'info' | 'muted'; children: ReactNode; title?: string }) {
  return <span className={'pill ' + tone} title={title}>{children}</span>;
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
      <div className="font-mono text-xl font-semibold text-ink">{value}</div>
      {note && <div className="truncate text-[11px] text-muted">{note}</div>}
    </div>
  );
}

export const commandTone = (command?: string) =>
  command === 'OK' ? 'ok' : command === 'SLOW' ? 'slow' : command === 'STOP' ? 'stop' : 'info';
