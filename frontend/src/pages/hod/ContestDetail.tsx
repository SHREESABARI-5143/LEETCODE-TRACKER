import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Trophy,
  Users,
  AlertCircle,
  Loader2,
  Search,
  Calendar,
  Clock,
  Download,
  CheckCircle2,
  XCircle,
  Filter,
  Eye,
  Zap,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Edit3
} from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import AddContestModal from '../../components/contest/AddContestModal';
import StudentContestHistoryModal from '../../components/contest/StudentContestHistoryModal';
import ExcelColumnFilter, { FilterValue } from '../../components/ui/ExcelColumnFilter';

const API = '/api/v1';

const YEAR_TABS: Array<{ label: string; value: number | 'all' }> = [
  { label: 'All Years', value: 'all' },
  { label: '1st Year', value: 1 },
  { label: '2nd Year', value: 2 },
  { label: '3rd Year', value: 3 },
  { label: '4th Year', value: 4 },
];

interface ProblemSummary {
  orderNum: number;
  title: string;
  slug: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  verified: boolean;
  solvedCount: number;
}

interface StudentItem {
  id: string;
  studentId: string;
  name: string;
  registerNumber: string;
  leetcodeUsername: string;
  year: number;
  section: string;
  proctorName: string;
  status: 'Attended' | 'Not Attended' | 'Unavailable';
  rank: number | null;
  contestRank?: number | null;
  contest_rank?: number | null;
  solvedCount: number;
  totalProblems: number;
  solvePercentage: number;
  easyCount: number;
  mediumCount: number;
  hardCount: number;
  dailySolved: number;
  totalSolved: number;
  solvedSlugs: string[];
  exactProblems: Array<{
    orderNum: number;
    title: string;
    slug: string;
    difficulty: string;
    solved: boolean;
  }>;
}

interface ContestData {
  contest: {
    id?: string;
    contestName: string;
    contestNumber: number | null;
    contestSlug: string;
    contestType: string;
    startTime: string;
    endTime: string | null;
    status: 'upcoming' | 'active' | 'completed';
    isManaged: boolean;
  };
  summary: {
    checkedCount: number;
    hasQuestionData: boolean;
    totalStudents: number;
    attendedCount: number;
    notAttendedCount: number;
    attendancePercentage: number;
    totalProblems: number;
    totalSolved: number;
    avgSolved: number;
    bestContestRank?: number | null;
    avgContestRank?: number | null;
    avgEasySolved: number;
    avgMediumSolved: number;
    avgHardSolved: number;
    easyProblemsCount: number;
    mediumProblemsCount: number;
    hardProblemsCount: number;
  };
  problems: ProblemSummary[];
  students: StudentItem[];
}

