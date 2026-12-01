import type { AwardStatus, EvaluationType } from '@ecosoft/shared';

/** Response shapes of evaluations.routes.ts (matrixSelect, evaluationSelect, awardSelect). */
export interface Criterion {
  id: string;
  code: string;
  title: string;
  type: EvaluationType;
  weight: string;
  maximumScore: string;
}

export interface Matrix {
  id: string;
  auctionId: string;
  name: string;
  status: string;
  versionNumber: number;
  publishedAt: string | null;
  createdAt: string;
  auction: { code: string; title: string; status: string };
  criteria: Criterion[];
}

export interface Evaluation {
  id: string;
  type: EvaluationType;
  totalScore: string;
  status: string;
  comments: string | null;
  submittedAt: string | null;
  bid: {
    projectName: string;
    organization: { legalName: string };
    auction: { id: string; code: string };
  };
  evaluator: { firstName: string; lastName: string };
}

export interface Award {
  id: string;
  auctionId: string;
  bidId: string;
  resolutionNumber: string;
  status: AwardStatus;
  awardedPrice: string;
  awardedCapacityMw: string;
  justification: string;
  approvedAt: string | null;
  createdAt: string;
  bid: {
    projectName: string;
    organizationId: string;
    currencyCode?: string | null;
    organization: { legalName: string };
  };
  auction: { code: string; title: string; status: string };
  approvedBy: { firstName: string; lastName: string } | null;
}

export const percent = (weight: string | number) =>
  `${new Intl.NumberFormat('es-DO', { maximumFractionDigits: 1 }).format(Number(weight) * 100)} %`;
