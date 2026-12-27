import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { reportsApi } from '../../api/client';
import { shift } from './reportData';

export function DailyDownload({
  params,
  compact = false,
}: {
  params: Record<string, string>;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const { from, to } = params;
  async function save() {
    setBusy(true);
    setError('');
    try {
      const { data } = await reportsApi.dailyExcel(params);
      if (!(data instanceof ArrayBuffer)) throw Error('Download unavailable. Please sign in again.');
      const url = URL.createObjectURL(
        new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Daily-coding-' + from + '-to-' + to + '.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e: any) {
      setError(e.message || 'Unable to download the workbook.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={save}
        disabled={busy || !from || !to || from > to}
        className={compact ? '' : 'btn btn-primary flex items-center gap-2'}
      >
        <Download size={16} />
        {busy ? 'Preparing…' : compact ? 'Daily solves (.xlsx)' : 'Export Excel'}
      </button>
      {error && (
        <span role="alert" className="text-xs text-red-700">
          {error}
        </span>
      )}
    </>
  );
}

export default function DailyExport() {
  const today = new Date().toISOString().slice(0, 10);
  const [from, start] = useState(shift(today, -6)),
    [to, end] = useState(today),
    [year, select] = useState('');
  const invalid =
    !from || !to || from > to || to > today || Date.parse(to) - Date.parse(from) >= 366 * 86400000;
  return (
    <section className="card p-5 space-y-3">
      <h2 className="text-base font-bold">Daily coding report</h2>
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-xs font-semibold grow">
          From
          <input
            className="input mt-1 w-full"
            type="date"
            value={from}
            max={today}
            onChange={(e) => start(e.target.value)}
          />
        </label>
        <label className="text-xs font-semibold grow">
          To
          <input
            className="input mt-1 w-full"
            type="date"
            min={from}
            max={today}
            value={to}
            onChange={(e) => end(e.target.value)}
          />
        </label>
        <label className="text-xs font-semibold grow">
          Year
          <select className="input mt-1 w-full" value={year} onChange={(e) => select(e.target.value)}>
            <option value="">All years</option>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                Year {n}
              </option>
            ))}
          </select>
        </label>
        <DailyDownload params={{ from: invalid ? '' : from, to, year }} />
      </div>
      {invalid ? (
        <p role="alert" className="text-xs text-red-700">
          Choose 1–366 days ending no later than today.
        </p>
      ) : (
        <p className="text-xs text-gray-500">
          Includes all students in the selected years, with daily solves and totals. Each day starts at 5:30
          AM IST. Missing counts appear as N/A.
        </p>
      )}
    </section>
  );
}
