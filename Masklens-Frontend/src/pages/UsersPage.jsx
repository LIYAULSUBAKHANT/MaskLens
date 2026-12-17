import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { authApi, extractApiError, rbacApi } from '../services/api';
import { hasPermission } from '../permissions/rbac';
import { MaskBadge, Modal } from '../components/ui/SharedUI';
import { ArrowLeftIcon, PlusIcon } from '../components/Icons';

export default function UsersPage({ view = 'list' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState('Roles');
  const [roles, setRoles] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [knownUsers, setKnownUsers] = useState([]);
  const [lookupId, setLookupId] = useState(String(currentUser.userId || 1));
  const [selectedUserSummary, setSelectedUserSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Create user state (never persisted in storage)
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [selectedRoleNames, setSelectedRoleNames] = useState(['ANALYST']);
  const [creatingUser, setCreatingUser] = useState(false);

  // Create custom role state
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [customRoleName, setCustomRoleName] = useState('');
  const [customRoleDesc, setCustomRoleDesc] = useState('');
  const [customRolePerms, setCustomRolePerms] = useState(['POLICY_VIEW']);
  const [savingRole, setSavingRole] = useState(false);

  // Assign role to user
  const [assignRoleName, setAssignRoleName] = useState('ANALYST');

  const canManageUsers = hasPermission(currentUser, 'USER_MANAGE');
  const canManageRoles = hasPermission(currentUser, 'ROLE_MANAGE');

  const loadRbacCatalog = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (canManageRoles) {
        const [rList, pList] = await Promise.all([
          rbacApi.listRoles(),
          rbacApi.listPermissions(),
        ]);
        setRoles(rList);
        setPermissions(pList);
      }
    } catch (err) {
      setError(extractApiError(err, 'Failed to load RBAC catalog.').message);
    } finally {
      setLoading(false);
    }
  }, [canManageRoles]);

  useEffect(() => {
    loadRbacCatalog();
  }, [loadRbacCatalog]);

  const handleLookupUser = useCallback(async (targetId) => {
    if (!canManageRoles || !targetId) return;
    try {
      const summary = await rbacApi.getUserRoles(Number(targetId));
      setSelectedUserSummary(summary);
      setKnownUsers((prev) => {
        const filtered = prev.filter((u) => u.userId !== summary.userId);
        return [summary, ...filtered];
      });
    } catch (err) {
      showToast(extractApiError(err, 'User lookup failed.').message, { type: 'error' });
    }
  }, [canManageRoles, showToast]);

  useEffect(() => {
    if (view === 'detail' && id) {
      handleLookupUser(id);
    } else if (currentUser.userId && canManageRoles && knownUsers.length === 0) {
      handleLookupUser(currentUser.userId);
    }
  }, [view, id, currentUser.userId, canManageRoles, knownUsers.length, handleLookupUser]);

  const handleCreateUser = async (e) => {
    e.preventDefault();
    if (!newUsername.trim() || !newEmail.trim() || !newPassword) {
      showToast('Username, email, and password are required.', { type: 'error' });
      return;
    }
    setCreatingUser(true);
    try {
      const created = await authApi.createUser({
        username: newUsername.trim(),
        email: newEmail.trim(),
        password: newPassword,
        roleNames: selectedRoleNames,
        isAdmin: selectedRoleNames.includes('ADMIN'),
      });
      setNewPassword('');
      setNewUsername('');
      setNewEmail('');
      showToast(`Provisioned user ${created.username} (ID #${created.id})`);
      if (canManageRoles) {
        await handleLookupUser(created.id);
      }
      navigate('/users');
    } catch (err) {
      showToast(extractApiError(err, 'Failed to create user.').message, { type: 'error' });
    } finally {
      setCreatingUser(false);
    }
  };

  const handleCreateCustomRole = async (e) => {
    e.preventDefault();
    if (!customRoleName.trim()) {
      showToast('Role name is required.', { type: 'error' });
      return;
    }
    setSavingRole(true);
    try {
      const role = await rbacApi.createRole({
        name: customRoleName.trim(),
        description: customRoleDesc.trim(),
        permissionCodes: customRolePerms,
      });
      showToast(`Created role ${role.name}`);
      setRoleModalOpen(false);
      setCustomRoleName('');
      setCustomRoleDesc('');
      await loadRbacCatalog();
    } catch (err) {
      showToast(extractApiError(err, 'Failed to create role.').message, { type: 'error' });
    } finally {
      setSavingRole(false);
    }
  };

  const handleAssignRole = async () => {
    if (!selectedUserSummary) return;
    try {
      const updated = await rbacApi.assignUserRole(selectedUserSummary.userId, { roleName: assignRoleName });
      setSelectedUserSummary(updated);
      showToast(`Assigned ${assignRoleName} to user #${selectedUserSummary.userId}`);
    } catch (err) {
      showToast(extractApiError(err, 'Role assignment failed.').message, { type: 'error' });
    }
  };

  const handleRemoveRole = async (userId, rId) => {
    try {
      const updated = await rbacApi.removeUserRole(userId, rId);
      setSelectedUserSummary(updated);
      showToast('Removed role from user (last-admin protection enforced)');
    } catch (err) {
      showToast(extractApiError(err, 'Failed to remove role.').message, { type: 'error' });
    }
  };

  if (view === 'new') {
    return (
      <>
        <div>
          <button type="button" className="btn sec" style={{ height: 34, padding: '0 12px' }} onClick={() => navigate('/users')}>
            <ArrowLeftIcon size={15} />
            <span>Back to Users &amp; RBAC</span>
          </button>
        </div>
        <div className="ml-page-head">
          <div>
            <h1 className="ml-page-title">Provision Backend User Account</h1>
            <div className="ml-page-sub">Creates an Argon2id-hashed user in the metadata DB (`POST /api/auth/users`).</div>
          </div>
        </div>
        <form onSubmit={handleCreateUser} className="bx" style={{ padding: '24px 26px', maxWidth: 620, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="ml-grid-1-1">
            <div>
              <label className="fl" htmlFor="nu-user">Username</label>
              <input id="nu-user" className="in" value={newUsername} onChange={(e) => setNewUsername(e.target.value)} placeholder="e.g. analyst_priya" />
            </div>
            <div>
              <label className="fl" htmlFor="nu-email">Email</label>
              <input id="nu-email" className="in" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="priya@bank.local" />
            </div>
          </div>
          <div>
            <label className="fl" htmlFor="nu-pass">Initial Password (min 8 chars, mixed classes)</label>
            <input id="nu-pass" className="in" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </div>
          <div>
            <div className="fl">Assign RBAC Roles</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(roles.length > 0 ? roles.map((r) => r.name) : ['ADMIN', 'SECURITY_OFFICER', 'ANALYST', 'SUPPORT', 'AUDITOR', 'DEVELOPER']).map((rName) => {
                const active = selectedRoleNames.includes(rName);
                return (
                  <button
                    key={rName}
                    type="button"
                    className={active ? 'btn pri' : 'btn sec'}
                    style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                    onClick={() =>
                      setSelectedRoleNames((prev) =>
                        prev.includes(rName) ? prev.filter((x) => x !== rName) : [...prev, rName]
                      )
                    }
                  >
                    {rName}
                  </button>
                );
              })}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn sec" onClick={() => navigate('/users')}>Cancel</button>
            <button type="submit" className="btn pri" disabled={creatingUser}>
              {creatingUser ? 'Provisioning...' : 'Provision user'}
            </button>
          </div>
        </form>
      </>
    );
  }

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">User &amp; RBAC Administration</h1>
          <div className="ml-page-sub">
            Manage database-backed roles, permissions, user provisioning, and user-role assignments.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          {canManageRoles && (
            <button type="button" className="btn sec" onClick={() => setRoleModalOpen(true)}>
              <PlusIcon size={15} />
              <span>Create custom role</span>
            </button>
          )}
          {canManageUsers && (
            <button type="button" className="btn pri" onClick={() => navigate('/users/new')}>
              <PlusIcon size={15} />
              <span>Provision user</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      <div className="ml-tabs">
        {[`Roles (${roles.length})`, `Permissions (${permissions.length})`, 'User Role Lookup'].map((lbl) => {
          const key = lbl.split(' ')[0];
          return (
            <button key={key} type="button" className={`ml-tab ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}>
              {lbl}
            </button>
          );
        })}
      </div>

      {tab === 'Roles' && (
        <div className="bx ml-table-scroll">
          <div style={{ minWidth: 700 }}>
            <div className="row rh" style={{ gridTemplateColumns: '1fr 1.6fr .7fr 1.8fr' }}>
              <span>Role Name</span><span>Description</span><span>Type</span><span>Permissions</span>
            </div>
            {loading ? (
              <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>Loading RBAC roles...</div>
            ) : (
              roles.map((r) => (
                <div key={r.id} className="row" style={{ gridTemplateColumns: '1fr 1.6fr .7fr 1.8fr' }}>
                  <span className="m" style={{ fontWeight: 700 }}>{r.name}</span>
                  <span style={{ fontSize: 13 }}>{r.description}</span>
                  <span><MaskBadge mode={r.isSystem ? 'ACTIVE' : 'Updated'} /></span>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {(r.permissions || []).map((p) => (
                      <span key={p.code || p} className="tech badge-neutral" style={{ fontSize: 11 }}>
                        {p.code || p}
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'Permissions' && (
        <div className="bx ml-table-scroll">
          <div style={{ minWidth: 620 }}>
            <div className="row rh" style={{ gridTemplateColumns: '1.1fr .9fr 2fr' }}>
              <span>Permission Code</span><span>Category</span><span>Description</span>
            </div>
            {permissions.map((p) => (
              <div key={p.id} className="row" style={{ gridTemplateColumns: '1.1fr .9fr 2fr' }}>
                <span className="m" style={{ fontWeight: 600 }}>{p.code}</span>
                <span><MaskBadge mode={p.category} /></span>
                <span style={{ fontSize: 13 }}>{p.description}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'User' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="ml-banner-info">
            <span>
              Backend exposes ID-based role management (<span className="m">GET /api/rbac/users/:userId/roles</span>). Lookup any provisioned user ID below.
            </span>
          </div>
          <div style={{ display: 'flex', gap: 10, maxWidth: 420 }}>
            <input
              type="number"
              min={1}
              className="in"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              placeholder="User ID (e.g. 1)"
            />
            <button type="button" className="btn pri" onClick={() => handleLookupUser(lookupId)}>
              Lookup User
            </button>
          </div>

          {selectedUserSummary && (
            <div className="bx" style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <div className="m" style={{ fontSize: 18, fontWeight: 700 }}>
                    User #{selectedUserSummary.userId}: {selectedUserSummary.username}
                  </div>
                  <div style={{ fontSize: 13, color: '#5F6B7E' }}>
                    {selectedUserSummary.email} · Status: {selectedUserSummary.accountStatus}
                  </div>
                </div>
                <MaskBadge mode={selectedUserSummary.accountStatus || 'ACTIVE'} />
              </div>

              <div>
                <div className="lb" style={{ marginBottom: 8 }}>Assigned Roles</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {(selectedUserSummary.roles || []).map((r) => (
                    <span
                      key={r.id || r.name}
                      className="tech"
                      style={{ background: '#EAF0FB', color: '#0B1F4B', gap: 8 }}
                    >
                      <span>{r.name}</span>
                      {canManageRoles && r.id && (
                        <button
                          type="button"
                          onClick={() => handleRemoveRole(selectedUserSummary.userId, r.id)}
                          style={{ border: 0, background: 'transparent', color: '#B42318', cursor: 'pointer', fontWeight: 700 }}
                          title="Remove role"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>

              {canManageRoles && roles.length > 0 && (
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select className="sel-native" value={assignRoleName} onChange={(e) => setAssignRoleName(e.target.value)}>
                    {roles.map((r) => (
                      <option key={r.id} value={r.name}>{r.name}</option>
                    ))}
                  </select>
                  <button type="button" className="btn pri" onClick={handleAssignRole}>
                    Assign Role
                  </button>
                </div>
              )}

              <div>
                <div className="lb" style={{ marginBottom: 6 }}>Effective Permissions ({(selectedUserSummary.effectivePermissions || []).length})</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(selectedUserSummary.effectivePermissions || []).map((code) => (
                    <span key={code} className="tech badge-neutral">{code}</span>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <Modal
        open={roleModalOpen}
        onClose={() => setRoleModalOpen(false)}
        title="Create Custom RBAC Role"
        subtitle="Creates a database-backed role in rbac_roles."
      >
        <form onSubmit={handleCreateCustomRole} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="fl" htmlFor="cr-name">Role Name</label>
            <input id="cr-name" className="in m" value={customRoleName} onChange={(e) => setCustomRoleName(e.target.value)} placeholder="e.g. REGIONAL_ANALYST" />
          </div>
          <div>
            <label className="fl" htmlFor="cr-desc">Description</label>
            <input id="cr-desc" className="in" value={customRoleDesc} onChange={(e) => setCustomRoleDesc(e.target.value)} />
          </div>
          <div>
            <div className="fl">Permissions</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {permissions.map((p) => {
                const active = customRolePerms.includes(p.code);
                return (
                  <button
                    key={p.code}
                    type="button"
                    className={active ? 'btn pri' : 'btn sec'}
                    style={{ height: 28, padding: '0 10px', fontSize: 11.5 }}
                    onClick={() =>
                      setCustomRolePerms((prev) =>
                        prev.includes(p.code) ? prev.filter((x) => x !== p.code) : [...prev, p.code]
                      )
                    }
                  >
                    {p.code}
                  </button>
                );
              })}
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn sec" onClick={() => setRoleModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn pri" disabled={savingRole}>{savingRole ? 'Creating...' : 'Create Role'}</button>
          </div>
        </form>
      </Modal>
    </>
  );
}
