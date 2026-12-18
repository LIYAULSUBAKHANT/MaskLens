import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useAppState } from '../context/AppStateContext';
import { useToast } from '../context/ToastContext';
import {
  MaskLensLogo,
  NAV_ICONS,
  SwitchArrowsIcon,
  LogOutIcon,
  SearchIcon,
  BellIcon,
  HelpCircleIcon,
  ShieldIcon,
  MenuIcon,
  CloseIcon,
} from '../components/Icons';
import { getRoleNavigation, getRouteDisplayName } from '../permissions/rbac';
import { SearchCommandModal } from '../components/ui/SharedUI';

export default function AppLayout({ children }) {
  const { currentUser, roleId, orgName, environment, setEnvironment, signOut } = useAuth();
  const { pendingClassificationCount, unreadNotificationCount } = useAppState();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [envMenuOpen, setEnvMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const envRef = useRef(null);

  const navItems = useMemo(
    () => getRoleNavigation(roleId, pendingClassificationCount, currentUser),
    [roleId, pendingClassificationCount, currentUser]
  );

  const pageTitle = getRouteDisplayName(location.pathname);

  // Ctrl+K shortcut for search command modal
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setEnvMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close environment popover on outside click
  useEffect(() => {
    const handleClick = (e) => {
      if (envRef.current && !envRef.current.contains(e.target)) {
        setEnvMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const searchItems = useMemo(() => {
    return navItems
      .filter((n) => n.type === 'link')
      .map((n) => ({
        id: `nav-${n.path}`,
        title: n.label,
        subtitle: `Navigate to ${n.label}`,
        category: 'Screen',
        path: n.path,
      }));
  }, [navItems]);

  return (
    <div className="ml-shell">
      {mobileMenuOpen && (
        <button
          type="button"
          className="ml-sidebar-overlay"
          aria-label="Close navigation menu"
          onClick={() => setMobileMenuOpen(false)}
          style={{ border: 0, padding: 0, cursor: 'pointer' }}
        />
      )}

      {/* Left 252px Sidebar */}
      <aside className={`ml-sidebar ${mobileMenuOpen ? 'open' : ''}`}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '2px 10px 16px',
          }}
        >
          <Link
            to="/overview"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              textDecoration: 'none',
              color: '#0F1B33',
            }}
          >
            <MaskLensLogo size={28} />
            <span style={{ fontSize: 19, fontWeight: 700, letterSpacing: '-0.3px' }}>MaskLens</span>
          </Link>
          <button
            type="button"
            className="ml-mobile-menu-btn"
            aria-label="Close navigation"
            onClick={() => setMobileMenuOpen(false)}
            style={{
              background: 'transparent',
              border: 0,
              color: '#3B475C',
              cursor: 'pointer',
              padding: 4,
            }}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        {/* Organization & Environment Selector */}
        <div ref={envRef} style={{ position: 'relative', marginBottom: 6 }}>
          <button
            type="button"
            onClick={() => setEnvMenuOpen((o) => !o)}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: '#fff',
              border: '1px solid #DDE3EC',
              borderRadius: 10,
              padding: '10px 12px',
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <div style={{ lineHeight: 1.3 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: '#0F1B33' }}>{orgName}</div>
              <div
                style={{
                  fontSize: 12,
                  color: '#5F6B7E',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <i
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: environment === 'Production' ? '#16A34A' : '#D97706',
                    display: 'inline-block',
                  }}
                />
                <span>{environment}</span>
              </div>
            </div>
            <SwitchArrowsIcon size={18} style={{ color: '#5F6B7E' }} />
          </button>

          {envMenuOpen && (
            <div
              className="bx"
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: 'calc(100% + 6px)',
                padding: 6,
                zIndex: 40,
                boxShadow: '0 10px 24px rgba(15,27,51,0.12)',
              }}
            >
              {['Production', 'UAT Staging'].map((env) => (
                <button
                  key={env}
                  type="button"
                  onClick={() => {
                    setEnvironment(env);
                    setEnvMenuOpen(false);
                    showToast(`Environment set to ${env}`);
                  }}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    borderRadius: 7,
                    border: 0,
                    background: environment === env ? '#F1F4F8' : 'transparent',
                    color: '#0F1B33',
                    fontSize: 13,
                    fontWeight: environment === env ? 600 : 500,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <i
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: env === 'Production' ? '#16A34A' : '#D97706',
                      display: 'inline-block',
                    }}
                  />
                  <span>{env}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Dynamic Role Navigation */}
        <nav style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 6 }}>
          {navItems.map((item, idx) => {
            if (item.type === 'group') {
              return (
                <div key={`grp-${item.label}-${idx}`} className="gl">
                  {item.label}
                </div>
              );
            }
            const IconComp = NAV_ICONS[item.icon] || NAV_ICONS.home;
            const activeNavPath = navItems
              .filter(
                (n) =>
                  n.type === 'link' &&
                  (location.pathname === n.path ||
                    (n.path !== '/overview' && location.pathname.startsWith(n.path + '/')))
              )
              .sort((a, b) => b.path.length - a.path.length)[0]?.path;
            const isActive = item.path === activeNavPath;
            return (
              <Link
                key={item.path}
                to={item.path}
                className={`nv ${isActive ? 'on' : ''}`}
                style={{ justifyContent: item.badge ? 'space-between' : 'flex-start' }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                  <IconComp size={18} />
                  <span>{item.label}</span>
                </span>
                {item.badge ? (
                  <span
                    style={{
                      background: '#FEF3C7',
                      color: '#92400E',
                      fontSize: 12,
                      fontWeight: 600,
                      borderRadius: 6,
                      padding: '1px 7px',
                    }}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </Link>
            );
          })}

          {/* Visible Sign out directly below Settings */}
          <button
            type="button"
            className="nv"
            onClick={async () => {
              await signOut();
              navigate('/login');
            }}
            style={{ color: '#B42318' }}
          >
            <LogOutIcon size={18} />
            <span>Sign out</span>
          </button>
        </nav>

        {/* Bottom Signed-in User Profile Card (current role only) */}
        <div
          style={{
            marginTop: 'auto',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 8px 6px',
            borderTop: '1px solid #DDE3EC',
          }}
        >
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: '50%',
              background: '#0B1F4B',
              color: '#fff',
              fontWeight: 600,
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flex: 'none',
            }}
          >
            {currentUser.initials}
          </div>
          <div style={{ flex: 1, lineHeight: 1.3, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: '#0F1B33' }}>
              {currentUser.userName}
            </div>
            <div
              style={{
                fontSize: 12,
                color: '#5F6B7E',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {currentUser.label}
            </div>
          </div>
        </div>
      </aside>

      {/* Main White Content Panel */}
      <section className="ml-main-panel">
        <header className="ml-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="ml-mobile-menu-btn btn sec"
              style={{ height: 34, width: 34, padding: 0 }}
              aria-label="Open navigation"
              onClick={() => setMobileMenuOpen(true)}
            >
              <MenuIcon size={18} />
            </button>
            <div style={{ fontSize: 13.5, color: '#5F6B7E' }}>
              MaskLens <span style={{ margin: '0 6px' }}>/</span>
              <b style={{ color: '#0F1B33', fontWeight: 600 }}>{pageTitle}</b>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <span
              className="ml-role-pill"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                height: 30,
                padding: '0 12px',
                borderRadius: 15,
                background: '#EAF0FB',
                color: '#0B1F4B',
                fontSize: 12.5,
                fontWeight: 600,
                border: '1px solid #C9D7F3',
                whiteSpace: 'nowrap',
              }}
            >
              <ShieldIcon size={14} />
              <span>{currentUser.label}</span>
            </span>

            <button
              type="button"
              className="ml-topbar-search"
              onClick={() => setSearchOpen(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                width: 310,
                height: 38,
                border: '1px solid #D5DCE8',
                borderRadius: 8,
                padding: '0 10px 0 12px',
                color: '#5F6B7E',
                fontSize: 13.5,
                background: '#fff',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <SearchIcon size={18} />
              <span
                style={{
                  flex: 1,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                Search tables, columns, users
              </span>
              <span className="kb">Ctrl K</span>
            </button>

            <button
              type="button"
              aria-label="Notifications"
              onClick={() => navigate('/notifications')}
              style={{
                position: 'relative',
                width: 38,
                height: 38,
                border: '1px solid #D5DCE8',
                borderRadius: 8,
                background: '#fff',
                color: '#3B475C',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <BellIcon size={18} />
              {unreadNotificationCount > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: 8,
                    right: 9,
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: '#DC2626',
                  }}
                />
              )}
            </button>

            <button
              type="button"
              aria-label="Help"
              onClick={() => navigate('/help')}
              style={{
                width: 38,
                height: 38,
                border: '1px solid #D5DCE8',
                borderRadius: 8,
                background: '#fff',
                color: '#3B475C',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <HelpCircleIcon size={18} />
            </button>
          </div>
        </header>

        <main className="ml-content">{children}</main>
      </section>

      <SearchCommandModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        items={searchItems}
      />
    </div>
  );
}
