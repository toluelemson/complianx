import { lazy } from 'react';
import { Route, Routes, useMatch } from 'react-router-dom';
import LandingPage from '@/domains/marketing/pages/LandingPage';
import { ProtectedRoute } from '@/app/routing/ProtectedRoute';
import { ProjectRouteRedirect } from '@/app/routing/ProjectRouteRedirect';
import { RouteBoundary } from '@/app/routing/RouteBoundary';

const LoginPage = lazy(() => import('@/domains/auth/pages/LoginPage'));
const SignupPage = lazy(() => import('@/domains/auth/pages/SignupPage'));
const ForgotPasswordPage = lazy(
  () => import('@/domains/auth/pages/ForgotPasswordPage'),
);
const ResetPasswordPage = lazy(
  () => import('@/domains/auth/pages/ResetPasswordPage'),
);
const VerifyEmailPage = lazy(
  () => import('@/domains/auth/pages/VerifyEmailPage'),
);
const ContactPage = lazy(() => import('@/domains/marketing/pages/ContactPage'));
const PricingPage = lazy(() => import('@/domains/marketing/pages/PricingPage'));
const SubmitSystemPage = lazy(
  () => import('@/domains/ai-systems/pages/SubmitSystemPage'),
);
const LoanApprovalDemoPage = lazy(
  () => import('@/domains/assessments/pages/LoanApprovalDemoPage'),
);
const EuAiActGeneratorDemoPage = lazy(
  () => import('@/domains/reports/pages/EuAiActGeneratorDemoPage'),
);
const PublicEuAiActCheckerPage = lazy(
  () =>
    import('@/domains/regulatory-frameworks/pages/PublicEuAiActCheckerPage'),
);
const PublicEuAiActResultPage = lazy(
  () => import('@/domains/regulatory-frameworks/pages/PublicEuAiActResultPage'),
);
const DashboardPage = lazy(
  () => import('@/domains/ai-systems/pages/DashboardPage'),
);
const ReviewsPage = lazy(
  () => import('@/domains/ai-systems/pages/ReviewsPage'),
);
const DocumentsPage = lazy(
  () => import('@/domains/ai-systems/pages/DocumentsPage'),
);
const ProjectLayout = lazy(() => import('@/app/layout/ProjectLayout'));
const CompliancePackagePage = lazy(
  () => import('@/domains/ai-systems/pages/CompliancePackagePage'),
);
const ProjectPage = lazy(
  () => import('@/domains/ai-systems/pages/ProjectPage'),
);
const ProjectOverviewPage = lazy(
  () => import('@/domains/ai-systems/pages/ProjectOverviewPage'),
);
const ProjectMessagesPage = lazy(
  () => import('@/domains/ai-systems/pages/ProjectMessagesPage'),
);
const ProjectProfilePage = lazy(
  () => import('@/domains/ai-systems/pages/ProjectProfilePage'),
);
const ProjectCompliancePage = lazy(
  () => import('@/domains/ai-systems/pages/ProjectCompliancePage'),
);
const ProjectReviewPage = lazy(
  () => import('@/domains/ai-systems/pages/ProjectReviewPage'),
);
const ProjectQuestionnairePage = lazy(
  () => import('@/domains/ai-systems/pages/ProjectQuestionnairePage'),
);
const ProjectAssessmentPage = lazy(
  () => import('@/domains/ai-systems/pages/ProjectAssessmentPage'),
);
const ProjectAdvancedPage = lazy(
  () => import('@/domains/ai-systems/pages/ProjectAdvancedPage'),
);
const ProjectTraceabilityPage = lazy(
  () => import('@/domains/ai-systems/pages/ProjectTraceabilityPage'),
);
const ProjectTrustPage = lazy(
  () => import('@/domains/assessments/pages/ProjectTrustPage'),
);
const RoleManagerPage = lazy(
  () => import('@/domains/organizations/pages/RoleManagerPage'),
);
const CompanyPage = lazy(
  () => import('@/domains/organizations/pages/CompanyPage'),
);
const BillingStatusPage = lazy(
  () => import('@/domains/billing/pages/BillingStatusPage'),
);
const BillingLandingPage = lazy(
  () => import('@/domains/billing/pages/BillingLandingPage'),
);
const ProfilePage = lazy(() => import('@/domains/auth/pages/ProfilePage'));

const projectPath = '/projects/:projectId';

function App() {
  const project = useMatch(`${projectPath}/*`);
  return (
    <RouteBoundary resetKey={project?.pathnameBase}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/submit-system" element={<SubmitSystemPage />} />
        <Route
          path="/demo/loan-approval-ai"
          element={<LoanApprovalDemoPage />}
        />
        <Route
          path="/demo/eu-ai-act-report"
          element={<EuAiActGeneratorDemoPage />}
        />
        <Route
          path="/eu-ai-act-checker"
          element={<PublicEuAiActCheckerPage />}
        />
        <Route
          path="/eu-ai-act-checker/results/:resultId"
          element={<PublicEuAiActResultPage />}
        />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <DashboardPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reviews"
          element={
            <ProtectedRoute>
              <ReviewsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/documents"
          element={
            <ProtectedRoute>
              <DocumentsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path={projectPath}
          element={
            <ProtectedRoute>
              <ProjectLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<ProjectOverviewPage />} />
          <Route path="overview" element={<ProjectOverviewPage />} />
          <Route path="ai-system-profile" element={<ProjectProfilePage />} />
          <Route
            path="organization-profile"
            element={<ProjectProfilePage organization />}
          />
          <Route path="classification" element={<ProjectQuestionnairePage />} />
          <Route path="requirements" element={<ProjectCompliancePage />} />
          <Route path="evidence" element={<ProjectCompliancePage />} />
          <Route path="findings" element={<ProjectCompliancePage />} />
          <Route path="review-approval" element={<ProjectReviewPage />} />
          <Route path="compliance-package" element={<CompliancePackagePage />} />
          <Route path="messages" element={<ProjectMessagesPage />} />
          <Route path="advanced" element={<ProjectAdvancedPage />} />
          <Route path="assessment" element={<ProjectAssessmentPage />} />
          <Route path="traceability" element={<ProjectTraceabilityPage />} />
          <Route path="trust" element={<ProjectTrustPage />} />
          <Route path="compliance-workspace" element={<ProjectPage />} />
          <Route
            path="documents"
            element={<ProjectRouteRedirect destination="compliance-package" />}
          />
          <Route path=":sectionKey" element={<ProjectPage />} />
        </Route>
        <Route
          path="/ai-systems/:projectId"
          element={
            <ProtectedRoute>
              <ProjectRouteRedirect />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/roles"
          element={
            <ProtectedRoute>
              <RoleManagerPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/company"
          element={
            <ProtectedRoute>
              <CompanyPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings/profile"
          element={
            <ProtectedRoute>
              <ProfilePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/billing/success"
          element={
            <ProtectedRoute>
              <BillingStatusPage variant="success" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/billing/cancel"
          element={
            <ProtectedRoute>
              <BillingStatusPage variant="cancel" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/billing"
          element={
            <ProtectedRoute>
              <BillingLandingPage />
            </ProtectedRoute>
          }
        />
      </Routes>
    </RouteBoundary>
  );
}

export default App;
