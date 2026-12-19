import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import YearStudentsTable from '../../components/ui/YearStudentsTable';
import { Download, RefreshCw } from 'lucide-react';
import { useAuthStore } from '../../store/authStore';

export default function YearDashboard() {
  const { yearId } = useParams<{ yearId: string }>();
  const year = (parseInt(yearId || '1') as 1 | 2 | 3 | 4) || 1;
  const { token } = useAuthStore();
  const [downloading, setDownloading] = useState(false);

  const getYearName = (y: number) => {
    const map: Record<number, string> = { 1: '1st Year', 2: '2nd Year', 3: '3rd Year', 4: '4th Year' };
    return map[y] || `${y}th Year`;
  };

  const handleDownloadProctorReport = async () => {
    setDownloading(true);
    try {
      const res = await fetch(`/api/v1/analytics/proctors/export?year=${year}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Proctors_Report_Year_${year}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      alert(`Failed to download ${getYearName(year)} Proctors report.`);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Title Header with Proctor Report Download */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1F2933]">
            {getYearName(year)} Students Details
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Leaderboard and solve statistics for {getYearName(year)}
          </p>
        </div>

        <button
          onClick={handleDownloadProctorReport}
          disabled={downloading}
          className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-bold flex items-center gap-2 shadow-sm transition-all w-fit"
          title={`Download single Excel file containing all ${getYearName(year)} proctors with separate sheets`}
        >
          {downloading ? (
            <RefreshCw size={14} className="animate-spin text-black" />
          ) : (
            <Download size={14} />
          )}
          <span>Download {getYearName(year)} Proctors Report (.xlsx)</span>
        </button>
      </div>

      {/* Main Sortable & Filterable Student Table */}
      <YearStudentsTable key={year} year={year} />
    </div>
  );
}
