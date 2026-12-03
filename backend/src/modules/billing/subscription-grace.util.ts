export const SUBSCRIPTION_GRACE_DAYS = 5;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface SubscriptionAccessInput {
  subscriptionStatus?: string | null;
  currentPeriodEnd?: Date | string | null;
  updatedAt?: Date | string | null;
}

export interface SubscriptionAccessState {
  isOverdue: boolean;
  isInGracePeriod: boolean;
  isLocked: boolean;
  graceDaysRemaining: number;
  dueDate: string | null;
  graceEndsAt: string | null;
}

function toValidDate(value?: Date | string | null): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Evaluates whether a tenant's subscription is healthy, within the 5-day
 * post-due-date grace period, or locked after the grace period expires.
 */
export function evaluateSubscriptionAccess(
  tenant: SubscriptionAccessInput | null | undefined,
  now: Date = new Date(),
): SubscriptionAccessState {
  if (!tenant) {
    return {
      isOverdue: false,
      isInGracePeriod: false,
      isLocked: false,
      graceDaysRemaining: SUBSCRIPTION_GRACE_DAYS,
      dueDate: null,
      graceEndsAt: null,
    };
  }

  const status = (tenant.subscriptionStatus || 'trialing').toLowerCase();
  const periodEnd = toValidDate(tenant.currentPeriodEnd);
  const updatedAt = toValidDate(tenant.updatedAt);

  let dueDate: Date | null = null;

  if (status === 'active' || status === 'trialing') {
    if (periodEnd && now.getTime() > periodEnd.getTime()) {
      dueDate = periodEnd;
    } else {
      return {
        isOverdue: false,
        isInGracePeriod: false,
        isLocked: false,
        graceDaysRemaining: SUBSCRIPTION_GRACE_DAYS,
        dueDate: periodEnd ? periodEnd.toISOString() : null,
        graceEndsAt: null,
      };
    }
  } else if (status === 'past_due' || status === 'unpaid' || status === 'canceled') {
    dueDate = periodEnd || updatedAt || now;
  } else {
    return {
      isOverdue: false,
      isInGracePeriod: false,
      isLocked: false,
      graceDaysRemaining: SUBSCRIPTION_GRACE_DAYS,
      dueDate: periodEnd ? periodEnd.toISOString() : null,
      graceEndsAt: null,
    };
  }

  const graceEndsAt = new Date(dueDate.getTime() + SUBSCRIPTION_GRACE_DAYS * MS_PER_DAY);
  const msRemaining = graceEndsAt.getTime() - now.getTime();

  if (msRemaining >= 0) {
    const graceDaysRemaining = Math.max(1, Math.ceil(msRemaining / MS_PER_DAY));
    return {
      isOverdue: true,
      isInGracePeriod: true,
      isLocked: false,
      graceDaysRemaining,
      dueDate: dueDate.toISOString(),
      graceEndsAt: graceEndsAt.toISOString(),
    };
  }

  return {
    isOverdue: true,
    isInGracePeriod: false,
    isLocked: true,
    graceDaysRemaining: 0,
    dueDate: dueDate.toISOString(),
    graceEndsAt: graceEndsAt.toISOString(),
  };
}

