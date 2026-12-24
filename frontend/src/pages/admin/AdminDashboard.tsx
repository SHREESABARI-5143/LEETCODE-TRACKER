import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import KPICard from '../../components/ui/KPICard';
import {
  Users, Database, Shield, Plus, RefreshCw, Trash2, Edit2,
  LayoutDashboard, Building, BarChart2, X, ChevronRight, CheckCircle2
} from 'lucide-react';
import { usersApi, departmentsApi, reportsApi } from '../../api/client';
import { useAuthStore } from '../../store/authStore';
import { formatNumber } from '../../utils/helpers';
import { toast } from 'react-hot-toast';
import HODDashboard from '../hod/HODDashboard';

export default function AdminDashboard() {
  const location = useLocation();
  const { institution } = useAuthStore();

  const getInitialTab = () => {
    if (location.pathname.includes('/admin/users')) return 'users';
    if (location.pathname.includes('/admin/dept')) return 'dept';
    return 'analytics';
  };

  const [activeTab, setActiveTab] = useState<'analytics' | 'users' | 'dept'>(getInitialTab());
  const [selectedDeptId, setSelectedDeptId] = useState<number | null>(null);

  useEffect(() => {
    setActiveTab(getInitialTab());
  }, [location.pathname]);

  const [usersList, setUsersList] = useState<any[]>([]);
  const [deptsList, setDeptsList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // New User Form State
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserRole, setNewUserRole] = useState<'ADMIN'|'PLACEMENT'|'HOD'|'PROCTOR'>('HOD');
  const [newUserDept, setNewUserDept] = useState<number | ''>('');

  // Edit User Form State
  const [editingUser, setEditingUser] = useState<any | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<'ADMIN'|'PLACEMENT'|'HOD'|'PROCTOR'>('HOD');
  const [editDept, setEditDept] = useState<number | ''>('');
  const [editIsActive, setEditIsActive] = useState<boolean>(true);
  const [editNewPassword, setEditNewPassword] = useState('');

  // New Dept Form State
  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptCode, setNewDeptCode] = useState('');

  // Edit Dept Form State
  const [editingDept, setEditingDept] = useState<any | null>(null);
  const [editDeptName, setEditDeptName] = useState('');
  const [editDeptCode, setEditDeptCode] = useState('');

  const loadAdminData = async () => {
    setLoading(true);
    try {
      const [usersRes, deptsRes] = await Promise.all([
        usersApi.getAll(),
        departmentsApi.getAll()
      ]);
      if (usersRes.data) setUsersList(usersRes.data);
      if (deptsRes.data) setDeptsList(deptsRes.data);
    } catch (err) {
      console.error('Failed to load admin data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAdminData();
  }, []);

  // --- Department Selection & Navigation ---
  const handleSelectDepartment = (deptId: number) => {
    setSelectedDeptId(deptId);
    setActiveTab('analytics');
    const selectedDept = deptsList.find(d => d.id === deptId);
    toast.success(`Filtering Overview for ${selectedDept?.name || 'Department'}`);
  };

  const handleClearDeptFilter = () => {
    setSelectedDeptId(null);
  };

  // --- Department Deletion ---
  const handleDeleteDepartment = async (dept: any, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm(`Are you sure you want to delete department "${dept.name}" (${dept.code})?`)) return;

    try {
      await departmentsApi.delete(dept.id, false);
      toast.success(`Department "${dept.name}" deleted successfully.`);
      if (selectedDeptId === dept.id) setSelectedDeptId(null);
      await loadAdminData();
    } catch (err: any) {
      const errorMsg = err.response?.data?.error || err.message;
      if (err.response?.data?.canForce) {
        if (confirm(`${errorMsg}\nDo you want to FORCE delete and unassign all students/staff automatically?`)) {
          try {
            await departmentsApi.delete(dept.id, true);
            toast.success(`Department "${dept.name}" force deleted.`);
            if (selectedDeptId === dept.id) setSelectedDeptId(null);
            await loadAdminData();
          } catch (forceErr: any) {
            toast.error(forceErr.response?.data?.error || 'Failed to force delete department.');
          }
        }
      } else {
        toast.error(errorMsg || 'Failed to delete department.');
      }
    }
  };

  // --- Edit Department Handlers ---
  const handleOpenEditDeptModal = (dept: any, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingDept(dept);
    setEditDeptName(dept.name || '');
    setEditDeptCode(dept.code || '');
  };

  const handleSaveDeptEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDept) return;
    try {
      const res = await departmentsApi.update(editingDept.id, {
        name: editDeptName.trim(),
        code: editDeptCode.trim()
      });
      if (res.data) {
        toast.success('Department updated successfully.');
        setEditingDept(null);
        await loadAdminData();
      }
    } catch (err: any) {
      console.error('Failed to update department:', err);
      toast.error(err.response?.data?.error || 'Failed to update department');
    }
  };

  // --- Create User Handler ---
  const handleCreateUser = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      const generatedPassword = String(new FormData(e.currentTarget as HTMLFormElement).get('accountPassword')||'');
      await usersApi.create({
        name: newUserName,
        email: newUserEmail,
        password: generatedPassword,
        role: newUserRole,
        department_id: newUserDept || null
      });
      toast.success('User account created.');
      setIsCreateModalOpen(false);
      setNewUserName('');
      setNewUserEmail('');
      await loadAdminData();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to create user');
    }
  };

  // --- Open Edit User Modal ---
  const handleOpenEditUser = (user: any) => {
    setEditingUser(user);
    setEditName(user.name || '');
    setEditEmail(user.email || '');
    setEditRole(user.role?.toUpperCase() || 'HOD');
    setEditDept(user.department_id || '');
    setEditIsActive(Boolean(user.is_active));
    setEditNewPassword('');
  };

  // --- Submit Edit User Handler ---
  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;

    try {
      const payload: any = {
        name: editName,
        email: editEmail,
        role: editRole,
        department_id: editDept || null,
        is_active: editIsActive,
      };

      if (editNewPassword.trim()) {
        payload.password = editNewPassword.trim();
      }

      await usersApi.update(editingUser.id, payload);
      toast.success(`Account details updated for "${editName}"`);
      setEditingUser(null);
      await loadAdminData();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to update user account');
    }
  };

  // --- Create Department Handler ---
  const handleCreateDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeptName.trim()) return;
    try {
      await departmentsApi.create({ name: newDeptName.trim(), code: newDeptCode.trim() });
      toast.success(`Department "${newDeptName}" created successfully!`);
      setNewDeptName('');
      setNewDeptCode('');
      await loadAdminData();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to create department');
    }
  };

  // --- Delete User Handler ---
  const handleDeleteUser = async (userId: number) => {
    if (!confirm('Are you sure you want to delete this user account?')) return;
    try {
      await usersApi.delete(userId);
      toast.success('User account deleted.');
      await loadAdminData();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to delete user');
    }
  };

  const selectedDeptObject = deptsList.find(d => d.id === selectedDeptId);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Top Navigation Tabs */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-[#E5E7EB] pb-3">
        <div className="flex items-center gap-1.5 bg-[#FAFAFA] p-1 rounded-xl border border-[#E5E7EB] overflow-x-auto w-full sm:w-auto">
          <button
            onClick={() => setActiveTab('analytics')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all border-none cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'analytics'
                ? 'bg-[#C58A22] text-white shadow-xs'
                : 'text-[#6B7280] hover:text-[#1F2933] bg-transparent'
            }`}
          >
            <LayoutDashboard size={14} />
            <span>Department Analytics</span>
          </button>

          <button
            onClick={() => setActiveTab('users')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all border-none cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'users'
                ? 'bg-[#C58A22] text-white shadow-xs'
                : 'text-[#6B7280] hover:text-[#1F2933] bg-transparent'
            }`}
          >
            <Users size={14} />
            <span>Staff Accounts ({usersList.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('dept')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all border-none cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'dept'
                ? 'bg-[#C58A22] text-white shadow-xs'
                : 'text-[#6B7280] hover:text-[#1F2933] bg-transparent'
            }`}
          >
            <Building size={14} />
            <span>Departments ({deptsList.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {activeTab === 'users' && (
            <button onClick={() => setIsCreateModalOpen(true)} className="btn btn-primary btn-sm flex items-center gap-1.5 cursor-pointer">
              <Plus size={14} /> Add User
            </button>
          )}
          <button onClick={loadAdminData} className="btn btn-secondary btn-sm flex items-center gap-1.5 cursor-pointer">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {/* Selected Department Scope Banner */}
      {selectedDeptId && activeTab === 'analytics' && (
        <div className="flex items-center justify-between p-3.5 rounded-xl bg-[#F5F1E8] border border-[#C58A22]/30 text-[#1F2933]">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Building size={16} className="text-[#C58A22]" />
            <span>Viewing Specific Scope: <strong>{selectedDeptObject?.name || 'Department'} ({selectedDeptObject?.code})</strong></span>
          </div>
          <button
            onClick={handleClearDeptFilter}
            className="px-2.5 py-1 rounded-lg text-xs font-bold bg-white text-[#C58A22] hover:bg-[#FDF8EC] border border-[#C58A22]/40 cursor-pointer flex items-center gap-1"
          >
            <X size={12} /> Show All Departments
          </button>
        </div>
      )}

      {/* --- TAB 1: Department Analytics View --- */}
      {activeTab === 'analytics' && (
        <div className="space-y-4">
          {/* Department Quick Filter Selector Cards */}
          {deptsList.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <span className="text-xs font-bold text-gray-500 uppercase tracking-wider flex-shrink-0">
                Filter Department:
              </span>
              <button
                onClick={handleClearDeptFilter}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all border cursor-pointer whitespace-nowrap ${
                  selectedDeptId === null
                    ? 'bg-[#1F2933] text-white border-[#1F2933]'
                    : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                }`}
              >
                All Departments
              </button>
              {deptsList.map(d => (
                <button
                  key={d.id}
                  onClick={() => handleSelectDepartment(d.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all border cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                    selectedDeptId === d.id
                      ? 'bg-[#C58A22] text-white border-[#C58A22]'
                      : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  <span>{d.name}</span>
                  <span className="text-[10px] px-1 py-0.2 rounded bg-black/10 font-mono">
                    {d.code}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Render HOD Dashboard Analytics View */}
          {(() => {
            const selectedDept = deptsList.find(d => d.id === selectedDeptId);
            return (
              <HODDashboard
                departmentId={selectedDeptId}
                departmentName={selectedDept?.name}
                departmentCode={selectedDept?.code}
              />
            );
          })()}
        </div>
      )}

      {/* --- TAB 3: Staff Accounts View (With Edit Option) --- */}
      {activeTab === 'users' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <KPICard label="Active Users" value={usersList.length} icon={<Shield size={18}/>} color="#C58A22" />
            <KPICard label="Departments" value={deptsList.length} icon={<Database size={18}/>} color="#E59A32" />
          </div>

          <div className="rounded-xl p-5 card">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-bold text-[#1F2933]">System User Accounts (RBAC)</h3>
              <button onClick={() => setIsCreateModalOpen(true)} className="btn btn-primary btn-sm flex items-center gap-1.5 cursor-pointer">
                <Plus size={14} /> Add User
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="data-table w-full">
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Department</th>
                    <th>Status</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {usersList.map(u => (
                    <tr key={u.id} className="hover:bg-gray-50 transition-colors">
                      <td>
                        <span className="badge font-bold" style={{
                          background: u.role==='ADMIN'?'#FBF0F0':u.role==='HOD'?'#FDF8EC':u.role==='PROCTOR'?'#F5F3FF':'#EEF6F1',
                          color: u.role==='ADMIN'?'#D85C5C':u.role==='HOD'?'#C58A22':u.role==='PROCTOR'?'#7C3AED':'#4F8A63',
                          fontSize:'11px'
                        }}>
                          {u.role}
                        </span>
                      </td>
                      <td className="font-semibold text-[#1F2933]">{u.name}</td>
                      <td className="text-[#6B7280] text-xs font-mono">{u.email}</td>
                      <td className="text-[#1F2933] text-xs font-medium">{u.department_code || u.department_name || 'Global Access'}</td>
                      <td>
                        <span className="badge text-xs font-semibold" style={{ background: u.is_active ? '#EEF6F1' : '#FBF0F0', color: u.is_active ? '#4F8A63' : '#D85C5C' }}>
                          {u.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* EDIT BUTTON */}
                          <button
                            onClick={() => handleOpenEditUser(u)}
                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer border-none bg-transparent"
                            title="Edit User Details & Password"
                          >
                            <Edit2 size={14} />
                          </button>
                          {/* DELETE BUTTON */}
                          <button
                            onClick={() => handleDeleteUser(u.id)}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer border-none bg-transparent"
                            title="Delete User"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* --- TAB 4: Departments Management View (With Delete & Filter Links) --- */}
      {activeTab === 'dept' && (
        <div className="space-y-6">
          <div className="rounded-xl p-5 card">
            <h3 className="text-sm font-bold mb-4 text-[#1F2933]">Departments Management</h3>
            
            {/* Create Dept Form */}
            <form onSubmit={handleCreateDept} className="flex gap-3 mb-6 flex-wrap">
              <input 
                type="text" 
                placeholder="Department Name (e.g. Computer Science & Engineering)" 
                value={newDeptName}
                onChange={e => setNewDeptName(e.target.value)}
                className="input flex-1 min-w-[220px]"
                required
              />
              <input 
                type="text" 
                placeholder="Code (e.g. CSE)" 
                value={newDeptCode}
                onChange={e => setNewDeptCode(e.target.value)}
                className="input w-32"
              />
              <button type="submit" className="btn btn-primary btn-sm flex items-center gap-1.5 cursor-pointer">
                <Plus size={14} /> Add Department
              </button>
            </form>

            {/* Departments Grid Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {deptsList.map(d => (
                <div
                  key={d.id}
                  onClick={() => handleSelectDepartment(d.id)}
                  className="p-4 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] hover:bg-[#F5F1E8]/40 hover:border-[#C58A22]/50 transition-all cursor-pointer flex items-center justify-between group shadow-2xs"
                  title="Click to view department overview & analytics"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-sm text-[#1F2933] group-hover:text-[#C58A22] transition-colors truncate">
                      {d.name}
                    </div>
                    <div className="text-xs text-[#C58A22] font-semibold mt-0.5">
                      {d.code} · {d.studentCount || 0} Students enrolled
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0 ml-3">
                    {/* Edit Dept Button */}
                    <button
                      onClick={(e) => handleOpenEditDeptModal(d, e)}
                      className="p-1.5 text-gray-500 hover:text-[#C58A22] hover:bg-[#F5F1E8] rounded-lg transition-colors border-none bg-transparent cursor-pointer"
                      title={`Edit Department "${d.name}"`}
                    >
                      <Edit2 size={15} />
                    </button>

                    {/* Delete Dept Button */}
                    <button
                      onClick={(e) => handleDeleteDepartment(d, e)}
                      className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-100/60 rounded-lg transition-colors border-none bg-transparent cursor-pointer"
                      title={`Delete Department "${d.name}"`}
                    >
                      <Trash2 size={15} />
                    </button>
                    <ChevronRight size={16} className="text-gray-400 group-hover:text-[#C58A22] transition-colors" />
                  </div>
                </div>
              ))}

              {deptsList.length === 0 && (
                <div className="text-xs text-[#9CA3AF] py-6 col-span-full text-center">
                  No departments configured yet. Add one above.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* --- MODAL 1: Create New User Account --- */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl animate-fade-in border border-gray-100">
            <div className="flex items-center justify-between mb-4 border-b border-gray-100 pb-3">
              <h3 className="text-base font-bold text-[#1F2933]">Create New User Account</h3>
              <button onClick={() => setIsCreateModalOpen(false)} className="text-gray-400 hover:text-gray-600 border-none bg-transparent cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="space-y-3.5">
              <div>
                <label className="text-xs font-semibold block mb-1 text-gray-700">Full Name</label>
                <input type="text" value={newUserName} onChange={e => setNewUserName(e.target.value)} className="input w-full" placeholder="Dr. S. Kumar" required />
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1 text-gray-700">Email Address</label>
                <input type="email" value={newUserEmail} onChange={e => setNewUserEmail(e.target.value)} className="input w-full" placeholder="name@institution.edu" required />
                <label>Unique password<input type="password" name="accountPassword" autoComplete="new-password" minLength={14} placeholder="At least 14 characters" className="input w-full" required /></label>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1 text-gray-700">Role</label>
                <select value={newUserRole} onChange={e => setNewUserRole(e.target.value as any)} className="input w-full">
                  <option value="HOD">HOD (Head of Department)</option>
                  <option value="PROCTOR">PROCTOR (Faculty Proctor)</option>
                  <option value="PLACEMENT">PLACEMENT (Placement Officer)</option>
                  <option value="ADMIN">ADMIN (System Administrator)</option>
                </select>
              </div>
              {(newUserRole === 'HOD' || newUserRole === 'PROCTOR') && (
                <div>
                  <label className="text-xs font-semibold block mb-1 text-gray-700">Assigned Department</label>
                  <select value={newUserDept} onChange={e => setNewUserDept(Number(e.target.value))} className="input w-full" required>
                    <option value="">Select Department...</option>
                    {deptsList.map(d => (
                      <option key={d.id} value={d.id}>{d.name} ({d.code})</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-4 border-t border-gray-100">
                <button type="button" onClick={() => setIsCreateModalOpen(false)} className="btn btn-secondary btn-sm">Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm font-bold">Create Account</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- MODAL 2: Edit Existing Staff Account --- */}
      {editingUser && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl animate-fade-in border border-gray-100">
            <div className="flex items-center justify-between mb-4 border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2">
                <Edit2 size={16} className="text-[#C58A22]" />
                <h3 className="text-base font-bold text-[#1F2933]">Edit Staff Account</h3>
              </div>
              <button onClick={() => setEditingUser(null)} className="text-gray-400 hover:text-gray-600 border-none bg-transparent cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleUpdateUser} className="space-y-3.5">
              <div>
                <label className="text-xs font-semibold block mb-1 text-gray-700">Full Name</label>
                <input
                  type="text"
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  className="input w-full"
                  required
                />
              </div>

              <div>
                <label className="text-xs font-semibold block mb-1 text-gray-700">Email Address</label>
                <input
                  type="email"
                  value={editEmail}
                  onChange={e => setEditEmail(e.target.value)}
                  className="input w-full"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold block mb-1 text-gray-700">Role</label>
                  <select
                    value={editRole}
                    onChange={e => setEditRole(e.target.value as any)}
                    className="input w-full"
                  >
                    <option value="HOD">HOD</option>
                    <option value="PROCTOR">PROCTOR</option>
                    <option value="PLACEMENT">PLACEMENT</option>
                    <option value="ADMIN">ADMIN</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold block mb-1 text-gray-700">Account Status</label>
                  <select
                    value={editIsActive ? 'active' : 'inactive'}
                    onChange={e => setEditIsActive(e.target.value === 'active')}
                    className="input w-full"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold block mb-1 text-gray-700">Assigned Department</label>
                <select
                  value={editDept}
                  onChange={e => setEditDept(e.target.value ? Number(e.target.value) : '')}
                  className="input w-full"
                >
                  <option value="">Global / All Departments</option>
                  {deptsList.map(d => (
                    <option key={d.id} value={d.id}>{d.name} ({d.code})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold block mb-1 text-gray-700">
                  Reset Password <span className="text-gray-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="password"
                  value={editNewPassword}
                  onChange={e => setEditNewPassword(e.target.value)}
                  className="input w-full"
                  placeholder="Leave empty to keep current password"
                />
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="btn btn-secondary btn-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm font-bold flex items-center gap-1.5"
                >
                  <CheckCircle2 size={14} /> Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- MODAL 3: Edit Department Modal --- */}
      {editingDept && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl animate-fade-in border border-gray-100">
            <div className="flex items-center justify-between mb-4 border-b border-gray-100 pb-3">
              <h3 className="text-base font-bold text-[#1F2933]">Edit Department</h3>
              <button onClick={() => setEditingDept(null)} className="text-gray-400 hover:text-gray-600 border-none bg-transparent cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveDeptEdit} className="space-y-4">
              <div>
                <label className="text-xs font-semibold block mb-1 text-gray-700">Department Name</label>
                <input
                  type="text"
                  value={editDeptName}
                  onChange={e => setEditDeptName(e.target.value)}
                  className="input w-full"
                  placeholder="e.g. Computer Science & Engineering"
                  required
                />
              </div>

              <div>
                <label className="text-xs font-semibold block mb-1 text-gray-700">Department Code</label>
                <input
                  type="text"
                  value={editDeptCode}
                  onChange={e => setEditDeptCode(e.target.value)}
                  className="input w-full font-mono uppercase"
                  placeholder="e.g. CSE"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setEditingDept(null)}
                  className="btn btn-secondary btn-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 size={14} /> Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
