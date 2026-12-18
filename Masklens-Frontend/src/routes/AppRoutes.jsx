import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import AppLayout from '../layouts/AppLayout';
import ProtectedRoute from '../components/ProtectedRoute';

import LoginPage from '../pages/LoginPage';
import OverviewPage from '../pages/OverviewPage';
import NotificationsPage from '../pages/NotificationsPage';
import HelpCenterPage from '../pages/HelpCenterPage';
import NavMatrixPage from '../pages/NavMatrixPage';

import ConnectionsPage from '../pages/ConnectionsPage';
import ConnectionWizardPage from '../pages/ConnectionWizardPage';
import ConnectionDetailPage from '../pages/ConnectionDetailPage';
import DatabaseHealthPage from '../pages/DatabaseHealthPage';
import DiscoveryPage from '../pages/DiscoveryPage';

import ClassificationPage from '../pages/ClassificationPage';
import PoliciesPage from '../pages/PoliciesPage';
import SecurityMonitoringPage from '../pages/SecurityMonitoringPage';
import AccessRequestsPage from '../pages/AccessRequestsPage';

import QueryWorkspacePage from '../pages/QueryWorkspacePage';
import ExplainMaskPage from '../pages/ExplainMaskPage';
import AuditPage from '../pages/AuditPage';
import UsersPage from '../pages/UsersPage';
import SettingsPage from '../pages/SettingsPage';

import TellerLookupPage from '../pages/TellerLookupPage';
import { CustomerProfilesPage, ComplaintsPage } from '../pages/CsoPages';
import { BranchReportsPage, StaffActivityPage, OutOfBranchBlockedPage } from '../pages/BranchManagerPages';
import AnalystDatasetsPage from '../pages/AnalystDatasetsPage';
import { AccessHistoryPage, ComplianceReportsPage } from '../pages/AuditorPages';
import {
  PrivacyIntelligenceHubPage,
  PrivacyInvestigationsPage,
  PrivacyRecommendationsPage,
  PrivacyRedactionPage,
} from '../pages/PrivacyIntelligencePage';

function AuthGate({ children }) {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <AppLayout>{children}</AppLayout>;
}

function wrap(path, element) {
  return (
    <AuthGate>
      <ProtectedRoute path={path}>{element}</ProtectedRoute>
    </AuthGate>
  );
}

export default function AppRoutes() {
  const { isAuthenticated } = useAuth();

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={<Navigate to={isAuthenticated ? '/overview' : '/login'} replace />}
      />

      {/* Shared / Multi-role */}
      <Route path="/overview" element={wrap('/overview', <OverviewPage />)} />
      <Route path="/notifications" element={wrap('/notifications', <NotificationsPage />)} />
      <Route path="/help" element={wrap('/help', <HelpCenterPage />)} />
      <Route path="/settings" element={wrap('/settings', <SettingsPage />)} />
      <Route path="/navigation-matrix" element={wrap('/navigation-matrix', <NavMatrixPage />)} />
      <Route path="/explain" element={wrap('/explain', <ExplainMaskPage />)} />

      {/* DBA */}
      <Route path="/connections" element={wrap('/connections', <ConnectionsPage />)} />
      <Route path="/connections/new" element={wrap('/connections', <ConnectionWizardPage mode="add" />)} />
      <Route path="/connections/:id" element={wrap('/connections', <ConnectionDetailPage />)} />
      <Route path="/connections/:id/edit" element={wrap('/connections', <ConnectionWizardPage mode="edit" />)} />
      <Route path="/discovery" element={wrap('/discovery', <DiscoveryPage />)} />
      <Route path="/database-health" element={wrap('/database-health', <DatabaseHealthPage />)} />

      {/* Security Administrator */}
      <Route path="/classification" element={wrap('/classification', <ClassificationPage />)} />
      <Route path="/policies" element={wrap('/policies', <PoliciesPage view="matrix" />)} />
      <Route path="/policies/new" element={wrap('/policies', <PoliciesPage view="create" />)} />
      <Route path="/policies/:id" element={wrap('/policies', <PoliciesPage view="detail" />)} />
      <Route path="/security-monitoring" element={wrap('/security-monitoring', <SecurityMonitoringPage />)} />
      <Route path="/access-requests" element={wrap('/access-requests', <AccessRequestsPage />)} />
      <Route path="/users" element={wrap('/users', <UsersPage view="list" />)} />
      <Route path="/users/new" element={wrap('/users', <UsersPage view="new" />)} />
      <Route path="/users/:id" element={wrap('/users', <UsersPage view="detail" />)} />

      {/* Data Analyst */}
      <Route path="/datasets" element={wrap('/datasets', <AnalystDatasetsPage mode="list" />)} />
      <Route path="/datasets/:id" element={wrap('/datasets', <AnalystDatasetsPage mode="detail" />)} />
      <Route path="/query" element={wrap('/query', <QueryWorkspacePage />)} />

      {/* Auditor & Security Admin */}
      <Route path="/audit" element={wrap('/audit', <AuditPage mode="main" />)} />
      <Route path="/audit/:id" element={wrap('/audit', <AuditPage mode="detail" />)} />
      <Route path="/access-history" element={wrap('/access-history', <AccessHistoryPage />)} />
      <Route path="/compliance-reports" element={wrap('/compliance-reports', <ComplianceReportsPage />)} />

      {/* Teller */}
      <Route path="/customer-lookup" element={wrap('/customer-lookup', <TellerLookupPage />)} />

      {/* CSO */}
      <Route path="/customer-profiles" element={wrap('/customer-profiles', <CustomerProfilesPage />)} />
      <Route path="/complaints" element={wrap('/complaints', <ComplaintsPage />)} />

      {/* Branch Manager */}
      <Route path="/branch-reports" element={wrap('/branch-reports', <BranchReportsPage />)} />
      <Route path="/staff-activity" element={wrap('/staff-activity', <StaffActivityPage />)} />
      <Route path="/out-of-branch-blocked" element={wrap('/out-of-branch-blocked', <OutOfBranchBlockedPage />)} />

      {/* Privacy Intelligence (Native SentinelAI + NER) */}
      <Route path="/privacy-intelligence" element={wrap('/privacy-intelligence', <PrivacyIntelligenceHubPage />)} />
      <Route path="/privacy-intelligence/investigations" element={wrap('/privacy-intelligence/investigations', <PrivacyInvestigationsPage />)} />
      <Route path="/privacy-intelligence/recommendations" element={wrap('/privacy-intelligence/recommendations', <PrivacyRecommendationsPage />)} />
      <Route path="/privacy-intelligence/redaction" element={wrap('/privacy-intelligence/redaction', <PrivacyRedactionPage />)} />

      <Route path="*" element={<Navigate to={isAuthenticated ? '/overview' : '/login'} replace />} />
    </Routes>
  );
}

