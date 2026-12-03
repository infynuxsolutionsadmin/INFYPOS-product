import React, { useEffect, useState, useCallback } from 'react';
import { getMyPermissions } from '../api/auth.api';
import { getBillingStatus, type BillingStatusResponse } from '../api/billing.api';
import { Outlet, Navigate } from 'react-router-dom';
import { useAuthStore } from '../stores/authStore';
import Header from '../components/layout/Header';
import { SubscriptionModal } from '../components/layout/SubscriptionModal';
import { AlertTriangle, CreditCard } from 'lucide-react';

const AdminLayout: React.FC = () => {
  const { isAuthenticated, _hasHydrated, user, setPermissions, clearAuth } = useAuthStore();
  const [billingStatus, setBillingStatus] = useState<BillingStatusResponse | null>(null);
  const [isGraceModalOpen, setIsGraceModalOpen] = useState(false);

  const fetchBilling = useCallback(() => {
    if (!isAuthenticated || user?.roleCode === 'SUPER_ADMIN') return;
    getBillingStatus()
      .then((res) => setBillingStatus(res))
      .catch(() => {});
  }, [isAuthenticated, user?.roleCode]);

  useEffect(() => {
    if (isAuthenticated) {
      getMyPermissions()
        .then((perms) => {
          if (Array.isArray(perms) && perms.length > 0) {
            setPermissions(perms);
          }
        })
        .catch((err) => {
          console.warn('Failed to refresh user permissions:', err);
        });
      fetchBilling();
    }
  }, [isAuthenticated, setPermissions, fetchBilling]);

  useEffect(() => {
    const onPlanChanged = () => fetchBilling();
    const onExpired = () => {
      setBillingStatus((prev) =>
        prev
          ? { ...prev, isLocked: true, isInGracePeriod: false, isOverdue: true, graceDaysRemaining: 0 }
          : prev,
      );
      fetchBilling();
    };
    window.addEventListener('infypos:plan-changed', onPlanChanged);
    window.addEventListener('infypos:subscription-expired', onExpired);
    return () => {
      window.removeEventListener('infypos:plan-changed', onPlanChanged);
      window.removeEventListener('infypos:subscription-expired', onExpired);
    };
  }, [fetchBilling]);

  if (!_hasHydrated) return null;

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (user?.roleCode === 'SUPER_ADMIN') {
    return <Navigate to="/master-admin" replace />;
  }

  if (billingStatus?.isLocked) {
    return (
      <div className="min-h-screen bg-[#0f172a] font-sans flex flex-col items-center justify-center p-4">
        <SubscriptionModal
          isOpen={true}
          onClose={() => {}}
          forcePaymentLock={true}
          onLogout={() => {
            clearAuth();
          }}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F3F5F9] font-sans flex flex-col">
      <Header />
      {billingStatus?.isInGracePeriod && (
        <div className="bg-amber-500 text-white px-4 py-2.5 shadow-sm">
          <div className="max-w-[1600px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs sm:text-sm font-semibold">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Subscription payment is overdue. You have{' '}
                <strong>
                  {billingStatus.graceDaysRemaining} day{billingStatus.graceDaysRemaining === 1 ? '' : 's'}
                </strong>{' '}
                of grace period left before your account is locked.
              </span>
            </div>
            <button
              onClick={() => setIsGraceModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-amber-900 font-bold text-xs hover:bg-amber-50 transition-colors cursor-pointer shrink-0"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>Pay or Choose Plan</span>
            </button>
          </div>
        </div>
      )}
      <main className="flex-1 overflow-y-auto focus:outline-none">
        <div className="py-8 px-4 sm:px-6 md:px-8 max-w-[1600px] mx-auto w-full">
          <Outlet />
        </div>
      </main>
      <SubscriptionModal isOpen={isGraceModalOpen} onClose={() => setIsGraceModalOpen(false)} />
    </div>
  );
};

export default AdminLayout;