export default function ContestDetail() {
  const { contestSlug } = useParams<{ contestSlug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, token } = useAuthStore();

  const initialYearParam = searchParams.get('year');
  const [selectedYear, setSelectedYear] = useState<number | 'all'>(
    initialYearParam === 'all' ? 'all' : initialYearParam ? parseInt(initialYearParam, 10) : 'all'
  );

  const [data, setData] = useState<ContestData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [syncingYear, setSyncingYear] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [downloading, setDownloading] = useState(false);

  // Student & Edit modals
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [contestToEdit, setContestToEdit] = useState<any | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);

  // Filters & Sorting
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<string>('rank');
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [columnFilters, setColumnFilters] = useState<Record<string, FilterValue | null>>({});

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(field === 'name' || field === 'registerNumber');
    }
  };

  const handleColumnFilterChange = (columnId: string, val: FilterValue | null) => {
    setColumnFilters((prev) => ({ ...prev, [columnId]: val }));
  };

  const clearAllFilters = () => {
    setSearch('');
    setColumnFilters({});
    setSortField('rank');
    setSortAsc(true);
  };

  const renderSortIcon = (field: string) => {
    if (sortField !== field) {
      return <ArrowUpDown size={12} className="inline ml-1 text-gray-300 opacity-60 group-hover:opacity-100" />;
    }
    return sortAsc ? (
      <ArrowUp size={12} className="inline ml-1 text-amber-600 font-bold" />
    ) : (
      <ArrowDown size={12} className="inline ml-1 text-amber-600 font-bold" />
    );
  };

  const isFiltered =
    Boolean(search) ||
    Object.values(columnFilters).some((v) => v !== null) ||
    sortField !== 'rank' ||
    !sortAsc;

  const { contest, summary, problems, students = [] } = data || {};

  // Extract unique options for column filters
  const sectionOptions = useMemo(() => {
    return Array.from(new Set(students.map((s) => String(s.section))))
      .filter(Boolean)
      .sort()
      .map((val) => ({ value: val, label: `Section ${val}` }));
  }, [students]);

  const proctorOptions = useMemo(() => {
    return Array.from(new Set(students.map((s) => String(s.proctorName))))
      .filter((p) => p && p !== 'Unassigned')
      .sort()
      .map((val) => ({ value: val, label: val }));
  }, [students]);

  const statusOptions = [
    { value: 'Attended', label: 'Attended' },
    { value: 'Not Attended', label: 'Not Attended' },
  ];

  const solvedOptions = [
    { value: '4', label: '4 Solved' },
    { value: '3', label: '3 Solved' },
    { value: '2', label: '2 Solved' },
    { value: '1', label: '1 Solved' },
    { value: '0', label: '0 Solved' },
  ];

  const processedStudents = useMemo(() => {
    let result = [...students];

    // Search filter
    if (search) {
      const q = search.toLowerCase();
      result = result.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.registerNumber.toLowerCase().includes(q) ||
          s.leetcodeUsername.toLowerCase().includes(q)
      );
    }

    // Column filters
    Object.entries(columnFilters).forEach(([colId, filterVal]) => {
      if (!filterVal) return;

      if (filterVal.type === 'checkbox') {
        const selected = filterVal.selectedValues;
        if (selected.length === 0) {
          result = [];
          return;
        }
        if (colId === 'section') {
          result = result.filter((s) => selected.includes(String(s.section)));
        } else if (colId === 'proctor') {
          result = result.filter((s) => selected.includes(String(s.proctorName)));
        } else if (colId === 'status') {
          result = result.filter((s) => selected.includes(s.status));
        } else if (colId === 'solvedCount') {
          result = result.filter((s) => selected.includes(String(s.solvedCount)));
        }
      }
    });

    // Sorting
    result.sort((a, b) => {
      let aVal: any = a[sortField as keyof StudentItem];
      let bVal: any = b[sortField as keyof StudentItem];

      if (sortField === 'rank' || sortField === 'contestRank') {
        const aAtt = a.status === 'Attended' ? 1 : 0;
        const bAtt = b.status === 'Attended' ? 1 : 0;
        if (aAtt !== bAtt) return sortAsc ? bAtt - aAtt : aAtt - bAtt;

        aVal = a.rank ?? 999999;
        bVal = b.rank ?? 999999;
      }

      if (aVal === bVal) return 0;
      if (aVal === null || aVal === undefined) return 1;
      if (bVal === null || bVal === undefined) return -1;

      let comp = 0;
      if (typeof aVal === 'string') {
        comp = aVal.localeCompare(bVal);
      } else {
        comp = aVal < bVal ? -1 : 1;
      }

      return sortAsc ? comp : -comp;
    });

    return result;
  }, [students, search, columnFilters, sortField, sortAsc]);

  const fetchContestDetail = useCallback(
    async (isRefresh = false, yearToFetch = selectedYear) => {
      if (!contestSlug) return;
      if (isRefresh) setSyncingYear(true);
      else setLoading(true);
      setError('');

      try {
        const queryParam = yearToFetch === 'all' ? 'year=all' : `year=${yearToFetch}`;
        const res = await fetch(`${API}/analytics/contests/${contestSlug}?${queryParam}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();

        if (json.success && json.data) {
          setData(json.data);
        } else {
          setError(json.error?.message || json.message || 'Unable to load contest detail');
        }
      } catch {
        setError('Network error — could not connect to contest detail API.');
      } finally {
        setLoading(false);
        setSyncingYear(false);
      }
    },
    [token, contestSlug, selectedYear]
  );

  useEffect(() => {
    fetchContestDetail(false, selectedYear);
  }, [fetchContestDetail, selectedYear]);

  const handleYearChange = (year: number | 'all') => {
    setSelectedYear(year);
    setSearch('');
    setColumnFilters({});
  };

  const handleSyncSelectedYear = async () => {
    if (!contestSlug) return;
    setSyncingYear(true);
    setSyncMessage('');
    try {
      const res = await fetch(`${API}/analytics/contests/${contestSlug}/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ year: selectedYear })
      });
      const json = await res.json();
      if (json.success) {
        setSyncMessage(`✓ ${json.message || 'Sync completed successfully!'}`);
        await fetchContestDetail(true, selectedYear);
        setTimeout(() => setSyncMessage(''), 4000);
      } else {
        alert(json.error?.message || 'Sync failed.');
      }
    } catch {
      alert('Network error during sync.');
    } finally {
      setSyncingYear(false);
    }
  };

  const handleDownloadReport = async () => {
    if (!contestSlug) return;
    setDownloading(true);
    try {
      const queryParam = selectedYear === 'all' ? 'year=all' : `year=${selectedYear}`;
      const res = await fetch(`${API}/analytics/contests/${contestSlug}/export?${queryParam}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Export failed');

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const yearLabel = selectedYear === 'all' ? 'All_Years' : `Year_${selectedYear}`;
      a.download = `Contest_Report_${contestSlug}_${yearLabel}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      alert('Failed to download contest report.');
    } finally {
      setDownloading(false);
    }
  };

  if (error) return <div role="alert">{error} <button onClick={() => navigate('/hod/contests?tab=past')}>Back to history</button></div>;
  if (loading || !contest) return <p>Loading contest…</p>;
  return (
    <div className="space-y-6 animate-fade-in pb-12">
      {summary && summary.checkedCount < summary.totalStudents && (
        <p role="status">Results available for {summary.checkedCount} of {summary.totalStudents} students. Missing results are excluded from absences. Individual question details may be unavailable.</p>
      )}
      {/* Inline Top-Order Edit Contest Form Section */}
      <AddContestModal
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false);
          setContestToEdit(null);
        }}
        onContestCreated={(newSlug) => {
          fetchContestDetail(true, selectedYear);
          if (newSlug && newSlug !== contestSlug) {
            navigate(`/hod/contests/${newSlug}?year=${selectedYear}`);
          }
        }}
        contestToEdit={contestToEdit}
      />
      {/* Centered Professional Contest Meta Header */}
      <div className="flex flex-col items-center text-center gap-4 bg-white p-6 rounded-2xl border border-[#E5E7EB] shadow-sm relative">
        <button
          onClick={() => navigate('/hod/contests?tab=past')}
          className="absolute top-6 left-6 p-2 rounded-xl bg-[#FAFAF9] border border-[#E5E7EB] text-[#6B7280] hover:text-[#1F2933] hover:border-amber-300 transition-colors shadow-sm"
          title="Back to Contests"
        >
          <ArrowLeft size={16} />
        </button>

        <div className="flex items-center justify-center gap-2.5">
          <span className="text-xs font-extrabold uppercase tracking-widest text-[#C58A22]">
            PAST CONTEST
          </span>
          <span className="text-[10px] uppercase font-bold px-2.5 py-1 rounded-full bg-gray-100 text-gray-700 border border-gray-200 leading-none">
            {contest?.status}
          </span>
        </div>
        
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-[#1F2933] leading-none mb-2">
            {contest?.contestName}
          </h2>
          <div className="flex justify-center items-center gap-3 text-xs text-[#6B7280] font-medium">
            <span className="flex items-center gap-1.5">
              <Calendar size={14} className="text-[#9CA3AF]" />
              {contest?.startTime ? new Date(contest.startTime).toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              }) : ''}
            </span>
            <span className="text-gray-300">•</span>
            <span className="flex items-center gap-1.5">
              <Clock size={14} className="text-[#9CA3AF]" />
              {contest?.startTime ? new Date(contest.startTime).toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
              }) : ''}
            </span>
          </div>
        </div>

        {summary && (
          <div className="flex justify-center flex-wrap items-center gap-3 text-xs mt-1">
            <div className="flex items-center gap-1.5 bg-[#FAFAF9] border border-[#E5E7EB] px-3 py-1.5 rounded-lg text-[#1F2933]">
              <span className="font-bold">{summary.totalStudents}</span>
              <span className="text-[#6B7280]">Total</span>
            </div>
            <div className="flex items-center gap-1.5 bg-emerald-50 border border-emerald-100 px-3 py-1.5 rounded-lg text-emerald-800">
              <span className="font-bold">{summary.checkedCount ? summary.attendedCount : '—'}</span>
              <span>Attended ({summary.checkedCount === summary.totalStudents ? summary.attendancePercentage + "%" : "partial"})</span>
            </div>
            <div className="flex items-center gap-1.5 bg-rose-50 border border-rose-100 px-3 py-1.5 rounded-lg text-rose-800">
              <span className="font-bold">{summary.checkedCount ? summary.notAttendedCount : '—'}</span>
              <span>Absent</span>
            </div>
            <div className="flex items-center gap-1.5 bg-amber-50 border border-amber-100 px-3 py-1.5 rounded-lg text-amber-800">
              <span className="font-bold">{summary.totalProblems}</span>
              <span>Problems (E{summary.easyProblemsCount}/M{summary.mediumProblemsCount}/H{summary.hardProblemsCount})</span>
            </div>
            <div className="flex items-center gap-1.5 bg-[#FAFAF9] border border-[#E5E7EB] px-3 py-1.5 rounded-lg text-[#1F2933]">
              <span className="text-[#6B7280]">Avg Solved:</span>
              <span className="font-bold">{summary.checkedCount ? summary.avgSolved : '—'}</span>
            </div>
            {summary.bestContestRank && (
              <div className="flex items-center gap-1.5 bg-purple-50 border border-purple-100 px-3 py-1.5 rounded-lg text-purple-800">
                <span className="text-purple-600 font-semibold">Best Rank:</span>
                <span className="font-bold">#{summary.bestContestRank.toLocaleString()}</span>
              </div>
            )}
            {summary.avgContestRank && (
              <div className="flex items-center gap-1.5 bg-indigo-50 border border-indigo-100 px-3 py-1.5 rounded-lg text-indigo-800">
                <span className="text-indigo-600 font-semibold">Avg Rank:</span>
                <span className="font-bold">#{summary.avgContestRank.toLocaleString()}</span>
              </div>
            )}
          </div>
        )}

        <div className="mt-2 flex flex-col sm:flex-row justify-center items-center gap-3">
          <button
            onClick={() => {
              setContestToEdit({
                contestName: contest?.contestName,
                contestNumber: contest?.contestNumber,
                contestType: contest?.contestType,
                startTime: contest?.startTime,
                problems: problems
              });
              setIsEditModalOpen(true);
            }}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-[#E5E7EB] bg-white hover:bg-amber-50 text-[#1F2933] text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-all whitespace-nowrap cursor-pointer"
          >
            <Edit3 size={16} className="text-[#C58A22]" /> Edit Contest / Questions
          </button>
          <button
            onClick={handleDownloadReport}
            disabled={downloading || summary?.checkedCount === 0}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-sm font-bold flex items-center justify-center gap-2 shadow-sm shadow-amber-500/20 transition-all whitespace-nowrap cursor-pointer"
          >
            {downloading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Download size={16} />
            )}
            Download Report (.xlsx)
          </button>
        </div>
      </div>

      {/* YEAR-WISE SELECTION MOVED HERE (Above Contest Problems) */}
      <div className="rounded-xl p-4 bg-[#FAFAF9] border border-[#E5E7EB] flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-sm font-bold text-[#1F2933] mr-2">Filter by Year / Cohort:</span>
          {YEAR_TABS.map((tab) => {
            const isActive = selectedYear === tab.value;
            return (
              <button
                key={String(tab.value)}
                type="button"
                onClick={() => handleYearChange(tab.value)}
                className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${
                  isActive
                    ? 'bg-[#C58A22] text-white shadow-md shadow-amber-900/10'
                    : 'bg-white text-[#6B7280] border border-[#E5E7EB] hover:text-[#1F2933] hover:border-amber-300'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Real-time Year Sync Action Button */}
        <div className="flex items-center gap-3">
          {syncMessage && (
            <span className="text-sm font-semibold text-[#4F8A63] animate-fade-in">
              {syncMessage}
            </span>
          )}
          <button
            type="button"
            onClick={handleSyncSelectedYear}
            disabled={syncingYear}
            className="px-4 py-2 rounded-lg border-2 border-[#C58A22] bg-amber-50 hover:bg-amber-100 text-[#C58A22] text-sm font-bold flex items-center gap-2 shadow-sm transition-all cursor-pointer disabled:opacity-50"
            title={`Sync real-time LeetCode statistics for ${selectedYear === 'all' ? 'All Years' : `Year ${selectedYear}`}`}
          >
            {syncingYear ? (
              <Loader2 size={16} className="animate-spin text-[#C58A22]" />
            ) : (
              <Zap size={16} className="text-[#C58A22]" />
            )}
            <span>
              {syncingYear
                ? 'Syncing...'
                : `Sync ${selectedYear === 'all' ? 'All Students' : `Year ${selectedYear}`}`}
            </span>
          </button>
        </div>
      </div>

      {/* Contest Problems Table */}
      <div className="p-5 rounded-2xl bg-white border border-[#E5E7EB] shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#1F2933]">Contest Problems & Solve Distribution</h3>
          <div className="flex items-center gap-2 text-xs font-semibold">
            <span className="text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
              Easy: {summary?.easyProblemsCount ?? 0}
            </span>
            <span className="text-amber-700 bg-amber-50 px-2.5 py-0.5 rounded-full border border-amber-200">
              Medium: {summary?.mediumProblemsCount ?? 0}
            </span>
            <span className="text-rose-700 bg-rose-50 px-2.5 py-0.5 rounded-full border border-rose-200">
              Hard: {summary?.hardProblemsCount ?? 0}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-[#F3F4F6]">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-[#FAFAFA] text-[#6B7280] font-semibold border-b border-[#E5E7EB]">
                <th className="px-3.5 py-2.5 text-center w-12">#</th>
                <th className="px-3.5 py-2.5">Problem Title</th>
                <th className="px-3.5 py-2.5">LeetCode Slug</th>
                <th className="px-3.5 py-2.5 text-center">Difficulty</th>
                <th className="px-3.5 py-2.5 text-center">Students Solved</th>
                <th className="px-3.5 py-2.5 text-center">Solve Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3F4F6]">
              {(problems || []).map((p) => {
                const solveRate =
                  (summary?.attendedCount ?? 0) > 0
                    ? Math.round((p.solvedCount / (summary?.attendedCount || 1)) * 100)
                    : 0;

                return (
                  <tr key={p.orderNum} className="hover:bg-[#F9FAFB] transition-colors">
                    <td className="px-3.5 py-2.5 text-center font-bold text-[#6B7280]">
                      Q{p.orderNum}
                    </td>
                    <td className="px-3.5 py-2.5 font-bold text-[#1F2933]">{p.title}</td>
                    <td className="px-3.5 py-2.5 font-mono text-[#6B7280]">{p.slug}</td>
                    <td className="px-3.5 py-2.5 text-center">
                      <span
                        className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${
                          p.difficulty === 'Easy'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : p.difficulty === 'Hard'
                            ? 'bg-rose-50 text-rose-700 border border-rose-200'
                            : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}
                      >
                        {p.difficulty}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-center font-bold text-[#1F2933]">
                      {summary?.hasQuestionData ? p.solvedCount : '—'}
                    </td>
                    <td className="px-3.5 py-2.5 text-center font-semibold text-[#4F8A63]">
                      {summary?.hasQuestionData ? solveRate + '%' : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Student Performance Table */}
      <div className="p-5 rounded-2xl bg-white border border-[#E5E7EB] shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FAFAFA] p-3 rounded-xl border border-[#E5E7EB]">
          <div className="relative flex-1 max-w-md">
            <Search size={14} className="absolute left-3 top-2.5 text-[#9CA3AF]" />
            <input
              type="text"
              placeholder="Search student name, reg no, username..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-amber-400 bg-white"
            />
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-[#6B7280]">
              Showing <span className="font-bold text-[#1F2933]">{processedStudents.length}</span> of {students.length} students
            </span>
            {isFiltered && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="px-3 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-bold transition-all flex items-center gap-1.5"
              >
                <RotateCcw size={12} /> Clear Filters
              </button>
            )}
          </div>
        </div>

        {/* Student Table */}
        <div className="overflow-x-auto rounded-xl border border-[#F3F4F6]">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 bg-[#FAFAFA] border-b border-[#E5E7EB] z-10 text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
              <tr>
                <th className="px-3 py-2.5 text-center w-10">#</th>

                <th className="px-3 py-2.5">
                  <span onClick={() => handleSort('rank')} className="cursor-pointer select-none group flex items-center">
                    RANK {renderSortIcon('rank')}
                  </span>
                </th>

                <th className="px-3 py-2.5">
                  <span onClick={() => handleSort('name')} className="cursor-pointer select-none group flex items-center">
                    STUDENT {renderSortIcon('name')}
                  </span>
                </th>

                <th className="px-3 py-2.5">
                  <span onClick={() => handleSort('registerNumber')} className="cursor-pointer select-none group flex items-center">
                    REG. NO {renderSortIcon('registerNumber')}
                  </span>
                </th>

                {selectedYear === 'all' && (
                  <th className="px-3 py-2.5 text-center">
                    <span onClick={() => handleSort('year')} className="cursor-pointer select-none group flex items-center justify-center">
                      YEAR {renderSortIcon('year')}
                    </span>
                  </th>
                )}

                <th className="px-3 py-2.5 text-center">
                  <div className="flex items-center justify-center gap-1">
                    <span onClick={() => handleSort('section')} className="cursor-pointer select-none group flex items-center">
                      SEC {renderSortIcon('section')}
                    </span>
                    <ExcelColumnFilter
                      columnId="section"
                      columnLabel="Section"
                      filterType="checkbox"
                      options={sectionOptions}
                      value={columnFilters['section']}
                      onChange={(val) => handleColumnFilterChange('section', val)}
                    />
                  </div>
                </th>

                {selectedYear !== 4 && (
                  <th className="px-3 py-2.5">
                    <div className="flex items-center justify-between gap-1">
                      <span onClick={() => handleSort('proctorName')} className="cursor-pointer select-none group flex items-center">
                        PROCTOR {renderSortIcon('proctorName')}
                      </span>
                      <ExcelColumnFilter
                        columnId="proctor"
                        columnLabel="Proctor"
                        filterType="checkbox"
                        options={proctorOptions}
                        value={columnFilters['proctor']}
                        onChange={(val) => handleColumnFilterChange('proctor', val)}
                      />
                    </div>
                  </th>
                )}

                <th className="px-3 py-2.5 text-center">
                  <div className="flex items-center justify-center gap-1">
                    <span onClick={() => handleSort('status')} className="cursor-pointer select-none group flex items-center">
                      STATUS {renderSortIcon('status')}
                    </span>
                    <ExcelColumnFilter
                      columnId="status"
                      columnLabel="Status"
                      filterType="checkbox"
                      options={statusOptions}
                      value={columnFilters['status']}
                      onChange={(val) => handleColumnFilterChange('status', val)}
                    />
                  </div>
                </th>

                <th className="px-3 py-2.5 text-center">
                  <span onClick={() => handleSort('contestRank')} className="cursor-pointer select-none group flex items-center justify-center">
                    CONTEST RANK {renderSortIcon('contestRank')}
                  </span>
                </th>

                <th className="px-3 py-2.5 text-center">
                  <div className="flex items-center justify-center gap-1">
                    <span onClick={() => handleSort('solvedCount')} className="cursor-pointer select-none group flex items-center">
                      CONTEST SOLVED {renderSortIcon('solvedCount')}
                    </span>
                    <ExcelColumnFilter
                      columnId="solvedCount"
                      columnLabel="Contest Solved"
                      filterType="checkbox"
                      options={solvedOptions}
                      value={columnFilters['solvedCount']}
                      onChange={(val) => handleColumnFilterChange('solvedCount', val)}
                    />
                  </div>
                </th>

                <th className="px-3 py-2.5 text-center">
                  <span onClick={() => handleSort('dailySolved')} className="cursor-pointer select-none group flex items-center justify-center">
                    TODAY {renderSortIcon('dailySolved')}
                  </span>
                </th>

                <th className="px-3 py-2.5 text-center">
                  <span onClick={() => handleSort('totalSolved')} className="cursor-pointer select-none group flex items-center justify-center">
                    TOTAL SOLVED {renderSortIcon('totalSolved')}
                  </span>
                </th>

                <th className="px-3 py-2.5 text-center">
                  EXACT QUESTIONS SOLVED
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3F4F6]">
              {processedStudents.length === 0 ? (
                <tr>
                  <td colSpan={selectedYear === 4 ? 11 : 12} className="px-4 py-8 text-center text-[#9CA3AF]">
                    No students match current search/filter criteria.
                  </td>
                </tr>
              ) : (
                processedStudents.map((st, idx) => {
                  const isAttended = st.status === 'Attended';

                  return (
                    <tr
                      key={st.id}
                      className="hover:bg-[#F9FAFB] transition-colors cursor-pointer"
                      onClick={() => {
                        const role = user?.role || 'hod';
                        navigate(`/${role}/student/${st.studentId || st.id}`);
                      }}
                    >
                      <td className="px-3.5 py-2.5 text-center font-bold text-[#9CA3AF]">
                        {idx + 1}
                      </td>

                      <td className="px-3.5 py-2.5 font-bold">
                        {isAttended && st.rank ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-purple-50 text-purple-700 font-extrabold text-xs border border-purple-200">
                            #{Number(st.rank).toLocaleString()}
                          </span>
                        ) : (
                          <span className="text-[#9CA3AF] font-normal text-xs">-</span>
                        )}
                      </td>

                      <td className="px-3.5 py-2.5 font-bold text-[#1F2933] hover:text-[#C58A22]">
                        {st.name}
                      </td>

                      <td className="px-3.5 py-2.5 font-mono text-[#6B7280]">
                        {st.registerNumber}
                      </td>

                      {selectedYear === 'all' && (
                        <td className="px-3.5 py-2.5 text-center font-bold text-[#6B7280]">
                          Y{st.year}
                        </td>
                      )}

                      <td className="px-3.5 py-2.5 text-center">
                        <span className="px-2.5 py-0.5 rounded bg-[#F3F4F6] border border-[#E5E7EB] text-[#1F2933] text-xs font-bold inline-flex items-center justify-center min-w-[28px]">
                          {st.section || 'A'}
                        </span>
                      </td>

                      {selectedYear !== 4 && (
                        <td className="px-3.5 py-2.5 text-[#6B7280]">
                          {st.year === 4 ? '-' : (st.proctorName || '-')}
                        </td>
                      )}

                      <td className="px-3.5 py-2.5 text-center">
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-bold text-[10px] inline-flex items-center gap-1 ${
                            isAttended
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-gray-100 text-gray-600'
                          }`}
                        >
                          {st.status}
                        </span>
                      </td>

                      <td className="px-3.5 py-2.5 text-center font-bold text-[#7C3AED]">
                        {isAttended && (st.contestRank || st.contest_rank)
                          ? `#${Number(st.contestRank || st.contest_rank).toLocaleString()}`
                          : '-'}
                      </td>

                      <td className="px-3.5 py-2.5 text-center font-bold text-[#1F2933]">
                        {st.status === 'Unavailable' ? '—' : st.solvedCount + ' / ' + st.totalProblems}
                      </td>

                      <td className="px-3.5 py-2.5 text-center font-bold text-[#C58A22]">
                        +{st.dailySolved || 0}
                      </td>

                      <td className="px-3.5 py-2.5 text-center font-bold text-sm text-[#1F2933]">
                        {st.totalSolved || 0}
                      </td>

                      <td className="px-3.5 py-2.5 text-center">
                        <div className="flex items-center justify-center gap-1">
                          {st.exactProblems?.length === 0 && "—"}{st.exactProblems?.map((prob) => (
                            <span
                              key={prob.orderNum}
                              title={`${prob.title} (${prob.difficulty}): ${
                                prob.solved ? 'SOLVED' : 'UNSOLVED'
                              }`}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                prob.solved
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  : 'bg-gray-100 text-gray-400'
                              }`}
                            >
                              Q{prob.orderNum}
                              {prob.solved ? '✓' : '✗'}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Student Contest History Modal */}
      {selectedStudentId && (
        <StudentContestHistoryModal
          contestSlug={contestSlug}
          studentId={selectedStudentId}
          onClose={() => setSelectedStudentId(null)}
        />
      )}
    </div>
  );
}
