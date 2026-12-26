import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { useAuthStore } from './store/authStore';

// Layout
import AppShell from './components/layout/AppShell';
import ProtectedRoute from './components/auth/ProtectedRoute';

// Auth
import LoginPage from './pages/auth/LoginPage';

// Admin
import {CollegeOffice} from './pages/Platform';

// HOD
import HODDashboard from './pages/hod/HODDashboard';
import YearDashboard from './pages/hod/YearDashboard';
import Leaderboard from './pages/hod/Leaderboard';
import DailyRankings from './pages/hod/DailyRankings';
import ContestAnalytics from './pages/hod/ContestAnalytics';
import ContestDetail from './pages/hod/ContestDetail';
import ProctorPerformance from './pages/hod/ProctorPerformance';
import Reports from './pages/hod/Reports';

// Proctor
import ProctorDashboard from './pages/proctor/ProctorDashboard';
import ProctorStudents from './pages/proctor/ProctorStudents';
import ProctorAlerts from './pages/proctor/ProctorAlerts';
import ProctorProgress from './pages/proctor/ProctorProgress';

// Student
import Platform from './pages/Platform';

// Shared
import StudentProfile from './pages/shared/StudentProfile';
import ImportStudents from './pages/shared/ImportStudents';

function RoleRedirect() {
  const { user } = useAuthStore();
  if (!user) return <Navigate to="/login" replace />;
  const routes: Record<string, string> = { super_admin:'/platform', placement: '/hod/reports', admin: '/admin', hod: '/hod', proctor: '/proctor', student: '/student' };
  return <Navigate to={routes[user.role] || '/login'} replace />;
}

export default function App() {
  const { user } = useAuthStore();

  useEffect(() => {
    if (user && user.role && user.role !== user.role.toLowerCase()) {
      useAuthStore.setState({
        user: { ...user, role: user.role.toLowerCase() as any }
      });
    }
  }, [user]);

  useEffect(()=>{
    if(!user || user.role==='super_admin') return;
    const verify=async()=>{
      const {token}=useAuthStore.getState();
      try{
        const res=await fetch('/api/platform/session',{headers:{Authorization:'Bearer '+token}});
        if(token!==useAuthStore.getState().token)return;
        if(res.status===401){useAuthStore.setState({user:null,token:null,refreshToken:null,institution:null});location.replace('/login');return;}
        if(res.ok){
          const info=await res.json();
          useAuthStore.setState({institution:info});
          if(!info.allowed && !['/subscription','/activate','/subscription-result','/partner'].includes(location.pathname))location.replace('/subscription');
        }
      }catch{}
    };
    verify();const timer=setInterval(verify,60000);return ()=>clearInterval(timer);
  },[user]);
  return (
    <BrowserRouter>
      <Toaster position="top-right" toastOptions={{
        style: { background: '#111827', color: '#f1f5f9', border: '1px solid #1f2937' },
      }} />
      <Routes>
        {['/partner','/activate','/platform/*','/subscription','/subscription-result','/roster'].map(path=><Route key={path} path={path} element={<Platform/>}/>)}
        {/* Public */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<RoleRedirect />} />

        <Route element={<ProtectedRoute allowedRoles={['hod','placement','proctor','student']} />}>
          <Route element={<AppShell />}>
            <Route path="/top" element={<Platform />} />
          </Route>
        </Route>

        {/* Admin */}
        <Route element={<ProtectedRoute allowedRoles={['admin']} />}>
          <Route element={<AppShell />}>
          <Route path="/admin" element={<CollegeOffice/>}/>
          <Route path="/admin/users" element={<CollegeOffice/>}/>
          <Route path="/admin/dept" element={<CollegeOffice/>}/>
          </Route>
        </Route>
        <Route element={<ProtectedRoute allowedRoles={["hod","placement","proctor"]} />}>
          <Route element={<AppShell />}><Route path="/hod/reports" element={<Reports />} /></Route>
        </Route>
        {/* HOD */}
        <Route element={<ProtectedRoute allowedRoles={['hod']} />}>
          <Route element={<AppShell />}>
            <Route path="/hod"                     element={<HODDashboard />} />
            <Route path="/hod/year/:yearId"        element={<YearDashboard />} />
            <Route path="/hod/leaderboard"         element={<Leaderboard />} />
            <Route path="/hod/daily"               element={<DailyRankings />} />
            <Route path="/hod/contests"            element={<ContestAnalytics />} />
            <Route path="/hod/contests/:contestSlug" element={<ContestDetail />} />
            <Route path="/hod/proctors"            element={<ProctorPerformance />} />
            <Route path="/hod/import"              element={<ImportStudents />} />
            <Route path="/hod/student/:studentId"  element={<StudentProfile />} />
          </Route>
        </Route>

        {/* Proctor */}
        <Route element={<ProtectedRoute allowedRoles={['proctor']} />}>
          <Route element={<AppShell />}>
            <Route path="/proctor"                        element={<ProctorDashboard />} />
            <Route path="/proctor/students"               element={<ProctorStudents />} />
            <Route path="/proctor/alerts"                 element={<ProctorAlerts />} />
            <Route path="/proctor/progress"               element={<ProctorProgress />} />
            <Route path="/proctor/student/:studentId"     element={<StudentProfile />} />
          </Route>
        </Route>

        {/* Student */}
        <Route element={<ProtectedRoute allowedRoles={['student']} />}>
          <Route element={<AppShell />}>
            <Route path="/student"             element={<Platform />} />
            <Route path="/student/profile"     element={<Platform />} />
            <Route path="/student/contests"    element={<Platform />} />
            <Route path="/student/rankings"    element={<Platform />} />
          </Route>
        </Route>

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
